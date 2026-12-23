import { myWaschenPool } from '../db/pool.js';

// Warehouse Alora (= "Gudang Sentral" di alfi) — gudang yang sama dengan SuperApp Warehouse Management System.
// Salinan logika SuperApp (controllers/Warehouse/utils/whStock.js): tr_wh_stock + tr_wh_log di POS my-waschen.
// Setiap perubahan stok gudang WAJIB lewat applyWhMovement supaya buku mutasinya lengkap.
//   Kiriman ke outlet = tr_wh_transfer + tr_outlet_incoming 'Dikirim'. Stok gudang BELUM berkurang saat dikirim;
//   berkurang saat outlet menyetujui di POS (/inventory). Tersedia = stok − dalam pengiriman.
export const WAREHOUSE_CODE = 'WH-ALORA';

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
export const nowWib = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

let warehouseIdCache = null;
export async function getWarehouseId() {
  if (warehouseIdCache) return warehouseIdCache;
  let rows = [];
  try {
    [rows] = await myWaschenPool.query('SELECT id FROM mst_warehouse WHERE code = ? LIMIT 1', [WAREHOUSE_CODE]);
  } catch (err) {
    if (err?.code !== 'ER_NO_SUCH_TABLE') throw err;
  }
  if (!rows.length) throw Object.assign(new Error('Warehouse Alora belum tersedia di POS. SuperApp versi Warehouse Management System harus dijalankan dulu.'), { http: 409 });
  warehouseIdCache = rows[0].id;
  return warehouseIdCache;
}

/** movement: IN (+qty) · OUT (−qty) · SO (set ke qty). Dipanggil di dalam transaksi `conn` (POS). */
export async function applyWhMovement(conn, { warehouseId, itemId, movement, qty, unitPrice = null, referenceType = null, referenceId = null, employeeId = null, notes = null }) {
  await conn.query('INSERT IGNORE INTO tr_wh_stock (warehouse_id, item_id, qty_current) VALUES (?, ?, 0)', [warehouseId, itemId]);
  const [[stock]] = await conn.query('SELECT id, qty_current FROM tr_wh_stock WHERE warehouse_id = ? AND item_id = ? FOR UPDATE', [warehouseId, itemId]);
  const before = r2(stock.qty_current);
  const amount = r2(qty);
  let after = amount; // SO
  if (movement === 'IN') after = r2(before + amount);
  else if (movement === 'OUT') after = r2(before - amount);
  else if (movement !== 'SO') throw new Error(`movement tidak valid: ${movement}`);
  const logQty = movement === 'SO' ? r2(Math.abs(after - before)) : Math.abs(amount);
  if (after !== before) await conn.query('UPDATE tr_wh_stock SET qty_current = ? WHERE id = ?', [after, stock.id]);
  const [log] = await conn.query(
    `INSERT INTO tr_wh_log (warehouse_id, item_id, movement, qty, qty_before, qty_after, unit_price, reference_type, reference_id, employee_id, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [warehouseId, itemId, movement, logQty, before, after, unitPrice, referenceType, referenceId, employeeId, notes ? String(notes).slice(0, 500) : null, nowWib()]
  );
  return { qtyBefore: before, qtyAfter: after, logId: log.insertId };
}

/** Qty per item yang sudah dikirim tetapi belum disetujui outlet. Map<item_id, qty> */
export async function inTransit(db, warehouseId) {
  const [rows] = await db.query(
    `SELECT item_id, SUM(qty_expected) AS qty FROM tr_outlet_incoming
     WHERE source = 'transfer' AND warehouse_id = ? AND status = 'Dikirim' GROUP BY item_id`, [warehouseId]);
  return new Map(rows.map((r) => [Number(r.item_id), r2(r.qty)]));
}
