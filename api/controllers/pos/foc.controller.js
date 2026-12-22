import ExcelJS from "exceljs";
import { pool, myWaschenPool } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { employeeNames, assetUrl } from "./nota.controller.js";
import { activeNota, refundNotaCol } from "../../utils/notaActive.js";

// ════════════════════════════════════════════════════════════════════════════
// Frontliner Kasir — riwayat transaksi POS untuk tim Finance (BACA SAJA).
// Isinya sama seperti menu Riwayat di my-waschen: Transaksi · Refund · Void.
// ════════════════════════════════════════════════════════════════════════════

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const list = (v) => (v == null || v === "" ? [] : String(v).split(",").map((x) => x.trim()).filter(Boolean));
const nums = (v) => list(v).map(Number).filter((n) => Number.isFinite(n) && n > 0);

// Metode bayar di filter = awalan nama metode di POS (mis. "Transfer" mencakup "Transfer Bank (BCA ...)")
// Sama dengan 8 pilihan di Pengaturan › Metode Pembayaran (EDC dan QRIS dipisah per bank)
const METHOD_PREFIX = { TUNAI: "Tunai", TRANSFER: "Transfer", EDC_BCA: "EDC BCA", EDC_BSI: "EDC BSI", EDC_BRI: "EDC BRI", QRIS_BCA: "QRIS Statis BCA", QRIS_BSI: "QRIS Statis BSI", DEPOSIT: "Potong Saldo" };
const methodClass = (m = "") => {
  const s = String(m).trim().toLowerCase();
  if (s.startsWith("tunai")) return "TUNAI";
  if (s.startsWith("transfer")) return "TRANSFER BANK";
  if (s.startsWith("qris")) return "QRIS";
  if (s.startsWith("edc")) return "EDC";
  if (s.startsWith("potong saldo")) return "POTONG SALDO";
  return s ? s.toUpperCase() : "-";
};

// Status transaksi (sama dengan filter di my-waschen) dari work_status & picked_up_at
const STATUS_SQL = {
  belum: "(t.work_status < 90)",
  order: "(t.work_status <= 10)",
  proses: "(t.work_status > 10 AND t.work_status < 90)",
  selesai_belum: "(t.work_status >= 90 AND t.work_status < 100 AND t.picked_up_at IS NULL)",
  selesai_sudah: "(t.picked_up_at IS NOT NULL OR t.work_status >= 100)",
};

function buildWhere(q, { voids = false } = {}) {
  // Void: pengajuan aktif/disetujui + yang ditolak (ditolak → is_delete_requested kembali 0, status 2)
  const where = [voids ? "(t.is_delete_requested = 1 OR t.delete_approval_status = 2)" : activeNota("t")]; // Refund Nota tetap aktif
  const p = [];
  const col = q.basis === "paid" ? "t.paid_at" : "t.order_date";
  if (isDate(q.from)) { where.push(`${col} >= ?`); p.push(q.from); }
  if (isDate(q.to)) { where.push(`${col} < DATE_ADD(?, INTERVAL 1 DAY)`); p.push(q.to); }
  // Piutang: hanya nota yang masih ada sisa tagihan (sama dengan Aging piutang di Laporan)
  if (q.outstanding === "1") where.push("(t.payment_status <> 'Lunas' AND t.grand_total > t.paid_amount)");
  if (q.pickup === "taken") where.push("t.picked_up_at IS NOT NULL"); // sudah diambil / diantar
  const outlets = nums(q.outlets);
  if (outlets.length) { where.push("t.outlet_id IN (?)"); p.push(outlets); }
  const cashiers = nums(q.cashiers);
  if (cashiers.length) { where.push("t.cashier_employee_id IN (?)"); p.push(cashiers); }
  const cats = list(q.categories).filter((c) => ["Kiloan", "Satuan", "Campuran"].includes(c));
  if (cats.length) { where.push("t.order_category IN (?)"); p.push(cats); }
  const st = list(q.status).map((s) => STATUS_SQL[s]).filter(Boolean);
  if (st.length) where.push(`(${st.join(" OR ")})`);
  // Status bayar nota saat ini (Outstanding = belum dibayar sama sekali)
  // "SisaDP" = nota DP yang masih punya sisa tagihan (sama dengan DP; bedanya tampilan menonjolkan nominal sisanya)
  const ps = [...new Set(list(q.paystatus).map((x) => (x === "SisaDP" ? "DP" : x)).filter((x) => ["Lunas", "DP", "Outstanding"].includes(x)))];
  if (ps.length) { where.push("t.payment_status IN (?)"); p.push(ps); }
  const pay = list(q.pay).filter((x) => ["Lunas", "DP", "Pelunasan"].includes(x));
  if (pay.length) { where.push("EXISTS (SELECT 1 FROM tr_payment_log l WHERE l.transaction_id = t.id AND l.log_type IN (?))"); p.push(pay); }
  const methods = list(q.methods).map((m) => METHOD_PREFIX[m]).filter(Boolean);
  if (methods.length) {
    where.push(`EXISTS (SELECT 1 FROM tr_payment_log l WHERE l.transaction_id = t.id AND (${methods.map(() => "l.payment_method LIKE ?").join(" OR ")}))`);
    methods.forEach((m) => p.push(`${m}%`));
  }
  const s = String(q.search || "").trim();
  if (s) {
    where.push(voids ? "(t.order_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR t.delete_reason LIKE ?)" : "(t.order_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)");
    p.push(`%${s}%`, `%${s}%`, `%${s}%`);
    if (voids) p.push(`%${s}%`);
  }
  return { sql: where.join(" AND "), params: p };
}

const ORDER = {
  terbaru: "t.order_date DESC, t.id DESC",
  terlama: "t.order_date ASC, t.id ASC",
  tertinggi: "t.grand_total DESC, t.id DESC",
  terendah: "t.grand_total ASC, t.id ASC",
};

async function outletMap() {
  const [rows] = await myWaschenPool.query("SELECT id, name, outlet_code FROM mst_outlet ORDER BY id");
  return new Map(rows.map((o) => [Number(o.id), { name: o.name, code: o.outlet_code }]));
}

const wibToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const FROM = "FROM tr_transaction t LEFT JOIN mst_customer c ON c.id = t.customer_id";

// ── GET /pos/foc/meta?from=&to= : pilihan filter (cabang, pembuat nota) ─────
export async function getFocMeta(req, res) {
  try {
    const om = await outletMap();
    const w = [];
    const p = [];
    if (isDate(req.query.from)) { w.push("order_date >= ?"); p.push(req.query.from); }
    if (isDate(req.query.to)) { w.push("order_date < DATE_ADD(?, INTERVAL 1 DAY)"); p.push(req.query.to); }
    const [ids] = await myWaschenPool.query(`SELECT DISTINCT cashier_employee_id AS id FROM tr_transaction ${w.length ? `WHERE ${w.join(" AND ")}` : ""} LIMIT 500`, p);
    const names = await employeeNames(ids.map((r) => r.id));
    const cashiers = [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ outlets: [...om.entries()].map(([id, o]) => ({ id, name: o.name, code: o.code })), cashiers });
  } catch (err) {
    console.error("[getFocMeta]", err);
    return res.status(500).json({ message: "Gagal memuat pilihan filter", error: err.message });
  }
}

// ── GET /pos/transactions ───────────────────────────────────────────────────
export async function getTransactions(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 25));
    const w = buildWhere(req.query);
    const [[sum]] = await myWaschenPool.query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(t.grand_total), 0) AS total, COALESCE(SUM(t.paid_amount), 0) AS paid ${FROM} WHERE ${w.sql}`,
      w.params
    );
    const [rows] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, t.order_date, t.outlet_id, t.cashier_employee_id, t.order_category, t.work_status, t.picked_up_at,
              t.grand_total, t.paid_amount, t.payment_status, t.payment_method, DATEDIFF(?, DATE(t.order_date)) AS age,
              c.name AS customer_name, c.phone AS customer_phone, ${refundNotaCol("t")},
              (SELECT GROUP_CONCAT(DISTINCT l.payment_method SEPARATOR ', ') FROM tr_payment_log l WHERE l.transaction_id = t.id AND l.log_type IN ('DP','Lunas','Pelunasan')) AS methods
       ${FROM} WHERE ${w.sql} ORDER BY ${ORDER[req.query.sort] || ORDER.terbaru} LIMIT ? OFFSET ?`,
      [wibToday(), ...w.params, limit, (page - 1) * limit]
    );
    const om = await outletMap();
    const names = await employeeNames(rows.map((r) => r.cashier_employee_id));
    return res.json({
      rows: rows.map((r) => ({
        id: Number(r.id),
        order_no: r.order_no,
        order_date: r.order_date,
        outlet_name: om.get(Number(r.outlet_id))?.name || `Outlet #${r.outlet_id}`,
        outlet_code: om.get(Number(r.outlet_id))?.code || null,
        cashier: names.get(Number(r.cashier_employee_id)) || null,
        category: r.order_category,
        customer_name: r.customer_name || "-",
        customer_phone: r.customer_phone || null,
        work_status: Number(r.work_status) || 0,
        picked_up: Boolean(r.picked_up_at) || Number(r.work_status) >= 100,
        grand_total: toFixed2(r.grand_total),
        paid_amount: toFixed2(r.paid_amount),
        payment_status: r.payment_status,
        age: Math.max(0, Number(r.age) || 0),
        methods: r.methods || r.payment_method || null,
        refund_nota: Number(r.refund_nota) === 1,
      })),
      summary: { count: Number(sum.n), total: toFixed2(sum.total), paid: toFixed2(sum.paid) },
      pagination: { page, limit, total: Number(sum.n), totalPages: Math.max(1, Math.ceil(Number(sum.n) / limit)) },
    });
  } catch (err) {
    console.error("[getTransactions]", err);
    return res.status(500).json({ message: "Gagal memuat transaksi POS", error: err.message });
  }
}

// ── GET /pos/voids ──────────────────────────────────────────────────────────
export async function getVoids(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = [10, 25, 100].includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const base = buildWhere(req.query, { voids: true });
    // Jumlah per status persetujuan dihitung sebelum filter status, supaya angka di tombol tidak ikut tersaring
    const approvedSql = "COALESCE(t.delete_approval_status, 0) = 1";
    const rejectedSql = "COALESCE(t.delete_approval_status, 0) = 2";
    const [[cnt]] = await myWaschenPool.query(`SELECT COUNT(*) AS total, COALESCE(SUM(${approvedSql}), 0) AS approved, COALESCE(SUM(${rejectedSql}), 0) AS rejected ${FROM} WHERE ${base.sql}`, base.params);
    const extra = req.query.approval === "approved" ? ` AND ${approvedSql}` : req.query.approval === "rejected" ? ` AND ${rejectedSql}` : req.query.approval === "pending" ? ` AND NOT (${approvedSql}) AND NOT (${rejectedSql})` : "";
    const w = { sql: base.sql + extra, params: base.params };
    const [[sum]] = await myWaschenPool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(t.grand_total), 0) AS total ${FROM} WHERE ${w.sql}`, w.params);
    const [rows] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, t.order_date, t.outlet_id, t.cashier_employee_id, t.grand_total, t.payment_status,
              t.delete_reason, t.delete_approval_status, t.delete_requested_at, t.delete_attachment_url, t.delete_requested_by_employee_id, t.paid_amount,
              c.name AS customer_name, c.phone AS customer_phone,
              (SELECT COUNT(*) FROM tr_transaction_refund rf WHERE rf.transaction_id = t.id AND rf.status = 'Pending') AS refund_pending
       ${FROM} WHERE ${w.sql} ORDER BY t.order_date DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...w.params, limit, (page - 1) * limit]
    );
    const om = await outletMap();
    // Pengaju hapus nota: kolom delete_requested_by_employee_id; data lama memakai pengaju refund otomatis "Hapus Nota"
    const noReq = rows.filter((r) => !r.delete_requested_by_employee_id).map((r) => r.id);
    const reqByTxn = new Map();
    if (noReq.length) {
      const [rf] = await myWaschenPool.query(
        `SELECT transaction_id, requested_by_employee_id FROM tr_transaction_refund WHERE source = 'Hapus Nota' AND requested_by_employee_id IS NOT NULL AND transaction_id IN (?) ORDER BY id ASC`,
        [noReq]
      );
      rf.forEach((x) => { if (!reqByTxn.has(Number(x.transaction_id))) reqByTxn.set(Number(x.transaction_id), x.requested_by_employee_id); });
    }
    const requesterId = (r) => r.delete_requested_by_employee_id || reqByTxn.get(Number(r.id)) || null;
    const names = await employeeNames([...rows.map((r) => r.cashier_employee_id), ...rows.map(requesterId)]);
    // Jejak keputusan ditempel ke delete_reason: [APPROVED|REJECTED by NIK — Nama @ ISO] Catatan: ...
    const TAG = /\[(APPROVED|REJECTED) by (.+?) — (.+?) @ ([^\]]+)\](?: Catatan: ([^\n]*))?/g;
    const splitReason = (raw) => {
      const text = String(raw || "");
      const tags = [...text.matchAll(TAG)];
      const last = tags[tags.length - 1];
      return { reason: text.replace(TAG, "").replace(/\n{2,}/g, "\n").trim(), decided_by: last ? last[3] : null, decided_at: last ? last[4] : null };
    };
    return res.json({
      rows: rows.map((r) => ({
        id: Number(r.id), order_no: r.order_no, order_date: r.order_date, outlet_name: om.get(Number(r.outlet_id))?.name || "-",
        cashier: names.get(Number(r.cashier_employee_id)) || null, customer_name: r.customer_name || "-",
        grand_total: toFixed2(r.grand_total), paid_amount: toFixed2(r.paid_amount), payment_status: r.payment_status, approval: r.delete_approval_status, requested_at: r.delete_requested_at,
        customer_phone: r.customer_phone || null, requested_by: names.get(Number(requesterId(r))) || null, attachment: assetUrl(r.delete_attachment_url), refund_pending: Number(r.refund_pending) || 0,
        ...splitReason(r.delete_reason),
      })),
      summary: { count: Number(sum.n), total: toFixed2(sum.total) },
      counts: { all: Number(cnt.total), approved: Number(cnt.approved), rejected: Number(cnt.rejected), pending: Number(cnt.total) - Number(cnt.approved) - Number(cnt.rejected) },
      pagination: { page, limit, total: Number(sum.n), totalPages: Math.max(1, Math.ceil(Number(sum.n) / limit)) },
    });
  } catch (err) {
    console.error("[getVoids]", err);
    return res.status(500).json({ message: "Gagal memuat void", error: err.message });
  }
}

// ── GET /pos/piutang/aging — umur piutang per pelanggan (nota POS belum lunas, BACA SAJA) ──
// Umur = hari sejak tanggal nota (belum ada kebijakan jatuh tempo). Kelompok umur sama untuk semua cabang.
const AGE_BUCKETS = [[0, 3], [4, 7], [8, 14], [15, 30], [31, 60], [61, 90], [91, Infinity]];
export async function getPiutangAging(req, res) {
  try {
    const w = buildWhere({ ...req.query, outstanding: "1" });
    const today = wibToday();
    const [rows] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, t.order_date, t.outlet_id, t.customer_id, t.grand_total, t.paid_amount, t.payment_status, t.picked_up_at, DATEDIFF(?, DATE(t.order_date)) AS age,
              c.name AS customer_name, c.phone AS customer_phone
       ${FROM} WHERE ${w.sql}`,
      [today, ...w.params]
    );
    const om = await outletMap();
    // Piutang per outlet: semua outlet tetap tampil walau satu outlet sedang dipilih di filter (filter lain tetap berlaku)
    const wo = buildWhere({ ...req.query, outstanding: "1", outlets: "" });
    const [outRows] = await myWaschenPool.query(
      `SELECT t.outlet_id, COUNT(*) AS n, COALESCE(SUM(t.grand_total - t.paid_amount), 0) AS sisa,
              COALESCE(SUM(IF(DATEDIFF(?, DATE(t.order_date)) > 30, t.grand_total - t.paid_amount, 0)), 0) AS over30,
              COALESCE(SUM(IF(t.picked_up_at IS NOT NULL, t.grand_total - t.paid_amount, 0)), 0) AS taken
       ${FROM} WHERE ${wo.sql} GROUP BY t.outlet_id ORDER BY sisa DESC`,
      [today, ...wo.params]
    );
    const by_outlet = outRows.map((o) => ({ outlet_id: String(o.outlet_id), outlet_name: om.get(Number(o.outlet_id))?.name || `Outlet #${o.outlet_id}`, count: Number(o.n), sisa: toFixed2(o.sisa), over30: toFixed2(o.over30), taken: toFixed2(o.taken) }));
    const bucketsTotal = AGE_BUCKETS.map(() => 0);
    const by = new Map();
    let piutang = 0, oldest = 0, over30 = 0;
    const kind = { outstanding: { count: 0, sisa: 0 }, dp: { count: 0, sisa: 0 }, taken: { count: 0, sisa: 0 } }; // rincian untuk card
    rows.forEach((r) => {
      const sisa = Math.max(0, Number(r.grand_total) - Number(r.paid_amount));
      const age = Math.max(0, Number(r.age) || 0);
      const bi = AGE_BUCKETS.findIndex(([a, b]) => age >= a && age <= b);
      bucketsTotal[bi] += sisa;
      piutang += sisa;
      const kd = r.payment_status === "DP" ? kind.dp : kind.outstanding;
      kd.count += 1; kd.sisa += sisa;
      if (r.picked_up_at) { kind.taken.count += 1; kind.taken.sisa += sisa; }
      oldest = Math.max(oldest, age);
      if (age > 30) over30 += sisa;
      const key = r.customer_id ? `c${r.customer_id}` : `n${r.id}`;
      const c = by.get(key) || { key, customer: r.customer_name || "Tanpa nama", phone: r.customer_phone || null, amount: 0, count: 0, oldest: 0, buckets: AGE_BUCKETS.map(() => 0), notes: [] };
      c.amount += sisa; c.count += 1; c.oldest = Math.max(c.oldest, age); c.buckets[bi] += sisa;
      c.notes.push({ id: Number(r.id), order_no: r.order_no, order_date: r.order_date, outlet_name: om.get(Number(r.outlet_id))?.name || "-", grand_total: toFixed2(r.grand_total), paid_amount: toFixed2(r.paid_amount), sisa: toFixed2(sisa), age });
      by.set(key, c);
    });
    const customers = [...by.values()].sort((a, b) => b.amount - a.amount).map((c) => ({
      ...c, amount: toFixed2(c.amount), buckets: c.buckets.map(toFixed2), notes: c.notes.sort((a, b) => b.age - a.age),
    }));
    return res.json({
      today,
      summary: { count: rows.length, piutang: toFixed2(piutang), oldest, over30: toFixed2(over30), customers: customers.length },
      kinds: Object.fromEntries(Object.entries(kind).map(([k, v]) => [k, { count: v.count, sisa: toFixed2(v.sisa) }])),
      buckets: bucketsTotal.map(toFixed2),
      by_outlet,
      customers,
    });
  } catch (err) {
    console.error("[getPiutangAging]", err);
    return res.status(500).json({ message: "Gagal memuat aging piutang", error: err.message });
  }
}

// ── GET /pos/pay-voids — Request Hapus Pelunasan (tr_payment_void_request, BACA SAJA) ─────
// Kasir POS mengajukan pembatalan satu pembayaran pada nota; nota tidak dihapus. Tanggal = waktu pengajuan.
export async function getPayVoids(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = [10, 25, 100].includes(Number(req.query.limit)) ? Number(req.query.limit) : 10;
    const where = ["1=1"];
    const p = [];
    if (isDate(req.query.from)) { where.push("v.requested_at >= ?"); p.push(req.query.from); }
    if (isDate(req.query.to)) { where.push("v.requested_at < DATE_ADD(?, INTERVAL 1 DAY)"); p.push(req.query.to); }
    const outlets = nums(req.query.outlets);
    if (outlets.length) { where.push("t.outlet_id IN (?)"); p.push(outlets); }
    const s = String(req.query.search || "").trim();
    if (s) { where.push("(t.order_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR v.reason LIKE ?)"); p.push(...Array(4).fill(`%${s}%`)); }
    const baseSql = where.join(" AND ");
    const FROMV = "FROM tr_payment_void_request v JOIN tr_transaction t ON t.id = v.transaction_id LEFT JOIN mst_customer c ON c.id = t.customer_id";
    const [[cnt]] = await myWaschenPool.query(
      `SELECT COUNT(*) AS total, COALESCE(SUM(v.status = 'Pending'), 0) AS pending, COALESCE(SUM(v.status = 'Approved'), 0) AS approved, COALESCE(SUM(v.status = 'Rejected'), 0) AS rejected ${FROMV} WHERE ${baseSql}`, p
    );
    const st = { pending: "Pending", approved: "Approved", rejected: "Rejected" }[req.query.pstatus];
    const w = st ? `${baseSql} AND v.status = ?` : baseSql;
    const wp = st ? [...p, st] : p;
    const [[sum]] = await myWaschenPool.query(`SELECT COUNT(*) AS n ${FROMV} WHERE ${w}`, wp);
    const [rows] = await myWaschenPool.query(
      `SELECT v.id, v.transaction_id, v.log_type, v.amount, v.payment_method, DATE_FORMAT(v.paid_at, '%Y-%m-%d %H:%i') AS paid_at, v.reason, v.attachment_url, v.status,
              DATE_FORMAT(v.requested_at, '%Y-%m-%d %H:%i') AS requested_at, v.requested_by_employee_id, v.reviewed_by_employee_id, DATE_FORMAT(v.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_at, v.review_notes,
              t.order_no, t.outlet_id, t.grand_total, t.paid_amount, t.payment_status, c.name AS customer_name, c.phone AS customer_phone
       ${FROMV} WHERE ${w} ORDER BY v.requested_at DESC, v.id DESC LIMIT ? OFFSET ?`,
      [...wp, limit, (page - 1) * limit]
    );
    const om = await outletMap();
    const names = await employeeNames(rows.flatMap((r) => [r.requested_by_employee_id, r.reviewed_by_employee_id]));
    return res.json({
      rows: rows.map((r) => ({
        id: Number(r.id), transaction_id: Number(r.transaction_id), order_no: r.order_no, outlet_name: om.get(Number(r.outlet_id))?.name || "-",
        customer_name: r.customer_name || "-", customer_phone: r.customer_phone || null,
        amount: toFixed2(r.amount), log_type: r.log_type, payment_method: r.payment_method, paid_at: r.paid_at,
        grand_total: toFixed2(r.grand_total), paid_amount: toFixed2(r.paid_amount), payment_status: r.payment_status,
        reason: r.reason || "", attachment: assetUrl(r.attachment_url), status: r.status,
        requested_at: r.requested_at, requested_by: names.get(Number(r.requested_by_employee_id)) || null,
        reviewed_at: r.reviewed_at, reviewed_by: names.get(Number(r.reviewed_by_employee_id)) || null, review_notes: r.review_notes || null,
      })),
      counts: { all: Number(cnt.total), pending: Number(cnt.pending), approved: Number(cnt.approved), rejected: Number(cnt.rejected) },
      pagination: { page, limit, total: Number(sum.n), totalPages: Math.max(1, Math.ceil(Number(sum.n) / limit)) },
    });
  } catch (err) {
    console.error("[getPayVoids]", err);
    return res.status(500).json({ message: "Gagal memuat request hapus pelunasan", error: err.message });
  }
}

// ── GET /pos/piutang/export — Excel piutang (kolom dan gaya mengikuti Dashboard Piutang SuperApp) ──
export async function exportPiutang(req, res) {
  try {
    const w = buildWhere({ ...req.query, outstanding: "1", basis: "created" });
    const today = wibToday();
    const [rows] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, t.order_date, t.outlet_id, t.grand_total, t.paid_amount, t.payment_status, t.work_status, t.picked_up_at, t.source, DATEDIFF(?, DATE(t.order_date)) AS age,
              c.name AS customer_name, c.phone AS customer_phone
       ${FROM} WHERE ${w.sql} ORDER BY age DESC, t.id ASC LIMIT ${EXPORT_MAX + 1}`,
      [today, ...w.params]
    );
    const truncated = rows.length > EXPORT_MAX;
    const data = (truncated ? rows.slice(0, EXPORT_MAX) : rows).map((r) => ({ ...r, remaining: Math.max(0, Number(r.grand_total) - Number(r.paid_amount)), age: Math.max(0, Number(r.age) || 0) }));
    const om = await outletMap();

    const MAROON = "FF5F1340", CREAM = "FFF8F4F7", ZEBRA = "FFFBF7F9", LINE = "FFE7D5DE", TEXT = "FF1E293B", MUTED = "FF64748B";
    const line = { style: "thin", color: { argb: LINE } };
    const border = { top: line, left: line, bottom: line, right: line };
    const solid = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
    const dmy = (d) => (d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : "-");

    const names = [];
    const outletIds = nums(req.query.outlets);
    outletIds.forEach((id) => names.push(om.get(id)?.name || id));
    const ps = list(req.query.paystatus).filter((x) => ["DP", "Outstanding"].includes(x));
    const r = { from: req.query.from, to: req.query.to };
    const filters = [
      ["Per tanggal", dmy(today)],
      ["Tanggal nota", isDate(r.from) && isDate(r.to) ? (r.from === r.to ? dmy(r.from) : `${dmy(r.from)} – ${dmy(r.to)}`) : "Semua periode"],
      ["Outlet", names.length ? names.join(", ") : "Semua outlet"],
      ["Status bayar", ps.length === 1 ? (ps[0] === "DP" ? "Sisa DP" : "Belum bayar") : "Belum bayar + DP"],
      ["Pengambilan", req.query.pickup === "taken" ? "Sudah diambil" : "Semua"],
      ...(String(req.query.search || "").trim() ? [["Pencarian", String(req.query.search).trim()]] : []),
      ...(truncated ? [["Catatan", `Dibatasi ${EXPORT_MAX} baris pertama (tertua)`]] : []),
    ];
    const cols = [
      { header: "No", width: 6, type: "number", value: (_, i) => i + 1 },
      { header: "No. Nota", width: 22, value: (x) => x.order_no },
      { header: "Tanggal Nota", width: 18, type: "datetime", value: (x) => x.order_date },
      { header: "Umur (hari)", width: 11, type: "number", value: (x) => x.age },
      { header: "Outlet", width: 28, value: (x) => om.get(Number(x.outlet_id))?.name || "-" },
      { header: "Customer", width: 24, value: (x) => x.customer_name || "-" },
      { header: "No. HP", width: 16, value: (x) => x.customer_phone || "" },
      { header: "Status Bayar", width: 13, align: "center", value: (x) => (x.payment_status === "Outstanding" ? "Belum Bayar" : x.payment_status) },
      { header: "Grand Total", width: 15, type: "money", key: "grand_total", value: (x) => x.grand_total },
      { header: "Dibayar", width: 15, type: "money", key: "paid_amount", value: (x) => x.paid_amount },
      { header: "Sisa Piutang", width: 15, type: "money", key: "remaining", value: (x) => x.remaining },
      { header: "Progres (%)", width: 11, type: "number", value: (x) => Math.round(Number(x.work_status) || 0) },
      { header: "Diambil", width: 10, align: "center", value: (x) => (x.picked_up_at ? "Sudah" : "Belum") },
      { header: "Tgl Diambil", width: 18, type: "datetime", value: (x) => x.picked_up_at },
      { header: "Sumber", width: 11, value: (x) => (String(x.source || "").toUpperCase() === "SMARTLINK" ? "Smartlink" : "POS") },
    ];

    const wb = new ExcelJS.Workbook();
    wb.creator = "Alora Finance";
    const headerRow = 3 + filters.length + 1;
    const ws = wb.addWorksheet("Piutang", { views: [{ state: "frozen", ySplit: headerRow, showGridLines: false }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    const last = cols.length;
    ws.mergeCells(1, 1, 1, last);
    const t = ws.getCell(1, 1);
    t.value = "Piutang My Waschen";
    t.font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
    t.fill = solid(MAROON);
    t.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
    ws.getRow(1).height = 26;
    ws.mergeCells(2, 1, 2, last);
    const stamp = ws.getCell(2, 1);
    stamp.value = `Diunduh ${new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date())} WIB · ${data.length} baris`;
    stamp.font = { italic: true, size: 9, color: { argb: MUTED } };
    stamp.alignment = { indent: 1 };
    filters.forEach(([label, value], i) => {
      const rr = 3 + i;
      ws.mergeCells(rr, 1, rr, last);
      const c = ws.getCell(rr, 1);
      c.value = { richText: [{ text: `${label}: `, font: { bold: true, size: 10, color: { argb: TEXT } } }, { text: String(value ?? "—"), font: { size: 10, color: { argb: TEXT } } }] };
      c.fill = solid(CREAM);
      c.alignment = { indent: 1 };
    });
    cols.forEach((col, i) => {
      const c = ws.getCell(headerRow, i + 1);
      c.value = col.header;
      c.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
      c.fill = solid(MAROON);
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      c.border = border;
      ws.getColumn(i + 1).width = col.width;
    });
    ws.getRow(headerRow).height = 22;
    data.forEach((row, ri) => {
      const rr = headerRow + 1 + ri;
      cols.forEach((col, ci) => {
        const c = ws.getCell(rr, ci + 1);
        let v = col.value(row, ri);
        if (col.type === "money" || col.type === "number") {
          v = v == null || v === "" ? null : Number(v) || 0;
          c.numFmt = col.type === "money" ? '"Rp" #,##0' : "#,##0";
        } else if (col.type === "datetime") {
          const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
          v = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))) : (v instanceof Date ? new Date(v.getTime() + 7 * 3600e3) : null);
          c.numFmt = "dd mmm yyyy hh:mm";
        } else if (v == null) v = "";
        c.value = v;
        c.font = { size: 10, color: { argb: TEXT } };
        c.border = border;
        c.alignment = { vertical: "middle", horizontal: col.align || (["money", "number"].includes(col.type) ? "right" : col.type === "datetime" ? "center" : "left") };
        if (ri % 2 === 1) c.fill = solid(ZEBRA);
      });
    });
    if (data.length) {
      const rr = headerRow + 1 + data.length;
      cols.forEach((col, ci) => {
        const c = ws.getCell(rr, ci + 1);
        if (ci === 0) c.value = "TOTAL";
        else if (col.key) { c.value = data.reduce((a, x) => a + Number(x[col.key] || 0), 0); c.numFmt = '"Rp" #,##0'; c.alignment = { horizontal: "right" }; }
        c.font = { bold: true, size: 10, color: { argb: TEXT } };
        c.fill = solid(CREAM);
        c.border = border;
      });
    }
    ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: last } };

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="piutang-${today}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch (err) {
    console.error("[exportPiutang]", err);
    if (!res.headersSent) res.status(500).json({ message: "Gagal membuat file Excel piutang", error: err.message });
  }
}

// ── GET /pos/transactions/export — Excel (kolom kiri & kanan seperti contoh "Pendapatan Cleanox") ──
const EXPORT_MAX = 20000;
export async function exportTransactions(req, res) {
  try {
    const w = buildWhere(req.query);
    const [rows] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, t.order_date, t.outlet_id, t.grand_total, t.paid_amount, t.payment_method, t.payment_status, t.paid_at, c.name AS customer_name
       ${FROM} WHERE ${w.sql} ORDER BY t.order_date ASC, t.id ASC LIMIT ${EXPORT_MAX + 1}`,
      w.params
    );
    const truncated = rows.length > EXPORT_MAX;
    const data = truncated ? rows.slice(0, EXPORT_MAX) : rows;
    const om = await outletMap();

    // Pembayaran per nota → data tunai / non tunai
    const payBy = new Map();
    for (let i = 0; i < data.length; i += 2000) {
      const ids = data.slice(i, i + 2000).map((r) => r.id);
      if (!ids.length) continue;
      const [pays] = await myWaschenPool.query(
        "SELECT transaction_id, payment_method, log_type, SUM(amount) AS amt, MIN(created_at) AS first_at FROM tr_payment_log WHERE transaction_id IN (?) AND log_type IN ('DP','Lunas','Pelunasan') GROUP BY transaction_id, payment_method, log_type ORDER BY transaction_id, first_at",
        [ids]
      );
      pays.forEach((p) => {
        const k = Number(p.transaction_id);
        const cur = payBy.get(k) || { tunai: 0, non: 0, methods: new Set(), parts: [] };
        if (methodClass(p.payment_method) === "TUNAI") cur.tunai += Number(p.amt) || 0;
        else cur.non += Number(p.amt) || 0;
        cur.methods.add(methodClass(p.payment_method));
        cur.parts.push(`${methodClass(p.payment_method)} (${p.log_type})`);
        payBy.set(k, cur);
      });
    }
    // Nota lama tanpa log pembayaran (migrasi Smartlink): dihitung sebagai satu pembayaran sebesar paid_amount, sama seperti revenue di POS
    data.forEach((r) => {
      if (payBy.has(Number(r.id)) || r.payment_status === "Outstanding" || !r.paid_at) return;
      const amt = Number(r.paid_amount) || Number(r.grand_total) || 0;
      const cls = methodClass(r.payment_method);
      payBy.set(Number(r.id), { tunai: cls === "TUNAI" ? amt : 0, non: cls === "TUNAI" ? 0 : amt, methods: new Set([cls]), parts: [`${cls} (${r.payment_status === "DP" ? "DP" : "Lunas"})`] });
    });
    // Tanggal rekonsiliasi harian (hari yang sudah disetujui)
    const recon = new Map();
    const [rd] = await pool.query("SELECT outlet_id, DATE_FORMAT(rec_date,'%Y-%m-%d') AS d FROM tr_recon_daily WHERE status = 'APPROVED'");
    rd.forEach((r) => recon.set(`${r.outlet_id}|${r.d}`, r.d));

    const wb = new ExcelJS.Workbook();
    const NAVY = "FF0F1F3D";
    const GRAY = "FFB8BCC2";
    // Dua tabel berdampingan, dipisah satu kolom kosong (H): transaksi (A–G) dan tanggal rekonsiliasi (I–L), baris sejajar per nota
    const cols = [
      { h: "NO", w: 6, c: 1 }, { h: "TANGGAL", w: 13, c: 2 }, { h: "CABANG", w: 10, c: 3 }, { h: "NO NOTA", w: 26, c: 4 }, { h: "NAMA", w: 26, c: 5 }, { h: "KATEGORI", w: 34, c: 6 }, { h: "NOMINAL", w: 14, c: 7 },
      { h: "TANGGAL", w: 14, c: 9 }, { h: "DATA TUNAI", w: 14, c: 10 }, { h: "DATA NON TUNAI", w: 16, c: 11 }, { h: "GAP", w: 12, c: 12 },
    ];
    const T1 = [1, 2, 3, 4, 5, 6, 7];
    const T2 = [9, 10, 11, 12];
    const thin = { style: "thin", color: { argb: "FF8A9099" } };
    const box = { top: thin, left: thin, bottom: thin, right: thin };
    const fmtD = (d) => (d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : "");
    const ymd = (d) => (d instanceof Date ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(d).slice(0, 10));
    const exportedAt = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });

    // Satu sheet berisi tabel transaksi untuk sekumpulan nota. outletText = keterangan outlet di bagian atas.
    const buildSheet = (name, list, outletText) => {
      const ws = wb.addWorksheet(name);
      ws.columns = [...cols.slice(0, 7).map((c) => ({ width: c.w })), { width: 3 }, ...cols.slice(7).map((c) => ({ width: c.w }))];
      ws.mergeCells("A1:L1");
      ws.getCell("A1").value = "Transaksi POS — Frontliner Kasir";
      ws.getCell("A1").font = { bold: true, size: 13, color: { argb: "FFFFFFFF" } };
      ws.getCell("A1").alignment = { horizontal: "center" };
      ws.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
      const info = [`Periode: ${req.query.from || "-"} – ${req.query.to || "-"}${truncated ? ` (dibatasi ${EXPORT_MAX} baris)` : ""}`, `Outlet: ${outletText}`, `Diekspor: ${exportedAt}`];
      info.forEach((t, i) => {
        ws.mergeCells(`A${i + 2}:G${i + 2}`);
        const cell = ws.getCell(`A${i + 2}`);
        cell.value = t;
        cell.font = { italic: true, size: 10 };
        cell.alignment = { wrapText: true, vertical: "top" };
        if (t.length > 120) ws.getRow(i + 2).height = 14 * Math.ceil(t.length / 120);
      });
      [1, 2, 3, 4].forEach((r) => { for (let c = 1; c <= 7; c++) if (r > 1) ws.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: GRAY } }; });
      const hr = 6;
      cols.forEach((c) => {
        const cell = ws.getCell(hr, c.c);
        cell.value = c.h;
        cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
        cell.border = box;
      });
      list.forEach((r, i) => {
        const od = ymd(r.order_date);
        const pay = payBy.get(Number(r.id)) || { tunai: 0, non: 0, methods: new Set(), parts: [] };
        const kategori = pay.parts.length ? pay.parts.join(" + ") : methodClass(r.payment_method);
        const nominal = toFixed2(r.grand_total);
        const rk = recon.get(`${r.outlet_id}|${od}`);
        const row = ws.addRow([
          i + 1, fmtD(od), om.get(Number(r.outlet_id))?.code || "", r.order_no, r.customer_name || "-", kategori, nominal, "",
          rk ? fmtD(rk) : "", toFixed2(pay.tunai), toFixed2(pay.non), toFixed2(nominal - pay.tunai - pay.non),
        ]);
        [...T1, ...T2].forEach((c) => { row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: GRAY } }; row.getCell(c).border = box; });
        [7, 10, 11, 12].forEach((c) => { row.getCell(c).numFmt = "#,##0"; });
      });
      ws.views = [{ state: "frozen", ySplit: hr }];
      // Tombol filter di baris header: memfilter satu baris di kedua tabel sekaligus (mis. per CABANG)
      if (list.length) ws.autoFilter = { from: { row: hr, column: 1 }, to: { row: hr + list.length, column: 12 } };
    };

    // Sheet pertama = semua nota. Bila ada lebih dari satu outlet, tiap outlet mendapat sheet sendiri.
    const outletIds = [...new Set(data.map((r) => Number(r.outlet_id)))].sort((x, y) => x - y);
    const outletName = (id) => om.get(id)?.name || `Outlet ${id}`;
    buildSheet("Transaksi", data, outletIds.length ? outletIds.map(outletName).join(", ") : "-");
    if (outletIds.length > 1) {
      const used = new Set(["Transaksi"]);
      outletIds.forEach((id) => {
        let nm = outletName(id).replace(/[\\/?*\[\]:]/g, " ").trim().slice(0, 31) || `Outlet ${id}`;
        for (let n = 2; used.has(nm.toLowerCase()) || used.has(nm); n++) nm = `${nm.slice(0, 28)} ${n}`;
        used.add(nm);
        buildSheet(nm, data.filter((r) => Number(r.outlet_id) === id), outletName(id));
      });
    }

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="transaksi-pos-${req.query.from || "semua"}_${req.query.to || ""}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  } catch (err) {
    console.error("[exportTransactions]", err);
    return res.status(500).json({ message: "Gagal membuat file Excel", error: err.message });
  }
}
