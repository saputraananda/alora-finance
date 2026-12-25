import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { pool as alfiPool, myWaschenPool } from '../../db/pool.js';
import { dayLockMessage } from '../../utils/dayLock.js';
import { loadMe } from '../../utils/pengajuanAccess.js';
import { posStockWriteOn } from '../../utils/posStockGuard.js';

// ═════════════════════════════════════════════════════════════════════════════
// PEMBELIAN › RETUR PEMBELIAN (berdasarkan faktur pembelian)
// Alur: Diajukan → Berhasil. Saat Finance menekan "Retur berhasil" (barang sudah diserahkan ke vendor):
//   · stok gudang asal di POS berkurang (tr_inventory_stock.qty_current + tr_inventory_log 'Out')  — izin user 2026-12-18
//   · jurnal retur dibuat:  Dr piutang retur / utang usaha (sesuai penyelesaian)   Cr akun asal pembelian barang
// Refund: dana masuk ke rekening dicatat belakangan:  Dr Bank  Cr piutang retur.
// Penyelesaian "utang" (potong utang) belum tersedia: faktur alfi belum punya status belum lunas/jatuh tempo.
// ═════════════════════════════════════════════════════════════════════════════

const UTANG_USAHA_CODE = '2-1100';
const UPLOAD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../uploads/retur-pembelian');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const REASONS = {
  rusak: 'Barang rusak / cacat',
  salah: 'Barang tidak sesuai pesanan',
  lebih: 'Kelebihan kirim',
  expired: 'Kadaluarsa / mendekati kadaluarsa',
  lain: 'Lainnya',
};
const SETTLEMENTS = ['refund', 'tukar', 'saldo'];

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const num = (v) => Math.max(0, Math.round((Number(v) || 0) * 1000) / 1000);
const money = (v) => Math.max(0, Math.round((Number(v) || 0) * 100) / 100);
const fx = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const q3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const todayWib = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const yymm = (d) => `${String(d).slice(2, 4)}${String(d).slice(5, 7)}`;
const fail = (res, code, message) => res.status(code).json({ success: false, message });

async function nextNo(conn, prefix, dateStr) {
  const p = `${prefix}-${yymm(dateStr)}-`;
  const [[r]] = await conn.query(`SELECT MAX(return_no) AS m FROM tr_purchase_return WHERE return_no LIKE ?`, [`${p}%`]);
  const n = r?.m ? Number(String(r.m).slice(p.length)) + 1 : 1;
  return `${p}${String(n).padStart(4, '0')}`;
}

// ── Upload foto bukti ───────────────────────────────────────────────────────
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(jpe?g|png|webp)$/i.test(file.originalname);
    cb(ok ? null : new Error('Foto bukti harus berupa gambar JPG, PNG, atau WEBP (maks. 5 MB).'), ok);
  },
});
export const returnProofMiddleware = (req, res, next) =>
  upload.array('proof', 4)(req, res, (err) => (err ? res.status(422).json({ success: false, message: err.message }) : next()));

function validImage(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(12);
    fs.readSync(fd, b, 0, 12, 0);
    const ext = path.extname(file).toLowerCase();
    if (ext === '.png') return b.subarray(1, 4).toString('latin1') === 'PNG';
    if (ext === '.webp') return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
    return b[0] === 0xff && b[1] === 0xd8;
  } finally { fs.closeSync(fd); }
}

// GET /purchasing/returns/bukti/:file — tanpa token (dibuka lewat <img>; nama file acak)
export function getReturnProofFile(req, res) {
  const file = path.basename(String(req.params.file || ''));
  if (!/^[\w\-.]+$/.test(file)) return res.status(404).end();
  const full = path.join(UPLOAD_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.sendFile(full);
}

// ── Isian form ──────────────────────────────────────────────────────────────
// GET /purchasing/returns/vouchers?search= — cari faktur pembelian
export async function lookupVouchers(req, res) {
  try {
    const s = clean(req.query.search, 60);
    const [rows] = await alfiPool.query(
      `SELECT v.id, v.voucher_no, v.vendor_id, v.vendor_name, v.termin, DATE_FORMAT(v.pay_date, '%Y-%m-%d') AS pay_date, v.amount, v.note,
              c.code AS bank_code, c.name AS bank_name,
              (SELECT GROUP_CONCAT(l.item_name SEPARATOR ', ') FROM tr_purchase_voucher_line l WHERE l.voucher_id = v.id) AS items
       FROM tr_purchase_voucher v LEFT JOIN mst_coa c ON c.id = v.bank_account_id
       WHERE (? = '' OR v.voucher_no LIKE ? OR v.vendor_name LIKE ? OR EXISTS (SELECT 1 FROM tr_purchase_voucher_line l WHERE l.voucher_id = v.id AND l.item_name LIKE ?))
       ORDER BY v.id DESC LIMIT 20`,
      [s, `%${s}%`, `%${s}%`, `%${s}%`]
    );
    res.json({ data: rows });
  } catch (e) {
    console.error('[return.lookupVouchers]', e);
    res.status(500).json({ success: false, message: 'Gagal mencari faktur.' });
  }
}

// Barang katalog inventory yang ada di satu faktur: { item_id: { qty, price, account_id } }.
// Barang yang sama di beberapa baris dijumlah; harga = rata-rata tertimbang.
async function fakturItems(voucherId) {
  const [rows] = await alfiPool.query(
    `SELECT item_id, SUM(qty) AS qty, SUM(amount) AS amount, MIN(account_id) AS account_id
     FROM tr_purchase_voucher_item WHERE voucher_id = ? AND item_id IS NOT NULL GROUP BY item_id`, [voucherId]);
  return Object.fromEntries(rows.map((r) => [Number(r.item_id), {
    qty: Number(r.qty), price: money(Number(r.amount) / Number(r.qty)), account_id: Number(r.account_id) || null,
  }]));
}

// GET /purchasing/returns/items?search=&voucher_id= — HANYA barang yang ada di faktur, beserta stok tiap gudang,
//   qty & harga beli menurut faktur, dan qty yang sudah diretur pada faktur yang sama
export async function lookupItems(req, res) {
  try {
    const s = clean(req.query.search, 60);
    const voucherId = Number(req.query.voucher_id);
    if (!Number.isInteger(voucherId) || voucherId <= 0) return res.json({ data: [] });
    const bought = await fakturItems(voucherId);
    const boughtIds = Object.keys(bought).map(Number);
    if (!boughtIds.length) return res.json({ data: [] });
    // tanpa syarat is_active: barang yang sudah dinonaktifkan tetap bisa diretur bila ada di faktur
    const [items] = await myWaschenPool.query(
      `SELECT i.id, i.code, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE i.id IN (?) AND (? = '' OR i.name LIKE ? OR i.code LIKE ?) ORDER BY i.name`,
      [boughtIds, s, `%${s}%`, `%${s}%`]
    );
    const ids = items.map((i) => i.id);
    let stocks = [];
    if (ids.length) {
      [stocks] = await myWaschenPool.query(
        `SELECT s.item_id, s.outlet_id, o.name AS outlet_name, s.qty_current
         FROM tr_inventory_stock s JOIN mst_outlet o ON o.id = s.outlet_id WHERE s.is_active = 1 AND s.item_id IN (?) ORDER BY o.id`,
        [ids]
      );
    }
    let returned = {};
    if (ids.length) {
      const [rr] = await alfiPool.query(
        `SELECT ri.item_id, SUM(ri.qty_return) AS q FROM tr_purchase_return_item ri JOIN tr_purchase_return r ON r.id = ri.return_id
         WHERE r.voucher_id = ? AND ri.item_id IN (?) GROUP BY ri.item_id`,
        [voucherId, ids]
      );
      returned = Object.fromEntries(rr.map((x) => [x.item_id, Number(x.q)]));
    }
    res.json({
      data: items.map((i) => ({
        ...i,
        returned: returned[i.id] || 0,
        qty_buy: bought[i.id].qty,
        price: bought[i.id].price,
        account_id: bought[i.id].account_id,
        stocks: stocks.filter((x) => x.item_id === i.id).map((x) => ({ outlet_id: x.outlet_id, outlet_name: x.outlet_name, qty: Number(x.qty_current) })),
      })),
    });
  } catch (e) {
    console.error('[return.lookupItems]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat barang inventory.' });
  }
}

// ── Daftar & detail ─────────────────────────────────────────────────────────
export async function listReturns(req, res) {
  try {
    const where = ['1=1'];
    const params = [];
    const s = clean(req.query.search, 80);
    if (s) {
      where.push(`(r.return_no LIKE ? OR r.vendor_name LIKE ? OR v.voucher_no LIKE ? OR r.item_name LIKE ? OR r.pr_code LIKE ? OR r.po_no LIKE ?
        OR EXISTS (SELECT 1 FROM tr_purchase_return_item i WHERE i.return_id = r.id AND i.item_name LIKE ?))`);
      params.push(...Array(7).fill(`%${s}%`));
    }
    if (['Diajukan', 'Berhasil'].includes(req.query.status)) { where.push('r.status = ?'); params.push(req.query.status); }
    if (isDate(req.query.date_from)) { where.push('COALESCE(r.return_date, DATE(r.created_at)) >= ?'); params.push(req.query.date_from); }
    if (isDate(req.query.date_to)) { where.push('COALESCE(r.return_date, DATE(r.created_at)) <= ?'); params.push(req.query.date_to); }
    const [rows] = await alfiPool.query(
      `SELECT r.id, r.return_no, r.vendor_name, r.item_name, r.qty, r.reason, r.settlement, r.status, r.total_value, r.voucher_id, v.voucher_no,
              r.pr_code, DATE_FORMAT(r.pr_date, '%Y-%m-%d') AS pr_date, r.po_no, DATE_FORMAT(r.po_date, '%Y-%m-%d') AS po_date,
              DATE_FORMAT(COALESCE(r.return_date, DATE(r.created_at)), '%Y-%m-%d') AS return_date, DATE_FORMAT(r.created_at, '%Y-%m-%d') AS created_date,
              DATE_FORMAT(r.refund_date, '%Y-%m-%d') AS refund_date,
              (SELECT COUNT(*) FROM tr_purchase_return_item i WHERE i.return_id = r.id) AS item_count,
              (SELECT GROUP_CONCAT(CONCAT(i.item_name, ' ×', TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM i.qty_return))) SEPARATOR ', ') FROM tr_purchase_return_item i WHERE i.return_id = r.id) AS items_text
       FROM tr_purchase_return r LEFT JOIN tr_purchase_voucher v ON v.id = r.voucher_id
       WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT 500`,
      params
    );
    res.json({ data: rows });
  } catch (e) {
    console.error('[return.list]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat retur pembelian.' });
  }
}

export async function getReturn(req, res) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return fail(res, 400, 'ID tidak valid.');
    const [[r]] = await alfiPool.query(
      `SELECT r.*, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS return_date_s, DATE_FORMAT(r.success_date, '%Y-%m-%d') AS success_date_s, DATE_FORMAT(r.refund_date, '%Y-%m-%d') AS refund_date_s,
              v.voucher_no, DATE_FORMAT(v.pay_date, '%Y-%m-%d') AS voucher_date,
              CONCAT(rc.code, ' · ', rc.name) AS receivable_label, CONCAT(bc.code, ' · ', bc.name) AS bank_label,
              je.entry_no AS journal_no, rj.entry_no AS refund_journal_no
       FROM tr_purchase_return r
       LEFT JOIN tr_purchase_voucher v ON v.id = r.voucher_id
       LEFT JOIN mst_coa rc ON rc.id = r.receivable_account_id
       LEFT JOIN mst_coa bc ON bc.id = r.bank_account_id
       LEFT JOIN tr_journal_entries je ON je.id = r.journal_id
       LEFT JOIN tr_journal_entries rj ON rj.id = r.refund_journal_id
       WHERE r.id = ?`, [id]);
    if (!r) return fail(res, 404, 'Retur tidak ditemukan.');
    const [items] = await alfiPool.query(
      `SELECT i.id, i.item_id, i.item_name, i.unit, i.outlet_id, i.outlet_name, i.qty_buy, i.qty_return, i.price, i.amount, i.account_id, CONCAT(c.code, ' · ', c.name) AS account_label
       FROM tr_purchase_return_item i LEFT JOIN mst_coa c ON c.id = i.account_id WHERE i.return_id = ? ORDER BY i.id`, [id]);
    let proofs = [];
    try { proofs = JSON.parse(r.proof_files || '[]'); } catch { proofs = []; }
    res.json({
      data: {
        id: r.id, return_no: r.return_no, status: r.status, settlement: r.settlement, vendor_name: r.vendor_name, voucher_id: r.voucher_id, voucher_no: r.voucher_no, voucher_date: r.voucher_date,
        return_date: r.return_date_s, reason: r.reason, reason_code: r.reason_code, note: r.note, total_value: Number(r.total_value),
        receivable_label: r.receivable_label, bank_label: r.bank_label, bank_account_id: r.bank_account_id,
        success_date: r.success_date_s, success_note: r.success_note, journal_no: r.journal_no,
        refund_date: r.refund_date_s, refund_journal_no: r.refund_journal_no,
        pr_code: r.pr_code, po_no: r.po_no,
        proofs, items,
      },
    });
  } catch (e) {
    console.error('[return.get]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat detail retur.' });
  }
}

// ── Buat retur (status Diajukan: belum mengubah stok maupun jurnal) ──────────
export async function createReturn(req, res) {
  const files = req.files || [];
  const dropFiles = () => files.forEach((f) => fs.unlink(f.path, () => {}));
  try {
    let b;
    try { b = JSON.parse(req.body?.payload || '{}'); } catch { dropFiles(); return fail(res, 400, 'Data form tidak terbaca.'); }
    const voucherId = Number(b.voucher_id);
    if (!Number.isInteger(voucherId) || voucherId <= 0) { dropFiles(); return fail(res, 400, 'Pilih faktur pembelian terlebih dahulu.'); }
    if (!isDate(b.return_date)) { dropFiles(); return fail(res, 400, 'Tanggal retur wajib diisi.'); }
    if (!REASONS[b.reason_code]) { dropFiles(); return fail(res, 400, 'Pilih alasan retur.'); }
    if (!SETTLEMENTS.includes(b.settlement)) { dropFiles(); return fail(res, 400, 'Pilih cara penyelesaian (Refund ke rekening, Tukar barang, atau Saldo di vendor).'); }
    const note = clean(b.note, 500);
    if (b.reason_code === 'lain' && !note) { dropFiles(); return fail(res, 400, 'Alasan "Lainnya" wajib dijelaskan di kolom catatan.'); }
    for (const f of files) if (!validImage(f.path)) { dropFiles(); return fail(res, 422, 'Isi file tidak sesuai jenisnya. Unggah gambar JPG, PNG, atau WEBP yang asli.'); }

    const [[v]] = await alfiPool.query(`SELECT id, voucher_no, vendor_id, vendor_name FROM tr_purchase_voucher WHERE id = ?`, [voucherId]);
    if (!v) { dropFiles(); return fail(res, 404, 'Faktur tidak ditemukan.'); }

    const lines = Array.isArray(b.items) ? b.items : [];
    if (!lines.length) { dropFiles(); return fail(res, 400, 'Tambahkan minimal satu barang yang diretur.'); }

    // akun valid
    const accIds = [...new Set([...lines.map((l) => Number(l.account_id) || 0), Number(b.receivable_account_id) || 0, Number(b.bank_account_id) || 0].filter((x) => x > 0))];
    const [accs] = accIds.length ? await alfiPool.query(`SELECT id, code FROM mst_coa WHERE id IN (?) AND is_active = 1 AND (is_header IS NULL OR is_header = 0)`, [accIds]) : [[]];
    const accMap = Object.fromEntries(accs.map((a) => [a.id, a]));

    if (b.settlement === 'refund' || b.settlement === 'saldo') {
      if (!accMap[Number(b.receivable_account_id)]) { dropFiles(); return fail(res, 400, 'Pilih akun piutang retur.'); }
    }
    if (b.settlement === 'refund') {
      const bank = accMap[Number(b.bank_account_id)];
      if (!bank || !/^1-13\d\d$/.test(bank.code)) { dropFiles(); return fail(res, 400, 'Pilih rekening bank tujuan dana masuk.'); }
    }

    // barang: dari inventory POS; stok & batas qty dicek
    const clientItems = [];
    const bought = await fakturItems(voucherId);
    for (const l of lines) {
      const itemId = Number(l.item_id), outletId = Number(l.outlet_id);
      // qty beli, harga, dan akun (bila tercatat) selalu dari faktur, bukan dari kiriman browser
      const qtyBuy = bought[itemId]?.qty || 0, qtyRet = num(l.qty_return), price = bought[itemId]?.price || 0;
      const accountId = bought[itemId]?.account_id || Number(l.account_id);
      if (!itemId || !outletId) { dropFiles(); return fail(res, 400, 'Setiap barang harus memilih item dan gudang asal.'); }
      if (!bought[itemId]) { dropFiles(); return fail(res, 400, 'Barang yang diretur harus ada di faktur pembelian yang dipilih.'); }
      if (!qtyRet) { dropFiles(); return fail(res, 400, 'Qty retur wajib diisi (lebih dari 0) untuk semua barang.'); }
      if (qtyRet > qtyBuy) { dropFiles(); return fail(res, 400, 'Qty retur tidak boleh melebihi qty beli.'); }
      if (!bought[itemId].account_id && !accMap[accountId]) { dropFiles(); return fail(res, 400, 'Pilih akun asal pembelian untuk setiap barang.'); }
      clientItems.push({ itemId, outletId, qtyBuy, qtyRet, price, accountId });
    }
    const itemIds = [...new Set(clientItems.map((x) => x.itemId))];
    const [meta] = await myWaschenPool.query(
      `SELECT i.id, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id WHERE i.id IN (?)`, [itemIds]);
    const metaMap = Object.fromEntries(meta.map((m) => [m.id, m]));
    const [st] = await myWaschenPool.query(
      `SELECT s.item_id, s.outlet_id, s.qty_current, o.name AS outlet_name FROM tr_inventory_stock s JOIN mst_outlet o ON o.id = s.outlet_id
       WHERE s.is_active = 1 AND s.item_id IN (?)`, [itemIds]);
    const stockMap = Object.fromEntries(st.map((s) => [`${s.item_id}:${s.outlet_id}`, s]));
    const [ret] = await alfiPool.query(
      `SELECT ri.item_id, SUM(ri.qty_return) AS q FROM tr_purchase_return_item ri JOIN tr_purchase_return r ON r.id = ri.return_id WHERE r.voucher_id = ? AND ri.item_id IN (?) GROUP BY ri.item_id`,
      [voucherId, itemIds]);
    const retMap = Object.fromEntries(ret.map((x) => [x.item_id, Number(x.q)]));
    const perItem = {};
    for (const x of clientItems) {
      const m = metaMap[x.itemId];
      const s = stockMap[`${x.itemId}:${x.outletId}`];
      if (!m) { dropFiles(); return fail(res, 400, 'Ada barang yang tidak dikenali di inventory.'); }
      if (!s) { dropFiles(); return fail(res, 400, `${m.name}: tidak ada stok di gudang yang dipilih.`); }
      if (x.qtyRet > Number(s.qty_current)) { dropFiles(); return fail(res, 400, `${m.name}: stok di ${s.outlet_name} hanya ${Number(s.qty_current)}, tidak cukup untuk diretur ${x.qtyRet}.`); }
      perItem[x.itemId] = (perItem[x.itemId] || 0) + x.qtyRet;
      if (perItem[x.itemId] + (retMap[x.itemId] || 0) > x.qtyBuy + 1e-9) { dropFiles(); return fail(res, 400, `${m.name}: qty retur (termasuk retur sebelumnya ${retMap[x.itemId] || 0}) melebihi qty beli ${x.qtyBuy}.`); }
      x.name = m.name; x.unit = m.unit || null; x.outletName = s.outlet_name; x.amount = money(x.qtyRet * x.price);
    }
    const total = money(clientItems.reduce((a, x) => a + x.amount, 0));
    if (!total) { dropFiles(); return fail(res, 400, 'Harga barang wajib diisi supaya nilai retur terhitung.'); }

    const actor = req.user?.id ?? null;
    const conn = await alfiPool.getConnection();
    try {
      await conn.beginTransaction();
      const no = await nextNo(conn, 'RB', b.return_date);
      const itemName = clientItems.map((x) => x.name).join(', ').slice(0, 200);
      const [h] = await conn.query(
        `INSERT INTO tr_purchase_return (return_no, vendor_id, vendor_name, voucher_id, return_date, item_name, qty, reason, reason_code, note, proof_files, settlement, receivable_account_id, bank_account_id, total_value, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Diajukan', ?)`,
        [no, v.vendor_id, v.vendor_name, v.id, b.return_date, itemName, fx(clientItems.reduce((a, x) => a + x.qtyRet, 0)), REASONS[b.reason_code], b.reason_code, note || null,
          files.length ? JSON.stringify(files.map((f) => f.filename)) : null, b.settlement,
          b.settlement === 'tukar' ? null : Number(b.receivable_account_id) || null, b.settlement === 'refund' ? Number(b.bank_account_id) : null, fx(total), actor]
      );
      for (const x of clientItems) {
        await conn.query(
          `INSERT INTO tr_purchase_return_item (return_id, item_id, item_name, unit, outlet_id, outlet_name, qty_buy, qty_return, price, amount, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [h.insertId, x.itemId, x.name, x.unit, x.outletId, x.outletName, x.qtyBuy, x.qtyRet, fx(x.price), fx(x.amount), x.accountId]
        );
      }
      await conn.commit();
      res.json({ success: true, id: h.insertId, return_no: no, message: `Retur ${no} tersimpan (Diajukan). Tekan "Retur berhasil" setelah barang diserahkan ke vendor.` });
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  } catch (e) {
    dropFiles();
    console.error('[return.create]', e);
    res.status(500).json({ success: false, message: 'Gagal menyimpan retur pembelian.' });
  }
}

async function insertJournal(conn, { no, date, desc, source, ref, actor, debit, credits, total }) {
  const [j] = await conn.query(
    `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
     VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, NULL, ?, NOW())`,
    [no, date, desc.slice(0, 500), fx(total), actor, source, ref, actor]
  );
  let line = 1;
  await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, 0, ?, NULL)`, [j.insertId, line++, debit.account_id, fx(total), debit.memo.slice(0, 200)]);
  for (const c of credits) {
    await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, 0, ?, ?, NULL)`, [j.insertId, line++, c.account_id, fx(c.amount), c.memo.slice(0, 200)]);
  }
  return j.insertId;
}

// ── Retur berhasil: barang sudah diserahkan ke vendor ───────────────────────
// POST /purchasing/returns/:id/success { date, note }
export async function markSuccess(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return fail(res, 400, 'ID tidak valid.');
  const date = isDate(req.body?.date) ? req.body.date : todayWib();
  const note = clean(req.body?.note, 255);
  try {
    const me = await loadMe(req);
    const employeeId = me?.employee_id;
    if (!employeeId) return fail(res, 403, 'Petugas tidak dikenali, silakan masuk ulang.');
    const [[r]] = await alfiPool.query(`SELECT * FROM tr_purchase_return WHERE id = ?`, [id]);
    if (!r) return fail(res, 404, 'Retur tidak ditemukan.');
    if (r.status !== 'Diajukan') return fail(res, 409, 'Retur ini sudah berstatus Berhasil.');
    const [items] = await alfiPool.query(`SELECT * FROM tr_purchase_return_item WHERE return_id = ?`, [id]);
    if (!items.length) return fail(res, 400, 'Retur lama (tanpa daftar barang) tidak bisa diproses dengan tombol ini.');
    const lock = await dayLockMessage(date, []);
    if (lock) return fail(res, 400, lock);

    let debitId = null;
    if (r.settlement === 'utang') {
      const [[u]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE code = ? AND is_active = 1`, [UTANG_USAHA_CODE]);
      if (!u) return fail(res, 400, `Akun Utang Usaha (${UTANG_USAHA_CODE}) tidak ditemukan.`);
      debitId = u.id;
    } else if (r.settlement === 'refund' || r.settlement === 'saldo') {
      debitId = r.receivable_account_id;
      if (!debitId) return fail(res, 400, 'Akun piutang retur belum diisi pada retur ini.');
    }

    const actor = req.user?.id ?? null;
    const aconn = await alfiPool.getConnection();
    const pconn = await myWaschenPool.getConnection();
    try {
      await aconn.beginTransaction();
      await pconn.beginTransaction();
      // 1) stok gudang POS berkurang (dihentikan sementara bila saklar mati)
      for (const it of posStockWriteOn() ? items : []) {
        const [[s]] = await pconn.query(`SELECT id, qty_current FROM tr_inventory_stock WHERE outlet_id = ? AND item_id = ? AND is_active = 1 LIMIT 1 FOR UPDATE`, [it.outlet_id, it.item_id]);
        if (!s) throw Object.assign(new Error(`${it.item_name}: baris stok di ${it.outlet_name || 'gudang'} tidak ditemukan.`), { http: 409 });
        const before = Number(s.qty_current) || 0;
        const qty = Number(it.qty_return) || 0;
        if (before < qty) throw Object.assign(new Error(`${it.item_name}: stok di ${it.outlet_name || 'gudang'} kini ${before}, tidak cukup untuk diretur ${qty}.`), { http: 409 });
        const after = q3(before - qty);
        // qty_opening ikut turun (seperti Restock − SuperApp) agar tidak tertimpa hitung ulang Sisa di POS
        await pconn.query(`UPDATE tr_inventory_stock SET qty_opening = GREATEST(0, qty_opening - ?), qty_current = ?, updated_at = NOW() WHERE id = ?`, [qty, after, s.id]);
        await pconn.query(
          `INSERT INTO tr_inventory_log (outlet_id, item_id, stock_id, movement_type, qty, qty_before, qty_after, employee_id, reference_type, reference_id, notes)
           VALUES (?, ?, ?, 'Out', ?, ?, ?, ?, 'purchase_return', ?, ?)`,
          [it.outlet_id, it.item_id, s.id, q3(qty), before, after, employeeId, r.id, `Retur pembelian ${r.return_no}${note ? ' · ' + note : ''}`.slice(0, 250)]
        );
      }
      // 2) jurnal retur (tukar barang: tanpa arus uang, tidak dijurnal)
      let journalId = null;
      if (debitId) {
        const byAcc = new Map();
        for (const it of items) byAcc.set(it.account_id, (byAcc.get(it.account_id) || 0) + Number(it.amount));
        const credits = [...byAcc].map(([account_id, amount]) => ({ account_id, amount, memo: `Retur ${r.return_no}` }));
        const total = credits.reduce((a, c) => a + c.amount, 0);
        const label = r.settlement === 'utang' ? 'Potong utang' : r.settlement === 'saldo' ? 'Saldo di vendor' : 'Piutang retur';
        journalId = await insertJournal(aconn, {
          no: `JU-${r.return_no}`, date, desc: `Retur pembelian ${r.vendor_name} (${r.return_no})`, source: 'RETUR_BELI', ref: r.return_no, actor,
          debit: { account_id: debitId, memo: `${label} ${r.return_no}` }, credits, total,
        });
      }
      await aconn.query(
        `UPDATE tr_purchase_return SET status = 'Berhasil', success_date = ?, success_note = ?, success_by = ?, success_at = NOW(), journal_id = ? WHERE id = ?`,
        [date, note || null, actor, journalId, id]
      );
      await pconn.commit();
      await aconn.commit();
      res.json({ success: true, message: `Retur ${r.return_no} berhasil. ${posStockWriteOn() ? 'Stok gudang berkurang' : 'Stok POS belum dikurangi (penulisan stok POS dihentikan sementara)'}${journalId ? ' dan jurnal retur dibuat' : ''}.` });
    } catch (err) {
      await pconn.rollback().catch(() => {});
      await aconn.rollback().catch(() => {});
      if (err.http) return fail(res, err.http, err.message);
      throw err;
    } finally {
      pconn.release();
      aconn.release();
    }
  } catch (e) {
    console.error('[return.success]', e);
    res.status(500).json({ success: false, message: 'Gagal memproses retur berhasil.' });
  }
}

// ── Dana masuk (refund) ─────────────────────────────────────────────────────
// POST /purchasing/returns/:id/refund { date, bank_account_id? }:  Dr Bank  Cr piutang retur
export async function recordRefund(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return fail(res, 400, 'ID tidak valid.');
  const date = isDate(req.body?.date) ? req.body.date : todayWib();
  try {
    const [[r]] = await alfiPool.query(`SELECT * FROM tr_purchase_return WHERE id = ?`, [id]);
    if (!r) return fail(res, 404, 'Retur tidak ditemukan.');
    if (r.settlement !== 'refund') return fail(res, 400, 'Hanya retur dengan penyelesaian Refund yang punya dana masuk.');
    if (r.status !== 'Berhasil') return fail(res, 409, 'Tekan "Retur berhasil" dulu sebelum mencatat dana masuk.');
    if (r.refund_journal_id) return fail(res, 409, 'Dana masuk retur ini sudah dicatat.');
    const bankId = Number(req.body?.bank_account_id) || r.bank_account_id;
    const [[bank]] = await alfiPool.query(`SELECT id, code FROM mst_coa WHERE id = ? AND is_active = 1 AND (is_header IS NULL OR is_header = 0)`, [bankId]);
    if (!bank || !/^1-13\d\d$/.test(bank.code)) return fail(res, 400, 'Pilih rekening bank yang valid.');
    const lock = await dayLockMessage(date, []);
    if (lock) return fail(res, 400, lock);
    const total = Number(r.total_value);
    const actor = req.user?.id ?? null;
    const conn = await alfiPool.getConnection();
    try {
      await conn.beginTransaction();
      const journalId = await insertJournal(conn, {
        no: `JU-${r.return_no}-D`, date, desc: `Dana masuk retur pembelian ${r.vendor_name} (${r.return_no})`, source: 'RETUR_BELI_DANA', ref: r.return_no, actor,
        debit: { account_id: bank.id, memo: `Dana retur ${r.return_no}` }, credits: [{ account_id: r.receivable_account_id, amount: total, memo: `Pelunasan piutang retur ${r.return_no}` }], total,
      });
      await conn.query(`UPDATE tr_purchase_return SET bank_account_id = ?, refund_date = ?, refund_journal_id = ?, refund_by = ?, refund_at = NOW() WHERE id = ?`, [bank.id, date, journalId, actor, id]);
      await conn.commit();
      res.json({ success: true, message: `Dana masuk retur ${r.return_no} dicatat dan dijurnal.` });
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  } catch (e) {
    console.error('[return.refund]', e);
    res.status(500).json({ success: false, message: 'Gagal mencatat dana masuk.' });
  }
}
