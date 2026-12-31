import { pool, myWaschenPool } from "../db/pool.js";

// ═════════════════════════════════════════════════════════════════════
// Pendapatan dijurnal SETELAH rekonsiliasi (keputusan Finance 2026-12-30), khusus buku Waschen.
//   · Pembayaran yang diterima (tunai, transfer, QRIS, EDC; lunas maupun DP) tidak dijurnal oleh jurnal POS harian.
//     Jurnalnya dibuat saat Transfer to GL: Debit Bank, Kredit Pendapatan (rincian kategori nota yang dibayar).
//   · Jurnal POS harian hanya memuat bagian nota yang BELUM dibayar pada hari nota dibuat (Debit Piutang Usaha, Kredit Pendapatan).
//   · Pembayaran nota yang dibuat di hari lain (pelunasan piutang): Debit Bank, Kredit Piutang Usaha.
//   · Pembayaran memakai saldo/deposit tetap dijurnal POS seperti biasa (tidak lewat bank).
// Aturan baru hanya berlaku mulai tanggal batas (bawaan 2026-12-30, lihat revenueCutover); hari sebelumnya memakai cara lama
// supaya tidak tercatat dobel.
// ═════════════════════════════════════════════════════════════════════

// Batas data lama: jurnal POS sampai 28 Des 2026 sudah diposting dengan cara lama (data uji coba). Mulai 2026-12-30 aturan baru
// SELALU berlaku. Sengaja tidak ada sakelar on/off dan tidak bisa ditimpa lewat .env, supaya tidak kembali ke aturan lama.
// Tanggal ini hanya melindungi hari lama agar tidak tercatat dobel; di production semua hari sudah di atas batas ini.
export const REVENUE_CUTOVER = "2026-12-30";
export const revenueCutover = () => REVENUE_CUTOVER;
export const revenueOnRecon = (date) => {
  const c = revenueCutover();
  return !!c && /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) && String(date) >= c;
};

// Peran pembayaran yang dijurnal lewat rekonsiliasi (bukan jurnal POS)
export const RECON_ROLES = ["KAS", "BANK", "PIUTANG_QRIS", "PIUTANG_EDC"];

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

async function serviceAccountMap() {
  const [rows] = await pool.query(
    `SELECT m.category_id, m.account_id, a.code, a.name
     FROM mst_service_account_map m LEFT JOIN mst_coa a ON a.id = m.account_id AND a.is_active = 1 AND a.is_header = 0`
  );
  return new Map(rows.map((r) => [Number(r.category_id), r]));
}

// Rincian pendapatan per nota: total, tanggal nota, outlet, rincian per akun, biaya ekspres, diskon
export async function loadNoteRevenue(txIds) {
  const ids = [...new Set((txIds || []).map(Number).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const [notes] = await myWaschenPool.query(
    `SELECT t.id, t.outlet_id, DATE_FORMAT(t.order_date,'%Y-%m-%d') AS d, t.grand_total, t.speed_surcharge, t.discount_amount FROM tr_transaction t WHERE t.id IN (?)`,
    [ids]
  );
  const [outletRows] = await myWaschenPool.query(`SELECT * FROM mst_outlet`);
  const eventOutlet = new Map(outletRows.map((o) => [Number(o.id), Number(o.is_event ?? o.is_drop_point) === 1]));
  const [parts] = await myWaschenPool.query(
    `SELECT d.transaction_id AS tx, sv.category_id, COALESCE(sc.name, 'Tanpa kategori') AS category_name, SUM(d.subtotal) AS amount
     FROM tr_transaction_detail d LEFT JOIN mst_service sv ON sv.id = d.service_id LEFT JOIN mst_service_category sc ON sc.id = sv.category_id
     WHERE d.transaction_id IN (?) GROUP BY d.transaction_id, sv.category_id, sc.name`,
    [ids]
  );
  const svc = await serviceAccountMap();
  const partsBy = new Map();
  parts.forEach((p) => {
    const m = p.category_id != null ? svc.get(Number(p.category_id)) : null;
    const list = partsBy.get(Number(p.tx)) || [];
    list.push({ category: p.category_name, amount: r2(p.amount), account: m && m.code ? { account_id: Number(m.account_id), code: m.code, name: m.name } : null });
    partsBy.set(Number(p.tx), list);
  });
  notes.forEach((n) =>
    out.set(Number(n.id), {
      id: Number(n.id),
      outlet_id: Number(n.outlet_id),
      date: n.d,
      grand_total: r2(n.grand_total),
      surcharge: r2(n.speed_surcharge),
      discount: r2(n.discount_amount),
      is_event: !!eventOutlet.get(Number(n.outlet_id)),
      parts: partsBy.get(Number(n.id)) || [],
    })
  );
  return out;
}

// Bagi nominal pembayaran `amount` atas nota `note` menjadi baris Kredit/Debit pendapatan (sama seperti rincian jurnal POS).
// Mengembalikan { lines:[{account|role, debit, credit, memo}], missing:[role] }.
export function splitRevenue(note, amount, accMap) {
  const missing = [];
  const role = (r) => {
    const a = accMap[r];
    if (!a || !a.account_id) { if (!missing.includes(r)) missing.push(r); return null; }
    return { account_id: Number(a.account_id), code: a.code, name: a.name };
  };
  const lines = [];
  const total = note.grand_total;
  if (!(total > 0) || !(amount > 0)) return { lines, missing };
  const ratio = Math.min(1, amount / total);
  if (note.is_event) {
    lines.push({ account: role("PENDAPATAN_B2B"), debit: 0, credit: r2(amount), memo: "Pendapatan B2B / Event" });
    return { lines, missing };
  }
  const byAcc = new Map();
  let partsTotal = 0;
  for (const p of note.parts) {
    partsTotal += p.amount;
    if (!p.account) { if (!missing.includes("KATEGORI_LAYANAN")) missing.push("KATEGORI_LAYANAN"); continue; }
    const g = byAcc.get(p.account.account_id) || { account: p.account, amount: 0, names: [] };
    g.amount = r2(g.amount + p.amount * ratio);
    g.names.push(p.category);
    byAcc.set(p.account.account_id, g);
  }
  for (const g of byAcc.values()) {
    const memo = g.names.length > 3 ? `${g.names.slice(0, 3).join(", ")} +${g.names.length - 3} kategori` : g.names.join(", ");
    lines.push({ account: g.account, debit: 0, credit: g.amount, memo: `Pendapatan: ${memo}` });
  }
  if (note.surcharge > 0) lines.push({ account: role("PENDAPATAN_KECEPATAN"), debit: 0, credit: r2(note.surcharge * ratio), memo: "Biaya kecepatan / ekspres" });
  if (note.discount > 0) lines.push({ account: role("DISKON_PENJUALAN"), debit: r2(note.discount * ratio), credit: 0, memo: "Diskon penjualan" });
  // Pembulatan: jumlah bersih harus tepat sama dengan nominal pembayaran
  const net = r2(lines.reduce((s, l) => s + l.credit - l.debit, 0));
  const resid = r2(amount - net);
  if (Math.abs(resid) > 0.004) {
    const big = lines.filter((l) => l.credit > 0).sort((a, b) => b.credit - a.credit)[0];
    if (big) big.credit = r2(big.credit + resid);
    else lines.push({ account: role("PENDAPATAN"), debit: resid < 0 ? -resid : 0, credit: resid > 0 ? resid : 0, memo: "Selisih pembulatan nota" });
  }
  return { lines, missing };
}
