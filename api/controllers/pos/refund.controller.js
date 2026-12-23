import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import multer from "multer";
import PDFDocument from "pdfkit";
import { pool as alfiPool, myWaschenPool, mainPool } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { loadMe } from "../../utils/pengajuanAccess.js";
import { employeeNames, assetUrl, posNotaUrl } from "./nota.controller.js";
import { refundViewUrl } from "../../utils/refundViewLink.js";
import { addDepositBalance, walletFromMethod, httpError } from "../../utils/posWallet.js";
import { postRefundJournal, suggestRefundJournal, refundJournalOf } from "../../utils/refundJournal.js";

// ════════════════════════════════════════════════════════════════════════════
// REFUND PENDAPATAN (Frontliner Kasir › Refund Pendapatan)
// Pengajuan refund dibuat di POS (myWaschen.tr_transaction_refund).
// Kronologi, rekening penerima, nomor surat, dan bukti refund disimpan di database alfi (tr_refund_review).
// Keputusan diteruskan ke POS/SuperApp. Jenis Deposit: Approve menambah saldo pelanggan di POS, tanpa surat/bukti.
// ════════════════════════════════════════════════════════════════════════════

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.resolve(__dirname, "../../../uploads/refunds");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const nums = (v) => (v == null || v === "" ? [] : String(v).split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0));
const toId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; };

const MONTHS_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
const idr = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);

// Tanggal hari ini menurut WIB (YYYY-MM-DD), tidak bergantung zona waktu server
const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const hourWib = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false }).format(new Date())) % 24;
const longDate = (d) => {
  const s = typeof d === "string" ? d : new Date(d).toISOString();
  return `${Number(s.slice(8, 10))} ${MONTHS_ID[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
};
const longDatePad = (s) => `${s.slice(8, 10)} ${MONTHS_ID[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;

// ── Nomor surat: 003/REFUND/OPS/WDOP/XII/2026 ───────────────────────────────
// urutan per bulan / kategori / OPS atau HO / W + kode cabang / bulan romawi / tahun
function branchCode(outletName) {
  const name = String(outletName || "");
  if (/transyogi|drop/i.test(name)) return "DOP"; // satu-satunya Drop Off Point saat ini
  const rest = name.replace(/^waschen\s+(laundry\s+)?/i, "").replace(/[^A-Za-z]/g, "");
  return (rest.slice(0, 3) || "XXX").toUpperCase();
}
const buildLetterNo = ({ seq, group, outletName, ym }) =>
  `${String(seq).padStart(3, "0")}/REFUND/${group}/W${branchCode(outletName)}/${ROMAN[Number(ym.slice(4, 6)) - 1]}/${ym.slice(0, 4)}`;

// OPS = karyawan cabang laundry (departemen "Waschen Laundry ..."), selain itu HO (manajemen)
async function requesterGroup(employeeId) {
  const id = toId(employeeId);
  if (!id) return "OPS";
  try {
    const [rows] = await mainPool.query(
      "SELECT d.department_name FROM mst_employee e JOIN mst_department d ON d.department_id = e.department_id WHERE e.employee_id = ? LIMIT 1",
      [id]
    );
    const dep = String(rows[0]?.department_name || "");
    if (!dep) return "OPS";
    return /waschen\s+laundry/i.test(dep) ? "OPS" : "HO";
  } catch (err) {
    console.error("[refund] grup pengaju gagal dibaca:", err.message);
    return "OPS";
  }
}

async function outletMap() {
  const [rows] = await myWaschenPool.query("SELECT id, name FROM mst_outlet");
  return new Map(rows.map((o) => [Number(o.id), o.name]));
}

const FROMQ = "FROM tr_transaction_refund r JOIN tr_transaction t ON t.id = r.transaction_id LEFT JOIN mst_customer c ON c.id = t.customer_id";

async function reviewRows(ids = null) {
  const [rows] = ids
    ? await alfiPool.query("SELECT * FROM tr_refund_review WHERE pos_refund_id IN (?)", [ids.length ? ids : [0]])
    : await alfiPool.query("SELECT * FROM tr_refund_review");
  return rows;
}

// Keputusan yang sudah ada di POS/SuperApp menang; selama di sana masih Pending, berlaku keputusan alfi.
const reviewState = (rv, posStatus, type) => {
  if (posStatus === "Rejected") return "REJECTED";
  const approved = posStatus === "Approved" || rv?.status === "APPROVED";
  if (!approved) return rv?.status === "REJECTED" ? "REJECTED" : "PENDING";
  if (type === "Deposit") return "DONE"; // tidak ada uang yang ditransfer
  return rv?.letter_saved_at && rv?.proof_url ? "DONE" : "APPROVED";
};

// ── GET /pos/refunds?rstatus=pending|approved|rejected&from&to&outlets&search&page ──
export async function listRefunds(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = [10, 25, 100].includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const where = ["1=1"];
    const p = [];
    if (isDate(req.query.from)) { where.push("r.requested_at >= ?"); p.push(req.query.from); }
    if (isDate(req.query.to)) { where.push("r.requested_at < DATE_ADD(?, INTERVAL 1 DAY)"); p.push(req.query.to); }
    const outlets = nums(req.query.outlets);
    if (outlets.length) { where.push("t.outlet_id IN (?)"); p.push(outlets); }
    const s = String(req.query.search || "").trim();
    if (s) { where.push("(t.order_no LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR r.reason LIKE ?)"); p.push(`%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`); }
    const baseWhere = where.join(" AND ");

    const decided = await reviewRows();
    const approvedIds = decided.filter((r) => r.status === "APPROVED").map((r) => Number(r.pos_refund_id));
    const rejectedIds = decided.filter((r) => r.status === "REJECTED").map((r) => Number(r.pos_refund_id));
    // Aturan status sama dengan reviewState: POS dulu, baru keputusan alfi
    const inIds = (ids) => (ids.length ? ids : [0]);
    const COND = {
      approved: ["(r.status = 'Approved' OR (r.status <> 'Rejected' AND r.id IN (?)))", inIds(approvedIds)],
      rejected: ["(r.status = 'Rejected' OR (r.status <> 'Approved' AND r.id IN (?)))", inIds(rejectedIds)],
      pending: ["(r.status NOT IN ('Approved', 'Rejected') AND r.id NOT IN (?))", inIds([...approvedIds, ...rejectedIds])],
    };
    const countOf = async ([cond, ids]) => Number((await myWaschenPool.query(`SELECT COUNT(*) AS n ${FROMQ} WHERE ${baseWhere} AND ${cond}`, [...p, ids]))[0][0].n);
    const [nPending, nApproved, nRejected] = await Promise.all([countOf(COND.pending), countOf(COND.approved), countOf(COND.rejected)]);
    const [[all]] = await myWaschenPool.query(`SELECT COUNT(*) AS n ${FROMQ} WHERE ${baseWhere}`, p);
    const counts = { all: Number(all.n), approved: nApproved, rejected: nRejected, pending: nPending };
    // Nominal untuk card ringkasan (mengikuti filter periode/cabang/pencarian, tidak terpengaruh tab status)
    const sumOf = async (cond) => {
      const [[x]] = await myWaschenPool.query(`SELECT COALESCE(SUM(r.amount), 0) AS total ${FROMQ} WHERE ${baseWhere}${cond ? ` AND ${cond[0]}` : ""}`, cond ? [...p, cond[1]] : p);
      return toFixed2(x.total);
    };
    const [tAll, tApproved, tPending] = await Promise.all([sumOf(null), sumOf(COND.approved), sumOf(COND.pending)]);
    const totals = { all: tAll, approved: tApproved, pending: tPending };

    const rstatus = String(req.query.rstatus || "").toLowerCase();
    const w2 = [baseWhere];
    const p2 = [...p];
    if (COND[rstatus]) { w2.push(COND[rstatus][0]); p2.push(COND[rstatus][1]); }
    const w2sql = w2.join(" AND ");

    const [[sum]] = await myWaschenPool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS total ${FROMQ} WHERE ${w2sql}`, p2);
    const [rows] = await myWaschenPool.query(
      `SELECT r.id, r.transaction_id, t.order_no, t.order_date, t.outlet_id, t.paid_amount, t.payment_method,
              c.name AS customer_name, c.phone AS customer_phone, r.refund_type, r.source, r.amount, r.reason, r.requested_at, r.status AS pos_status, r.decline_notes,
              (SELECT GROUP_CONCAT(DISTINCT l.payment_method SEPARATOR ', ') FROM tr_payment_log l WHERE l.transaction_id = t.id AND l.log_type IN ('DP','Lunas','Pelunasan')) AS methods
       ${FROMQ} WHERE ${w2sql} ORDER BY r.requested_at DESC, r.id DESC LIMIT ? OFFSET ?`,
      [...p2, limit, (page - 1) * limit]
    );
    const rv = new Map((await reviewRows(rows.map((r) => Number(r.id)))).map((x) => [Number(x.pos_refund_id), x]));
    const om = await outletMap();
    return res.json({
      rows: rows.map((r) => {
        const v = rv.get(Number(r.id));
        return {
          id: Number(r.id), transaction_id: Number(r.transaction_id), order_no: r.order_no, order_date: r.order_date,
          outlet_name: om.get(Number(r.outlet_id)) || "-",
          customer_name: r.customer_name || "-", customer_phone: r.customer_phone || null,
          refund_type: r.refund_type, source: r.source, amount: toFixed2(r.amount), reason: r.reason, requested_at: r.requested_at,
          reject_reason: r.decline_notes || v?.reject_reason || null,
          paid_amount: toFixed2(r.paid_amount), methods: r.methods || r.payment_method || null,
          state: reviewState(v, r.pos_status, r.refund_type), letter_saved: Boolean(v?.letter_saved_at), has_proof: Boolean(v?.proof_url),
        };
      }),
      counts,
      totals,
      summary: { count: Number(sum.n), total: toFixed2(sum.total) },
      pagination: { page, limit, total: Number(sum.n), totalPages: Math.max(1, Math.ceil(Number(sum.n) / limit)) },
    });
  } catch (err) {
    console.error("[listRefunds]", err);
    return res.status(500).json({ message: "Gagal memuat refund", error: err.message });
  }
}

// Data refund + nota untuk modal, surat, dan teks chat
export async function loadRefund(id) {
  const [rows] = await myWaschenPool.query(
    `SELECT r.id, r.transaction_id, r.refund_type, r.source, r.amount, r.reason, r.status AS pos_status, r.payment_proof_url, r.attachment_url, r.approve_path,
            r.reviewed_by_employee_id, r.reviewed_at, r.decline_notes,
            r.requested_at, t.order_no, t.order_date, t.outlet_id, t.grand_total, t.paid_amount, t.payment_method, t.cashier_employee_id,
            c.name AS customer_name, c.phone AS customer_phone,
            (SELECT GROUP_CONCAT(DISTINCT l.payment_method SEPARATOR ', ') FROM tr_payment_log l WHERE l.transaction_id = t.id AND l.log_type IN ('DP','Lunas','Pelunasan')) AS methods
     ${FROMQ} WHERE r.id = ? LIMIT 1`,
    [id]
  );
  const r = rows[0];
  if (!r) return null;
  const om = await outletMap();
  const names = await employeeNames([r.cashier_employee_id]);
  const [review] = await reviewRows([id]);
  return {
    r, review: review || null,
    outlet_name: om.get(Number(r.outlet_id)) || "-",
    cashier: names.get(Number(r.cashier_employee_id)) || null,
  };
}

const orderDay = (d) => (typeof d === "string" ? d : new Date(d).toISOString()).slice(0, 10);

const defaultKronologi = ({ r, outlet_name }) =>
  `Diketahui terdapat cancel layanan terhadap laundry nota ${r.order_no} atas nama ${r.customer_name || "-"} dengan nominal transaksi sebesar Rp. ${idr(r.grand_total)},- pada tanggal ${longDate(orderDay(r.order_date))} di cabang ${outlet_name}.`;

const refundParagraph = (r) =>
  `Maka bersamaan dengan ini saya ingin mengajukan pengembalian dana sebesar Rp. ${idr(r.amount)},- kepada tamu dengan detail informasi tujuan refund sebagai berikut:`;

function chatText({ r, outlet_name, review }) {
  const h = hourWib();
  const salam = h < 11 ? "Pagi" : h < 15 ? "Siang" : h < 18 ? "Sore" : "Malam";
  return [
    `${salam} Bu Rahmi, saya izin submit surat berita refund ya bu.`,
    "",
    "Summary Permohonan:",
    "📌 *REFUND CANCEL LAUNDRY*",
    `_${outlet_name}_`,
    "",
    review.kronologi || defaultKronologi({ r, outlet_name }),
    "",
    refundParagraph(r),
    "",
    "Surat dan lampiran lengkapnya sudah saya attach di PDF berikut ya Bu.",
    "",
    "💸 *Detail Transfer Refund:*",
    `Nama Pemilik\t: ${review.recipient_name || ""}`,
    `No Rekening\t\t: ${[review.recipient_bank, review.recipient_account].filter(Boolean).join(" ")}`,
    `Nominal Refund\t: Rp. ${idr(r.amount)}`,
    "",
    "Terima Kasih Bu",
  ].join("\n");
}

const proofLocalUrl = (v) => (v?.proof_url ? `/api/finance-ho/pos/refunds/bukti/${path.basename(v.proof_url)}` : null);

// ── GET /pos/refunds/:id ────────────────────────────────────────────────────
export async function getRefund(req, res) {
  try {
    const d = await loadRefund(toId(req.params.id));
    if (!d) return res.status(404).json({ message: "Refund tidak ditemukan." });
    const { r, review } = d;
    const group = review?.requester_group || (await requesterGroup(r.cashier_employee_id));
    const saved = Boolean(review?.letter_saved_at);
    return res.json({
      id: Number(r.id), transaction_id: Number(r.transaction_id), order_no: r.order_no, order_date: r.order_date, requested_at: r.requested_at,
      outlet_name: d.outlet_name, cashier: d.cashier, customer_name: r.customer_name || "-", customer_phone: r.customer_phone || null,
      refund_type: r.refund_type, source: r.source, amount: toFixed2(r.amount), grand_total: toFixed2(r.grand_total), reason: r.reason,
      paid_amount: toFixed2(r.paid_amount), methods: r.methods || r.payment_method || null, pos_status: r.pos_status,
      proof_image: assetUrl(r.payment_proof_url) || assetUrl(r.attachment_url),
      state: reviewState(review, r.pos_status, r.refund_type),
      // diisi bila keputusan dibuat di POS/SuperApp, bukan di alfi
      pos_decision: ["Approved", "Rejected"].includes(r.pos_status) && review?.status !== r.pos_status.toUpperCase() ? {
        by_name: (await employeeNames([r.reviewed_by_employee_id])).get(Number(r.reviewed_by_employee_id)) || null,
        at: r.reviewed_at, note: r.decline_notes || null,
      } : null,
      review: review ? {
        status: review.status, reviewed_by_name: review.reviewed_by_name, reviewed_at: review.reviewed_at,
        kronologi: review.kronologi, recipient_name: review.recipient_name, recipient_bank: review.recipient_bank, recipient_account: review.recipient_account,
        requester_group: group, letter_no: review.letter_no, letter_date: review.letter_date ? String(review.letter_date).slice(0, 10) : null,
        letter_saved: saved, proof_url: proofLocalUrl(review), proof_uploaded_at: review.proof_uploaded_at, reject_reason: review.reject_reason, pos_synced: Boolean(review.pos_synced_at),
        pay_account_id: review.pay_account_id ? Number(review.pay_account_id) : null,
      } : null,
      journal: await refundJournalOf(Number(r.id)),
      // Refund uang karena Hapus Nota tidak dijurnal (sudah tercakup Perbarui jurnal POS)
      journal_not_needed: r.refund_type !== "Deposit" && /hapuss*nota/i.test(String(r.source || "")),
      default_kronologi: defaultKronologi(d),
      chat_text: review && saved ? chatText({ r, outlet_name: d.outlet_name, review }) : null,
    });
  } catch (err) {
    console.error("[getRefund]", err);
    return res.status(500).json({ message: "Gagal memuat detail refund", error: err.message });
  }
}

// ── POST /pos/refunds/:id/approve | reject ──────────────────────────────────
async function decide(req, res, status) {
  try {
    const id = toId(req.params.id);
    const d = await loadRefund(id);
    if (!d) return res.status(404).json({ message: "Refund tidak ditemukan." });
    if (d.review) return res.status(409).json({ message: "Refund ini sudah diputuskan." });
    if (d.r.pos_status !== "Pending") return res.status(409).json({ message: `Refund ini sudah berstatus ${d.r.pos_status} di POS/SuperApp, jadi tidak bisa diputuskan lagi di alfi.` });
    const rejecting = status === "REJECTED";
    const note = String(req.body?.note || "").trim().slice(0, 500);
    if (rejecting && !note) return res.status(422).json({ message: "Alasan penolakan wajib diisi." });
    const me = await loadMe(req);
    if (!me?.employee_id) return res.status(403).json({ message: "Data karyawan Anda tidak ditemukan, keputusan tidak bisa diteruskan ke POS." });
    if (!rejecting && d.r.refund_type === "Deposit") return await approveToDeposit(req, res, id, me);
    const group = rejecting ? null : await requesterGroup(d.r.cashier_employee_id);

    // Tolak langsung diteruskan ke POS/SuperApp (hanya bila di sana masih Pending); Approve diteruskan saat refund selesai
    let synced = false;
    if (rejecting) {
      const [u] = await myWaschenPool.query(
        "UPDATE tr_transaction_refund SET status = 'Rejected', reviewed_by_employee_id = ?, reviewed_at = NOW(), decline_notes = ? WHERE id = ? AND status = 'Pending'",
        [me.employee_id, note, id]
      );
      if (!u.affectedRows) return res.status(409).json({ message: "Refund ini baru saja diproses di POS/SuperApp. Muat ulang daftar." });
      synced = true;
    }
    await alfiPool.query(
      "INSERT INTO tr_refund_review (pos_refund_id, status, reviewed_by, reviewed_employee_id, reviewed_by_name, reviewed_by_position, requester_group, reject_reason, pos_synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, status, req.user?.id ?? null, me.employee_id, me.full_name || null, me.position_name || null, group, rejecting ? note : null, synced ? new Date() : null]
    );
    return res.json({ message: rejecting ? "Refund ditolak dan statusnya sudah diteruskan ke POS/SuperApp." : "Refund disetujui. Status di POS/SuperApp ikut berubah setelah surat tersimpan dan bukti diunggah." });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Refund ini sudah diputuskan." });
    console.error("[refund decide]", err);
    return res.status(500).json({ message: "Gagal menyimpan keputusan", error: err.message });
  }
}
// Refund jadi saldo: satu transaksi POS (kunci pengajuan → tambah saldo → catat mutasi → status Approved), meniru SuperApp.
// Dipakai Potong Saldo X → kembali ke saldo X; dibayar uang → masuk saldo Deposit.
async function approveToDeposit(req, res, id, me) {
  const conn = await myWaschenPool.getConnection();
  let out;
  try {
    await conn.beginTransaction();
    const [[r]] = await conn.query(
      `SELECT rf.status, rf.refund_type, rf.amount, rf.transaction_id, t.order_no, t.customer_id, t.outlet_id, t.payment_method
       FROM tr_transaction_refund rf JOIN tr_transaction t ON t.id = rf.transaction_id WHERE rf.id = ? FOR UPDATE`,
      [id]
    );
    if (!r || r.status !== "Pending" || r.refund_type !== "Deposit") throw httpError(409, "Refund ini baru saja diproses atau diubah di POS/SuperApp. Muat ulang daftar.");
    const dep = await addDepositBalance(conn, {
      customerId: r.customer_id,
      amount: Number(r.amount) || 0,
      wallet: walletFromMethod(r.payment_method) || "Deposit",
      type: "Refund",
      orderId: r.transaction_id,
      outletId: r.outlet_id || null,
      employeeId: me.employee_id,
      paymentMethod: "Refund Nota",
      notes: `Refund nota ${r.order_no} jadi deposit (disetujui ${me.full_name})`,
    });
    await conn.query(
      "UPDATE tr_transaction_refund SET status = 'Approved', reviewed_by_employee_id = ?, reviewed_at = NOW(), approve_notes = ?, deposit_mutation_id = ? WHERE id = ?",
      [me.employee_id, "Disetujui melalui Alora Finance", dep.mutationId, id]
    );
    await conn.commit();
    out = Number(r.amount);
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.status) return res.status(err.status).json({ message: err.message });
    throw err;
  } finally {
    conn.release();
  }
  // Saldo sudah masuk; catatan di alfi hanya pelengkap, jadi kegagalannya tidak boleh dilaporkan sebagai gagal
  await alfiPool.query(
    "INSERT IGNORE INTO tr_refund_review (pos_refund_id, status, reviewed_by, reviewed_employee_id, reviewed_by_name, reviewed_by_position, pos_synced_at) VALUES (?, 'APPROVED', ?, ?, ?, ?, NOW())",
    [id, req.user?.id ?? null, me.employee_id, me.full_name || null, me.position_name || null]
  ).catch((err) => console.error("[approveToDeposit] catatan alfi gagal:", err.message));
  return res.json({ message: `Refund disetujui, saldo pelanggan bertambah Rp ${idr(out)}.` });
}

export const approveRefund = (req, res) => decide(req, res, "APPROVED");
export const rejectRefund = (req, res) => decide(req, res, "REJECTED");

// Refund selesai (surat tersimpan + bukti diunggah) → teruskan Disetujui ke POS/SuperApp, hanya bila di sana masih Pending.
// Tidak pernah melempar error: kegagalan dilaporkan lewat teks agar simpan surat / unggah bukti tidak ikut gagal.
async function syncApprovedToPos(id, fallbackEmployeeId = null) {
  try {
    const [[rv]] = await alfiPool.query("SELECT * FROM tr_refund_review WHERE pos_refund_id = ?", [id]);
    if (!rv || rv.status !== "APPROVED" || !rv.letter_saved_at || !rv.proof_url) return "";
    if (rv.pos_synced_at) return "";
    const reviewer = rv.reviewed_employee_id || fallbackEmployeeId; // baris lama (sebelum kolom ini ada) memakai pengguna yang sedang menyimpan
    if (!reviewer) return " Status di POS/SuperApp belum diubah: data karyawan penyetuju tidak ada.";
    const base = String(process.env.ALFI_PUBLIC_URL || "").trim().replace(/\/+$/, "");
    const proofLink = base ? `${base}/api/finance-ho/pos/refunds/bukti/${path.basename(rv.proof_url)}` : null;
    const [u] = await myWaschenPool.query(
      "UPDATE tr_transaction_refund SET status = 'Approved', reviewed_by_employee_id = ?, reviewed_at = NOW(), approve_path = ?, approve_notes = ? WHERE id = ? AND status = 'Pending'",
      [reviewer, proofLink, "Disetujui melalui Alora Finance", id]
    );
    if (!u.affectedRows) return " Status di POS/SuperApp tidak diubah karena di sana refund ini sudah diproses.";
    await alfiPool.query("UPDATE tr_refund_review SET pos_synced_at = NOW() WHERE pos_refund_id = ?", [id]);
    return " Status di POS/SuperApp sudah ikut berubah menjadi Disetujui." + (proofLink ? "" : " (Link bukti belum terkirim: ALFI_PUBLIC_URL belum diisi.)");
  } catch (err) {
    console.error("[syncApprovedToPos]", err);
    return " Status di POS/SuperApp gagal diubah, coba simpan ulang.";
  }
}

// Refund yang disetujui di POS/SuperApp belum punya baris di alfi; dibuat saat surat disimpan atau bukti diunggah.
async function adoptPosApproval(d) {
  if (d.review || d.r.pos_status !== "Approved") return d.review;
  const by = d.r.reviewed_by_employee_id || null;
  const name = by ? (await employeeNames([by])).get(Number(by)) || null : null;
  await alfiPool.query(
    "INSERT IGNORE INTO tr_refund_review (pos_refund_id, status, reviewed_employee_id, reviewed_by_name, pos_synced_at) VALUES (?, 'APPROVED', ?, ?, NOW())",
    [d.r.id, by, name]
  );
  const [review] = await reviewRows([d.r.id]);
  return review || null;
}

// ── PUT /pos/refunds/:id/surat {kronologi, recipient_name, recipient_account} ──
// Nomor surat dibuat sekali saat pertama kali disimpan; simpan ulang hanya mengubah isi surat.
export async function saveSurat(req, res) {
  const id = toId(req.params.id);
  const kronologi = String(req.body?.kronologi || "").trim();
  const name = String(req.body?.recipient_name || "").trim();
  const bank = String(req.body?.recipient_bank || "").trim();
  const account = String(req.body?.recipient_account || "").trim();
  if (!kronologi) return res.status(422).json({ message: "Kronologi wajib diisi." });
  if (!name) return res.status(422).json({ message: "Nama pemilik rekening wajib diisi." });
  if (!bank) return res.status(422).json({ message: "Nama bank wajib diisi." });
  if (!account) return res.status(422).json({ message: "Nomor rekening wajib diisi." });
  if (kronologi.length > 2000 || name.length > 120 || bank.length > 60 || account.length > 120) return res.status(422).json({ message: "Isian terlalu panjang." });
  try {
    const d = await loadRefund(id);
    if (!d) return res.status(404).json({ message: "Refund tidak ditemukan." });
    if (d.r.refund_type === "Deposit") return res.status(409).json({ message: "Refund jenis Deposit tidak memakai surat." });
    d.review = await adoptPosApproval(d);
    if (d.review?.status !== "APPROVED" || d.r.pos_status === "Rejected") return res.status(409).json({ message: "Surat hanya bisa dibuat untuk refund yang sudah disetujui." });
    const group = d.review.requester_group || (await requesterGroup(d.r.cashier_employee_id));

    for (let attempt = 0; attempt < 3; attempt++) {
      const conn = await alfiPool.getConnection();
      try {
        await conn.beginTransaction();
        const [[cur]] = await conn.query("SELECT letter_no FROM tr_refund_review WHERE pos_refund_id = ? FOR UPDATE", [id]);
        if (cur.letter_no) {
          await conn.query(
            "UPDATE tr_refund_review SET kronologi = ?, recipient_name = ?, recipient_bank = ?, recipient_account = ?, requester_group = ?, letter_saved_at = COALESCE(letter_saved_at, NOW()) WHERE pos_refund_id = ?",
            [kronologi, name, bank, account, group, id]
          );
        } else {
          const date = todayWib();
          const ym = date.slice(0, 4) + date.slice(5, 7);
          const [[m]] = await conn.query("SELECT COALESCE(MAX(letter_seq), 0) AS s FROM tr_refund_review WHERE letter_ym = ? FOR UPDATE", [ym]);
          const seq = Number(m.s) + 1;
          const letterNo = buildLetterNo({ seq, group, outletName: d.outlet_name, ym });
          await conn.query(
            `UPDATE tr_refund_review SET kronologi = ?, recipient_name = ?, recipient_bank = ?, recipient_account = ?, requester_group = ?,
               letter_no = ?, letter_ym = ?, letter_seq = ?, letter_date = ?, letter_saved_at = NOW() WHERE pos_refund_id = ?`,
            [kronologi, name, bank, account, group, letterNo, ym, seq, date, id]
          );
        }
        await conn.commit();
        const synced = await syncApprovedToPos(id, (await loadMe(req))?.employee_id);
        return res.json({ message: "Surat tersimpan."+ synced });
      } catch (err) {
        await conn.rollback().catch(() => {});
        if (err.code === "ER_DUP_ENTRY" && attempt < 2) continue; // nomor urut bentrok dengan pengguna lain → ambil ulang
        throw err;
      } finally {
        conn.release();
      }
    }
    return res.status(409).json({ message: "Nomor surat bentrok, coba simpan lagi." });
  } catch (err) {
    console.error("[saveSurat]", err);
    return res.status(500).json({ message: "Gagal menyimpan surat", error: err.message });
  }
}

// ── GET /pos/refunds/:id/surat.pdf ──────────────────────────────────────────
const KOP_IMAGE = path.resolve(__dirname, "../../assets/kop-surat.png"); // gambar kop surat resmi (lebar penuh halaman)
const KOP_RATIO = 230 / 1328; // tinggi / lebar gambar kop

export function buildPdf(res, { d, review }) {
  const { r } = d;
  const doc = new PDFDocument({ size: "A4", margins: { top: 40, bottom: 50, left: 62, right: 62 } });
  doc.pipe(res);
  const W = doc.page.width;
  const contentW = W - 124;

  // Kop surat: gambar resmi selebar halaman. Bila file hilang, tampilkan teks sederhana agar surat tetap bisa dibuat.
  let top = 40;
  if (fs.existsSync(KOP_IMAGE)) {
    doc.image(KOP_IMAGE, 0, 0, { width: W });
    top = W * KOP_RATIO;
  } else {
    doc.fillColor("#000000").font("Times-Bold").fontSize(16).text("Waschen Alora Indonesia", 62, 40, { width: contentW, align: "center" });
    top = 70;
  }
  top += 34;

  doc.fillColor("#000000");
  doc.y = top;
  doc.font("Times-Bold").fontSize(12.5).text(review.letter_no, 62, top, { width: contentW, align: "center" });
  doc.moveDown(1.6);
  doc.font("Times-Roman").fontSize(12);
  doc.options.lineGap = 2;
  const ld = String(review.letter_date).slice(0, 10);
  doc.text(`Bogor, ${longDatePad(ld)}`, 62, doc.y, { width: contentW });
  doc.moveDown(1.6);
  doc.text("Perihal: Permintaan Pengajuan Refund Dana");
  doc.moveDown(1.1);
  doc.text("Saya yang bertandatangan di bawah ini:");
  doc.moveDown(0.8);
  const row = (k, v) => { const y = doc.y; doc.text(k, 62, y, { width: 70 }); doc.text(`: ${v}`, 132, y, { width: contentW - 70 }); };
  row("Nama", review.reviewed_by_name || "-");
  row("Jabatan", String(review.reviewed_by_position || "-").replace(/accountiing/gi, "Accounting"));
  doc.moveDown(1.1);
  doc.text("Refund Kronologi:", 62, doc.y);
  doc.moveDown(0.6);
  String(review.kronologi || "").split(/\n+/).forEach((para) => { doc.text(para, 62, doc.y, { width: contentW, align: "justify" }); doc.moveDown(0.7); });
  doc.moveDown(0.4);
  doc.text(refundParagraph(r), 62, doc.y, { width: contentW, align: "justify" });
  doc.moveDown(1.2);
  doc.font("Times-Bold");
  const kv = (k, v) => { const y = doc.y; doc.text(k, 62, y, { width: 100 }); doc.text(`: ${v}`, 162, y, { width: contentW - 100 }); };
  kv("Nama Pemilik", review.recipient_name);
  kv("No Rekening", [review.recipient_bank, review.recipient_account].filter(Boolean).join(" "));
  kv("Nominal Refund", `Rp. ${idr(r.amount)},-`);
  doc.font("Times-Roman").moveDown(1.2);
  doc.text("Demikian saya sampaikan sebenar-benarnya.", 62, doc.y);
  doc.moveDown(1.1);

  const link = (label, url) => {
    const y = doc.y;
    if (!url) { doc.fillColor("#000000").text(`${label}: -`, 62, y); return; }
    doc.fillColor("#000000").text(`${label}: `, 62, y, { continued: true });
    doc.fillColor("#1155cc").text("Lampiran", { link: url, underline: true });
    doc.fillColor("#000000");
  };
  link("Lampiran nota dan bukti payment", refundViewUrl(r.id) || posNotaUrl(r.order_no)); // halaman lihat-saja alfi; bila ALFI_PUBLIC_URL kosong, pakai riwayat nota POS

  // Penutup: "Dibuat Oleh" + nama, jarak rapat (tanpa tanda tangan basah, tanpa kolom Mengetahui)
  doc.moveDown(3.2);
  if (doc.y > doc.page.height - 130) doc.addPage();
  const sy = doc.y;
  doc.text("Dibuat Oleh,", 62, sy, { width: contentW, align: "left" });
  doc.text(review.reviewed_by_name || "-", 62, sy + 20, { width: contentW, align: "left" });
  doc.end();
}

export async function getSuratPdf(req, res) {
  try {
    const d = await loadRefund(toId(req.params.id));
    if (!d) return res.status(404).json({ message: "Refund tidak ditemukan." });
    const review = d.review;
    if (!review?.letter_saved_at || !review.letter_no) return res.status(409).json({ message: "Simpan kronologi dan rekening terlebih dulu sebelum mengunduh surat." });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Surat Refund ${review.letter_no.replace(/\//g, "-")}.pdf"`);
    buildPdf(res, { d, review });
  } catch (err) {
    console.error("[getSuratPdf]", err);
    if (!res.headersSent) res.status(500).json({ message: "Gagal membuat PDF", error: err.message });
  }
}

// ── Bukti refund (foto atau PDF) ─────────────────────────────────────────────────────
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "");
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(jpe?g|png|webp|pdf)$/i.test(file.originalname);
    cb(ok ? null : new Error("Bukti harus berupa PDF atau gambar JPG, PNG, WEBP (maks. 5 MB)."), ok);
  },
});
export const buktiMiddleware = (req, res, next) =>
  upload.single("file")(req, res, (err) => (err ? res.status(422).json({ message: err.message }) : next()));

// POST /pos/refunds/:id/bukti (multipart: file) — menggantikan bukti sebelumnya
export async function uploadBukti(req, res) {
  try {
    const id = toId(req.params.id);
    if (!req.file) return res.status(422).json({ message: "File bukti tidak ditemukan." });
    const d = await loadRefund(id);
    const cur = d ? await adoptPosApproval(d) : null;
    if (cur?.status !== "APPROVED" || d.r.pos_status === "Rejected" || d.r.refund_type === "Deposit") {
      fs.unlink(req.file.path, () => {});
      return res.status(409).json({ message: "Bukti hanya bisa diunggah untuk refund yang sudah disetujui." });
    }
    await alfiPool.query("UPDATE tr_refund_review SET proof_url = ?, proof_uploaded_at = NOW() WHERE pos_refund_id = ?", [`/uploads/refunds/${req.file.filename}`, id]);
    if (cur.proof_url) fs.unlink(path.join(UPLOAD_DIR, path.basename(cur.proof_url)), () => {});
    const synced = await syncApprovedToPos(id, (await loadMe(req))?.employee_id);
    return res.status(201).json({ message: "Bukti refund tersimpan." + synced });
  } catch (err) {
    console.error("[uploadBukti]", err);
    return res.status(500).json({ message: "Gagal menyimpan bukti", error: err.message });
  }
}

// GET /pos/refunds/:id/journal — saran jurnal (bisa diedit Finance sebelum dibuat)
export async function getRefundJournalSuggestion(req, res) {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ message: "ID tidak valid." });
    return res.json(await suggestRefundJournal(id));
  } catch (err) {
    console.error("[getRefundJournalSuggestion]", err);
    return res.status(500).json({ message: "Gagal menyiapkan saran jurnal", error: err.message });
  }
}

// POST /pos/refunds/:id/journal {date, lines} — buat jurnal dari baris yang sudah diperiksa Finance
export async function journalRefund(req, res) {
  try {
    const id = toId(req.params.id);
    if (!id) return res.status(400).json({ message: "ID tidak valid." });
    const j = await postRefundJournal(id, req.user?.id ?? null, req.body || {});
    const ok = ["DIJURNAL", "SUDAH"].includes(j.status);
    return res.status(ok ? 200 : 422).json({ ...j, message: j.message });
  } catch (err) {
    console.error("[journalRefund]", err);
    return res.status(500).json({ message: "Gagal membuat jurnal", error: err.message });
  }
}

// GET /pos/refunds/bukti/:file — tanpa token (dipakai <img>; nama file acak)
export function getBuktiFile(req, res) {
  const file = path.basename(String(req.params.file || ""));
  if (!/^[\w\-.]+$/.test(file)) return res.status(404).end();
  const full = path.join(UPLOAD_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).end();
  res.setHeader("Cache-Control", "public, max-age=86400");
  return res.sendFile(full);
}
