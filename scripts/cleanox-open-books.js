#!/usr/bin/env node
// Tahap 2 Cleanox: "buka buku" — isi data awal database buku Cleanox dari buku Waschen
// (keputusan user 2026-12-11, lihat aiAgent/cleanox.md).
//
//   node scripts/cleanox-open-books.js          → pratinjau (tidak mengubah apa pun)
//   node scripts/cleanox-open-books.js --yes    → jalankan
//   Production: NODE_ENV=production node scripts/cleanox-open-books.js --yes   (Waschen alfi_prod → alfi_cleanox_prod)
//
// Yang diisi (hanya bila belum ada; aman diulang, tidak menimpa ubahan Finance):
//   1. COA: salinan COA Waschen tanpa akun khusus laundry/Waschen, beberapa nama diganti, 3 akun baru.
//   2. Pemetaan peran akun (mst_account_map) yang relevan untuk Cleanox.
//   3. Format penomoran (mst_numbering) dan kategori aset (mst_asset_category).
//   4. Rekening bank BSI 1342 (Pengaturan › Rekening Bank).
// Database Waschen hanya DIBACA.

import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { businessDbConfig } from '../api/config/businesses.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = process.env.NODE_ENV === 'production' ? '.env.prod' : '.env';
dotenv.config({ path: path.join(ROOT, envFile) });
const YES = process.argv.includes('--yes');

// ── Penyesuaian COA ────────────────────────────────────────────────────────
// Tidak disalin: kas kecil/petty cash, rekening bank Waschen, deposit member, bahan khusus laundry.
const SKIP = new Set([
  '1-1200', '1-1201', '1-1202', '1-1203', '1-1204', '1-1205', '1-1206', '1-1207',
  '1-1301', '1-1302', '1-1303', '1-1304', '1-1305', '1-1306',
  '2-1200',
  '5-1300',
  '5-1400', '5-1410', '5-1420', '5-1430', '5-1440', '5-1450',
  '5-1510', '5-1520', '5-1530',
  '5-1600',
]);
const RENAME = {
  '1-1101': 'Kas Cleanox',
  '4-1100': 'Pendapatan Jasa Cleaning',
  '4-1200': 'Pendapatan Bagi Hasil Waschen (70%)',
};
// Akun baru khusus Cleanox. parent = kode akun induk.
const NEW_ACCOUNTS = [
  { code: '1-1440', name: 'Piutang Afiliasi – Waschen', type: 'ASET', normal_balance: 'DEBIT', parent: '1-1400',
    memo: 'Tagihan ke Waschen: Compensation, Saldo E-Payment, bagi hasil 70%, dan uang Cleanox yang masuk ke rekening BCA 5977' },
  { code: '2-1300', name: 'Uang Muka Pelanggan', type: 'KEWAJIBAN', normal_balance: 'KREDIT', parent: '2-1000',
    memo: 'DP pelanggan sebelum lunas; dipindah ke pendapatan saat lunas' },
  { code: '2-1400', name: 'Utang Afiliasi – Waschen', type: 'KEWAJIBAN', normal_balance: 'KREDIT', parent: '2-1000',
    memo: 'Porsi Cleanox pada pengajuan campuran yang dibayar Waschen' },
];
// Peran akun yang dipakai Cleanox → kode akun. Peran khusus Waschen (deposit, saldo gratis, B2B, kecepatan) tidak disalin.
const ROLES = {
  KAS: '1-1101',
  KAS_SENTRAL: '1-1101',
  BANK: '1-1307',
  PIUTANG_USAHA: '1-1401',
  PIUTANG_QRIS: '1-1410',
  PIUTANG_EDC: '1-1420',
  PIUTANG_KARYAWAN: '1-1430',
  PIUTANG_AFILIASI: '1-1440', // Tahap 3: Transfer BCA 5977, Saldo E-Payment, Compensation
  UTANG_AFILIASI: '2-1400', // Tahap 4: porsi Cleanox pada pengajuan campuran yang dibayar Waschen
  UANG_MUKA_PELANGGAN: '2-1300', // Tahap 3: DP
  ASET_TETAP: '1-2001',
  AKUM_PENYUSUTAN: '1-2002',
  SALDO_AWAL_EKUITAS: '3-1002',
  PENDAPATAN: '4-1100',
  DISKON_PENJUALAN: '4-1100',
  PENDAPATAN_LAIN: '4-1300',
  BEBAN_MDR: '5-1009',
  SELISIH_KAS: '5-1010',
  BEBAN_PENYUSUTAN: '5-1900',
  BEBAN_ADMIN_BANK: '6-1800',
  BIAYA_REFUND: '6-2210',
};
const BANK = { bank_name: 'BSI', account_no: '1342', holder: 'PT CLEANOX ALORA INDONESIA', code: '1-1307' };

async function main() {
  const srcCfg = businessDbConfig('waschen');
  const dstCfg = businessDbConfig('cleanox');
  if (!dstCfg) throw new Error(`DB_NAME_ALFI_CLEANOX belum diisi di ${envFile}`);
  if (srcCfg.database === dstCfg.database) throw new Error('Database Waschen dan Cleanox sama — periksa .env');
  console.log(`Env: ${envFile}   Sumber (baca saja): ${srcCfg.database}   Tujuan: ${dstCfg.database}`);
  if (!YES) console.log('(Pratinjau saja — tambahkan --yes untuk menjalankan)');

  const src = await mysql.createConnection({ ...srcCfg, dateStrings: true });
  const dst = await mysql.createConnection({ ...dstCfg, dateStrings: true });
  try {
    const [coa] = await src.query(
      `SELECT c.code, c.name, c.type, c.normal_balance, c.cash_flow_group, c.is_header, c.is_active, c.memo, p.code AS parent
         FROM mst_coa c LEFT JOIN mst_coa p ON p.id = c.parent_id ORDER BY c.code`,
    );
    const [numbering] = await src.query('SELECT name, txn_type, reset_mode, digits, components, is_default, is_active FROM mst_numbering ORDER BY id');
    const [assetCats] = await src.query('SELECT name, sort_order, is_active FROM mst_asset_category ORDER BY sort_order, id');

    // Daftar akun Cleanox: salinan + nama baru + akun baru
    const plan = coa
      .filter((a) => !SKIP.has(a.code))
      .map((a) => ({ ...a, name: RENAME[a.code] || a.name, parent: a.parent && !SKIP.has(a.parent) ? a.parent : null }))
      .concat(NEW_ACCOUNTS.map((a) => ({ cash_flow_group: null, is_header: 0, is_active: 1, ...a })))
      .sort((a, b) => a.code.localeCompare(b.code));
    const planCodes = new Set(plan.map((a) => a.code));
    for (const [role, code] of Object.entries(ROLES)) if (!planCodes.has(code)) throw new Error(`Peran ${role} menunjuk akun ${code} yang tidak ada`);
    for (const a of plan) if (a.parent && !planCodes.has(a.parent)) throw new Error(`Induk ${a.parent} untuk ${a.code} tidak ada`);

    const [existing] = await dst.query('SELECT code FROM mst_coa');
    const have = new Set(existing.map((r) => r.code));
    const toAdd = plan.filter((a) => !have.has(a.code));

    console.log(`\nCOA Waschen ${coa.length} akun → Cleanox ${plan.length} akun (${SKIP.size} tidak disalin, ${Object.keys(RENAME).length} ganti nama, ${NEW_ACCOUNTS.length} baru)`);
    console.log(`  Sudah ada di Cleanox: ${have.size}. Akan ditambah: ${toAdd.length}`);
    for (const a of toAdd) {
      const tag = RENAME[a.code] ? '  (ganti nama)' : NEW_ACCOUNTS.some((n) => n.code === a.code) ? '  (baru)' : '';
      console.log(`  ${a.code.padEnd(7)} ${a.is_header ? 'H' : ' '} ${a.type.padEnd(10)} ${a.name}${tag}`);
    }
    console.log(`\nPeran akun: ${Object.keys(ROLES).length}  ·  Penomoran: ${numbering.length}  ·  Kategori aset: ${assetCats.length}  ·  Rekening: ${BANK.bank_name} ${BANK.account_no} → ${BANK.code}`);
    if (!YES) return;

    await dst.beginTransaction();
    try {
      // 1. COA — induk dulu (urut kode sudah menaruh induk sebelum anak), lalu pasang parent_id lewat kode
      for (const a of toAdd) {
        await dst.query(
          `INSERT INTO mst_coa (code, name, type, normal_balance, cash_flow_group, is_header, is_active, memo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [a.code, a.name, a.type, a.normal_balance, a.cash_flow_group, a.is_header ? 1 : 0, a.is_active ? 1 : 0, a.memo || null],
        );
      }
      for (const a of toAdd.filter((x) => x.parent)) {
        await dst.query(
          `UPDATE mst_coa c JOIN (SELECT id FROM mst_coa WHERE code = ?) p SET c.parent_id = p.id WHERE c.code = ? AND c.parent_id IS NULL`,
          [a.parent, a.code],
        );
      }
      // 2. Peran akun (hanya yang belum diatur)
      for (const [role, code] of Object.entries(ROLES)) {
        await dst.query(
          `INSERT INTO mst_account_map (role, account_id) SELECT ?, id FROM mst_coa WHERE code = ?
             ON DUPLICATE KEY UPDATE account_id = IFNULL(mst_account_map.account_id, VALUES(account_id))`,
          [role, code],
        );
      }
      // 3. Penomoran & kategori aset (hanya bila tabel masih kosong / nama belum ada)
      const [[nNum]] = await dst.query('SELECT COUNT(*) AS n FROM mst_numbering');
      if (!Number(nNum.n)) {
        for (const r of numbering) {
          await dst.query(
            'INSERT INTO mst_numbering (name, txn_type, reset_mode, digits, components, is_default, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [r.name, r.txn_type, r.reset_mode, r.digits, typeof r.components === 'string' ? r.components : JSON.stringify(r.components), r.is_default, r.is_active],
          );
        }
      }
      for (const r of assetCats) {
        await dst.query('INSERT IGNORE INTO mst_asset_category (name, sort_order, is_active) VALUES (?, ?, ?)', [r.name, r.sort_order, r.is_active]);
      }
      // 4. Rekening bank BSI 1342
      const [[bank]] = await dst.query('SELECT COUNT(*) AS n FROM mst_bank_account WHERE bank_name = ? AND account_no = ?', [BANK.bank_name, BANK.account_no]);
      if (!Number(bank.n)) {
        await dst.query(
          'INSERT INTO mst_bank_account (outlet_id, bank_name, account_no, holder, account_id, is_active) SELECT NULL, ?, ?, ?, id, 1 FROM mst_coa WHERE code = ?',
          [BANK.bank_name, BANK.account_no, BANK.holder, BANK.code],
        );
      }
      await dst.commit();
    } catch (err) {
      await dst.rollback();
      throw err;
    }

    const [[c1]] = await dst.query('SELECT COUNT(*) AS n FROM mst_coa');
    const [[c2]] = await dst.query('SELECT COUNT(*) AS n FROM mst_account_map WHERE account_id IS NOT NULL');
    console.log(`\n✓ selesai: ${c1.n} akun, ${c2.n} peran akun terisi`);
  } finally {
    await src.end();
    await dst.end();
  }
}

main().catch((err) => { console.error('Gagal:', err.message); process.exit(1); });
