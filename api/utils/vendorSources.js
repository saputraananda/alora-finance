import { mainPool, myWaschenPoolRaw, cleanoxPosRaw } from '../db/pool.js';

// Master vendor per unit bisnis — salinan logika SuperApp (controllers/PurchaseRequest/utils/vendorSources.js).
//   alora   → DB utama mst_vendor (Warehouse Alora); juga arti dari vendor_source NULL (data lama)
//   waschen → myWaschen.mst_vendor
//   cleanox → cleanox_pos.mst_vendor (tabel belum ada → dilewati)
// Vendor IKM tidak dimuat: alfi tidak punya koneksi ke DB IKM. Nama vendornya tetap tampil dari kolom pr.vendor.
// ID antar tabel bisa sama, jadi tr_purchase_request menyimpan vendor_id + vendor_source. Semua BACA SAJA.
const SOURCES = {
  waschen: { label: 'Waschen Laundry', pool: myWaschenPoolRaw },
  alora: { label: 'Warehouse Alora', pool: mainPool },
  cleanox: { label: 'Cleanox', pool: cleanoxPosRaw },
};

const ACTIVE = "(status IS NULL OR UPPER(status) IN ('AKTIF','ACTIVE','1'))";

export const normalizeVendorSource = (v) => (SOURCES[v] || v === 'ikm' ? v : 'alora');

export async function listAllVendors() {
  const out = [];
  for (const [source, s] of Object.entries(SOURCES)) {
    try {
      const [rows] = await s.pool.query(`SELECT id, nama_vendor, kategori FROM mst_vendor WHERE ${ACTIVE} ORDER BY nama_vendor`);
      for (const r of rows) {
        out.push({ key: `${source}:${r.id}`, vendor_id: r.id, vendor_source: source, unit_label: s.label, nama_vendor: r.nama_vendor, kategori: r.kategori });
      }
    } catch (err) {
      if (err?.code !== 'ER_NO_SUCH_TABLE') console.error(`[vendorSources] ${source}:`, err.message);
    }
  }
  return out;
}

export async function getVendor(source, id) {
  const s = SOURCES[normalizeVendorSource(source)];
  if (!id || !s) return null;
  try {
    const [rows] = await s.pool.query('SELECT id, nama_vendor, alamat, no_telepon_1 FROM mst_vendor WHERE id = ?', [id]);
    return rows[0] || null;
  } catch (err) {
    console.error(`[vendorSources] ${source}:`, err.message);
    return null;
  }
}

// Kolom vendor_source dibuat SuperApp saat start. Selama belum di-deploy (mis. production), alfi tidak boleh
// memakainya. Hanya hasil "ada" yang diingat, supaya deploy SuperApp langsung terbaca tanpa restart alfi.
let columnReady = false;
export async function hasVendorSource() {
  if (columnReady) return true;
  const [rows] = await mainPool.query(
    `SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tr_purchase_request' AND COLUMN_NAME = 'vendor_source' LIMIT 1`
  );
  columnReady = rows.length > 0;
  return columnReady;
}
