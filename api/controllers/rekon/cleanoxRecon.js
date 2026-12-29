import { cleanoxPosPool, pool, currentBusiness } from "../../db/pool.js";
import { getBusinessConfig } from "../../config/businesses.js";
import { methodRole, SOURCE } from "../cleanox/cleanox.controller.js";

// ════════════════════════════════════════════════════════════════════════════
// REKONSILIASI — sumber transaksi internal untuk bisnis Cleanox (cleanox_pos, hanya baca).
// Bentuk baris sama dengan POS Waschen supaya ruang kerja, hasil, dan jurnal rekonsiliasi dipakai bersama
// (aiAgent/cleanox.md Tahap 6). Cleanox belum punya cabang: outlet_id = 0, tampil sebagai "Cleanox".
//   POS_CASH   : Tunai per nota (setoran ke BSI 1342); baris gabungan per hari hanya untuk pencocokan lama              → hasil: Dr Bank · Cr Kas Cleanox
//   POS_ONLINE : QRIS / EDC per nota (selisih = MDR); kunci 0|tanggal|metode|id nota    → hasil: Dr Bank (+ Beban MDR) · Cr Piutang QRIS/EDC
//   POS_TRF    : Transfer BSI per pembayaran (sudah Dr Bank lewat jurnal Transaksi Cleanox) → tanpa jurnal baru
// Transfer BCA, Saldo E-Payment, Compensation (Piutang Afiliasi) dan Collaboration tidak ikut: uangnya tidak
// masuk BSI 1342. Keputusan user 2026-12-11: QRIS dianggap masuk BSI 1342 (belum dipastikan), tunai disetor ke BSI 1342.
// ════════════════════════════════════════════════════════════════════════════

export const OUTLET_NAME = "Cleanox";
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const yymmdd = (d) => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10);
const ROLE_METHOD = { KAS: "Tunai", PIUTANG_QRIS: "QRIS", PIUTANG_EDC: "EDC", BANK: "Transfer" };

export const usesCleanoxPos = () => getBusinessConfig(currentBusiness())?.source === "cleanox-pos";

// Metode rekonsiliasi sebuah metode bayar cleanox_pos: Tunai | QRIS | EDC | Transfer | null (tidak lewat BSI 1342)
export const reconMethod = (m) => ROLE_METHOD[methodRole(m)] || null;

async function loadPayments(where, params) {
  const [rows] = await cleanoxPosPool.query(
    `SELECT p.id, p.transaction_id, p.amount, p.payment_kind, DATE_FORMAT(p.paid_date, '%Y-%m-%d') AS d, DATE_FORMAT(p.created_at, '%H:%i') AS jam,
            m.\`group\`, m.sub_group, m.code, COALESCE(m.label, m.name) AS method_label,
            t.transaction_no, t.customer_name
       FROM tr_transaction_payments p
       JOIN tr_transactions t ON t.id = p.transaction_id
       LEFT JOIN mst_payment_method m ON m.id = p.payment_method_id
      WHERE p.voided_at IS NULL AND ${where}
      ORDER BY p.paid_date, p.id`,
    params,
  );
  return rows.map((r) => ({ ...r, method: reconMethod(r) }));
}

// Baris internal untuk ruang kerja Rekonsiliasi transaksi
export async function cleanoxInternal({ from, to }) {
  const pays = (await loadPayments("DATE(p.paid_date) BETWEEN ? AND ?", [from, to])).filter((p) => p.method && Number(p.amount) > 0);
  // Satu baris per nota (beda nota/pelanggan tidak digabung). Tunai & QRIS/EDC: kunci 0|tanggal|metode|id nota.
  // Pencocokan lama yang sudah memakai baris gabungan (0|tanggal|metode, tunai: 0|tanggal) tetap dipertahankan apa adanya.
  const [legacyRows] = await pool.query(
    `SELECT DISTINCT i.ref_key FROM tr_recon_match_item i JOIN tr_recon_match m ON m.id = i.match_id AND m.undone_at IS NULL
      WHERE i.side = 'INTERNAL' AND i.ref_type IN ('POS_CASH','POS_ONLINE')`,
  );
  const legacy = new Set(legacyRows.map((r) => String(r.ref_key)));
  const groups = new Map();
  const items = [];
  for (const p of pays) {
    if (p.method === "Transfer") {
      items.push({
        ref_type: "POS_TRF", ref_key: String(p.id), date: p.d, ref: p.transaction_no, outlet_id: 0, outlet_name: OUTLET_NAME,
        desc: `Transfer pelanggan${p.customer_name ? ` — ${p.customer_name}` : ""}`, method: "Transfer", dir: "IN", amount: round2(p.amount),
        source: "POS Cleanox (hanya baca)", children: [], customer: p.customer_name || null, cx_notes: 0, cx_amount: 0,
      });
      continue;
    }
    const cash = p.method === "Tunai";
    const oldKey = cash ? `0|${p.d}` : `0|${p.d}|${p.method}`;
    const k = legacy.has(oldKey) ? oldKey : `${oldKey}${cash ? "|Tunai" : ""}|${p.transaction_id}`;
    const g = groups.get(k) || { key: k, d: p.d, method: p.method, amount: 0, notes: new Set(), per: k !== oldKey, no: p.transaction_no, customer: p.customer_name || null };
    g.amount += Number(p.amount);
    g.notes.add(p.transaction_id);
    groups.set(k, g);
  }
  for (const g of groups.values()) {
    const cash = g.method === "Tunai";
    const label = cash ? "tunai" : g.method;
    items.push({
      ref_type: cash ? "POS_CASH" : "POS_ONLINE",
      ref_key: g.key,
      date: g.d,
      ref: g.per ? g.no : `CLX-${cash ? "TUNAI" : g.method}-${yymmdd(g.d)}`,
      outlet_id: 0,
      outlet_name: OUTLET_NAME,
      desc: g.per
        ? `Penjualan ${label}${g.customer ? ` — ${g.customer}` : ""} (POS Cleanox, hanya baca)`
        : `Penjualan ${label} ${g.d.slice(8, 10)}/${g.d.slice(5, 7)} · ${g.notes.size} nota (POS Cleanox, hanya baca)`,
      method: g.method, dir: "IN", amount: round2(g.amount), source: "POS Cleanox (hanya baca)", children: [], customer: g.customer, cx_notes: 0, cx_amount: 0,
    });
  }
  return items;
}

// Pembayaran di balik satu baris internal (tombol rincian di ruang kerja)
export async function cleanoxPaymentsOf(type, key) {
  let pays = [];
  if (type === "POS_TRF") pays = await loadPayments("p.id = ?", [Number(key)]);
  else if (type === "POS_CASH" || type === "POS_ONLINE") {
    const [, d, m, tx] = String(key).split("|");
    const method = type === "POS_CASH" ? "Tunai" : m;
    const txId = tx;
    pays = (await loadPayments("DATE(p.paid_date) = ?", [d])).filter((p) => p.method === method && (!txId || String(p.transaction_id) === String(txId)));
  }
  return pays;
}

// Nota untuk baris POS_TRF di Hasil Rekonsiliasi: id pembayaran → { order_no, outlet_id, d }
export async function cleanoxTrfRefs(ids) {
  if (!ids.length) return new Map();
  const pays = await loadPayments("p.id IN (?)", [ids]);
  return new Map(pays.map((p) => [Number(p.id), { id: p.id, order_no: p.transaction_no, outlet_id: 0, d: p.d, customer: p.customer_name }]));
}

// Pembayaran di balik baris internal yang BELUM dijurnal (jurnal Transaksi Cleanox: CLX-DP-<id bayar> atau CLX-LN-<id nota>).
// Uang belum tercatat di Kas/Piutang QRIS/EDC/Bank → pencocokan belum boleh ditransfer ke GL.
export async function cleanoxUnjournaled(internal) {
  const pays = [];
  for (const i of internal) {
    if (!["POS_CASH", "POS_ONLINE", "POS_TRF"].includes(i.type)) continue;
    pays.push(...(await cleanoxPaymentsOf(i.type, i.ref_key)));
  }
  if (!pays.length) return null;
  const refs = [...new Set(pays.flatMap((p) => [`CLX-DP-${p.id}`, `CLX-LN-${p.transaction_id}`]))];
  const [rows] = await pool.query(
    `SELECT source_ref FROM tr_journal_entries WHERE source_type = ? AND status = 'POSTED' AND reverses_entry_id IS NULL AND source_ref IN (?)`,
    [SOURCE, refs],
  );
  const have = new Set(rows.map((r) => r.source_ref));
  const miss = pays.find((p) => !have.has(`CLX-DP-${p.id}`) && !have.has(`CLX-LN-${p.transaction_id}`));
  return miss
    ? `Jurnal Transaksi Cleanox untuk nota ${miss.transaction_no} (bayar ${miss.d}) belum ada. Cek di Transaksi Pendapatan (tanggal mulai jurnal / status Perlu dicek).`
    : null;
}

// ── Aging piutang pelanggan Cleanox ───────────────────────────────────────
// Nota yang belum lunas (bukan Cancelled), umur dari tanggal layanan. Sisa = tagihan − pembayaran yang tidak dibatalkan.
export async function cleanoxOpenNotes(asOf) {
  const [rows] = await cleanoxPosPool.query(
    `SELECT t.id, t.transaction_no, t.customer_name, t.customer_phone, t.status, t.payment_status, t.final_amount,
            DATE_FORMAT(t.service_date, '%Y-%m-%d') AS service_date,
            COALESCE((SELECT SUM(p.amount) FROM tr_transaction_payments p WHERE p.transaction_id = t.id AND p.voided_at IS NULL AND DATE(p.paid_date) <= ?), 0) AS paid
       FROM tr_transactions t
      WHERE t.status <> 'Cancelled' AND DATE(t.service_date) <= ?`,
    [asOf, asOf],
  );
  return rows
    .map((r) => ({ ...r, final_amount: round2(r.final_amount), paid: round2(r.paid), sisa: round2(Number(r.final_amount) - Number(r.paid)) }))
    .filter((r) => r.sisa > 0.5);
}
