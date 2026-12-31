import { pool as alfiPool, myWaschenPool, mainPool, getUserNames } from '../../db/pool.js';
import { posStockWriteOn, POS_STOCK_HOLD_MSG } from '../../utils/posStockGuard.js';
import { getWarehouseId, applyWhMovement, inTransit, nowWib } from '../../utils/wmsStock.js';
import { loadMe } from '../../utils/pengajuanAccess.js';

// ════════════════════════════════════════════════════════════════════════════
// INVENTORY
// Stok, katalog item, outlet, dan log pergerakan dibaca dari POS my-waschen.
// Menulis ke POS (izin user): Pemakaian Harian (2026-12-08); Stock Opname menyamakan stok dengan Aktual (2026-12-21).
// Gudang Sentral = Warehouse Alora, gudang yang sama dengan SuperApp (2026-12-23): tr_wh_stock/log, tr_wh_transfer,
//   tr_outlet_incoming, tr_stock_count. Kiriman disetujui outlet di POS; stok gudang berkurang saat itu.
// Di DB alfi: tr_inventory_opname (hasil opname), tr_store_request. Tabel tr_central_* tidak dipakai lagi.
// ════════════════════════════════════════════════════════════════════════════

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const n = (v) => Number(v) || 0;
const q3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const todayWib = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

async function employeeMap(ids) {
  const u = [...new Set(ids.map(Number).filter(Boolean))];
  if (!u.length) return {};
  try {
    const [rows] = await mainPool.query(`SELECT employee_id, full_name FROM mst_employee WHERE employee_id IN (${u.map(() => '?').join(',')})`, u);
    return Object.fromEntries(rows.map((r) => [r.employee_id, r.full_name]));
  } catch {
    return {};
  }
}

// GET /inventory/outlets
export async function listOutlets(_req, res) {
  try {
    const [rows] = await myWaschenPool.query('SELECT id, outlet_code, name, full_name FROM mst_outlet ORDER BY id');
    res.json({ data: rows });
  } catch (e) {
    console.error('[inventory.listOutlets]', e);
    res.status(500).json({ message: 'Gagal memuat outlet' });
  }
}

// GET /inventory/items?search= — katalog item POS (untuk Store Request)
export async function listItems(req, res) {
  try {
    const search = clean(req.query.search, 60);
    const where = ['i.is_active = 1'];
    const params = [];
    if (search) { where.push('(i.code LIKE ? OR i.name LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
    const [rows] = await myWaschenPool.query(
      `SELECT i.id, i.code, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE ${where.join(' AND ')} ORDER BY i.name LIMIT 100`, params);
    res.json({ data: rows });
  } catch (e) {
    console.error('[inventory.listItems]', e);
    res.status(500).json({ message: 'Gagal memuat item' });
  }
}

// GET /inventory/dashboard — ringkasan stok lintas outlet (mengikuti Dashboard Inventory SuperApp)
export async function dashboard(req, res) {
  try {
    const search = clean(req.query.search, 60);
    const lowOnly = String(req.query.lowOnly || '') === '1';
    const q = (sql, p = []) => myWaschenPool.query(sql, p).then(([r]) => r);

    const [ov] = await q(`
      SELECT
        (SELECT COUNT(*) FROM mst_outlet) AS outlet_count,
        (SELECT COUNT(*) FROM mst_inventory_item WHERE is_active = 1) AS catalog_items,
        (SELECT COUNT(*) FROM tr_inventory_stock WHERE is_active = 1) AS stock_rows,
        (SELECT COUNT(*) FROM tr_inventory_stock s WHERE s.is_active = 1 AND s.min_stock > 0 AND s.qty_current <= s.min_stock) AS low_stock_count,
        (SELECT COUNT(*) FROM tr_inventory_stock s WHERE s.is_active = 1 AND s.qty_current <= 0) AS zero_stock_count,
        (SELECT COUNT(*) FROM tr_inventory_log WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)) AS movements_7d`);

    const outlets = await q(`
      SELECT o.id AS outlet_id, o.outlet_code, o.name, o.full_name,
             COUNT(s.id) AS total_items,
             COALESCE(SUM(CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END), 0) AS low_stock_count,
             COALESCE(SUM(CASE WHEN s.qty_current <= 0 THEN 1 ELSE 0 END), 0) AS zero_stock_count,
             COALESCE(SUM(s.qty_current), 0) AS total_qty,
             MAX(l.last_at) AS last_movement_at
      FROM mst_outlet o
      LEFT JOIN tr_inventory_stock s ON s.outlet_id = o.id AND s.is_active = 1
      LEFT JOIN (SELECT outlet_id, MAX(created_at) AS last_at FROM tr_inventory_log GROUP BY outlet_id) l ON l.outlet_id = o.id
      GROUP BY o.id, o.outlet_code, o.name, o.full_name ORDER BY o.id`);

    const lowWhere = ['s.is_active = 1', 's.min_stock > 0', 's.qty_current <= s.min_stock'];
    const lowParams = [];
    if (search) {
      lowWhere.push('(i.code LIKE ? OR i.name LIKE ? OR o.name LIKE ? OR o.outlet_code LIKE ?)');
      const like = `%${search}%`;
      lowParams.push(like, like, like, like);
    }
    const lowStock = await q(
      `SELECT s.id AS stock_id, s.outlet_id, o.outlet_code, o.name AS outlet_name, s.item_id, i.code AS item_code, i.name AS item_name,
              u.symbol AS unit, s.qty_current, s.min_stock, s.par_stock, (s.min_stock - s.qty_current) AS shortage
       FROM tr_inventory_stock s JOIN mst_inventory_item i ON i.id = s.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id JOIN mst_outlet o ON o.id = s.outlet_id
       WHERE ${lowWhere.join(' AND ')} ORDER BY (s.min_stock - s.qty_current) DESC, o.outlet_code, i.name LIMIT 500`, lowParams);

    const outletCols = await q('SELECT id, outlet_code, name FROM mst_outlet ORDER BY id');

    const itemWhere = ['i.is_active = 1'];
    const itemParams = [];
    if (search) { itemWhere.push('(i.code LIKE ? OR i.name LIKE ? OR u.symbol LIKE ?)'); const like = `%${search}%`; itemParams.push(like, like, like); }
    let itemOrder = 'i.name ASC';
    const lowExists = `EXISTS (SELECT 1 FROM tr_inventory_stock sx WHERE sx.item_id = i.id AND sx.is_active = 1 AND sx.min_stock > 0 AND sx.qty_current <= sx.min_stock)`;
    if (lowOnly) { itemWhere.push(lowExists); itemOrder = 'i.name ASC'; }
    const items = await q(
      `SELECT i.id, i.code, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE ${itemWhere.join(' AND ')} ORDER BY ${itemOrder} LIMIT 120`, itemParams);

    const byItem = {};
    if (items.length) {
      const ids = items.map((i) => i.id);
      const cells = await q(
        `SELECT s.item_id, s.outlet_id, s.qty_current, s.min_stock, s.par_stock,
                CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END AS is_low
         FROM tr_inventory_stock s WHERE s.is_active = 1 AND s.item_id IN (${ids.map(() => '?').join(',')})`, ids);
      for (const c of cells) {
        (byItem[c.item_id] ||= {})[c.outlet_id] = { qty: n(c.qty_current), min: n(c.min_stock), par: n(c.par_stock), is_low: Number(c.is_low) === 1 };
      }
    }

    const recent = await q(
      `SELECT l.id, l.outlet_id, o.outlet_code, o.name AS outlet_name, l.item_id, i.name AS item_name, u.symbol AS unit,
              l.movement_type, l.qty, l.qty_before, l.qty_after, l.employee_id, l.notes, l.created_at
       FROM tr_inventory_log l LEFT JOIN mst_outlet o ON o.id = l.outlet_id LEFT JOIN mst_inventory_item i ON i.id = l.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
       ORDER BY l.id DESC LIMIT 25`);
    const emp = await employeeMap(recent.map((r) => r.employee_id));

    // Rincian untuk kartu ringkasan yang bisa diklik (seperti SuperApp)
    const catalog = await q(
      `SELECT i.id, i.code, i.name, u.symbol AS unit, COUNT(s.id) AS stock_rows
       FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id LEFT JOIN tr_inventory_stock s ON s.item_id = i.id AND s.is_active = 1
       WHERE i.is_active = 1 GROUP BY i.id, i.code, i.name, u.symbol ORDER BY i.name ASC LIMIT 2000`);
    const stockRows = await q(
      `SELECT s.id AS stock_id, s.outlet_id, s.item_id, o.outlet_code, o.name AS outlet_name, i.code AS item_code, i.name AS item_name, u.symbol AS unit, s.qty_current, s.min_stock
       FROM tr_inventory_stock s JOIN mst_inventory_item i ON i.id = s.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id JOIN mst_outlet o ON o.id = s.outlet_id
       WHERE s.is_active = 1 ORDER BY o.outlet_code, i.name LIMIT 5000`);
    const moves = await q(
      `SELECT l.id, l.outlet_id, o.outlet_code, i.code AS item_code, i.name AS item_name, u.symbol AS unit, l.movement_type, l.qty, l.qty_before, l.qty_after, l.employee_id, l.created_at
       FROM tr_inventory_log l LEFT JOIN mst_outlet o ON o.id = l.outlet_id LEFT JOIN mst_inventory_item i ON i.id = l.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE l.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) ORDER BY l.id DESC LIMIT 1000`);
    const moveEmp = await employeeMap(moves.map((r) => r.employee_id));
    const num = (r) => ({ ...r, qty_current: n(r.qty_current), min_stock: n(r.min_stock) });

    res.json({
      catalog: catalog.map((r) => ({ ...r, stock_rows: n(r.stock_rows) })),
      stockRows: stockRows.map(num),
      zeroStock: stockRows.map(num).filter((r) => r.qty_current <= 0),
      movements7d: moves.map((r) => ({ ...r, qty: n(r.qty), qty_before: n(r.qty_before), qty_after: n(r.qty_after), employee_name: moveEmp[r.employee_id] || null })),
      overview: {
        outletCount: n(ov.outlet_count), catalogItems: n(ov.catalog_items), stockRows: n(ov.stock_rows),
        lowStockCount: n(ov.low_stock_count), zeroStockCount: n(ov.zero_stock_count), movements7d: n(ov.movements_7d),
      },
      outlets: outlets.map((o) => ({ ...o, total_items: n(o.total_items), low_stock_count: n(o.low_stock_count), zero_stock_count: n(o.zero_stock_count), total_qty: n(o.total_qty) })),
      lowStock,
      matrix: { outlets: outletCols, items: items.map((it) => ({ ...it, byOutlet: byItem[it.id] || {} })) },
      recentLogs: recent.map((r) => ({ ...r, employee_name: emp[r.employee_id] || null })),
    });
  } catch (e) {
    console.error('[inventory.dashboard]', e);
    res.status(500).json({ message: 'Gagal memuat dashboard inventory' });
  }
}

// ── Manajemen Inventory (tahap6) ─────────────────────────────────────────────
// Kolom: Item, Satuan, Stok awal, In, Out, Stok akhir, Min, Harga, Status. Periode = sejak Stok Awal periode (period_start).
// Model stok POS/SuperApp: Sisa = qty_opening − Σ pemakaian harian sejak period_start. Barang masuk/keluar manual
// (Restock SuperApp, Faktur, Kiriman Gudang Sentral, Stock Opname) menggeser qty_opening dan tercatat In/Out di tr_inventory_log.
//   In        = Σ log In sejak period_start (tanpa "Dikembalikan" POS: reference_type 'opname', itu koreksi pemakaian)
//   Out       = Σ pemakaian harian (tr_stock_opname) + Σ log Out manual sejak period_start
//   Stok awal = qty_opening − In + Out manual        → Stok awal + In − Out = Stok akhir (qty_current)
// Harga = harga satuan faktur pembelian terakhir untuk item itu (alfi).
export const CENTRAL = 'central';
const isCentral = (v) => String(v || '') === CENTRAL;

async function lastPrices({ itemIds = [], names = [] }) {
  const byId = {}; const byName = {};
  const ids = [...new Set(itemIds.map(Number).filter(Boolean))];
  if (ids.length) {
    const [r] = await alfiPool.query(
      `SELECT vi.item_id, vi.price FROM tr_purchase_voucher_item vi JOIN tr_purchase_voucher v ON v.id = vi.voucher_id
       WHERE vi.item_id IN (?) ORDER BY v.pay_date DESC, vi.id DESC`, [ids]);
    r.forEach((x) => { if (byId[x.item_id] === undefined) byId[x.item_id] = n(x.price); });
  }
  const nm = [...new Set(names.map((s) => String(s || '').toLowerCase()).filter(Boolean))];
  if (nm.length) {
    const [r] = await alfiPool.query(
      `SELECT LOWER(vi.item_name) AS k, vi.price FROM tr_purchase_voucher_item vi JOIN tr_purchase_voucher v ON v.id = vi.voucher_id
       WHERE vi.item_id IS NULL AND LOWER(vi.item_name) IN (?) ORDER BY v.pay_date DESC, vi.id DESC`, [nm]);
    r.forEach((x) => { if (byName[x.k] === undefined) byName[x.k] = n(x.price); });
  }
  return { byId, byName };
}

async function listCentralStock(req, res) {
  const search = clean(req.query.search, 60);
  const warehouseId = await getWarehouseId();
  const params = [warehouseId, warehouseId]; // [log, stok]
  let where = 'ws.warehouse_id = ?';
  if (search) { where += ' AND (i.code LIKE ? OR i.name LIKE ? OR u.symbol LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  const [rows] = await myWaschenPool.query(
    `SELECT ws.item_id, ws.qty_current, i.name AS item_name, u.symbol AS unit, COALESCE(lg.qin, 0) AS qin, COALESCE(lg.qout, 0) AS qout
     FROM tr_wh_stock ws
     JOIN mst_inventory_item i ON i.id = ws.item_id
     LEFT JOIN mst_unit u ON u.id = i.unit_id
     LEFT JOIN (
       SELECT item_id,
              SUM(CASE WHEN movement = 'IN' THEN qty WHEN movement = 'SO' AND qty_after > qty_before THEN qty ELSE 0 END) AS qin,
              SUM(CASE WHEN movement = 'OUT' THEN qty WHEN movement = 'SO' AND qty_after < qty_before THEN qty ELSE 0 END) AS qout
       FROM tr_wh_log WHERE warehouse_id = ? GROUP BY item_id
     ) lg ON lg.item_id = ws.item_id
     WHERE ${where} ORDER BY i.name`, params);
  const transit = await inTransit(myWaschenPool, warehouseId);
  const pr = await lastPrices({ itemIds: rows.map((r) => r.item_id) });
  const data = rows.map((r) => {
    const end = q3(r.qty_current);
    return {
      id: r.item_id, central_id: r.item_id, item_id: r.item_id, item_name: r.item_name, item_unit: r.unit || '', owner_role: '',
      qty_start: q3(end - n(r.qin) + n(r.qout)), qty_in: q3(r.qin), qty_out: q3(r.qout), qty_end: end,
      in_transit: transit.get(Number(r.item_id)) || 0, min_stock: null, price: pr.byId[r.item_id] ?? null, period_start: null, is_low: false,
    };
  });
  res.json({ central: true, data, summary: { totalItems: data.length, lowStockCount: 0, totalQty: q3(data.reduce((a, r) => a + r.qty_end, 0)) } });
}

// GET /inventory/stock?outlet_id=<id|central>&search=&low_only=1&owner=
export async function listStock(req, res) {
  try {
    if (isCentral(req.query.outlet_id)) return await listCentralStock(req, res);
    const outletId = n(req.query.outlet_id);
    if (!outletId) return res.status(400).json({ message: 'Pilih gudang' });
    const search = clean(req.query.search, 60);
    const owner = clean(req.query.owner, 40);
    const lowOnly = String(req.query.low_only || '') === '1';
    const where = ['s.outlet_id = ?', 's.is_active = 1'];
    const params = [outletId, outletId, outletId];
    if (search) { where.push('(i.code LIKE ? OR i.name LIKE ? OR u.symbol LIKE ? OR u.name LIKE ?)'); const l = `%${search}%`; params.push(l, l, l, l); }
    if (owner) { where.push("FIND_IN_SET(?, REPLACE(COALESCE(i.owner_role, ''), ', ', ',')) > 0"); params.push(owner); }
    if (lowOnly) where.push('s.min_stock > 0 AND s.qty_current <= s.min_stock');
    const [rows] = await myWaschenPool.query(
      `SELECT s.id, s.item_id, s.qty_opening, s.qty_current, s.min_stock, s.period_start,
              i.code AS item_code, i.name AS item_name, u.symbol AS item_unit, i.owner_role,
              COALESCE(us.used, 0) AS used, COALESCE(lg.qin, 0) AS qin, COALESCE(lg.qout, 0) AS qout,
              CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END AS is_low
       FROM tr_inventory_stock s
       JOIN mst_inventory_item i ON i.id = s.item_id
       LEFT JOIN mst_unit u ON u.id = i.unit_id
       LEFT JOIN (
         SELECT o.item_id, SUM(o.qty_used) AS used FROM tr_stock_opname o
         JOIN tr_inventory_stock s2 ON s2.outlet_id = o.outlet_id AND s2.item_id = o.item_id
         WHERE o.outlet_id = ? AND (s2.period_start IS NULL OR o.usage_date >= s2.period_start) GROUP BY o.item_id
       ) us ON us.item_id = s.item_id
       LEFT JOIN (
         SELECT l.item_id, SUM(CASE WHEN l.movement_type = 'In' THEN l.qty ELSE 0 END) AS qin, SUM(CASE WHEN l.movement_type = 'Out' THEN l.qty ELSE 0 END) AS qout
         FROM tr_inventory_log l
         JOIN tr_inventory_stock s3 ON s3.outlet_id = l.outlet_id AND s3.item_id = l.item_id
         WHERE l.outlet_id = ? AND l.movement_type IN ('In', 'Out') AND COALESCE(l.reference_type, '') <> 'opname'
           AND (s3.period_start IS NULL OR l.created_at >= s3.period_start) GROUP BY l.item_id
       ) lg ON lg.item_id = s.item_id
       WHERE ${where.join(' AND ')}
       ORDER BY i.name ASC`, params);
    const [[sm]] = await myWaschenPool.query(
      `SELECT COUNT(*) AS total_items, COALESCE(SUM(CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END), 0) AS low_stock_count, COALESCE(SUM(s.qty_current), 0) AS total_qty
       FROM tr_inventory_stock s WHERE s.outlet_id = ? AND s.is_active = 1`, [outletId]);
    const pr = await lastPrices({ itemIds: rows.map((r) => r.item_id) });
    res.json({
      data: rows.map((r) => ({
        id: r.id, item_id: r.item_id, item_code: r.item_code, item_name: r.item_name, item_unit: r.item_unit, owner_role: r.owner_role || '',
        period_start: r.period_start ? String(r.period_start).slice(0, 10) : null,
        qty_start: q3(n(r.qty_opening) - n(r.qin) + n(r.qout)), qty_in: q3(r.qin), qty_out: q3(n(r.used) + n(r.qout)), qty_end: q3(r.qty_current),
        min_stock: n(r.min_stock), price: pr.byId[r.item_id] ?? null, is_low: Number(r.is_low) === 1,
      })),
      summary: { totalItems: n(sm.total_items), lowStockCount: n(sm.low_stock_count), totalQty: q3(sm.total_qty) },
    });
  } catch (e) {
    if (e.http) return res.status(e.http).json({ message: e.message });
    console.error('[inventory.listStock]', e);
    res.status(500).json({ message: 'Gagal memuat stok inventory' });
  }
}

// GET /inventory/stock/:itemId/logs?outlet_id= — riwayat pergerakan stok satu item di satu outlet
export async function stockLogs(req, res) {
  try {
    const outletId = n(req.query.outlet_id);
    const itemId = n(req.params.itemId);
    if (!outletId || !itemId) return res.status(400).json({ message: 'Outlet / item tidak valid' });
    const [logs] = await myWaschenPool.query(
      `SELECT l.id, l.movement_type, l.qty, l.qty_before, l.qty_after, l.employee_id, l.notes, l.created_at
       FROM tr_inventory_log l WHERE l.outlet_id = ? AND l.item_id = ? ORDER BY l.id DESC LIMIT 100`, [outletId, itemId]);
    const emp = await employeeMap(logs.map((l) => l.employee_id));
    res.json({ data: logs.map((l) => ({ ...l, qty: n(l.qty), qty_before: n(l.qty_before), qty_after: n(l.qty_after), employee_name: emp[l.employee_id] || null })) });
  } catch (e) {
    console.error('[inventory.stockLogs]', e);
    res.status(500).json({ message: 'Gagal memuat riwayat stok' });
  }
}

// GET /inventory/daily?outlet_id=&date= — pemakaian harian yang sudah diinput pada tanggal itu (dibaca dari POS)
export async function listDailyUsage(req, res) {
  try {
    const outletId = n(req.query.outlet_id);
    const date = isDate(req.query.date) ? req.query.date : todayWib();
    if (!outletId) return res.status(400).json({ message: 'Pilih outlet' });
    const [rows] = await myWaschenPool.query(
      `SELECT s.item_id, i.name AS item_name, u.symbol AS unit, COALESCE(o.qty_used, 0) AS qty_used, o.notes
       FROM tr_inventory_stock s
       JOIN mst_inventory_item i ON i.id = s.item_id
       LEFT JOIN mst_unit u ON u.id = i.unit_id
       LEFT JOIN tr_stock_opname o ON o.outlet_id = s.outlet_id AND o.item_id = s.item_id AND o.usage_date = ?
       WHERE s.outlet_id = ? AND s.is_active = 1 ORDER BY i.name ASC`, [date, outletId]);
    res.json({ data: rows.map((r) => ({ item_id: r.item_id, item_name: r.item_name, unit: r.unit, qty_used: n(r.qty_used), notes: r.notes || '', filled: n(r.qty_used) > 0 })), date });
  } catch (e) {
    console.error('[inventory.listDailyUsage]', e);
    res.status(500).json({ message: 'Gagal memuat pemakaian harian' });
  }
}

// POST /inventory/daily { outlet_id, date, lines:[{item_id, qty_used, notes}] }
// MENULIS ke POS (izin user 2026-12-08), persis seperti SuperApp postDailyOpname:
//   tr_stock_opname (pemakaian per hari), tr_inventory_stock.qty_current, tr_inventory_log (movement 'Usage').
export async function saveDailyUsage(req, res) {
  if (!posStockWriteOn()) return res.status(409).json({ message: POS_STOCK_HOLD_MSG });
  const employeeId = n(req.user?.id);
  const outletId = n(req.body?.outlet_id);
  const date = isDate(req.body?.date) ? req.body.date : todayWib();
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  if (!outletId) return res.status(400).json({ message: 'Pilih outlet' });
  if (!employeeId) return res.status(400).json({ message: 'Petugas tidak dikenali, silakan masuk ulang' });
  if (!lines.length) return res.status(400).json({ message: 'Isi minimal 1 item dengan qty pemakaian' });
  const conn = await myWaschenPool.getConnection();
  try {
    await conn.beginTransaction();
    let saved = 0;
    for (const line of lines) {
      const itemId = n(line.item_id);
      const used = Number(line.qty_used);
      const notes = clean(line.notes, 255) || null;
      if (!itemId || !Number.isFinite(used) || used < 0) continue;
      const [st] = await conn.query('SELECT id, qty_current FROM tr_inventory_stock WHERE outlet_id = ? AND item_id = ? AND is_active = 1 LIMIT 1 FOR UPDATE', [outletId, itemId]);
      if (!st.length) continue;
      const stockId = st[0].id;
      const before = Number(st[0].qty_current) || 0;
      const [prev] = await conn.query('SELECT qty_used FROM tr_stock_opname WHERE outlet_id = ? AND item_id = ? AND usage_date = ? LIMIT 1', [outletId, itemId, date]);
      const prevUsed = Number(prev[0]?.qty_used) || 0;
      if (used === 0) {
        await conn.query('DELETE FROM tr_stock_opname WHERE outlet_id = ? AND item_id = ? AND usage_date = ?', [outletId, itemId, date]);
      } else {
        await conn.query(
          `INSERT INTO tr_stock_opname (outlet_id, item_id, stock_id, usage_date, qty_used, employee_id, notes) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE qty_used = VALUES(qty_used), employee_id = VALUES(employee_id), notes = VALUES(notes), stock_id = VALUES(stock_id), updated_at = NOW()`,
          [outletId, itemId, stockId, date, used, employeeId, notes]);
      }
      const after = q3(before - (used - prevUsed));
      await conn.query('UPDATE tr_inventory_stock SET qty_current = ?, updated_at = NOW() WHERE id = ?', [after, stockId]);
      if (used !== prevUsed) {
        await conn.query(
          `INSERT INTO tr_inventory_log (outlet_id, item_id, stock_id, movement_type, qty, qty_before, qty_after, employee_id, reference_type, notes)
           VALUES (?, ?, ?, 'Usage', ?, ?, ?, ?, 'opname_daily', ?)`,
          [outletId, itemId, stockId, q3(Math.abs(used - prevUsed)), before, after, employeeId, notes || `Pemakaian harian ${date}`]);
      }
      saved += 1;
    }
    await conn.commit();
    res.json({ message: `Pemakaian harian tersimpan (${saved} item)`, saved });
  } catch (e) {
    await conn.rollback().catch(() => {});
    console.error('[inventory.saveDailyUsage]', e);
    res.status(500).json({ message: 'Gagal menyimpan pemakaian harian' });
  } finally {
    conn.release();
  }
}

// ── Stock Opname (tahap6) ────────────────────────────────────────────────────
// Gudang = cabang POS atau Gudang Sentral (alfi). Silvi mengisi Aktual lalu Simpan.
// Hasil disimpan di alfi tr_inventory_opname (Gudang Sentral: outlet_id 0, item_id = item inventory) DAN stok
// disamakan dengan Aktual (izin user 2026-12-21):
//   • cabang: seperti "Set sisa" SuperApp → qty_opening = Aktual + Σ pemakaian sejak period_start, qty_current = Aktual,
//     log In/Out (reference_type 'alfi_opname') di POS;
//   • Gudang Sentral (Warehouse Alora): seperti SO Gudang SuperApp → tr_wh_stock/log + tr_stock_count; Aktual = barang yang ada di gudang
//     (kiriman yang belum disetujui outlet sudah keluar fisik dan tidak ikut dihitung).
// Selisih (Aktual ≠ stok sistem) wajib diberi keterangan.

// GET /inventory/opname?outlet_id=<id|central>&date=&search=
export async function listOpname(req, res) {
  try {
    const central = isCentral(req.query.outlet_id);
    const outletId = central ? 0 : n(req.query.outlet_id);
    const date = isDate(req.query.date) ? req.query.date : todayWib();
    if (!central && !outletId) return res.status(400).json({ message: 'Pilih gudang' });
    const search = clean(req.query.search, 60);
    let rows;
    if (central) {
      // SO Gudang (sama dengan SuperApp): pembanding = stok − dalam pengiriman (barangnya sudah keluar fisik)
      const warehouseId = await getWarehouseId();
      const params = [warehouseId];
      let where = 'ws.warehouse_id = ?';
      if (search) { where += ' AND i.name LIKE ?'; params.push(`%${search}%`); }
      const [wh] = await myWaschenPool.query(
        `SELECT ws.item_id, i.name AS item_name, u.symbol AS unit, ws.qty_current
         FROM tr_wh_stock ws JOIN mst_inventory_item i ON i.id = ws.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
         WHERE ${where} ORDER BY i.name`, params);
      const transit = await inTransit(myWaschenPool, warehouseId);
      rows = wh.map((r) => ({ ...r, qty_current: n(r.qty_current) - (transit.get(Number(r.item_id)) || 0) }));
    } else {
      const where = ['s.outlet_id = ?', 's.is_active = 1'];
      const params = [outletId];
      if (search) { where.push('(i.code LIKE ? OR i.name LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
      [rows] = await myWaschenPool.query(
        `SELECT s.item_id, i.name AS item_name, u.symbol AS unit, s.qty_current
         FROM tr_inventory_stock s JOIN mst_inventory_item i ON i.id = s.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
         WHERE ${where.join(' AND ')} ORDER BY i.name`, params);
    }
    const [saved] = await alfiPool.query('SELECT item_id, qty_system, qty_actual, qty_diff, note, updated_at FROM tr_inventory_opname WHERE outlet_id = ? AND opname_date = ?', [outletId, date]);
    const sv = Object.fromEntries(saved.map((s) => [s.item_id, s]));
    res.json({
      date, central,
      data: rows.map((r) => {
        const s = sv[r.item_id];
        return {
          item_id: r.item_id, item_name: r.item_name, unit: r.unit || '', qty_system: q3(r.qty_current),
          saved: s ? { qty_actual: n(s.qty_actual), qty_diff: n(s.qty_diff), qty_system: n(s.qty_system), note: s.note || '', updated_at: s.updated_at } : null,
        };
      }),
    });
  } catch (e) {
    if (e.http) return res.status(e.http).json({ message: e.message });
    console.error('[inventory.listOpname]', e);
    res.status(500).json({ message: 'Gagal memuat stock opname' });
  }
}

// POST /inventory/opname { outlet_id:<id|central>, lines:[{item_id, qty_actual, note}] } — tanggal opname = hari ini (WIB)
export async function saveOpname(req, res) {
  const central = isCentral(req.body?.outlet_id);
  const outletId = central ? 0 : n(req.body?.outlet_id);
  const date = todayWib();
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  const uid = req.user?.id ?? null;
  if (!central && !outletId) return res.status(400).json({ message: 'Pilih gudang' });
  if (!posStockWriteOn()) return res.status(409).json({ message: POS_STOCK_HOLD_MSG });
  if (!lines.length) return res.status(400).json({ message: 'Isi Aktual minimal 1 item' });
  for (const l of lines) {
    if (l.qty_actual === '' || l.qty_actual === null || l.qty_actual === undefined || !(Number(l.qty_actual) >= 0)) return res.status(400).json({ message: 'Aktual harus angka 0 atau lebih' });
  }
  const aconn = await alfiPool.getConnection();
  const pconn = await myWaschenPool.getConnection();
  try {
    const warehouseId = central ? await getWarehouseId() : null;
    const employeeId = central ? (await loadMe(req))?.employee_id || null : null;
    await aconn.beginTransaction();
    await pconn.beginTransaction();
    let saved = 0;
    for (const l of lines) {
      const key = n(l.item_id);
      const actual = q3(l.qty_actual);
      const note = clean(l.note, 500);
      let name; let unit; let system;
      if (central) {
        const [[ws]] = await pconn.query(
          `SELECT ws.qty_current, i.name AS item_name, u.symbol AS unit FROM tr_wh_stock ws
           JOIN mst_inventory_item i ON i.id = ws.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
           WHERE ws.warehouse_id = ? AND ws.item_id = ? FOR UPDATE`, [warehouseId, key]);
        if (!ws) throw Object.assign(new Error('Item Gudang Sentral tidak ditemukan'), { http: 400 });
        const moving = (await inTransit(pconn, warehouseId)).get(key) || 0;
        name = ws.item_name; unit = ws.unit; system = q3(n(ws.qty_current) - moving);
        const diff = q3(actual - system);
        if (diff !== 0 && !note) throw Object.assign(new Error(`Keterangan selisih ${name} wajib diisi`), { http: 400 });
        if (diff !== 0) {
          const moved = await applyWhMovement(pconn, {
            warehouseId, itemId: key, movement: 'SO', qty: q3(actual + moving),
            referenceType: 'stock_count', employeeId, notes: `SO Gudang — ${note}`,
          });
          const [ins] = await pconn.query(
            `INSERT INTO tr_stock_count (location_type, location_id, item_id, qty_counted, qty_system_before, source, employee_id, counted_at, notes)
             VALUES ('warehouse', ?, ?, ?, ?, 'management', ?, ?, ?)`,
            [warehouseId, key, actual, system, employeeId, nowWib(), note]);
          await pconn.query('UPDATE tr_wh_log SET reference_id = ? WHERE id = ?', [ins.insertId, moved.logId]);
        }
      } else {
        const [[s]] = await pconn.query(
          `SELECT s.id, s.qty_opening, s.qty_current, s.period_start, i.name AS item_name, u.symbol AS unit
           FROM tr_inventory_stock s JOIN mst_inventory_item i ON i.id = s.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
           WHERE s.outlet_id = ? AND s.item_id = ? AND s.is_active = 1 LIMIT 1 FOR UPDATE`, [outletId, key]);
        if (!s) throw Object.assign(new Error('Item tidak ditemukan di gudang ini'), { http: 400 });
        name = s.item_name; unit = s.unit; system = q3(s.qty_current);
        const diff = q3(actual - system);
        if (diff !== 0 && !note) throw Object.assign(new Error(`Keterangan selisih ${name} wajib diisi`), { http: 400 });
        if (diff !== 0) {
          const [[u]] = await pconn.query(
            `SELECT COALESCE(SUM(qty_used), 0) AS used FROM tr_stock_opname WHERE outlet_id = ? AND item_id = ? AND (? IS NULL OR usage_date >= ?)`,
            [outletId, key, s.period_start, s.period_start]);
          const opening = n(s.qty_opening);
          const newOpening = q3(actual + n(u.used));
          await pconn.query('UPDATE tr_inventory_stock SET qty_opening = ?, qty_current = ?, updated_at = NOW() WHERE id = ?', [newOpening, actual, s.id]);
          await pconn.query(
            `INSERT INTO tr_inventory_log (outlet_id, item_id, stock_id, movement_type, qty, qty_before, qty_after, employee_id, reference_type, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'alfi_opname', ?)`,
            [outletId, key, s.id, newOpening >= opening ? 'In' : 'Out', q3(Math.abs(newOpening - opening)), system, actual, uid, `Stock opname alfi ${date}: ${note}`.slice(0, 250)]);
        }
      }
      await aconn.query(
        `INSERT INTO tr_inventory_opname (outlet_id, item_id, item_name, unit, opname_date, qty_system, qty_actual, qty_diff, note, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE item_name = VALUES(item_name), unit = VALUES(unit), qty_system = VALUES(qty_system), qty_actual = VALUES(qty_actual),
           qty_diff = VALUES(qty_diff), note = VALUES(note), created_by = VALUES(created_by)`,
        [outletId, key, name, unit || null, date, system, actual, q3(actual - system), note || null, uid]);
      saved += 1;
    }
    await pconn.commit();
    await aconn.commit();
    res.json({ message: `Stock opname tersimpan (${saved} item), stok disamakan dengan Aktual`, saved });
  } catch (e) {
    await pconn.rollback().catch(() => {});
    await aconn.rollback().catch(() => {});
    if (e.http) return res.status(e.http).json({ message: e.message });
    console.error('[inventory.saveOpname]', e);
    res.status(500).json({ message: 'Gagal menyimpan stock opname' });
  } finally {
    aconn.release();
    pconn.release();
  }
}

// ── Gudang Sentral: riwayat & Kirim ke Cabang ─────────────────────────────────
// Alur sama dengan SuperApp: Kirim membuat kiriman 'Dikirim' (stok gudang belum berkurang), outlet menyetujui atau
// menolak di POS. Kiriman dari SuperApp ikut tampil di sini karena tabelnya sama.

// GET /inventory/central/:id/logs  (:id = item_id)
export async function centralLogs(req, res) {
  try {
    const warehouseId = await getWarehouseId();
    const [rows] = await myWaschenPool.query(
      `SELECT id, movement, qty, qty_before, qty_after, reference_type, notes, employee_id, created_at
       FROM tr_wh_log WHERE warehouse_id = ? AND item_id = ? ORDER BY id DESC LIMIT 100`, [warehouseId, n(req.params.id)]);
    const emp = await employeeMap(rows.map((r) => r.employee_id));
    const type = (r) => (r.movement === 'IN' ? 'In' : r.movement === 'OUT' ? 'Out' : r.movement === 'SELISIH_KIRIM' ? 'Selisih kirim' : n(r.qty_after) >= n(r.qty_before) ? 'In' : 'Out');
    res.json({ data: rows.map((r) => ({ ...r, movement_type: type(r), qty: n(r.qty), qty_before: n(r.qty_before), qty_after: n(r.qty_after), employee_name: emp[r.employee_id] || null })) });
  } catch (e) {
    if (e.http) return res.status(e.http).json({ message: e.message });
    console.error('[inventory.centralLogs]', e);
    res.status(500).json({ message: 'Gagal memuat riwayat Gudang Sentral' });
  }
}

// POST /inventory/central/transfers { to_outlet_id, via, notes, lines:[{central_id (= item_id), qty}] }
export async function createTransfer(req, res) {
  if (!posStockWriteOn()) return res.status(409).json({ message: POS_STOCK_HOLD_MSG });
  const toOutlet = n(req.body?.to_outlet_id);
  const via = clean(req.body?.via, 120);
  const notes = clean(req.body?.notes, 255);
  const raw = Array.isArray(req.body?.lines) ? req.body.lines : [];
  const lines = raw.map((l) => ({ id: n(l.central_id), qty: Math.round((Number(l.qty) || 0) * 100) / 100 })).filter((l) => l.id);
  if (!toOutlet) return res.status(400).json({ message: 'Pilih gudang tujuan' });
  if (!via) return res.status(400).json({ message: 'Isi "Kirim via"' });
  if (!lines.length) return res.status(400).json({ message: 'Isi minimal 1 item' });
  if (lines.some((l) => !(l.qty > 0))) return res.status(400).json({ message: 'Qty kirim harus lebih dari 0' });
  if (new Set(lines.map((l) => l.id)).size !== lines.length) return res.status(400).json({ message: 'Item yang sama dipilih lebih dari sekali' });
  let conn;
  try {
    const warehouseId = await getWarehouseId();
    const employeeId = (await loadMe(req))?.employee_id || null;
    const [[outlet]] = await myWaschenPool.query('SELECT id, name FROM mst_outlet WHERE id = ?', [toOutlet]);
    if (!outlet) return res.status(400).json({ message: 'Gudang tujuan tidak ditemukan' });
    conn = await myWaschenPool.getConnection();
    await conn.beginTransaction();
    const ids = lines.map((l) => l.id);
    // Kunci stok gudang supaya dua pengiriman bersamaan tidak melebihi stok
    const [stocks] = await conn.query(
      `SELECT ws.item_id, ws.qty_current, i.name FROM tr_wh_stock ws JOIN mst_inventory_item i ON i.id = ws.item_id
       WHERE ws.warehouse_id = ? AND ws.item_id IN (?) FOR UPDATE`, [warehouseId, ids]);
    const stock = new Map(stocks.map((s) => [Number(s.item_id), s]));
    const transit = await inTransit(conn, warehouseId);
    for (const l of lines) {
      const s = stock.get(l.id);
      if (!s) throw Object.assign(new Error('Item Gudang Sentral tidak ditemukan'), { http: 400 });
      const available = q3(n(s.qty_current) - (transit.get(l.id) || 0));
      if (l.qty > available) throw Object.assign(new Error(`Stok ${s.name} yang bisa dikirim hanya ${available}`), { http: 409 });
    }
    // Harga = harga masuk terakhir per item (untuk nilai barang di outlet)
    const [prices] = await conn.query(
      `SELECT item_id, unit_price FROM tr_wh_log WHERE warehouse_id = ? AND movement = 'IN' AND unit_price IS NOT NULL AND item_id IN (?) ORDER BY id DESC`, [warehouseId, ids]);
    const price = new Map();
    prices.forEach((x) => { if (!price.has(Number(x.item_id))) price.set(Number(x.item_id), x.unit_price); });
    const at = nowWib();
    const [hdr] = await conn.query(
      'INSERT INTO tr_wh_transfer (transfer_no, warehouse_id, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [`TMP-${Date.now()}-${Math.round(Math.random() * 1e6)}`, warehouseId, [`Via ${via}`, notes].filter(Boolean).join(' · ').slice(0, 500), employeeId, at]);
    const no = `DW-${at.slice(2, 10).replace(/-/g, '')}-${String(hdr.insertId).padStart(4, '0')}`; // nomor seperti SuperApp
    await conn.query('UPDATE tr_wh_transfer SET transfer_no = ? WHERE id = ?', [no, hdr.insertId]);
    for (const l of lines) {
      await conn.query(
        `INSERT INTO tr_outlet_incoming (outlet_id, item_id, source, source_id, warehouse_id, qty_expected, unit_price, status, created_at)
         VALUES (?, ?, 'transfer', ?, ?, ?, ?, 'Dikirim', ?)`,
        [toOutlet, l.id, hdr.insertId, warehouseId, l.qty, price.get(l.id) ?? null, at]);
    }
    await conn.commit();
    res.json({ message: `${no} dikirim ke ${outlet.name}. Stok berpindah setelah outlet menyetujui di POS.`, id: hdr.insertId, transfer_no: no });
  } catch (e) {
    if (conn) await conn.rollback().catch(() => {});
    if (e.http) return res.status(e.http).json({ message: e.message });
    console.error('[inventory.createTransfer]', e);
    res.status(500).json({ message: 'Gagal mengirim barang' });
  } finally {
    conn?.release();
  }
}

// GET /inventory/central/transfers?status=SENT|DONE — SENT = masih ada barang menunggu persetujuan outlet
export async function listTransfers(req, res) {
  try {
    const done = req.query.status === 'DONE';
    const warehouseId = await getWarehouseId();
    const waiting = "EXISTS (SELECT 1 FROM tr_outlet_incoming w WHERE w.source = 'transfer' AND w.source_id = t.id AND w.status = 'Dikirim')";
    const [rows] = await myWaschenPool.query(
      `SELECT t.id, t.transfer_no, t.notes, t.created_by, t.created_at FROM tr_wh_transfer t
       WHERE t.warehouse_id = ? AND ${done ? 'NOT ' : ''}${waiting} ORDER BY t.id DESC LIMIT 100`, [warehouseId]);
    const ids = rows.map((r) => r.id);
    const [items] = ids.length ? await myWaschenPool.query(
      `SELECT oi.id, oi.source_id, oi.qty_expected, oi.qty_received, oi.status, oi.notes, oi.received_by, oi.received_at, oi.cancel_reason,
              o.name AS outlet_name, i.name AS item_name, u.symbol AS unit
       FROM tr_outlet_incoming oi
       LEFT JOIN mst_outlet o ON o.id = oi.outlet_id
       LEFT JOIN mst_inventory_item i ON i.id = oi.item_id
       LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE oi.source = 'transfer' AND oi.source_id IN (?) ORDER BY oi.id`, [ids]) : [[]];
    const emp = await employeeMap([...rows.map((r) => r.created_by), ...items.map((i) => i.received_by)]);
    const [[cnt]] = await myWaschenPool.query(
      `SELECT COALESCE(SUM(${waiting}), 0) AS sent, COUNT(*) AS total FROM tr_wh_transfer t WHERE t.warehouse_id = ?`, [warehouseId]);
    res.json({
      counts: { SENT: n(cnt.sent), DONE: n(cnt.total) - n(cnt.sent) },
      data: rows.map((r) => ({
        id: r.id, transfer_no: r.transfer_no, notes: r.notes, sent_at: r.created_at, sent_by_name: emp[r.created_by] || null,
        items: items.filter((i) => i.source_id === r.id).map((i) => ({
          id: i.id, item_name: i.item_name, unit: i.unit, outlet_name: i.outlet_name, status: i.status,
          qty_sent: n(i.qty_expected), qty_received: i.qty_received == null ? null : n(i.qty_received),
          note: i.status === 'Dibatalkan' ? i.cancel_reason : i.notes, received_at: i.received_at, received_by_name: emp[i.received_by] || null,
        })),
      })),
    });
  } catch (e) {
    if (e.http) return res.status(e.http).json({ message: e.message });
    console.error('[inventory.listTransfers]', e);
    res.status(500).json({ message: 'Gagal memuat pengiriman' });
  }
}

// ── Store Request ────────────────────────────────────────────────────────────
const yymm = (d) => `${String(d).slice(2, 4)}${String(d).slice(5, 7)}`;
async function nextRequestNo(dateStr) {
  const p = `SR-${yymm(dateStr)}-`;
  const [[r]] = await alfiPool.query('SELECT MAX(request_no) AS m FROM tr_store_request WHERE request_no LIKE ?', [`${p}%`]);
  const k = r?.m ? Number(String(r.m).slice(p.length)) + 1 : 1;
  return `${p}${String(k).padStart(4, '0')}`;
}

// GET /inventory/requests?status=&search=
export async function listRequests(req, res) {
  try {
    const status = ['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status) ? req.query.status : '';
    const search = clean(req.query.search, 60);
    const where = ['1=1'];
    const params = [];
    if (status) { where.push('status = ?'); params.push(status); }
    if (search) { where.push('(item_name LIKE ? OR request_no LIKE ? OR requester_name LIKE ?)'); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    const [rows] = await alfiPool.query(
      `SELECT * FROM tr_store_request WHERE ${where.join(' AND ')} ORDER BY (status = 'PENDING') DESC, target_date ASC, id DESC LIMIT 500`, params);
    const [outlets] = await myWaschenPool.query('SELECT id, outlet_code, name FROM mst_outlet').catch(() => [[]]);
    const om = Object.fromEntries(outlets.map((o) => [o.id, o.name]));
    const emp = await getUserNames(rows.map((r) => r.decided_by));
    const [[c]] = await alfiPool.query(`SELECT SUM(status='PENDING') AS pending, SUM(status='APPROVED') AS approved, SUM(status='REJECTED') AS rejected, COUNT(*) AS total FROM tr_store_request`);
    res.json({
      data: rows.map((r) => ({ ...r, qty: n(r.qty), outlet_name: r.outlet_id ? om[r.outlet_id] || `Outlet ${r.outlet_id}` : null, decided_by_name: emp.get(Number(r.decided_by)) || null })),
      counts: { pending: n(c.pending), approved: n(c.approved), rejected: n(c.rejected), total: n(c.total) },
    });
  } catch (e) {
    console.error('[inventory.listRequests]', e);
    res.status(500).json({ message: 'Gagal memuat store request' });
  }
}

// POST /inventory/requests { item_id?, item_name, unit?, qty, target_date, outlet_ids:[...] (wajib, min. 1), requester_name?, note? }
// Satu request dibuat PER outlet yang dipilih; jumlah (qty) berlaku untuk tiap outlet.
export async function createRequest(req, res) {
  try {
    const b = req.body || {};
    const itemName = clean(b.item_name, 200);
    const qty = q3(b.qty);
    if (!itemName) return res.status(400).json({ message: 'Nama item wajib diisi' });
    if (!(qty > 0)) return res.status(400).json({ message: 'Jumlah harus lebih dari 0' });
    if (!isDate(b.target_date)) return res.status(400).json({ message: 'Target Tiba wajib diisi' });
    const wanted = [...new Set((Array.isArray(b.outlet_ids) ? b.outlet_ids : [b.outlet_id]).map((x) => n(x)).filter((x) => x > 0))];
    if (!wanted.length) return res.status(400).json({ message: 'Pilih minimal satu outlet peminta' });
    const [found] = await myWaschenPool.query('SELECT id FROM mst_outlet WHERE id IN (?)', [wanted]);
    if (found.length !== wanted.length) return res.status(400).json({ message: 'Ada outlet yang tidak ditemukan' });
    const created = [];
    for (const outletId of wanted) {
    const no = await nextRequestNo(todayWib());
    const [r] = await alfiPool.query(
      `INSERT INTO tr_store_request (request_no, outlet_id, item_id, item_name, unit, qty, target_date, requester_name, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [no, outletId, n(b.item_id) || null, itemName, clean(b.unit, 30) || null, qty, b.target_date, clean(b.requester_name, 120) || null, clean(b.note, 500) || null, req.user?.id ?? null]);
    created.push({ id: r.insertId, request_no: no, outlet_id: outletId });
    }
    res.status(201).json({
      message: created.length === 1 ? 'Store request dibuat' : `${created.length} store request dibuat (satu per outlet)`,
      id: created[0].id, request_no: created[0].request_no, created,
    });
  } catch (e) {
    console.error('[inventory.createRequest]', e);
    res.status(500).json({ message: 'Gagal membuat store request' });
  }
}

// POST /inventory/requests/:id/decide { action: 'approve'|'reject', note }
export async function decideRequest(req, res) {
  try {
    const action = req.body?.action;
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ message: 'Aksi tidak valid' });
    const note = clean(req.body?.note, 500);
    if (action === 'reject' && !note) return res.status(400).json({ message: 'Alasan penolakan wajib diisi' });
    const [r] = await alfiPool.query(
      `UPDATE tr_store_request SET status = ?, decided_by = ?, decided_at = NOW(), decide_note = ? WHERE id = ? AND status = 'PENDING'`,
      [action === 'approve' ? 'APPROVED' : 'REJECTED', req.user?.id ?? null, note || null, n(req.params.id)]);
    if (!r.affectedRows) return res.status(409).json({ message: 'Request tidak ditemukan atau sudah diputuskan' });
    res.json({ message: action === 'approve' ? 'Request disetujui' : 'Request ditolak' });
  } catch (e) {
    console.error('[inventory.decideRequest]', e);
    res.status(500).json({ message: 'Gagal memproses request' });
  }
}

// GET /inventory/requests/:id/usage — riwayat pergerakan item dari log POS (baca saja)
export async function requestUsage(req, res) {
  try {
    const [[rq]] = await alfiPool.query('SELECT * FROM tr_store_request WHERE id = ?', [n(req.params.id)]);
    if (!rq) return res.status(404).json({ message: 'Request tidak ditemukan' });
    let itemId = rq.item_id;
    if (!itemId) {
      const [m] = await myWaschenPool.query('SELECT id FROM mst_inventory_item WHERE name = ? LIMIT 1', [rq.item_name]);
      itemId = m[0]?.id || null;
    }
    if (!itemId) return res.json({ request: rq, linked: false, logs: [], stock: [], summary: { used_30d: 0, used_90d: 0 } });

    const params = [itemId];
    let outletSql = '';
    if (rq.outlet_id) { outletSql = ' AND l.outlet_id = ?'; params.push(rq.outlet_id); }
    const [logs] = await myWaschenPool.query(
      `SELECT l.id, l.outlet_id, o.name AS outlet_name, l.movement_type, l.qty, l.qty_before, l.qty_after, l.employee_id, l.notes, l.created_at
       FROM tr_inventory_log l LEFT JOIN mst_outlet o ON o.id = l.outlet_id WHERE l.item_id = ?${outletSql} ORDER BY l.id DESC LIMIT 60`, params);
    const [sum] = await myWaschenPool.query(
      `SELECT COALESCE(SUM(CASE WHEN l.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN l.qty END), 0) AS used_30d,
              COALESCE(SUM(CASE WHEN l.created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY) THEN l.qty END), 0) AS used_90d
       FROM tr_inventory_log l WHERE l.item_id = ? AND l.movement_type = 'Usage'${outletSql}`, params);
    const [stock] = await myWaschenPool.query(
      `SELECT s.outlet_id, o.name AS outlet_name, s.qty_current, s.min_stock FROM tr_inventory_stock s JOIN mst_outlet o ON o.id = s.outlet_id
       WHERE s.item_id = ? AND s.is_active = 1${rq.outlet_id ? ' AND s.outlet_id = ?' : ''} ORDER BY o.id`, rq.outlet_id ? [itemId, rq.outlet_id] : [itemId]);
    const emp = await employeeMap(logs.map((l) => l.employee_id));
    res.json({
      request: rq, linked: true,
      logs: logs.map((l) => ({ ...l, qty: n(l.qty), qty_before: n(l.qty_before), qty_after: n(l.qty_after), employee_name: emp[l.employee_id] || null })),
      stock: stock.map((s) => ({ ...s, qty_current: n(s.qty_current), min_stock: n(s.min_stock) })),
      summary: { used_30d: n(sum[0]?.used_30d), used_90d: n(sum[0]?.used_90d) },
    });
  } catch (e) {
    console.error('[inventory.requestUsage]', e);
    res.status(500).json({ message: 'Gagal memuat riwayat pemakaian' });
  }
}
