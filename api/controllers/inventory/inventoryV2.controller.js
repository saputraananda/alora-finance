// ════════════════════════════════════════════════════════════════════════════
// INVENTORY v2 (PERCOBAAN) — mengikuti SuperApp Warehouse Management System. File ini hanya membaca.
//   Stock Opname       ← Waschen › Stok Outlet
//   Manajemen Inventory← Waschen › Laporan Periode
//   Store Request      ← Warehouse Alora (Barang Masuk, Stok, Distribusi, Riwayat)
// Query disalin dari backend-superapp/controllers/Warehouse/*. Bila v2 tidak dipakai, hapus file ini,
// inventoryV2Write.controller.js, routes/inventory/inventoryV2.routes.js, utils/wms/, dan src/pages/inventory/v2/.
// ════════════════════════════════════════════════════════════════════════════
import { myWaschenPool, mainPool } from '../../db/pool.js';
import { getWarehouseId } from '../../utils/wmsStock.js';
import { buildPeriodReport, currentPeriod, isValidPeriod, periodBounds } from '../../utils/wms/stockReport.js';

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const FMT = '%Y-%m-%d %H:%i:%s';
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const text = (v) => String(v || '').trim().slice(0, 60);
const ITEM_JOIN = 'JOIN mst_inventory_item i ON i.id = x.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id';

async function names(ids) {
  const u = [...new Set((ids || []).filter(Boolean).map(Number))];
  if (!u.length) return new Map();
  const [rows] = await mainPool.query('SELECT employee_id, full_name FROM mst_employee WHERE employee_id IN (?)', [u]);
  return new Map(rows.map((r) => [Number(r.employee_id), r.full_name]));
}

const handle = (label, fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (err.http) return res.status(err.http).json({ message: err.message });
    if (err.code === 'ER_NO_SUCH_TABLE') return res.status(409).json({ message: 'Tabel Warehouse Management System belum ada. SuperApp versi terbaru harus dijalankan dulu.' });
    console.error(`[inventory.v2.${label}]`, err);
    res.status(500).json({ message: 'Gagal memuat data' });
  }
};

async function outletOrThrow(id) {
  const [[o]] = await myWaschenPool.query('SELECT id, name, full_name FROM mst_outlet WHERE id = ?', [Number(id) || 0]);
  if (!o) throw Object.assign(new Error('Pilih outlet'), { http: 400 });
  return o;
}

// GET /inventory/v2/stock?outlet_id=
export const outletStock = handle('outletStock', async (req) => {
  const { id } = await outletOrThrow(req.query.outlet_id);
  const [rows] = await myWaschenPool.query(
    `SELECT x.item_id, x.qty_current, x.min_stock, i.name AS item_name, i.code AS item_code, u.symbol AS unit
     FROM tr_inventory_stock x ${ITEM_JOIN} WHERE x.outlet_id = ? AND x.is_active = 1 AND i.is_active = 1 ORDER BY i.name`, [id]);
  const [counts] = await myWaschenPool.query(
    `SELECT c.item_id, c.source, c.qty_counted, c.employee_id, DATE_FORMAT(c.counted_at, '${FMT}') AS at
     FROM tr_stock_count c
     JOIN (SELECT item_id, IF(source = 'management', 'management', 'outlet') AS grp, MAX(id) AS id
           FROM tr_stock_count WHERE location_type = 'outlet' AND location_id = ? GROUP BY item_id, grp) z ON z.id = c.id`, [id]);
  const [transit] = await myWaschenPool.query(
    `SELECT item_id, SUM(qty_expected) AS qty FROM tr_outlet_incoming WHERE outlet_id = ? AND status = 'Dikirim' GROUP BY item_id`, [id]);
  const who = await names(counts.map((c) => c.employee_id));
  const last = new Map(counts.map((c) => [`${c.item_id}:${c.source === 'management' ? 'management' : 'outlet'}`,
    { qty: r2(c.qty_counted), at: c.at, by: who.get(Number(c.employee_id)) || null, source: c.source }]));
  const moving = new Map(transit.map((t) => [Number(t.item_id), r2(t.qty)]));
  return {
    data: rows.map((r) => ({
      ...r, qty_current: r2(r.qty_current), min_stock: r2(r.min_stock),
      is_low: r2(r.min_stock) > 0 && r2(r.qty_current) < r2(r.min_stock),
      in_transit: moving.get(Number(r.item_id)) || 0,
      last_outlet: last.get(`${r.item_id}:outlet`) || null,
      last_management: last.get(`${r.item_id}:management`) || null,
    })),
  };
});

// GET /inventory/v2/stock/:outletId/:itemId/history
export const outletItemHistory = handle('outletItemHistory', async (req) => {
  const p = [Number(req.params.outletId), Number(req.params.itemId)];
  const [counts] = await myWaschenPool.query(
    `SELECT id, source, qty_counted, qty_system_before, employee_id, notes, DATE_FORMAT(counted_at, '${FMT}') AS at
     FROM tr_stock_count WHERE location_type = 'outlet' AND location_id = ? AND item_id = ? ORDER BY counted_at DESC, id DESC LIMIT 100`, p);
  const [incoming] = await myWaschenPool.query(
    `SELECT n.id, n.source, n.status, n.qty_expected, n.qty_received, n.received_by, t.transfer_no,
            DATE_FORMAT(COALESCE(n.received_at, n.cancelled_at, n.created_at), '${FMT}') AS at
     FROM tr_outlet_incoming n LEFT JOIN tr_wh_transfer t ON n.source = 'transfer' AND t.id = n.source_id
     WHERE n.outlet_id = ? AND n.item_id = ? ORDER BY n.id DESC LIMIT 100`, p);
  const who = await names([...counts.map((c) => c.employee_id), ...incoming.map((i) => i.received_by)]);
  return {
    counts: counts.map((c) => ({ ...c, by: who.get(Number(c.employee_id)) || null })),
    incoming: incoming.map((i) => ({ ...i, by: who.get(Number(i.received_by)) || null })),
  };
});

// GET /inventory/v2/report?outlet_id=&period=YYYY-MM | &date_from=&date_to=
export const periodReport = handle('periodReport', async (req) => {
  const { id } = await outletOrThrow(req.query.outlet_id);
  const period = isValidPeriod(req.query.period) ? req.query.period : currentPeriod();
  const { date_from: from, date_to: to } = req.query;
  const custom = isDate(from) && isDate(to) && from <= to ? { start: `${from} 00:00:00`, end: `${to} 23:59:59`, startDate: from, endDate: to } : null;
  const P = custom || periodBounds(period);
  const [items] = await myWaschenPool.query(
    `SELECT x.item_id, i.code AS item_code, i.name AS item_name, u.symbol AS unit
     FROM tr_inventory_stock x ${ITEM_JOIN} WHERE x.outlet_id = ? AND x.is_active = 1 AND i.is_active = 1 ORDER BY i.name`, [id]);
  const [counts] = await myWaschenPool.query(
    `SELECT item_id, qty_counted, qty_system_before, source, employee_id, DATE_FORMAT(counted_at, '${FMT}') AS at
     FROM tr_stock_count WHERE location_type = 'outlet' AND location_id = ? AND counted_at <= ? ORDER BY counted_at, id`, [id, P.end]);
  const [incoming] = await myWaschenPool.query(
    `SELECT item_id, qty_received AS qty, DATE_FORMAT(received_at, '${FMT}') AS at
     FROM tr_outlet_incoming WHERE outlet_id = ? AND status = 'Diterima' AND received_at <= ?`, [id, P.end]);
  const [koreksi] = await myWaschenPool.query(
    `SELECT item_id, IF(movement_type = 'Out', -qty, qty) AS qty, DATE_FORMAT(created_at, '${FMT}') AS at
     FROM tr_inventory_log WHERE outlet_id = ? AND reference_type = 'koreksi' AND movement_type IN ('In', 'Out') AND created_at <= ?`, [id, P.end]);
  const moves = [...incoming, ...koreksi].sort((a, b) => (a.at < b.at ? -1 : 1));
  const report = buildPeriodReport(items.map((i) => Number(i.item_id)), counts, moves, period, custom);
  const who = await names(counts.map((c) => c.employee_id));
  const named = (x) => (x ? { ...x, by: who.get(Number(x.employee_id)) || null } : null);
  return {
    period: { value: custom ? null : period, start: P.startDate, end: P.endDate },
    data: items.map((i) => {
      const r = report.get(Number(i.item_id));
      return { ...i, ...r, so_outlet: named(r.so_outlet), so_management: named(r.so_management) };
    }),
  };
});

// GET /inventory/v2/dashboard — ringkasan yang bisa ditindaklanjuti (periode berjalan 26–25)
export const dashboard = handle('dashboard', async () => {
  const P = periodBounds(currentPeriod());
  const [outlets] = await myWaschenPool.query('SELECT id, name, full_name FROM mst_outlet WHERE is_active = 1 ORDER BY id');
  const [stock] = await myWaschenPool.query(
    `SELECT x.outlet_id, x.item_id, x.qty_current, x.min_stock, i.name AS item_name, u.symbol AS unit
     FROM tr_inventory_stock x ${ITEM_JOIN} WHERE x.is_active = 1 AND i.is_active = 1`);
  const [counts] = await myWaschenPool.query(
    `SELECT location_id AS outlet_id, source, COUNT(DISTINCT item_id) AS items, DATE_FORMAT(MAX(counted_at), '${FMT}') AS at
     FROM tr_stock_count WHERE location_type = 'outlet' AND source <> 'migrasi' AND counted_at BETWEEN ? AND ?
     GROUP BY location_id, source`, [P.start, P.end]);
  const [shipments] = await myWaschenPool.query(
    `SELECT outlet_id, item_id, SUM(qty_expected) AS qty, SUM(source = 'transfer') AS n FROM tr_outlet_incoming WHERE status = 'Dikirim' GROUP BY outlet_id, item_id`);
  const [[waiting]] = await mainPool.query(
    `SELECT COUNT(*) AS n FROM tr_purchase_request_item x JOIN tr_purchase_request pr ON pr.pr_id = x.pr_id AND pr.is_deleted = 0
     WHERE x.wh_status = 'Menunggu'`);

  const nameOf = new Map(outlets.map((o) => [Number(o.id), o.name || o.full_name]));
  const moving = new Map(shipments.map((s) => [`${s.outlet_id}:${s.item_id}`, r2(s.qty)]));
  const low = stock
    .filter((s) => nameOf.has(Number(s.outlet_id)) && r2(s.min_stock) > 0 && r2(s.qty_current) < r2(s.min_stock))
    .map((s) => ({
      id: `${s.outlet_id}:${s.item_id}`, outlet_id: Number(s.outlet_id), outlet_name: nameOf.get(Number(s.outlet_id)),
      item_name: s.item_name, unit: s.unit, qty: r2(s.qty_current), min: r2(s.min_stock),
      short: r2(Number(s.min_stock) - Number(s.qty_current)), in_transit: moving.get(`${s.outlet_id}:${s.item_id}`) || 0,
    }))
    // paling kritis dulu: stok terkecil dibanding minimumnya
    .sort((a, b) => a.qty / a.min - b.qty / b.min || b.short - a.short);

  const countOf = new Map(counts.map((c) => [`${c.outlet_id}:${c.source}`, { at: c.at, items: Number(c.items) }]));
  return {
    period: { start: P.startDate, end: P.endDate },
    pending_shipments: shipments.reduce((a, s) => a + Number(s.n), 0),
    waiting_incoming: Number(waiting.n) || 0,
    low,
    outlets: outlets.map((o) => ({
      id: Number(o.id), name: nameOf.get(Number(o.id)),
      low: low.filter((l) => l.outlet_id === Number(o.id)).length,
      so_management: countOf.get(`${o.id}:management`) || null,
      so_outlet: countOf.get(`${o.id}:outlet`) || null,
    })),
  };
});

// ── Warehouse Alora ─────────────────────────────────────────────────────────
// GET /inventory/v2/warehouse/incoming?status=Menunggu|Diterima|Ditolak&search=
export const incoming = handle('incoming', async (req) => {
  const status = ['Menunggu', 'Diterima', 'Ditolak'].includes(req.query.status) ? req.query.status : 'Menunggu';
  const search = text(req.query.search);
  const where = ['x.wh_status = ?', 'pr.is_deleted = 0'];
  const params = [status];
  if (search) { where.push('(x.item_name LIKE ? OR pr.pr_code LIKE ? OR pr.nama_barang LIKE ?)'); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  const [rows] = await mainPool.query(
    `SELECT x.id, x.item_name, x.unit, x.unit_price, x.qty, x.qty_received, x.wh_status, x.received_at, x.reject_reason, x.created_at,
            pr.pr_code, pr.paid_at, pe.full_name AS requester_name, re.full_name AS received_by_name
     FROM tr_purchase_request_item x
     JOIN tr_purchase_request pr ON pr.pr_id = x.pr_id
     LEFT JOIN mst_employee pe ON pe.employee_id = pr.employee_id
     LEFT JOIN mst_employee re ON re.employee_id = x.received_by
     WHERE ${where.join(' AND ')} ORDER BY x.id DESC LIMIT 200`, params);
  let data = rows.map((r) => ({ ...r, date: r.received_at || r.paid_at || r.created_at, qty: r2(r.qty), qty_received: r.qty_received == null ? null : r2(r.qty_received) }));
  if (status === 'Diterima') {
    // barang masuk di luar pengajuan (penerimaan manual)
    const like = search ? [`%${search}%`, `%${search}%`] : [];
    const [manual] = await myWaschenPool.query(
      `SELECT x.id, x.receipt_no, x.source, x.qty, x.created_at, x.employee_id, i.name AS item_name, u.symbol AS unit
       FROM tr_wh_receipt x ${ITEM_JOIN} WHERE x.warehouse_id = ? ${search ? 'AND (i.name LIKE ? OR x.receipt_no LIKE ?)' : ''}
       ORDER BY x.id DESC LIMIT 200`, [await getWarehouseId(), ...like]);
    const who = await names(manual.map((m) => m.employee_id));
    data = data.concat(manual.map((m) => ({
      id: `m${m.id}`, item_name: m.item_name, unit: m.unit, qty: r2(m.qty), qty_received: r2(m.qty), date: m.created_at,
      pr_code: m.receipt_no, requester_name: null, received_by_name: who.get(Number(m.employee_id)) || null, wh_status: 'Diterima',
    }))).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  return { data };
});

// GET /inventory/v2/warehouse/outlets — tujuan distribusi
export const activeOutlets = handle('activeOutlets', async () => {
  const [data] = await myWaschenPool.query('SELECT id, name, full_name FROM mst_outlet WHERE is_active = 1 ORDER BY id');
  return { data };
});

// GET /inventory/v2/warehouse/stock
export const warehouseStock = handle('warehouseStock', async () => {
  const wh = await getWarehouseId();
  const [items] = await myWaschenPool.query(
    `SELECT i.id AS item_id, i.code, i.name, u.symbol AS unit, s.qty_current
     FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id
     LEFT JOIN tr_wh_stock s ON s.item_id = i.id AND s.warehouse_id = ? WHERE i.is_active = 1 ORDER BY i.name`, [wh]);
  const [transit] = await myWaschenPool.query(
    `SELECT item_id, SUM(qty_expected) AS qty FROM tr_outlet_incoming WHERE source = 'transfer' AND warehouse_id = ? AND status = 'Dikirim' GROUP BY item_id`, [wh]);
  const [prices] = await myWaschenPool.query(
    `SELECT item_id, unit_price FROM tr_wh_log WHERE warehouse_id = ? AND movement = 'IN' AND unit_price IS NOT NULL ORDER BY id`, [wh]);
  const moving = new Map(transit.map((t) => [Number(t.item_id), r2(t.qty)]));
  const price = new Map(prices.map((p) => [Number(p.item_id), Number(p.unit_price)])); // yang terakhir menang
  return {
    data: items.map((i) => {
      const qty = r2(i.qty_current);
      const inTransit = moving.get(Number(i.item_id)) || 0;
      return { ...i, qty_current: qty, in_transit: inTransit, available: r2(qty - inTransit), last_price: price.get(Number(i.item_id)) ?? null };
    }),
  };
});

// GET /inventory/v2/warehouse/distributions?search=
export const distributions = handle('distributions', async (req) => {
  const search = text(req.query.search);
  const where = ["x.source = 'transfer'", 'x.warehouse_id = ?'];
  const params = [await getWarehouseId()];
  if (search) { where.push('(t.transfer_no LIKE ? OR i.name LIKE ? OR o.name LIKE ?)'); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  const [rows] = await myWaschenPool.query(
    `SELECT x.id, x.qty_expected, x.qty_received, x.status, x.received_by, x.received_at, t.transfer_no, t.created_at, t.created_by,
            i.name AS item_name, u.symbol AS unit,
            CASE x.dest_unit WHEN 'ikm' THEN 'PT Intersolusi Karya Mandiri' WHEN 'cleanox' THEN 'PT Cleanox Alora Indonesia' ELSE o.name END AS outlet_name
     FROM tr_outlet_incoming x
     JOIN tr_wh_transfer t ON t.id = x.source_id
     ${ITEM_JOIN}
     LEFT JOIN mst_outlet o ON o.id = x.outlet_id
     WHERE ${where.join(' AND ')} ORDER BY (x.status = 'Dikirim') DESC, x.id DESC LIMIT 200`, params);
  const who = await names(rows.flatMap((r) => [r.created_by, r.received_by]));
  return { data: rows.map((r) => ({ ...r, qty_expected: r2(r.qty_expected), qty_received: r.qty_received == null ? null : r2(r.qty_received), created_by_name: who.get(Number(r.created_by)) || null, received_by_name: who.get(Number(r.received_by)) || null })) };
});

// GET /inventory/v2/warehouse/logs
export const warehouseLogs = handle('warehouseLogs', async () => {
  const [rows] = await myWaschenPool.query(
    `SELECT x.id, x.movement, x.qty, x.qty_before, x.qty_after, x.notes, x.employee_id, x.created_at, i.name AS item_name, u.symbol AS unit
     FROM tr_wh_log x ${ITEM_JOIN} WHERE x.warehouse_id = ? ORDER BY x.created_at DESC, x.id DESC LIMIT 200`, [await getWarehouseId()]);
  const who = await names(rows.map((r) => r.employee_id));
  return { data: rows.map((r) => ({ ...r, employee_name: who.get(Number(r.employee_id)) || null })) };
});
