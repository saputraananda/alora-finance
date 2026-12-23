import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { AsyncLocalStorage } from 'async_hooks';
import { DEFAULT_BUSINESS, getBusinessConfig, businessDbConfig } from '../config/businesses.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Pastikan env ter-load juga bila file ini diimpor langsung oleh script
const envFile = process.env.NODE_ENV === 'production' ? '.env.prod' : '.env';
const envPath = path.resolve(__dirname, '../../', envFile);
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

const basePoolOptions = {
  timezone: '+07:00',
  dateStrings: true,
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 10,
  idleTimeout: 60000,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  connectTimeout: 10000,
};

// DB utama SuperApp (tabel users + mst_employee) — dipakai login SSO & lookup nama user.
// Hanya DIBACA oleh Alfi. Penamaan sama dengan linen-management-system.
export const mainPool = mysql.createPool({
  ...basePoolOptions,
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '3306'),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
});

// ---------------------------------------------------------------------------
// DB buku alfi — SATU DATABASE PER BISNIS (lihat api/config/businesses.js).
// Waschen: alfi / alfi_prod. Cleanox: alfi_cleanox / alfi_cleanox_prod.
//
// Bisnis yang sedang dipakai disimpan per permintaan (AsyncLocalStorage), diisi middleware
// api/middleware/business.js dari header X-Business. `pool` / `alfiPool` di bawah adalah
// "penunjuk" yang selalu meneruskan query ke database bisnis tersebut, jadi controller
// tidak perlu diubah. Di luar permintaan (job terjadwal, script) → bisnis bawaan (Waschen).
// ---------------------------------------------------------------------------
const businessStore = new AsyncLocalStorage();
const bookPools = new Map();

export class BusinessDbError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

export function currentBusiness() {
  return businessStore.getStore()?.business || DEFAULT_BUSINESS;
}

// Jalankan fn dengan bisnis tertentu (dipakai middleware dan script).
export function runWithBusiness(business, fn) {
  return businessStore.run({ business }, fn);
}

export function getBookPool(business = currentBusiness()) {
  if (bookPools.has(business)) return bookPools.get(business);
  if (!getBusinessConfig(business)) throw new BusinessDbError(`Bisnis tidak dikenal: ${business}`, 'UNKNOWN_BUSINESS');
  const cfg = businessDbConfig(business);
  if (!cfg) throw new BusinessDbError(`Database buku untuk bisnis "${business}" belum diatur di .env`, 'BUSINESS_DB_NOT_SET');
  const p = mysql.createPool({ ...basePoolOptions, ...cfg });
  bookPools.set(business, p);
  return p;
}

// Penunjuk ke pool bisnis aktif: semua method (query, execute, getConnection, ...) diteruskan.
export const alfiPool = new Proxy({}, {
  get(_t, prop) {
    const p = getBookPool();
    const v = p[prop];
    return typeof v === 'function' ? v.bind(p) : v;
  },
});

// DB POS my-waschen — HANYA DIBACA oleh Alfi (sumber revenue, kas kecil, setoran).
// Pakai user MySQL dengan izin SELECT saja. Jangan pernah menulis ke pool ini.
export const myWaschenPoolRaw = mysql.createPool({
  ...basePoolOptions,
  host: process.env.DB_HOST_MY_WASCHEN,
  port: parseInt(process.env.DB_PORT_MY_WASCHEN || '3306'),
  user: process.env.DB_USER_MY_WASCHEN,
  password: process.env.DB_PASS_MY_WASCHEN,
  database: process.env.DB_NAME_MY_WASCHEN,
});

// DB POS Cleanox (cleanox_pos) — HANYA DIBACA oleh alfi (sumber Transaksi Pendapatan Cleanox).
export const cleanoxPosRaw = mysql.createPool({
  ...basePoolOptions,
  host: process.env.DB_HOST_CLEANOX,
  port: parseInt(process.env.DB_PORT_CLEANOX || '3306'),
  user: process.env.DB_USER_CLEANOX,
  password: process.env.DB_PASS_CLEANOX,
  database: process.env.DB_NAME_CLEANOX,
});

// Bisnis aktif memakai POS my-waschen sebagai sumber transaksi?
export const usesWaschenPos = () => getBusinessConfig(currentBusiness())?.source === 'pos-waschen';

// POS my-waschen hanya untuk bisnis bersumber POS Waschen. Dari bisnis lain (Cleanox) query ditolak,
// supaya data Waschen tidak pernah tampil/terjurnal di buku perusahaan lain. Kebutuhan lintas bisnis
// yang disengaja (mis. bagi hasil "(Cleanox)" di POS Waschen) memakai myWaschenPoolRaw secara eksplisit.
export const myWaschenPool = new Proxy({}, {
  get(_t, prop) {
    if (!usesWaschenPos()) {
      return () => Promise.reject(new BusinessDbError(`Data POS Waschen tidak tersedia untuk bisnis ${currentBusiness()}`, 'POS_NOT_FOR_BUSINESS'));
    }
    const v = myWaschenPoolRaw[prop];
    return typeof v === 'function' ? v.bind(myWaschenPoolRaw) : v;
  },
});

// Alias: controller finance memakai `pool` = DB buku alfi bisnis aktif
export const pool = alfiPool;

const RETRYABLE = new Set(['PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT']);

// Query dengan satu kali retry bila koneksi terputus
export async function safeQuery(sql, params) {
  try {
    return await alfiPool.query(sql, params);
  } catch (err) {
    if (RETRYABLE.has(err?.code)) {
      return alfiPool.query(sql, params);
    }
    throw err;
  }
}

// Daftar outlet/cabang dari POS my-waschen (id → nama). Gagal koneksi → peta kosong.
// POS Cleanox hanya untuk bisnis bersumber cleanox-pos (kebalikan pengaman myWaschenPool).
export const cleanoxPosPool = new Proxy({}, {
  get(_t, prop) {
    if (getBusinessConfig(currentBusiness())?.source !== 'cleanox-pos') {
      return () => Promise.reject(new BusinessDbError(`Data POS Cleanox tidak tersedia untuk bisnis ${currentBusiness()}`, 'POS_NOT_FOR_BUSINESS'));
    }
    const v = cleanoxPosRaw[prop];
    return typeof v === 'function' ? v.bind(cleanoxPosRaw) : v;
  },
});

export async function getOutlets() {
  if (!usesWaschenPos()) return []; // cabang bisnis lain diambil dari sumbernya sendiri (belum ada)
  try {
    // SELECT * agar tahan terhadap perubahan skema POS. Outlet non-reguler (event / drop point) ditandai is_event:
    // POS lama memakai kolom is_event, POS baru memakai is_drop_point.
    const [rows] = await myWaschenPool.query('SELECT * FROM mst_outlet ORDER BY id');
    return rows.map((r) => ({ id: Number(r.id), name: r.name, is_event: Number(r.is_event ?? r.is_drop_point) === 1 }));
  } catch (err) {
    console.error('[getOutlets] lookup outlet POS gagal:', err.message);
    return [];
  }
}

// Ambil nama user dari DB SuperApp (mainPool). Mengembalikan Map<id, name>.
// Gagal koneksi DB SuperApp tidak boleh merusak halaman: nama dikosongkan saja.
export async function getUserNames(ids = []) {
  const unique = [...new Set(ids.map(Number).filter(Boolean))];
  const map = new Map();
  if (!unique.length) return map;
  try {
    const [rows] = await mainPool.query('SELECT id, name FROM users WHERE id IN (?)', [unique]);
    rows.forEach((r) => map.set(Number(r.id), r.name));
  } catch (err) {
    console.error('[getUserNames] lookup user SuperApp gagal:', err.message);
  }
  return map;
}

