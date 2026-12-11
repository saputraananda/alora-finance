#!/usr/bin/env node
// Menjalankan struktur database (repo alfi-database) ke SEMUA database buku bisnis
// yang terdaftar di api/config/businesses.js. Setiap database mencatat migrasi yang
// sudah masuk di tabel tr_schema_migration, jadi file yang sama tidak dijalankan dua kali.
//
// Pemakaian (dari folder alfi):
//   node scripts/db-migrate.js status
//   node scripts/db-migrate.js baseline --business waschen --yes   (database lama: catat semua migrasi sbg sudah masuk, TIDAK menjalankan apa pun)
//   node scripts/db-migrate.js init --business cleanox --yes       (database baru & kosong: jalankan schema.sql)
//   node scripts/db-migrate.js up [--business cleanox] --yes       (jalankan migrasi yang belum masuk, berurutan)
//
// Tanpa --yes, baseline/init/up hanya menampilkan rencana (tidak mengubah apa pun).
// Production: NODE_ENV=production node scripts/db-migrate.js ...  (membaca .env.prod)
// Lokasi SQL: --sql-dir <folder> atau env ALFI_DATABASE_DIR; bawaan ../alfi-database.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { BUSINESSES, businessDbConfig } from '../api/config/businesses.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const envFile = process.env.NODE_ENV === 'production' ? '.env.prod' : '.env';
dotenv.config({ path: path.join(ROOT, envFile) });

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name) => args.includes(`--${name}`);
const YES = flag('yes');

const SQL_DIR = path.resolve(opt('sql-dir') || process.env.ALFI_DATABASE_DIR || path.join(ROOT, '..', 'alfi-database'));
const MIG_DIR = path.join(SQL_DIR, 'migrations');
const TRACK = 'tr_schema_migration';

function migrationFiles() {
  if (!fs.existsSync(MIG_DIR)) throw new Error(`Folder migrasi tidak ditemukan: ${MIG_DIR}`);
  return fs.readdirSync(MIG_DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
}

function targets() {
  const only = opt('business');
  if (only && !BUSINESSES[only]) throw new Error(`Bisnis tidak dikenal: ${only}`);
  return Object.values(BUSINESSES)
    .filter((b) => !only || b.id === only)
    .map((b) => ({ business: b, cfg: businessDbConfig(b.id) }));
}

async function connect(cfg) {
  return mysql.createConnection({ ...cfg, multipleStatements: true, timezone: '+07:00', dateStrings: true });
}

async function tableCount(conn, db) {
  const [[r]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [db]);
  return Number(r.n);
}

async function ensureTrack(conn) {
  await conn.query(
    `CREATE TABLE IF NOT EXISTS \`${TRACK}\` (
      \`name\` varchar(190) NOT NULL,
      \`mode\` varchar(10) NOT NULL COMMENT 'run = dijalankan, baseline = dicatat tanpa dijalankan, init = tercakup schema.sql',
      \`applied_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (\`name\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
}

async function applied(conn, db) {
  const [[t]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [db, TRACK]);
  if (!Number(t.n)) return null; // belum pernah memakai skrip ini
  const [rows] = await conn.query(`SELECT name FROM \`${TRACK}\``);
  return new Set(rows.map((r) => r.name));
}

async function record(conn, names, mode) {
  if (!names.length) return;
  await conn.query(`INSERT IGNORE INTO \`${TRACK}\` (name, mode) VALUES ?`, [names.map((n) => [n, mode])]);
}

const label = (b, cfg) => `${b.name.padEnd(8)} ${cfg ? cfg.database : '(DB_NAME_' + b.db.env + ' belum diisi di ' + envFile + ')'}`;

async function main() {
  if (!['status', 'baseline', 'init', 'up'].includes(cmd)) {
    console.log('Perintah: status | baseline | init | up   (lihat keterangan di awal file scripts/db-migrate.js)');
    process.exit(1);
  }
  if (cmd !== 'status' && ['baseline', 'init'].includes(cmd) && !opt('business')) {
    throw new Error(`${cmd} wajib menyebut --business <id>`);
  }
  const files = migrationFiles();
  console.log(`Env: ${envFile}   SQL: ${SQL_DIR}   Migrasi tersedia: ${files.length}`);
  if (cmd !== 'status' && !YES) console.log('(Pratinjau saja — tambahkan --yes untuk benar-benar menjalankan)');

  let failed = false;
  for (const { business: b, cfg } of targets()) {
    console.log(`\n▸ ${label(b, cfg)}`);
    if (!cfg) continue;
    const conn = await connect(cfg);
    try {
      const nTables = await tableCount(conn, cfg.database);
      const done = await applied(conn, cfg.database);
      const pending = done ? files.filter((f) => !done.has(f)) : files;

      if (cmd === 'status') {
        if (!nTables) console.log('  Database kosong → jalankan: init');
        else if (!done) console.log(`  ${nTables} tabel, belum memakai skrip ini → jalankan: baseline (setelah memastikan migrasi manual sudah lengkap)`);
        else console.log(`  ${nTables} tabel, ${done.size} migrasi tercatat, belum masuk: ${pending.length ? pending.join(', ') : '-'}`);
        continue;
      }

      if (cmd === 'baseline') {
        if (!nTables) { console.log('  Database kosong — pakai init, bukan baseline.'); continue; }
        const upto = opt('upto');
        const list = files.filter((f) => !upto || f.slice(0, 3) <= upto.padStart(3, '0')).filter((f) => !done?.has(f));
        console.log(`  Dicatat sebagai sudah masuk (tanpa dijalankan): ${list.length ? list.join(', ') : '-'}`);
        if (YES) { await ensureTrack(conn); await record(conn, list, 'baseline'); console.log('  ✓ selesai'); }
        continue;
      }

      if (cmd === 'init') {
        if (nTables) { console.log(`  Ditolak: database sudah berisi ${nTables} tabel. init hanya untuk database kosong.`); failed = true; continue; }
        const schema = path.join(SQL_DIR, 'schema.sql');
        console.log(`  Jalankan schema.sql, lalu catat ${files.length} migrasi sebagai tercakup schema (data COA dll. TIDAK ikut — diisi terpisah).`);
        if (YES) {
          await conn.query(fs.readFileSync(schema, 'utf8'));
          await ensureTrack(conn);
          await record(conn, files, 'init');
          console.log(`  ✓ selesai: ${await tableCount(conn, cfg.database)} tabel`);
        }
        continue;
      }

      // up
      if (!done) { console.log(`  Lewati: belum memakai skrip ini (${nTables ? 'jalankan baseline dulu' : 'jalankan init dulu'}).`); continue; }
      if (!pending.length) { console.log('  Sudah terbaru.'); continue; }
      console.log(`  Akan dijalankan: ${pending.join(', ')}`);
      if (!YES) continue;
      for (const f of pending) {
        try {
          await conn.query(fs.readFileSync(path.join(MIG_DIR, f), 'utf8'));
          await record(conn, [f], 'run');
          console.log(`  ✓ ${f}`);
        } catch (err) {
          console.log(`  ✗ ${f}: ${err.message}\n  Berhenti untuk database ini. Perbaiki lalu jalankan up lagi.`);
          failed = true;
          break;
        }
      }
    } finally {
      await conn.end();
    }
  }
  if (failed) process.exit(1);
}

main().catch((err) => { console.error('Gagal:', err.message); process.exit(1); });
