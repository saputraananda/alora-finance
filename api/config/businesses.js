// Daftar bisnis (perusahaan) yang dibukukan di alfi. Satu bisnis = satu database buku sendiri.
// Menambah perusahaan baru (mis. IKM) cukup menambah entri di sini + membuat database kosong
// lalu menjalankan `node scripts/db-migrate.js init --business <id>`.
//
// db.env       : akhiran variabel .env untuk koneksi database buku. Waschen memakai DB_*_ALFI
//                (sudah ada). Bisnis lain memakai DB_NAME_ALFI_<X>; host/port/user/pass boleh
//                dikosongkan dan otomatis ikut DB_*_ALFI (server yang sama).
// active       : false = belum bisa dipakai dari aplikasi (permintaan API ditolak).
// companyIds   : id mst_company di SuperApp yang masuk buku bisnis ini.
// journalCompanyIds : perusahaan yang pengajuannya DIJURNAL di buku ini (Waschen: 1 & 5; B2B (6) belum).
// listOwnOnly  : true = daftar Pengajuan hanya menampilkan pengajuan perusahaan bisnis ini.
// source       : sumber transaksi pendapatan (adapter dibuat per bisnis).
// Menu yang sudah siap per bisnis diatur di frontend: src/lib/business.js (READY_PATHS).

export const DEFAULT_BUSINESS = 'waschen';

export const BUSINESSES = {
  waschen: {
    id: 'waschen',
    name: 'Waschen',
    active: true,
    db: { env: 'ALFI' },
    companyIds: [1, 5, 6], // PT Waschen Alora Indonesia, Waschen Laundry, B2B
    journalCompanyIds: [1, 5],
    listOwnOnly: false, // Tahap 0 dibatalkan user: Waschen tetap melihat semua pengajuan
    source: 'pos-waschen',
  },
  cleanox: {
    id: 'cleanox',
    name: 'Cleanox',
    active: true, // buku dibuka Tahap 2 (2026-12-11); menu lain menyusul per tahap (aiAgent/cleanox.md)
    db: { env: 'ALFI_CLEANOX' },
    companyIds: [3], // PT Cleanox Alora Indonesia
    journalCompanyIds: [3],
    listOwnOnly: true,
    source: 'cleanox-pos',
  },
};

export const getBusinessConfig = (id) => BUSINESSES[id] || null;

export const activeBusinessIds = () => Object.values(BUSINESSES).filter((b) => b.active).map((b) => b.id);

// Bisnis aktif yang membukukan pengajuan perusahaan ini (null = tidak dibukukan di alfi).
export const businessOfCompany = (companyId) =>
  Object.values(BUSINESSES).find((b) => b.active && b.journalCompanyIds.includes(Number(companyId)))?.id || null;

// Konfigurasi koneksi database buku sebuah bisnis dari .env. null = nama database belum diisi.
export function businessDbConfig(id) {
  const b = getBusinessConfig(id);
  if (!b) return null;
  const k = b.db.env;
  const pick = (name) => process.env[`DB_${name}_${k}`] || process.env[`DB_${name}_ALFI`];
  const database = process.env[`DB_NAME_${k}`];
  if (!database) return null;
  return {
    host: pick('HOST'),
    port: parseInt(pick('PORT') || '3306'),
    user: pick('USER'),
    password: pick('PASS'),
    database,
  };
}
