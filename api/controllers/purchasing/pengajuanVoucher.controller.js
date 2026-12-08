import { mainPool, pool as alfiPool } from '../../db/pool.js';
import { dayLockMessage } from '../../utils/dayLock.js';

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

// GET /purchasing/vendors — daftar vendor SuperApp (baca saja)
export async function listVendors(_req, res) {
  try {
    const [rows] = await mainPool.query(`SELECT id AS vendor_id, nama_vendor FROM mst_vendor WHERE status = 'AKTIF' ORDER BY nama_vendor`);
    res.json({ data: rows });
  } catch (e) {
    console.error('[voucher.listVendors]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat vendor.' });
  }
}

// GET /purchasing/pr-lookup?search= — cari kode PR SuperApp (baca saja) untuk isian otomatis Retur
export async function lookupPr(req, res) {
  try {
    const s = clean(req.query.search, 60);
    const [rows] = await mainPool.query(
      `SELECT pr.pr_id, pr.pr_code, DATE_FORMAT(pr.tanggal_pengajuan, '%Y-%m-%d') AS pr_date, pr.nama_barang, pr.qty,
              pr.vendor_id, COALESCE(NULLIF(pr.vendor, ''), v.nama_vendor) AS vendor_name,
              pr.status,
              DATE_FORMAT(COALESCE(pr.approved_ga_at, pr.approved_finance_at, pr.created_at), '%Y-%m-%d') AS po_date
       FROM tr_purchase_request pr LEFT JOIN mst_vendor v ON v.id = pr.vendor_id
       WHERE pr.is_deleted = 0 AND pr.type = 'pengajuan' AND (pr.pr_code LIKE ? OR pr.nama_barang LIKE ?)
       ORDER BY pr.created_at DESC LIMIT 20`,
      [`%${s}%`, `%${s}%`]
    );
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
      `SELECT v.id, v.voucher_no, v.vendor_name, DATE_FORMAT(v.pay_date, '%Y-%m-%d') AS pay_date, v.amount, v.note, v.journal_id,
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

export async function createVoucher(req, res) {
  const b = req.body || {};
  const vendorName = clean(b.vendor_name, 150);
  const vendorId = Number(b.vendor_id) > 0 ? Number(b.vendor_id) : null;
  const bankId = Number(b.bank_account_id);
  if (!vendorName) return res.status(400).json({ success: false, message: 'Pembayaran ke (vendor) wajib diisi.' });
  const itemName = clean(b.item_name, 200);
  if (!itemName) return res.status(400).json({ success: false, message: 'Nama item wajib diisi.' });
  if (!Number.isInteger(bankId) || bankId <= 0) return res.status(400).json({ success: false, message: 'Bank / akun kas wajib dipilih.' });
  if (!isDate(b.pay_date)) return res.status(400).json({ success: false, message: 'Tanggal bayar wajib diisi.' });
  // Satu pembayaran = satu baris faktur (No. Faktur = nomor otomatis alfi)
  const amount = num(b.amount);
  if (!amount) return res.status(400).json({ success: false, message: 'Nilai pembayaran wajib diisi.' });

  try {
    // Hanya akun Bank (kelompok 1-13xx)
    const [[bank]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE id = ? AND code REGEXP '^1-13[0-9]{2}$' AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`, [bankId]);
    if (!bank) return res.status(400).json({ success: false, message: 'Pilih akun Bank yang valid.' });
    const [[utang]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE code = ? AND is_active = 1`, [UTANG_USAHA_CODE]);
    if (!utang) return res.status(400).json({ success: false, message: `Akun Utang Usaha (${UTANG_USAHA_CODE}) tidak ditemukan.` });
    if (utang.id === bankId) return res.status(400).json({ success: false, message: 'Akun bank tidak boleh sama dengan Utang Usaha.' });
    const lock = await dayLockMessage(b.pay_date, []);
    if (lock) return res.status(400).json({ success: false, message: lock });

    const actor = req.user?.id ?? null;
    const conn = await alfiPool.getConnection();
    try {
      await conn.beginTransaction();
      const no = await nextNo(conn, 'tr_purchase_voucher', 'voucher_no', 'FP', b.pay_date);
      const [h] = await conn.query(
        `INSERT INTO tr_purchase_voucher (voucher_no, vendor_id, vendor_name, bank_account_id, pay_date, amount, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [no, vendorId, vendorName, bankId, b.pay_date, fx(amount), clean(b.note, 255) || null, actor]
      );
      await conn.query(
        `INSERT INTO tr_purchase_voucher_line (voucher_id, invoice_no, item_name, invoice_date, total, outstanding, discount, pay_amount) VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
        [h.insertId, no, itemName, b.pay_date, fx(amount), fx(amount)]
      );
      const entryNo = `JU-${no}`;
      const [j] = await conn.query(
        `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
         VALUES (?, ?, ?, 'POSTED', ?, ?, 'FAKTUR_BELI', ?, NULL, ?, NOW())`,
        [entryNo, b.pay_date, `Pembayaran vendor ${vendorName} (${no})`.slice(0, 500), fx(amount), actor, no, actor]
      );
      await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, 1, ?, ?, 0, ?, NULL)`, [j.insertId, utang.id, fx(amount), `Bayar utang ${vendorName}`.slice(0, 200)]);
      await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, 2, ?, 0, ?, ?, NULL)`, [j.insertId, bankId, fx(amount), `Pembayaran ${no}`.slice(0, 200)]);
      await conn.query(`UPDATE tr_purchase_voucher SET journal_id = ? WHERE id = ?`, [j.insertId, h.insertId]);
      await conn.commit();
      res.json({ success: true, id: h.insertId, voucher_no: no, entry_no: entryNo, message: `Faktur ${no} tersimpan dan dijurnal (${entryNo}).` });
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  } catch (e) {
    console.error('[voucher.create]', e);
    res.status(500).json({ success: false, message: 'Gagal menyimpan faktur pembelian.' });
  }
}

// ── Retur Pembelian ─────────────────────────────────────────────────────────
export async function listReturns(req, res) {
  try {
    const where = ['1=1'];
    const params = [];
    const s = clean(req.query.search, 80);
    if (s) {
      where.push('(return_no LIKE ? OR vendor_name LIKE ? OR item_name LIKE ? OR pr_code LIKE ? OR po_no LIKE ?)');
      params.push(...Array(5).fill(`%${s}%`));
    }
    if (isDate(req.query.date_from)) { where.push('DATE(created_at) >= ?'); params.push(req.query.date_from); }
    if (isDate(req.query.date_to)) { where.push('DATE(created_at) <= ?'); params.push(req.query.date_to); }
    const [rows] = await alfiPool.query(
      `SELECT id, return_no, vendor_name, item_name, qty, reason, pr_code, DATE_FORMAT(pr_date, '%Y-%m-%d') AS pr_date, po_no, DATE_FORMAT(po_date, '%Y-%m-%d') AS po_date,
              DATE_FORMAT(created_at, '%Y-%m-%d') AS created_date
       FROM tr_purchase_return WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 500`,
      params
    );
    res.json({ data: rows });
  } catch (e) {
    console.error('[return.list]', e);
    res.status(500).json({ success: false, message: 'Gagal memuat retur pembelian.' });
  }
}

export async function createReturn(req, res) {
  const b = req.body || {};
  const vendorName = clean(b.vendor_name, 150);
  const item = clean(b.item_name, 200);
  const reason = clean(b.reason, 500);
  const qty = num(b.qty);
  if (!vendorName) return res.status(400).json({ success: false, message: 'Nama vendor wajib diisi.' });
  if (!item) return res.status(400).json({ success: false, message: 'Item wajib diisi.' });
  if (!qty) return res.status(400).json({ success: false, message: 'Qty wajib diisi.' });
  if (!reason) return res.status(400).json({ success: false, message: 'Alasan retur wajib diisi.' });
  try {
    const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const no = await nextNo(alfiPool, 'tr_purchase_return', 'return_no', 'RP', today);
    const [r] = await alfiPool.query(
      `INSERT INTO tr_purchase_return (return_no, vendor_id, vendor_name, item_name, qty, reason, pr_code, pr_date, po_no, po_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, Number(b.vendor_id) > 0 ? Number(b.vendor_id) : null, vendorName, item, fx(qty), reason, clean(b.pr_code, 40) || null,
        isDate(b.pr_date) ? b.pr_date : null, clean(b.po_no, 60) || null, isDate(b.po_date) ? b.po_date : null, req.user?.id ?? null]
    );
    res.json({ success: true, id: r.insertId, return_no: no, message: `Retur ${no} tersimpan.` });
  } catch (e) {
    console.error('[return.create]', e);
    res.status(500).json({ success: false, message: 'Gagal menyimpan retur pembelian.' });
  }
}
