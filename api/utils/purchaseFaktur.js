import { pool as alfiPool, myWaschenPool } from '../db/pool.js';
import { loadMe } from './pengajuanAccess.js';
import { posStockWriteOn } from './posStockGuard.js';
import { getWarehouseId, applyWhMovement } from './wmsStock.js';

// ═════════════════════════════════════════════════════════════════════════════
// FAKTUR PEMBELIAN — logika bersama (dari tab Faktur dan dari Bayar pengajuan)
//   · rincian barang (Inventory POS / item baru), gudang tujuan (0 = Gudang Sentral, selain itu cabang POS)
//   · akun biaya per item → dijumlah per akun menjadi baris Debit di Bayar pengajuan
//   · stok bertambah: gudang cabang → POS tr_inventory_stock + tr_inventory_log 'In' (izin user 2026-12-18);
//     Gudang Sentral = Warehouse Alora (sama dengan SuperApp) → tr_wh_stock + tr_wh_log di POS.
//     Barang di luar katalog inventory tidak bisa masuk gudang (faktur tetap tersimpan, stok tidak ditambah).
//   · faktur TIDAK membuat jurnal sendiri
// ═════════════════════════════════════════════════════════════════════════════

export const TERMINS = ['30 hari', '15 hari', 'COD'];
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const num = (v) => Math.max(0, Math.round((Number(v) || 0) * 1000) / 1000);
export const fx = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const q3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const yymm = (d) => `${String(d).slice(2, 4)}${String(d).slice(5, 7)}`;

export async function nextFakturNo(conn, dateStr) {
  const p = `FB-${yymm(dateStr)}-`;
  const [[r]] = await conn.query(`SELECT MAX(voucher_no) AS m FROM tr_purchase_voucher WHERE voucher_no LIKE ?`, [`${p}%`]);
  const n = r?.m ? Number(String(r.m).slice(p.length)) + 1 : 1;
  return `${p}${String(n).padStart(4, '0')}`;
}

/** Akun default per barang (alfi). { item_id: { account_id, code, name } } */
export async function defaultAccounts(itemIds) {
  const ids = [...new Set((itemIds || []).map(Number).filter((x) => x > 0))];
  if (!ids.length) return {};
  const [rows] = await alfiPool.query(
    `SELECT d.item_id, d.account_id, c.code, c.name FROM tr_item_account d JOIN mst_coa c ON c.id = d.account_id WHERE d.item_id IN (?)`, [ids]);
  return Object.fromEntries(rows.map((r) => [Number(r.item_id), { account_id: Number(r.account_id), code: r.code, name: r.name }]));
}

/**
 * Validasi payload faktur. fromPr = dibuat dari Bayar pengajuan (tanpa termin/bank; satu pengajuan satu faktur).
 * Mengembalikan { error } atau { data } berisi baris yang sudah dinormalisasi.
 */
export async function normalizeFaktur(b, { fromPr = false, prId = null } = {}) {
  const vendorName = clean(b?.vendor_name, 150);
  if (!vendorName) return { error: 'Pembayaran ke (vendor) wajib diisi.' };
  if (!isDate(b?.pay_date)) return { error: 'Tanggal faktur wajib diisi.' };
  const lines = Array.isArray(b?.items) ? b.items : [];
  if (!lines.length) return { error: 'Tambahkan minimal satu item.' };
  const refNo = clean(b?.ref_no, 60) || null;

  let termin = null;
  let bankId = null;
  if (!fromPr) {
    termin = TERMINS.includes(b?.termin) ? b.termin : null;
    if (!termin) return { error: 'Pilih termin (30 hari, 15 hari, atau COD).' };
    if (termin === 'COD') {
      bankId = Number(b.bank_account_id);
      if (!Number.isInteger(bankId) || bankId <= 0) return { error: 'Termin COD: pilih akun bank.' };
      const [[bank]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE id = ? AND code REGEXP '^1-13[0-9]{2}$' AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`, [bankId]);
      if (!bank) return { error: 'Termin COD: pilih akun bank yang valid.' };
    }
  } else if (prId) {
    const [[ex]] = await alfiPool.query(`SELECT voucher_no FROM tr_purchase_voucher WHERE pr_id = ? LIMIT 1`, [prId]);
    if (ex) return { error: `Pengajuan ini sudah punya faktur (${ex.voucher_no}). Satu pengajuan hanya boleh punya satu faktur.`, status: 409 };
  }
  if (refNo) {
    const [[dup]] = await alfiPool.query(`SELECT voucher_no FROM tr_purchase_voucher WHERE vendor_name = ? AND ref_no = ? LIMIT 1`, [vendorName, refNo]);
    if (dup) return { error: `No. pesanan ${refNo} untuk vendor ini sudah dipakai di faktur ${dup.voucher_no}.`, status: 409 };
  }

  const gudang = new Map([[0, 'Gudang Sentral']]);
  const [outs] = await myWaschenPool.query(`SELECT id, name FROM mst_outlet`);
  outs.forEach((o) => gudang.set(Number(o.id), o.name));

  const posIds = [...new Set(lines.map((l) => Number(l.item_id)).filter((x) => x > 0))];
  const posMap = {};
  if (posIds.length) {
    const [rows] = await myWaschenPool.query(`SELECT i.id, i.name, u.symbol AS unit FROM mst_inventory_item i LEFT JOIN mst_unit u ON u.id = i.unit_id WHERE i.id IN (?)`, [posIds]);
    rows.forEach((r) => { posMap[Number(r.id)] = r; });
  }
  const defaults = await defaultAccounts(posIds);

  const accIds = [...new Set(lines.map((l) => Number(l.account_id)).filter((x) => x > 0))];
  const accMap = {};
  if (accIds.length) {
    const [rows] = await alfiPool.query(`SELECT id, code, name FROM mst_coa WHERE id IN (?) AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`, [accIds]);
    rows.forEach((r) => { accMap[Number(r.id)] = r; });
  }

  const items = [];
  for (const l of lines) {
    const itemId = Number(l.item_id) > 0 ? Number(l.item_id) : null;
    const pos = itemId ? posMap[itemId] : null;
    if (itemId && !pos) return { error: 'Ada barang yang tidak dikenali di Inventory.' };
    const name = pos ? pos.name : clean(l.item_name, 200);
    if (!name) return { error: 'Nama item wajib diisi pada setiap baris.' };
    const unit = pos ? pos.unit || null : clean(l.unit, 30) || null;
    const outletId = Number(l.outlet_id);
    if (!gudang.has(outletId)) return { error: `${name}: pilih gudang tujuan.` };
    if (!itemId && outletId !== 0) return { error: `${name}: item baru (belum ada di Inventory POS) hanya bisa dikirim ke Gudang Sentral.` };
    const qty = num(l.qty);
    const price = Math.round((Number(l.price) || 0) * 100) / 100;
    if (!qty) return { error: `${name}: qty wajib lebih dari 0.` };
    if (!(price > 0)) return { error: `${name}: harga satuan wajib diisi.` };
    const accountId = Number(l.account_id) > 0 ? Number(l.account_id) : itemId ? defaults[itemId]?.account_id : null;
    if (!accountId) return { error: `${name}: pilih akun biaya untuk item ini.` };
    if (Number(l.account_id) > 0 && !accMap[accountId]) return { error: `${name}: akun biaya tidak valid.` };
    items.push({ itemId, name, unit, outletId, outletName: gudang.get(outletId), qty, price, amount: Math.round(qty * price * 100) / 100, accountId, hadDefault: !!(itemId && defaults[itemId]) });
  }
  const total = Math.round(items.reduce((a, x) => a + x.amount, 0) * 100) / 100;
  return { data: { vendorName, vendorId: Number(b.vendor_id) > 0 ? Number(b.vendor_id) : null, refNo, payDate: b.pay_date, termin, bankId, note: clean(b.note, 255) || null, items, total } };
}

/** Baris Debit dari faktur: nominal per akun (dijumlah). [{ account_id, nominal }] */
export function fakturDebitLines(data) {
  const m = new Map();
  for (const it of data.items) m.set(it.accountId, Math.round(((m.get(it.accountId) || 0) + it.amount) * 100) / 100);
  return [...m].map(([account_id, nominal]) => ({ account_id, nominal }));
}

/** Simpan faktur + tambah stok. Dua database tidak bisa satu transaksi: POS di-commit dulu, lalu alfi. */
export async function saveFaktur(data, { prId = null, prCode = null, diffReason = null, req }) {
  const me = await loadMe(req);
  const employeeId = me?.employee_id;
  const needPos = data.items.some((x) => x.outletId > 0);
  if (needPos && !employeeId) throw Object.assign(new Error('Petugas tidak dikenali, silakan masuk ulang.'), { http: 403 });
  const actor = req.user?.id ?? null;

  const aconn = await alfiPool.getConnection();
  const pconn = await myWaschenPool.getConnection();
  try {
    await aconn.beginTransaction();
    await pconn.beginTransaction();
    const no = await nextFakturNo(aconn, data.payDate);
    let posSkipped = 0;
    const skipped = [];
    const noStock = [];
    const warehouseId = posStockWriteOn() && data.items.some((x) => !x.outletId && x.itemId) ? await getWarehouseId() : null;
    const [h] = await aconn.query(
      `INSERT INTO tr_purchase_voucher (voucher_no, pr_id, pr_code, vendor_id, vendor_name, ref_no, bank_account_id, pay_date, termin, amount, note, diff_reason, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, prId, prCode, data.vendorId, data.vendorName, data.refNo, data.bankId, data.payDate, data.termin, fx(data.total), data.note, diffReason, actor]
    );
    for (const x of data.items) {
      await aconn.query(
        `INSERT INTO tr_purchase_voucher_item (voucher_id, item_id, item_name, unit, outlet_id, outlet_name, qty, price, amount, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [h.insertId, x.itemId, x.name, x.unit, x.outletId, x.outletName, x.qty, fx(x.price), fx(x.amount), x.accountId]
      );
      await aconn.query(
        `INSERT INTO tr_purchase_voucher_line (voucher_id, invoice_no, item_name, invoice_date, total, outstanding, discount, pay_amount) VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
        [h.insertId, no, `${x.name} ×${x.qty}`.slice(0, 200), data.payDate, fx(x.amount), fx(x.amount)]
      );
      // akun default barang: hanya diisi bila belum ada (tidak menimpa pilihan sebelumnya)
      if (x.itemId && !x.hadDefault) {
        await aconn.query(`INSERT IGNORE INTO tr_item_account (item_id, account_id, updated_by) VALUES (?, ?, ?)`, [x.itemId, x.accountId, actor]);
      }
      // stok bertambah
      if ((x.outletId > 0 || x.itemId) && !posStockWriteOn()) {
        posSkipped += 1; // penulisan stok POS (cabang & Gudang Sentral) dihentikan sementara; faktur tetap tersimpan di alfi
        skipped.push(x.name);
      } else if (x.outletId > 0) {
        const [[s]] = await pconn.query(`SELECT id, qty_current FROM tr_inventory_stock WHERE outlet_id = ? AND item_id = ? AND is_active = 1 LIMIT 1 FOR UPDATE`, [x.outletId, x.itemId]);
        if (!s) throw Object.assign(new Error(`${x.name}: belum terdaftar di stok ${x.outletName}.`), { http: 409 });
        const before = Number(s.qty_current) || 0;
        const after = q3(before + x.qty);
        // qty_opening ikut naik (seperti Restock SuperApp): POS menghitung ulang Sisa = qty_opening − Σ pemakaian harian,
        // jadi tambahan yang hanya ke qty_current akan hilang di input pemakaian berikutnya.
        await pconn.query(`UPDATE tr_inventory_stock SET qty_opening = qty_opening + ?, qty_current = ?, updated_at = NOW() WHERE id = ?`, [x.qty, after, s.id]);
        await pconn.query(
          `INSERT INTO tr_inventory_log (outlet_id, item_id, stock_id, movement_type, qty, qty_before, qty_after, employee_id, reference_type, reference_id, notes)
           VALUES (?, ?, ?, 'In', ?, ?, ?, ?, 'purchase_voucher', ?, ?)`,
          [x.outletId, x.itemId, s.id, x.qty, before, after, employeeId, h.insertId, `Faktur pembelian ${no}`]
        );
      } else if (x.itemId) {
        await applyWhMovement(pconn, {
          warehouseId, itemId: x.itemId, movement: 'IN', qty: x.qty, unitPrice: x.price,
          referenceType: 'purchase_voucher', referenceId: h.insertId, employeeId: employeeId || null, notes: `Faktur pembelian ${no}`,
        });
      } else {
        noStock.push(x.name);
      }
    }
    await pconn.commit();
    await aconn.commit();
    const stockNote = (noStock.length ? ` Stok gudang tidak ditambah untuk barang di luar katalog inventory: ${noStock.join(', ')}.` : '')
      + (skipped.length ? ` Stok belum ditambah (penulisan stok ke POS dihentikan sementara): ${skipped.join(', ')}.` : '');
    return { id: h.insertId, voucher_no: no, pos_stock_skipped: posSkipped, stock_note: stockNote };
  } catch (err) {
    await pconn.rollback().catch(() => {});
    await aconn.rollback().catch(() => {});
    throw err;
  } finally {
    pconn.release();
    aconn.release();
  }
}
