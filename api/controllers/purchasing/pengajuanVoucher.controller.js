import { mainPool, myWaschenPool, pool as alfiPool } from '../../db/pool.js';
import { dayLockMessage } from '../../utils/dayLock.js';
import { normalizeFaktur, saveFaktur, defaultAccounts } from '../../utils/purchaseFaktur.js';
import { listAllVendors, getVendor, hasVendorSource } from '../../utils/vendorSources.js';

// ════════════════════════════════════════════════════════════════════════════
// PEMBELIAN › FAKTUR PEMBELIAN (pembayaran ke vendor) & RETUR PEMBELIAN
// Disimpan HANYA di database alfi. SuperApp hanya dibaca (daftar vendor, kode PR) — tidak ada tulis ke SuperApp.
// Faktur: jurnal otomatis Debit Utang Usaha (2-1100), Kredit akun bank/kas pilihan.
// ════════════════════════════════════════════════════════════════════════════

const UTANG_USAHA_CODE = '2-1100';
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const num = (v) => Math.max(0, Math.round((Number(v) || 0) * 100) / 100);
const fx = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const yymm = (d) => `${String(d).slice(2, 4)}${String(d).slice(5, 7)}`;

async function nextNo(pool, table, col, prefix, dateStr) {
  const p = `${prefix}-${yymm(dateStr)}-`;
  const [[r]] = await pool.query(`SELECT MAX(${col}) AS m FROM ${table} WHERE ${col} LIKE ?`, [`${p}%`]);
  const n = r?.m ? Number(String(r.m).slice(p.length)) + 1 : 1;
  return `${p}${String(n).padStart(4, '0')}`;
}

// GET /purchasing/vendors — vendor semua unit bisnis (baca saja)
export async function listVendors(_req, res) {
  try {
    res.json({ data: await listAllVendors() });
  } catch (e) {
    console.error('[voucher.listVendors]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat vendor.' });
  }
}

// GET /purchasing/pr-lookup?search= — cari kode PR SuperApp (baca saja) untuk isian otomatis Retur
export async function lookupPr(req, res) {
  try {
    const s = clean(req.query.search, 60);
    const withSource = await hasVendorSource();
    const [rows] = await mainPool.query(
      `SELECT pr.pr_id, pr.pr_code, DATE_FORMAT(pr.tanggal_pengajuan, '%Y-%m-%d') AS pr_date, pr.nama_barang, pr.qty,
              pr.vendor_id, NULLIF(pr.vendor, '') AS vendor_name,
              ${withSource ? 'pr.vendor_source' : 'NULL'} AS vendor_source,
              pr.status,
              DATE_FORMAT(COALESCE(pr.approved_ga_at, pr.approved_finance_at, pr.created_at), '%Y-%m-%d') AS po_date
       FROM tr_purchase_request pr
       WHERE pr.is_deleted = 0 AND pr.type = 'pengajuan' AND (pr.pr_code LIKE ? OR pr.nama_barang LIKE ?)
       ORDER BY pr.created_at DESC LIMIT 20`,
      [`%${s}%`, `%${s}%`]
    );
    for (const r of rows) {
      if (!r.vendor_name && r.vendor_id) r.vendor_name = (await getVendor(r.vendor_source, r.vendor_id))?.nama_vendor || null;
    }
    // PO di SuperApp = dokumen "Purchase Order" (Lihat/Cetak PO) berisi kode PR; tersedia untuk pengajuan status >= 4.
    // Tidak ada kolom nomor PO terpisah: No PO = kode PR, Tanggal PO = tanggal approve GA/Finance (sama dengan yang tercetak).
    res.json({ data: rows.map((r) => ({ ...r, po_no: Number(r.status) >= 4 && Number(r.status) !== 9 ? r.pr_code : null, po_date: Number(r.status) >= 4 && Number(r.status) !== 9 ? r.po_date : null })) });
  } catch (e) {
    console.error('[voucher.lookupPr]', e);
    res.status(500).json({ success: false, message: 'Gagal mencari PR.' });
  }
}

// ── Faktur Pembelian ────────────────────────────────────────────────────────
export async function listVouchers(req, res) {
  try {
    const where = ['1=1'];
    const params = [];
    if (isDate(req.query.date_from)) { where.push('v.pay_date >= ?'); params.push(req.query.date_from); }
    if (isDate(req.query.date_to)) { where.push('v.pay_date <= ?'); params.push(req.query.date_to); }
    const s = clean(req.query.search, 80);
    if (s) {
      where.push(`(v.voucher_no LIKE ? OR v.vendor_name LIKE ? OR EXISTS (SELECT 1 FROM tr_purchase_voucher_line l WHERE l.voucher_id = v.id AND (l.item_name LIKE ? OR l.invoice_no LIKE ?)))`);
      params.push(`%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`);
    }
    const [rows] = await alfiPool.query(
      `SELECT v.id, v.voucher_no, v.vendor_name, v.ref_no, v.termin, DATE_FORMAT(v.pay_date, '%Y-%m-%d') AS pay_date, v.amount, v.note, v.journal_id,
              c.code AS bank_code, c.name AS bank_name,
              (SELECT COUNT(*) FROM tr_purchase_voucher_line l WHERE l.voucher_id = v.id) AS line_count,
              (SELECT GROUP_CONCAT(l.item_name SEPARATOR ', ') FROM tr_purchase_voucher_line l WHERE l.voucher_id = v.id) AS items
       FROM tr_purchase_voucher v LEFT JOIN mst_coa c ON c.id = v.bank_account_id
       WHERE ${where.join(' AND ')} ORDER BY v.pay_date DESC, v.id DESC LIMIT 500`,
      params
    );
    res.json({ data: rows });
  } catch (e) {
    console.error('[voucher.list]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat faktur pembelian.' });
  }
}

// GET /purchasing/voucher-lines — daftar faktur (per baris) seperti kolom Faktur di aplikasi acuan
export async function listVoucherLines(req, res) {
  try {
    const where = ['1=1'];
    const params = [];
    if (isDate(req.query.date_from)) { where.push('v.pay_date >= ?'); params.push(req.query.date_from); }
    if (isDate(req.query.date_to)) { where.push('v.pay_date <= ?'); params.push(req.query.date_to); }
    const s = clean(req.query.search, 80);
    if (s) { where.push('(l.item_name LIKE ? OR l.invoice_no LIKE ? OR v.vendor_name LIKE ?)'); params.push(`%${s}%`, `%${s}%`, `%${s}%`); }
    const [rows] = await alfiPool.query(
      `SELECT l.id, v.id AS voucher_id, v.voucher_no, v.vendor_name, l.invoice_no, l.item_name,
              DATE_FORMAT(l.invoice_date, '%Y-%m-%d') AS invoice_date, l.total, l.outstanding, l.discount, l.pay_amount
       FROM tr_purchase_voucher_line l JOIN tr_purchase_voucher v ON v.id = l.voucher_id
       WHERE ${where.join(' AND ')} ORDER BY v.pay_date DESC, l.id DESC LIMIT 1000`,
      params
    );
    res.json({ data: rows });
  } catch (e) {
    console.error('[voucher.lines]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat daftar faktur.' });
  }
}

export async function getVoucher(req, res) {
  try {
    const id = Number(req.params.id);
    const [[v]] = await alfiPool.query(
      `SELECT v.*, DATE_FORMAT(v.pay_date, '%Y-%m-%d') AS pay_date, c.code AS bank_code, c.name AS bank_name
       FROM tr_purchase_voucher v LEFT JOIN mst_coa c ON c.id = v.bank_account_id WHERE v.id = ?`,
      [id]
    );
    if (!v) return res.status(404).json({ success: false, message: 'Faktur tidak ditemukan.' });
    const [lines] = await alfiPool.query(
      `SELECT id, invoice_no, item_name, DATE_FORMAT(invoice_date, '%Y-%m-%d') AS invoice_date, total, outstanding, discount, pay_amount
       FROM tr_purchase_voucher_line WHERE voucher_id = ? ORDER BY id`,
      [id]
    );
    const [[je]] = v.journal_id ? await alfiPool.query(`SELECT entry_no FROM tr_journal_entries WHERE id = ?`, [v.journal_id]) : [[null]];
    res.json({ data: { ...v, entry_no: je?.entry_no || null }, lines });
  } catch (e) {
    console.error('[voucher.get]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat faktur.' });
  }
}

// GET /purchasing/vouchers/next-no?date= — nomor faktur berikutnya (hanya pratinjau di form)
export async function nextVoucherNo(req, res) {
  try {
    const d = isDate(req.query.date) ? req.query.date : new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    res.json({ voucher_no: await nextNo(alfiPool, 'tr_purchase_voucher', 'voucher_no', 'FB', d) });
  } catch (e) {
    console.error('[voucher.nextNo]', e);
    res.status(500).json({ success: false, message: 'Gagal membuat nomor faktur.' });
  }
}

// GET /purchasing/inventory-items?search= — daftar nama barang Inventory (POS, baca saja) untuk kolom Nama item
export async function listInventoryItems(req, res) {
  try {
    const s = clean(req.query.search, 60);
    const [rows] = await myWaschenPool.query(
      `SELECT i.id, i.code, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id
       WHERE i.is_active = 1 AND (? = '' OR i.name LIKE ? OR i.code LIKE ?) ORDER BY i.name LIMIT 40`,
      [s, `%${s}%`, `%${s}%`]
    );
    const def = await defaultAccounts(rows.map((r) => r.id));
    res.json({ data: rows.map((r) => ({ ...r, account_id: def[r.id]?.account_id ?? null, account_code: def[r.id]?.code ?? null, account_name: def[r.id]?.name ?? null })) });
  } catch (e) {
    console.error('[voucher.inventoryItems]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat daftar barang.' });
  }
}

// GET /purchasing/gudang — Gudang Sentral (belum ada di POS) + cabang (mst_outlet POS)
export async function listGudang(_req, res) {
  try {
    const [rows] = await myWaschenPool.query(`SELECT id, name FROM mst_outlet WHERE is_active = 1 ORDER BY id`);
    res.json({ data: [{ id: 0, name: 'Gudang Sentral' }, ...rows.map((r) => ({ id: Number(r.id), name: r.name }))] });
  } catch (e) {
    console.error('[voucher.gudang]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat daftar gudang.' });
  }
}

// POST /purchasing/vouchers — Faktur Pembelian: rincian barang + akun + termin. Bank hanya untuk COD.
// Mencatat faktur + menambah stok gudang tujuan; tidak membuat jurnal sendiri.
export async function createVoucher(req, res) {
  try {
    const r = await normalizeFaktur(req.body || {}, { fromPr: false });
    if (r.error) return res.status(r.status || 400).json({ success: false, message: r.error });
    const out = await saveFaktur(r.data, { req });
    res.json({ success: true, id: out.id, voucher_no: out.voucher_no, message: `Faktur ${out.voucher_no} tersimpan.${out.pos_stock_skipped ? ' Stok gudang cabang di POS belum ditambah (penulisan stok POS dihentikan sementara).' : ''}${out.stock_note || ''}` });
  } catch (e) {
    console.error('[voucher.create]', e);
    res.status(e.http || 500).json({ success: false, message: e.http ? e.message : 'Gagal menyimpan faktur pembelian.' });
  }
}
