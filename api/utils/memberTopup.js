import { myWaschenPool } from "../db/pool.js";

// ═════════════════════════════════════════════════════════════════
// TOP UP MEMBERSHIP dari POS (baca saja) — dipakai Rekonsiliasi Top Up Membership
//   Sumber = tr_customer_deposit (wallet 'Member', type 'Topup') yang punya metode bayar nyata dan foto bukti.
//   Top up berstatus "Lunas" / "Smartlink" / "-" adalah hasil migrasi dari Smartlink (tanpa kasir, sampai 2026-11-26)
//   dan tidak direkon (keputusan user 2026-12-31).
//   amount di POS = saldo member (uang bayar + bonus). Uang yang masuk bank = "Bayar Rp ..." di catatan.
// ═════════════════════════════════════════════════════════════════

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Angka rupiah di catatan POS, mis. "Bayar Rp 1.000.000" → 1000000
function payAmount(notes) {
  const m = /Bayar\s+Rp\s*([\d.]+)/i.exec(String(notes || ""));
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// "Transfer Bank (BCA 7402509743 a/n RAHMI SOLEHAH)" → "Transfer BCA"; metode lain dipakai apa adanya
export function topupMethodLabel(raw) {
  const s = String(raw || "").trim();
  const t = /^Transfer Bank\s*\(\s*(BCA|BSI|BNI|BRI|MANDIRI)/i.exec(s);
  if (t) return `Transfer ${t[1].toUpperCase()}`;
  return s.replace(/\s*-\s*Debit Card$/i, "").trim() || "-";
}

const REAL_TOPUP = `d.wallet = 'Member' AND d.type = 'Topup' AND d.payment_method IS NOT NULL AND TRIM(d.payment_method) NOT IN ('', '-', 'Lunas', 'Smartlink')
  AND d.payment_proof_url IS NOT NULL AND d.payment_proof_url <> ''`;

// Top up nyata. ids (opsional) = id tertentu (tanpa batas tanggal); selain itu dibatasi from/to (tanggal top up) dan cabang.
export async function loadPosTopups({ from, to, outletId = null, ids = null } = {}) {
  let rows = [];
  if (ids) {
    if (!ids.length) return [];
    [rows] = await myWaschenPool.query(
      `SELECT d.id, d.customer_id, d.outlet_id, d.amount, d.payment_method, d.payment_proof_url, d.notes, DATE_FORMAT(d.created_at,'%Y-%m-%d') AS d, c.name AS customer, c.phone
       FROM tr_customer_deposit d LEFT JOIN mst_customer c ON c.id = d.customer_id WHERE ${REAL_TOPUP} AND d.id IN (?)`,
      [ids]
    );
  } else {
    [rows] = await myWaschenPool.query(
      `SELECT d.id, d.customer_id, d.outlet_id, d.amount, d.payment_method, d.payment_proof_url, d.notes, DATE_FORMAT(d.created_at,'%Y-%m-%d') AS d, c.name AS customer, c.phone
       FROM tr_customer_deposit d LEFT JOIN mst_customer c ON c.id = d.customer_id
       WHERE ${REAL_TOPUP} AND d.created_at >= ? AND d.created_at < DATE_ADD(?, INTERVAL 1 DAY)${outletId ? " AND d.outlet_id = ?" : ""} ORDER BY d.created_at, d.id`,
      [from, to, ...(outletId ? [outletId] : [])]
    );
  }
  return rows.map((r) => {
    const saldo = r2(r.amount);
    const paid = payAmount(r.notes);
    const pay = paid && paid <= saldo + 0.5 ? r2(paid) : saldo; // catatan tidak terbaca → anggap sama dengan saldo
    return {
      id: Number(r.id), customer_id: Number(r.customer_id) || null, customer: r.customer || null, phone: r.phone || null,
      outlet_id: Number(r.outlet_id), date: r.d, saldo, paid: pay, bonus: r2(saldo - pay),
      method_raw: r.payment_method, method: topupMethodLabel(r.payment_method), proof_path: r.payment_proof_url || null, notes: r.notes || null,
    };
  });
}

export const topupCode = (outletCode, date, id) => `TU-${String(outletCode || "X").toUpperCase()}-${String(date || "").replace(/-/g, "").slice(2)}-${String(id).padStart(3, "0")}`;
