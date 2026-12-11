#!/usr/bin/env node
// Tahap 4 Cleanox: akun talangan antar-perusahaan untuk pengajuan campuran (keputusan user 2026-12-11,
// lihat aiAgent/cleanox.md).
//
//   node scripts/affiliate-accounts.js          → pratinjau (tidak mengubah apa pun)
//   node scripts/affiliate-accounts.js --yes    → jalankan
//   Production: NODE_ENV=production node scripts/affiliate-accounts.js --yes
//
// Buku Waschen : tambah 1-1450 Piutang Afiliasi – Cleanox & 2-1400 Utang Afiliasi – Cleanox,
//                petakan peran PIUTANG_AFILIASI & UTANG_AFILIASI.
// Buku Cleanox : petakan peran UTANG_AFILIASI ke 2-1400 (akunnya sudah dibuat cleanox-open-books.js).
// Tahap 7 (tagihan antar-perusahaan, keputusan user 2026-12-11):
//   Waschen: 6-2800 Beban Bagi Hasil Cleanox, 2-1500 Saldo E-Payment Pelanggan; peran BEBAN_BAGI_HASIL,
//            BIAYA_KOMPENSASI (6-2200 Biaya Ganti Rugi), SALDO_E_PAYMENT.
//   Cleanox: peran PENDAPATAN_BAGI_HASIL → 4-1200.
// Aman diulang; akun/peran yang sudah ada tidak ditimpa.

import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { businessDbConfig } from '../api/config/businesses.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = process.env.NODE_ENV === 'production' ? '.env.prod' : '.env';
dotenv.config({ path: path.join(ROOT, envFile) });
const YES = process.argv.includes('--yes');

const PLAN = {
  waschen: {
    accounts: [
      { code: '1-1450', name: 'Piutang Afiliasi – Cleanox', type: 'ASET', normal_balance: 'DEBIT', parent: '1-1400',
        memo: 'Porsi Cleanox pada pengajuan campuran yang dibayar Waschen' },
      { code: '2-1400', name: 'Utang Afiliasi – Cleanox', type: 'KEWAJIBAN', normal_balance: 'KREDIT', parent: '2-1000',
        memo: 'Porsi Waschen pada pengajuan campuran yang dibayar Cleanox; bagi hasil 70%, Compensation, Saldo E-Payment, transfer BCA milik Cleanox' },
      { code: '2-1500', name: 'Saldo E-Payment Pelanggan', type: 'KEWAJIBAN', normal_balance: 'KREDIT', parent: '2-1000',
        memo: 'Top-up Saldo E-Payment (QRIS BSI 7368) yang belum dipakai pelanggan' },
      { code: '6-2800', name: 'Beban Bagi Hasil Cleanox', type: 'BEBAN', normal_balance: 'DEBIT', parent: null,
        memo: '70% nilai item "(Cleanox)" di POS Waschen (setelah porsi diskon, saat nota lunas)' },
    ],
    roles: { PIUTANG_AFILIASI: '1-1450', UTANG_AFILIASI: '2-1400', BEBAN_BAGI_HASIL: '6-2800', BIAYA_KOMPENSASI: '6-2200', SALDO_E_PAYMENT: '2-1500' },
  },
  cleanox: {
    accounts: [],
    roles: { PIUTANG_AFILIASI: '1-1440', UTANG_AFILIASI: '2-1400', PENDAPATAN_BAGI_HASIL: '4-1200' },
  },
};

async function runBook(business, { accounts, roles }) {
  const cfg = businessDbConfig(business);
  if (!cfg) throw new Error(`Database buku ${business} belum diisi di ${envFile}`);
  const db = await mysql.createConnection(cfg);
  try {
    console.log(`\n[${business}] ${cfg.database}`);
    const [have] = await db.query('SELECT code FROM mst_coa WHERE code IN (?)', [[...accounts.map((a) => a.code), ...accounts.map((a) => a.parent).filter(Boolean), ...Object.values(roles)]]);
    const codes = new Set(have.map((r) => r.code));
    const toAdd = accounts.filter((a) => !codes.has(a.code));
    for (const a of toAdd) {
      if (a.parent && !codes.has(a.parent)) throw new Error(`Akun induk ${a.parent} untuk ${a.code} tidak ada`);
      console.log(`  + akun ${a.code} ${a.name}`);
    }
    if (!toAdd.length && accounts.length) console.log('  akun sudah ada');
    const [mapped] = await db.query('SELECT role, account_id FROM mst_account_map WHERE role IN (?)', [Object.keys(roles)]);
    for (const [role, code] of Object.entries(roles)) {
      const m = mapped.find((r) => r.role === role);
      console.log(`  peran ${role} → ${code}${m?.account_id ? '  (sudah terisi, tidak diubah)' : ''}`);
      if (!codes.has(code) && !toAdd.some((a) => a.code === code)) throw new Error(`Akun ${code} untuk ${role} tidak ada`);
    }
    if (!YES) return;
    await db.beginTransaction();
    try {
      for (const a of toAdd) {
        await db.query(
          `INSERT INTO mst_coa (code, name, type, normal_balance, cash_flow_group, is_header, is_active, memo, parent_id)
           VALUES (?, ?, ?, ?, NULL, 0, 1, ?, (SELECT id FROM mst_coa p WHERE p.code = ?))`,
          [a.code, a.name, a.type, a.normal_balance, a.memo, a.parent || ''],
        );
      }
      for (const [role, code] of Object.entries(roles)) {
        await db.query(
          `INSERT INTO mst_account_map (role, account_id) SELECT ?, id FROM mst_coa WHERE code = ?
             ON DUPLICATE KEY UPDATE account_id = IFNULL(mst_account_map.account_id, VALUES(account_id))`,
          [role, code],
        );
      }
      await db.commit();
      console.log('  ✓ selesai');
    } catch (e) {
      await db.rollback();
      throw e;
    }
  } finally {
    await db.end();
  }
}

try {
  console.log(`Env: ${envFile}${YES ? '' : '   (Pratinjau saja — tambahkan --yes untuk menjalankan)'}`);
  for (const [business, plan] of Object.entries(PLAN)) await runBook(business, plan);
} catch (e) {
  console.error(`\n✗ ${e.message}`);
  process.exit(1);
}
