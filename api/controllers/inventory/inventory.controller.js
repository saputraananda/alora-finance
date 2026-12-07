import { pool as alfiPool, myWaschenPool, mainPool, getUserNames } from '../../db/pool.js';

// ════════════════════════════════════════════════════════════════════════════
// INVENTORY
// Stok, katalog item, outlet, dan log pergerakan dibaca dari POS my-waschen (HANYA DIBACA).
// Pengecualian (izin user 2026-12-08): Pemakaian Harian menulis ke POS tr_stock_opname, tr_inventory_stock (qty_current), tr_inventory_log.
// Selain itu yang ditulis HANYA di DB alfi:
//   • tr_inventory_opname — hasil hitung fisik (Aktual) Stock Opname. Stok di POS TIDAK berubah.
//   • tr_store_request   — permintaan barang (item, jumlah, Target Tiba) yang di-ACC / ditolak Finance.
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

// GET /inventory/stock?outlet_id=&search=&low_only=1&owner= — daftar stok seperti Manajemen Inventory di SuperApp (HANYA DIBACA dari POS).
// Seharusnya = pemakaian menurut BOM layanan yang selesai; Aktual = pemakaian harian yang diinput tim; Selisih = Seharusnya − Aktual.
export async function listStock(req, res) {
  try {
    const outletId = n(req.query.outlet_id);
    if (!outletId) return res.status(400).json({ message: 'Pilih outlet' });
    const search = clean(req.query.search, 60);
    const owner = clean(req.query.owner, 40);
    const lowOnly = String(req.query.low_only || '') === '1';
    const where = ['s.outlet_id = ?', 's.is_active = 1'];
    const params = [outletId, outletId];
    if (search) { where.push('(i.code LIKE ? OR i.name LIKE ? OR u.symbol LIKE ? OR u.name LIKE ?)'); const l = `%${search}%`; params.push(l, l, l, l); }
    if (owner) { where.push("FIND_IN_SET(?, REPLACE(COALESCE(i.owner_role, ''), ', ', ',')) > 0"); params.push(owner); }
    if (lowOnly) where.push('s.min_stock > 0 AND s.qty_current <= s.min_stock');
    const [rows] = await myWaschenPool.query(
      `SELECT s.id, s.item_id, s.qty_opening, s.qty_current, s.min_stock, s.period_start,
              i.code AS item_code, i.name AS item_name, u.symbol AS item_unit, i.owner_role,
              (SELECT COALESCE(SUM(o2.qty_used), 0) FROM tr_stock_opname o2
                WHERE o2.outlet_id = s.outlet_id AND o2.item_id = s.item_id AND (s.period_start IS NULL OR o2.usage_date >= s.period_start)) AS qty_actual,
              COALESCE(ex.qty_expected, 0) AS qty_expected,
              CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END AS is_low
       FROM tr_inventory_stock s
       JOIN mst_inventory_item i ON i.id = s.item_id
       LEFT JOIN mst_unit u ON u.id = i.unit_id
       LEFT JOIN (
         SELECT s2.id AS stock_id, SUM(td.qty * si.qty_per_service) AS qty_expected
         FROM tr_inventory_stock s2
         JOIN mst_service_inventory si ON si.item_id = s2.item_id AND si.is_active = 1
         JOIN tr_transaction t ON t.outlet_id = s2.outlet_id
         JOIN tr_transaction_detail td ON td.transaction_id = t.id AND td.service_id = si.service_id
         WHERE s2.outlet_id = ? AND s2.is_active = 1
           AND td.item_work_status IN ('Selesai', 'Siap Diambil', 'Siap Diantar')
           AND (s2.period_start IS NULL OR DATE(COALESCE(td.item_completed_at, t.order_date)) >= s2.period_start)
         GROUP BY s2.id
       ) ex ON ex.stock_id = s.id
       WHERE ${where.join(' AND ')}
       ORDER BY i.name ASC`, params);
    const [[sm]] = await myWaschenPool.query(
      `SELECT COUNT(*) AS total_items, COALESCE(SUM(CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END), 0) AS low_stock_count, COALESCE(SUM(s.qty_current), 0) AS total_qty
       FROM tr_inventory_stock s WHERE s.outlet_id = ? AND s.is_active = 1`, [outletId]);
    res.json({
      data: rows.map((r) => ({
        id: r.id, item_id: r.item_id, item_code: r.item_code, item_name: r.item_name, item_unit: r.item_unit, owner_role: r.owner_role || '',
        qty_opening: n(r.qty_opening), period_start: r.period_start ? String(r.period_start).slice(0, 10) : null, min_stock: n(r.min_stock),
        qty_expected: q3(r.qty_expected), qty_actual: q3(r.qty_actual), qty_remaining: q3(r.qty_current), qty_variance: q3(n(r.qty_expected) - n(r.qty_actual)),
        is_low: Number(r.is_low) === 1,
      })),
      summary: { totalItems: n(sm.total_items), lowStockCount: n(sm.low_stock_count), totalQty: q3(sm.total_qty) },
    });
  } catch (e) {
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

// GET /inventory/opname?outlet_id=&date=&search= — stok sistem POS + hasil opname alfi pada tanggal itu
export async function listOpname(req, res) {
  try {
    const outletId = n(req.query.outlet_id);
    const date = isDate(req.query.date) ? req.query.date : todayWib();
    if (!outletId) return res.status(400).json({ message: 'Pilih outlet' });
    const search = clean(req.query.search, 60);
    const where = ['s.outlet_id = ?', 's.is_active = 1'];
    const params = [outletId];
    if (search) { where.push('(i.code LIKE ? OR i.name LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
    const [rows] = await myWaschenPool.query(
      `SELECT s.item_id, i.code AS item_code, i.name AS item_name, u.symbol AS unit, s.qty_opening, s.qty_current, s.min_stock, s.period_start,
              CASE WHEN s.min_stock > 0 AND s.qty_current <= s.min_stock THEN 1 ELSE 0 END AS is_low
       FROM tr_inventory_stock s JOIN mst_inventory_item i ON i.id = s.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE ${where.join(' AND ')} ORDER BY i.name`, params);
    const [saved] = await alfiPool.query('SELECT item_id, qty_system, qty_actual, qty_diff, note, updated_at FROM tr_inventory_opname WHERE outlet_id = ? AND opname_date = ?', [outletId, date]);
    const sv = Object.fromEntries(saved.map((s) => [s.item_id, s]));
    res.json({
      date,
      data: rows.map((r) => {
        const s = sv[r.item_id];
        return {
          item_id: r.item_id, item_code: r.item_code, item_name: r.item_name, unit: r.unit,
          qty_opening: n(r.qty_opening), period_start: r.period_start, min_stock: n(r.min_stock), qty_system: n(r.qty_current), is_low: Number(r.is_low) === 1,
          saved: s ? { qty_actual: n(s.qty_actual), qty_diff: n(s.qty_diff), qty_system: n(s.qty_system), note: s.note || '', updated_at: s.updated_at } : null,
        };
      }),
    });
  } catch (e) {
    console.error('[inventory.listOpname]', e);
    res.status(500).json({ message: 'Gagal memuat stock opname' });
  }
}

// POST /inventory/opname { outlet_id, date, lines:[{item_id, qty_actual, note}] }
// Selisih (aktual ≠ stok sistem) wajib diberi keterangan. Tersimpan di alfi saja; stok POS tidak diubah.
export async function saveOpname(req, res) {
  try {
    const outletId = n(req.body?.outlet_id);
    const date = isDate(req.body?.date) ? req.body.date : todayWib();
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!outletId) return res.status(400).json({ message: 'Pilih outlet' });
    if (!lines.length) return res.status(400).json({ message: 'Tidak ada baris yang diubah' });

    const ids = lines.map((l) => n(l.item_id)).filter(Boolean);
    if (!ids.length) return res.status(400).json({ message: 'Item tidak valid' });
    const [stock] = await myWaschenPool.query(
      `SELECT s.item_id, i.name AS item_name, u.symbol AS unit, s.qty_current
       FROM tr_inventory_stock s JOIN mst_inventory_item i ON i.id = s.item_id LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE s.outlet_id = ? AND s.is_active = 1 AND s.item_id IN (${ids.map(() => '?').join(',')})`, [outletId, ...ids]);
    const st = Object.fromEntries(stock.map((s) => [s.item_id, s]));

    const prepared = [];
    for (const l of lines) {
      const s = st[n(l.item_id)];
      if (!s) return res.status(400).json({ message: 'Item tidak ditemukan di outlet ini' });
      const actual = q3(l.qty_actual);
      if (!(Number(l.qty_actual) >= 0) || l.qty_actual === '' || l.qty_actual === null) return res.status(400).json({ message: `Aktual ${s.item_name} tidak valid` });
      const system = q3(s.qty_current);
      const diff = q3(actual - system);
      const note = clean(l.note, 500);
      if (diff !== 0 && !note) return res.status(400).json({ message: `Keterangan selisih ${s.item_name} wajib diisi` });
      prepared.push([outletId, s.item_id, s.item_name, s.unit || null, date, system, actual, diff, note || null, req.user?.id ?? null]);
    }
    for (const p of prepared) {
      await alfiPool.query(
        `INSERT INTO tr_inventory_opname (outlet_id, item_id, item_name, unit, opname_date, qty_system, qty_actual, qty_diff, note, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE item_name = VALUES(item_name), unit = VALUES(unit), qty_system = VALUES(qty_system), qty_actual = VALUES(qty_actual),
           qty_diff = VALUES(qty_diff), note = VALUES(note), created_by = VALUES(created_by)`, p);
    }
    res.json({ message: `Stock opname tersimpan (${prepared.length} item)`, saved: prepared.length });
  } catch (e) {
    console.error('[inventory.saveOpname]', e);
    res.status(500).json({ message: 'Gagal menyimpan stock opname' });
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

// POST /inventory/requests { item_id?, item_name, unit?, qty, target_date, outlet_id?, requester_name?, note? }
export async function createRequest(req, res) {
  try {
    const b = req.body || {};
    const itemName = clean(b.item_name, 200);
    const qty = q3(b.qty);
    if (!itemName) return res.status(400).json({ message: 'Nama item wajib diisi' });
    if (!(qty > 0)) return res.status(400).json({ message: 'Jumlah harus lebih dari 0' });
    if (!isDate(b.target_date)) return res.status(400).json({ message: 'Target Tiba wajib diisi' });
    const no = await nextRequestNo(todayWib());
    const [r] = await alfiPool.query(
      `INSERT INTO tr_store_request (request_no, outlet_id, item_id, item_name, unit, qty, target_date, requester_name, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [no, n(b.outlet_id) || null, n(b.item_id) || null, itemName, clean(b.unit, 30) || null, qty, b.target_date, clean(b.requester_name, 120) || null, clean(b.note, 500) || null, req.user?.id ?? null]);
    res.status(201).json({ message: 'Store request dibuat', id: r.insertId, request_no: no });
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
