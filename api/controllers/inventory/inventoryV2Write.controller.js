// ════════════════════════════════════════════════════════════════════════════
// INVENTORY v2 (PERCOBAAN) — aksi TULIS, disalin dari backend-superapp/controllers/Warehouse/*.
// Menulis ke POS my-waschen (stok, distribusi, SO) dan DB SuperApp (status terima pengajuan).
// Validasi & tabel harus tetap sama dengan SuperApp; bila SuperApp berubah, file ini ikut diubah.
// Tidak memakai saklar ALFI_POS_STOCK_WRITE (itu hanya untuk alur stok v1) — keputusan user 2026-12-23.
// ════════════════════════════════════════════════════════════════════════════
import fs from 'fs';
import { myWaschenPool, mainPool } from '../../db/pool.js';
import { applyWhMovement, getWarehouseId, nowWib } from '../../utils/wmsStock.js';
import { setOutletStock } from '../../utils/wms/outletStock.js';
import { notifyStockChanged } from '../../utils/wms/notifyStock.js';
import { loadMe } from '../../utils/pengajuanAccess.js';

const COMPANY_WASCHEN = 5;
const RECEIPT_SOURCE_LABEL = { saldo_awal: 'Saldo Awal', pembelian: 'Pembelian Langsung', hibah: 'Hibah / Sampel', lainnya: 'Lainnya' };
const DEST_UNITS = { ikm: 'PT Intersolusi Karya Mandiri', cleanox: 'PT Cleanox Alora Indonesia' };

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => r2(String(v ?? '').replace(',', '.'));
const clean = (v, max = 500) => {
  const s = String(v ?? '').replace(/<[^>]*>/g, '').trim();
  return s ? s.slice(0, max) : null;
};
const photoPathOf = (req) => (req.file ? `warehouse/${req.file.filename}` : null);
const fail = (http, message) => Object.assign(new Error(message), { http });
const parseLines = (raw) => {
  if (Array.isArray(raw)) return raw;
  try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};

// Semua aksi wajib tercatat atas nama karyawan. Foto yang sudah terunggah dibuang bila aksinya gagal.
const action = (label, failMessage, fn) => async (req, res) => {
  try {
    const me = await loadMe(req);
    if (!me?.employee_id) throw fail(403, 'Data karyawan tidak ditemukan, aksi tidak bisa dicatat.');
    res.json(await fn(req, me.employee_id));
  } catch (err) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    if (err.http) return res.status(err.http).json({ message: err.message });
    console.error(`[inventory.v2.${label}]`, err);
    res.status(500).json({ message: failMessage });
  }
};

async function inTransaction(work) {
  const conn = await myWaschenPool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function itemMap(ids) {
  if (!ids.length) return new Map();
  const [rows] = await myWaschenPool.query(
    `SELECT i.id, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id WHERE i.id IN (?) AND i.is_active = 1`, [ids]);
  return new Map(rows.map((r) => [Number(r.id), r]));
}

// ── Stok Outlet: SO Management ──────────────────────────────────────────────
// POST /inventory/v2/stock-count  (multipart: outlet_id, lines=[{item_id,qty}], notes, photo?)
export const outletCount = action('outletCount', 'Gagal menyimpan SO Management', async (req, employeeId) => {
  const outletId = Number(req.body?.outlet_id);
  const notes = clean(req.body?.notes);
  const seen = new Set();
  const lines = parseLines(req.body?.lines)
    .map((l) => ({ itemId: Number(l.item_id), qty: Number(l.qty) }))
    .filter((l) => l.itemId && Number.isFinite(l.qty) && l.qty >= 0 && !seen.has(l.itemId) && seen.add(l.itemId));
  if (!lines.length) throw fail(400, 'Isi hasil hitung minimal 1 item');
  const [[outlet]] = await myWaschenPool.query('SELECT id FROM mst_outlet WHERE id = ?', [outletId || 0]);
  if (!outlet) throw fail(404, 'Outlet tidak ditemukan');
  const items = await itemMap(lines.map((l) => l.itemId));
  if (lines.some((l) => !items.has(l.itemId))) throw fail(404, 'Item tidak ditemukan');

  await inTransaction(async (conn) => {
    for (const l of lines) {
      await setOutletStock(conn, { outletId, itemId: l.itemId, qty: l.qty, employeeId, source: 'management', notes, photoUrl: photoPathOf(req) });
    }
  });
  notifyStockChanged([outletId], 'stock');
  return { message: `SO Management tersimpan (${lines.length} item)` };
});

// ── Barang Masuk dari pengajuan ─────────────────────────────────────────────
// POST /inventory/v2/warehouse/incoming/:id/receive  (multipart: qty_received, notes, photo)
export const receiveIncoming = action('receiveIncoming', 'Gagal menerima barang', async (req, employeeId) => {
  const id = Number(req.params.id);
  const qtyReceived = num(req.body?.qty_received);
  const notes = clean(req.body?.notes);
  const photo = photoPathOf(req);
  if (!(qtyReceived > 0)) throw fail(400, 'Qty diterima wajib lebih dari 0');
  if (!photo) throw fail(400, 'Foto barang diterima wajib dilampirkan');

  const whId = await getWarehouseId();
  const [[item]] = await mainPool.query(
    `SELECT i.*, pr.pr_code FROM tr_purchase_request_item i
     JOIN tr_purchase_request pr ON pr.pr_id = i.pr_id WHERE i.id = ? AND pr.is_deleted = 0`, [id]);
  if (!item) throw fail(404, 'Barang masuk tidak ditemukan');
  if (Number(item.company_id) !== COMPANY_WASCHEN) throw fail(400, 'Item unit bisnis ini belum didukung Warehouse');

  // 1) Klaim baris (cegah dobel terima) di DB SuperApp
  const [claim] = await mainPool.query(
    `UPDATE tr_purchase_request_item
     SET wh_status = 'Diterima', qty_received = ?, received_by = ?, received_at = ?, photo_url = ?, notes = ?
     WHERE id = ? AND wh_status = 'Menunggu'`,
    [qtyReceived, employeeId, nowWib(), photo, notes, id]);
  if (!claim.affectedRows) throw fail(409, 'Barang ini sudah diproses sebelumnya');

  // 2) Tambah stok Warehouse (POS). Gagal → klaim dibatalkan.
  try {
    const diff = r2(qtyReceived - Number(item.qty));
    await inTransaction((conn) => applyWhMovement(conn, {
      warehouseId: whId, itemId: item.item_id, movement: 'IN', qty: qtyReceived, unitPrice: item.unit_price,
      referenceType: 'purchase_request', referenceId: item.id, employeeId,
      notes: `Terima pengajuan ${item.pr_code}${diff ? ` (dibeli ${Number(item.qty)}, diterima ${qtyReceived})` : ''}${notes ? ` — ${notes}` : ''}`,
    }));
  } catch (err) {
    await mainPool.query(
      `UPDATE tr_purchase_request_item
       SET wh_status = 'Menunggu', qty_received = NULL, received_by = NULL, received_at = NULL, photo_url = NULL, notes = NULL
       WHERE id = ?`, [id]).catch((e) => console.error('[inventory.v2.receiveIncoming] revert', e));
    throw err;
  }
  return { message: 'Barang diterima — stok Warehouse bertambah' };
});

// POST /inventory/v2/warehouse/incoming/:id/reject  { reason }
export const rejectIncoming = action('rejectIncoming', 'Gagal menolak barang', async (req, employeeId) => {
  const reason = clean(req.body?.reason, 255);
  if (!reason) throw fail(400, 'Alasan penolakan wajib diisi');
  const [r] = await mainPool.query(
    `UPDATE tr_purchase_request_item SET wh_status = 'Ditolak', reject_reason = ?, received_by = ?, received_at = ?
     WHERE id = ? AND wh_status = 'Menunggu'`,
    [reason, employeeId, nowWib(), Number(req.params.id) || 0]);
  if (!r.affectedRows) throw fail(409, 'Barang ini sudah diproses sebelumnya');
  return { message: 'Barang ditolak — stok tidak berubah' };
});

// ── Barang masuk di luar pengajuan ──────────────────────────────────────────
// POST /inventory/v2/warehouse/receipts  (multipart: source, notes, lines=[{item_id,qty,unit_price}], photo)
export const createReceipt = action('createReceipt', 'Gagal menyimpan barang masuk', async (req, employeeId) => {
  const source = String(req.body?.source || '');
  const notes = clean(req.body?.notes);
  const photo = photoPathOf(req);
  if (!RECEIPT_SOURCE_LABEL[source]) throw fail(400, 'Pilih sumber barang');
  if (source === 'lainnya' && !notes) throw fail(400, 'Sumber Lainnya wajib isi keterangan');
  if (!photo) throw fail(400, 'Foto barang wajib dilampirkan');
  const raw = parseLines(req.body?.lines);
  if (!raw.length) throw fail(400, 'Isi minimal 1 item');

  const lines = [];
  const seen = new Set();
  for (const l of raw) {
    const itemId = Number(l?.item_id);
    const qty = num(l?.qty);
    const priceRaw = String(l?.unit_price ?? '').trim();
    const price = priceRaw === '' ? null : r2(priceRaw.replace(/[^\d.]/g, ''));
    if (!itemId) throw fail(400, 'Item wajib dipilih');
    if (seen.has(itemId)) throw fail(400, 'Item yang sama dipilih lebih dari sekali');
    seen.add(itemId);
    if (!(qty > 0)) throw fail(400, 'Qty harus lebih dari 0');
    if (source === 'pembelian' && !(price > 0)) throw fail(400, 'Pembelian Langsung wajib isi harga satuan');
    lines.push({ itemId, qty, price: price > 0 ? price : null });
  }

  const whId = await getWarehouseId();
  const items = await itemMap(lines.map((l) => l.itemId));
  if (lines.some((l) => !items.has(l.itemId))) throw fail(404, 'Item tidak ditemukan');

  const receiptNo = await inTransaction(async (conn) => {
    const at = nowWib();
    let no = null;
    for (const l of lines) {
      const [ins] = await conn.query(
        `INSERT INTO tr_wh_receipt (receipt_no, warehouse_id, source, item_id, qty, unit_price, notes, photo_url, employee_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [no || 'TMP', whId, source, l.itemId, l.qty, l.price, notes, photo, employeeId, at]);
      if (!no) {
        no = `BM-${at.slice(2, 10).replace(/-/g, '')}-${String(ins.insertId).padStart(4, '0')}`;
        await conn.query('UPDATE tr_wh_receipt SET receipt_no = ? WHERE id = ?', [no, ins.insertId]);
      }
      await applyWhMovement(conn, {
        warehouseId: whId, itemId: l.itemId, movement: 'IN', qty: l.qty, unitPrice: l.price,
        referenceType: 'wh_receipt', referenceId: ins.insertId, employeeId,
        notes: `${RECEIPT_SOURCE_LABEL[source]} ${no}${notes ? ` — ${notes}` : ''}`,
      });
    }
    return no;
  });
  return { message: `${receiptNo} tersimpan — ${lines.length} item masuk stok Warehouse` };
});

// ── SO Gudang ───────────────────────────────────────────────────────────────
// POST /inventory/v2/warehouse/stock-count  (multipart: item_id, qty_counted, notes, photo?)
export const warehouseCount = action('warehouseCount', 'Gagal menyimpan SO Gudang', async (req, employeeId) => {
  const itemId = Number(req.body?.item_id);
  const raw = String(req.body?.qty_counted ?? '').replace(',', '.');
  const qtyCounted = r2(raw);
  const notes = clean(req.body?.notes);
  const photo = photoPathOf(req);
  if (!itemId) throw fail(400, 'Item wajib dipilih');
  if (raw === '' || !(qtyCounted >= 0)) throw fail(400, 'Hasil hitung tidak valid');
  const whId = await getWarehouseId();
  if (!(await itemMap([itemId])).has(itemId)) throw fail(404, 'Item tidak ditemukan');

  const diff = await inTransaction(async (conn) => {
    const [[tr]] = await conn.query(
      `SELECT COALESCE(SUM(qty_expected), 0) AS qty FROM tr_outlet_incoming
       WHERE source = 'transfer' AND warehouse_id = ? AND item_id = ? AND status = 'Dikirim'`, [whId, itemId]);
    const moving = r2(tr.qty);
    const moved = await applyWhMovement(conn, {
      warehouseId: whId, itemId, movement: 'SO', qty: r2(qtyCounted + moving), referenceType: 'stock_count', employeeId,
      notes: `SO Gudang${notes ? ` — ${notes}` : ''}${photo ? ` [foto: ${photo}]` : ''}`,
    });
    const [ins] = await conn.query(
      `INSERT INTO tr_stock_count (location_type, location_id, item_id, qty_counted, qty_system_before, source, employee_id, counted_at, notes, photo_url)
       VALUES ('warehouse', ?, ?, ?, ?, 'management', ?, ?, ?, ?)`,
      [whId, itemId, qtyCounted, r2(moved.qtyBefore - moving), employeeId, nowWib(), notes, photo]);
    await conn.query('UPDATE tr_wh_log SET reference_id = ? WHERE id = ?', [ins.insertId, moved.logId]);
    return r2(qtyCounted - (moved.qtyBefore - moving));
  });
  return { message: diff ? `SO tersimpan — selisih ${diff > 0 ? '+' : ''}${diff}` : 'SO tersimpan — sesuai sistem' };
});

// ── Distribusi ──────────────────────────────────────────────────────────────
// POST /inventory/v2/warehouse/distributions  { notes, lines:[{item_id, dest_unit, outlet_id, qty}] }
export const createDistribution = action('createDistribution', 'Gagal membuat distribusi', async (req, employeeId) => {
  const notes = clean(req.body?.notes);
  const merged = new Map();
  for (const l of parseLines(req.body?.lines)) {
    const itemId = Number(l?.item_id);
    const destUnit = DEST_UNITS[l?.dest_unit] ? l.dest_unit : 'waschen';
    const outletId = destUnit === 'waschen' ? Number(l?.outlet_id) : 0;
    const qty = num(l?.qty);
    if (!itemId || (destUnit === 'waschen' && !outletId)) throw fail(400, 'Item dan tujuan wajib dipilih');
    if (!(qty > 0)) continue;
    const key = `${itemId}:${destUnit}:${outletId}`;
    merged.set(key, { itemId, destUnit, outletId, qty: r2((merged.get(key)?.qty || 0) + qty) });
  }
  const lines = [...merged.values()];
  if (!lines.length) throw fail(400, 'Isi qty minimal 1 tujuan');

  const whId = await getWarehouseId();
  const itemIds = [...new Set(lines.map((l) => l.itemId))];
  const outletIds = [...new Set(lines.filter((l) => l.destUnit === 'waschen').map((l) => l.outletId))];
  const items = await itemMap(itemIds);
  if (itemIds.some((id) => !items.has(id))) throw fail(404, 'Item tidak ditemukan');
  if (outletIds.length) {
    const [outlets] = await myWaschenPool.query('SELECT id FROM mst_outlet WHERE id IN (?) AND is_active = 1', [outletIds]);
    if (outlets.length !== outletIds.length) throw fail(400, 'Ada outlet yang tidak aktif / tidak ditemukan');
  }

  const transferNo = await inTransaction(async (conn) => {
    // Kunci baris stok gudang agar dua distribusi bersamaan tidak melebihi stok
    const [stocks] = await conn.query('SELECT item_id, qty_current FROM tr_wh_stock WHERE warehouse_id = ? AND item_id IN (?) FOR UPDATE', [whId, itemIds]);
    const [transit] = await conn.query(
      `SELECT item_id, SUM(qty_expected) AS qty FROM tr_outlet_incoming
       WHERE source = 'transfer' AND warehouse_id = ? AND status = 'Dikirim' AND item_id IN (?) GROUP BY item_id`, [whId, itemIds]);
    const stockMap = new Map(stocks.map((s) => [Number(s.item_id), r2(s.qty_current)]));
    const transitMap = new Map(transit.map((t) => [Number(t.item_id), r2(t.qty)]));
    for (const itemId of itemIds) {
      const need = r2(lines.filter((l) => l.itemId === itemId).reduce((a, l) => a + l.qty, 0));
      const available = r2((stockMap.get(itemId) || 0) - (transitMap.get(itemId) || 0));
      if (need > available) {
        const it = items.get(itemId);
        throw fail(400, `${it.name}: tersedia ${available} ${it.unit || ''}, diminta ${need}`.trim());
      }
    }

    // Harga = harga masuk terakhir per item (untuk nilai barang di outlet)
    const [prices] = await conn.query(
      `SELECT l.item_id, l.unit_price FROM tr_wh_log l
       JOIN (SELECT item_id, MAX(id) AS id FROM tr_wh_log
             WHERE warehouse_id = ? AND movement = 'IN' AND unit_price IS NOT NULL AND item_id IN (?) GROUP BY item_id) x ON x.id = l.id`,
      [whId, itemIds]);
    const priceMap = new Map(prices.map((p) => [Number(p.item_id), p.unit_price]));

    const at = nowWib();
    const [hdr] = await conn.query(
      'INSERT INTO tr_wh_transfer (transfer_no, warehouse_id, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [`TMP-${Date.now()}-${Math.round(Math.random() * 1e6)}`, whId, notes, employeeId, at]);
    const no = `DW-${at.slice(2, 10).replace(/-/g, '')}-${String(hdr.insertId).padStart(4, '0')}`;
    await conn.query('UPDATE tr_wh_transfer SET transfer_no = ? WHERE id = ?', [no, hdr.insertId]);

    for (const l of lines) {
      const price = priceMap.get(l.itemId) ?? null;
      if (l.destUnit === 'waschen') {
        await conn.query(
          `INSERT INTO tr_outlet_incoming (outlet_id, dest_unit, item_id, source, source_id, warehouse_id, qty_expected, unit_price, status, created_at)
           VALUES (?, 'waschen', ?, 'transfer', ?, ?, ?, ?, 'Dikirim', ?)`,
          [l.outletId, l.itemId, hdr.insertId, whId, l.qty, price, at]);
        continue;
      }
      // Unit bisnis lain: langsung Diterima + stok Warehouse langsung keluar
      await conn.query(
        `INSERT INTO tr_outlet_incoming
           (outlet_id, dest_unit, item_id, source, source_id, warehouse_id, qty_expected, qty_received, unit_price, status, received_by, received_at, created_at)
         VALUES (0, ?, ?, 'transfer', ?, ?, ?, ?, ?, 'Diterima', ?, ?, ?)`,
        [l.destUnit, l.itemId, hdr.insertId, whId, l.qty, l.qty, price, employeeId, at, at]);
      await applyWhMovement(conn, {
        warehouseId: whId, itemId: l.itemId, movement: 'OUT', qty: l.qty, unitPrice: price,
        referenceType: 'transfer', referenceId: hdr.insertId, employeeId, notes: `Distribusi ${no} ke ${DEST_UNITS[l.destUnit]}`,
      });
    }
    return no;
  });

  if (outletIds.length) notifyStockChanged(outletIds, 'incoming');
  const toOutlet = lines.filter((l) => l.destUnit === 'waschen').length;
  const toUnit = lines.length - toOutlet;
  return {
    message: `Distribusi ${transferNo} dibuat`
      + (toOutlet ? ` — ${toOutlet} kiriman menunggu diterima outlet` : '')
      + (toUnit ? `${toOutlet ? ',' : ' —'} ${toUnit} kiriman ke unit bisnis lain langsung keluar dari Warehouse` : ''),
  };
});

// POST /inventory/v2/warehouse/distributions/:id/cancel  { reason } — hanya selama Dikirim
export const cancelDistribution = action('cancelDistribution', 'Gagal membatalkan kiriman', async (req, employeeId) => {
  const id = Number(req.params.id) || 0;
  const reason = clean(req.body?.reason, 255);
  if (!reason) throw fail(400, 'Alasan pembatalan wajib diisi');
  const [r] = await myWaschenPool.query(
    `UPDATE tr_outlet_incoming SET status = 'Dibatalkan', cancelled_by = ?, cancelled_at = ?, cancel_reason = ?
     WHERE id = ? AND source = 'transfer' AND status = 'Dikirim'`,
    [employeeId, nowWib(), reason, id]);
  if (!r.affectedRows) throw fail(409, 'Kiriman sudah diproses outlet / tidak ditemukan');
  const [[row]] = await myWaschenPool.query('SELECT outlet_id FROM tr_outlet_incoming WHERE id = ?', [id]);
  notifyStockChanged([row?.outlet_id], 'incoming');
  return { message: 'Kiriman dibatalkan — stok kembali tersedia di Warehouse' };
});
