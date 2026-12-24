// Salinan backend-superapp/controllers/Warehouse/utils/outletStock.js (bagian Set / SO) — jaga tetap sama.
import { nowWib } from '../wmsStock.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Set stok outlet ke angka hitung fisik. Dipanggil di dalam transaksi `conn` (POS). */
export async function setOutletStock(conn, { outletId, itemId, qty, employeeId = null, source = 'management', notes = null, photoUrl = null }) {
  const when = nowWib();
  await conn.query(
    `INSERT IGNORE INTO tr_inventory_stock (outlet_id, item_id, qty_opening, qty_current, min_stock, par_stock, is_active)
     VALUES (?, ?, 0, 0, 0, 0, 1)`, [outletId, itemId]);
  const [[stock]] = await conn.query('SELECT id, qty_current FROM tr_inventory_stock WHERE outlet_id = ? AND item_id = ? FOR UPDATE', [outletId, itemId]);
  const before = r2(stock.qty_current);
  const after = r2(qty);
  const [count] = await conn.query(
    `INSERT INTO tr_stock_count (location_type, location_id, item_id, qty_counted, qty_system_before, source, employee_id, counted_at, notes, photo_url)
     VALUES ('outlet', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [outletId, itemId, after, before, source, employeeId, when, notes, photoUrl]);
  await conn.query('UPDATE tr_inventory_stock SET qty_current = ?, updated_at = NOW() WHERE id = ?', [after, stock.id]);
  await conn.query(
    `INSERT INTO tr_inventory_log (outlet_id, item_id, stock_id, movement_type, qty, qty_before, qty_after, employee_id, reference_type, reference_id, notes, created_at)
     VALUES (?, ?, ?, 'Adjust', ?, ?, ?, ?, 'so_management', ?, ?, ?)`,
    [outletId, itemId, stock.id, r2(Math.abs(after - before)), before, after, employeeId, count.insertId, notes, when]);
  return { qtyBefore: before, qtyAfter: after, countId: count.insertId };
}
