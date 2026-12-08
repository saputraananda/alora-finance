import { myWaschenPool, getOutlets } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { loadMe } from "../../utils/pengajuanAccess.js";
import { employeeNames } from "../pos/nota.controller.js";
import { addDepositBalance, walletFromCategory, httpError } from "../../utils/posWallet.js";

// Pengajuan deposit non-member (Kompensasi, Partnership, KOL) dari POS: setujui / tolak.
// Meniru SuperApp (DepositRequestController): saldo bertambah SETELAH disetujui, tercatat sebagai mutasi 'Bonus'.

const parseRefs = (value) => {
  let list = value;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  return Array.isArray(list) ? list.map((r) => String(r?.order_no || "").trim()).filter(Boolean) : [];
};

const reviewerOf = async (req) => ({ userId: req.user?.id ?? null, name: (await loadMe(req))?.full_name || req.user?.fullName || null });

const fail = (res, err, fallback) => {
  if (!err.status) console.error("[depositRequest]", err);
  return res.status(err.status || 500).json({ message: err.status ? err.message : fallback });
};

// ── GET /customers/deposit/requests — yang masih menunggu ──
export async function listDepositRequests(_req, res) {
  try {
    const [rows] = await myWaschenPool.query(
      `SELECT r.id, r.outlet_id, r.category, r.amount, r.reason, r.ref_transactions, r.requested_by_employee_id, r.requested_by_name,
              DATE_FORMAT(r.created_at, '%Y-%m-%d') AS created_date, c.name, c.phone
       FROM tr_deposit_request r LEFT JOIN mst_customer c ON c.id = r.customer_id
       WHERE r.status = 'Pengajuan' ORDER BY r.id DESC LIMIT 200`
    );
    const names = await employeeNames(rows.map((r) => r.requested_by_employee_id));
    const outletName = new Map((await getOutlets()).map((o) => [o.id, o.name]));
    return res.json({
      rows: rows.map((r) => ({
        id: Number(r.id),
        name: r.name || "-",
        phone: r.phone || null,
        outlet_name: outletName.get(Number(r.outlet_id)) || "-",
        category: r.category,
        amount: toFixed2(r.amount),
        reason: r.reason,
        notas: parseRefs(r.ref_transactions),
        requested_by: r.requested_by_name || names.get(Number(r.requested_by_employee_id)) || null,
        created_date: r.created_date,
      })),
    });
  } catch (err) {
    return fail(res, err, "Gagal memuat pengajuan deposit");
  }
}

// ── POST /customers/deposit/requests/:id/approve {amount} ──
export async function approveDepositRequest(req, res) {
  let conn;
  try {
    const reviewer = await reviewerOf(req);
    conn = await myWaschenPool.getConnection();
    await conn.beginTransaction();
    const [[r]] = await conn.query("SELECT * FROM tr_deposit_request WHERE id = ? FOR UPDATE", [Number(req.params.id)]);
    if (!r) throw httpError(404, "Pengajuan tidak ditemukan. Mungkin sudah dihapus di POS.");
    if (r.status !== "Pengajuan") throw httpError(409, `Pengajuan ini sudah ${r.status} di aplikasi lain.`);
    const amount = Number(r.amount) || 0;
    // POS masih boleh mengubah pengajuan yang menunggu; jangan setujui nominal yang berbeda dari yang dilihat
    if (Number(req.body?.amount) !== amount) throw httpError(409, "Nominal pengajuan baru saja diubah di POS. Muat ulang lalu periksa lagi.");
    const notas = parseRefs(r.ref_transactions);
    const dep = await addDepositBalance(conn, {
      customerId: r.customer_id,
      amount,
      wallet: walletFromCategory(r.category),
      type: "Bonus",
      outletId: r.outlet_id,
      employeeId: r.requested_by_employee_id,
      paymentMethod: r.category,
      notes: `Deposit ${r.category} — ${String(r.reason || "").slice(0, 300)}${notas.length ? ` | Nota: ${notas.join(", ")}` : ""} | bukan penjualan, tidak bisa dicairkan`,
    });
    await conn.query(
      "UPDATE tr_deposit_request SET status = 'Disetujui', reviewed_by_user_id = ?, reviewed_by_name = ?, reviewed_at = NOW(), deposit_id = ? WHERE id = ?",
      [reviewer.userId, reviewer.name, dep.mutationId, r.id]
    );
    await conn.commit();
    return res.json({ message: `Deposit disetujui, saldo pelanggan bertambah Rp ${amount.toLocaleString("id-ID")}.` });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return fail(res, err, "Gagal menyetujui pengajuan");
  } finally {
    conn?.release();
  }
}

// ── POST /customers/deposit/requests/:id/reject {reason} — saldo tidak berubah ──
export async function rejectDepositRequest(req, res) {
  try {
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (!reason) return res.status(422).json({ message: "Alasan penolakan wajib diisi." });
    const reviewer = await reviewerOf(req);
    const [u] = await myWaschenPool.query(
      "UPDATE tr_deposit_request SET status = 'Ditolak', rejected_reason = ?, reviewed_by_user_id = ?, reviewed_by_name = ?, reviewed_at = NOW() WHERE id = ? AND status = 'Pengajuan'",
      [reason, reviewer.userId, reviewer.name, Number(req.params.id)]
    );
    if (!u.affectedRows) return res.status(409).json({ message: "Pengajuan ini sudah diproses atau dihapus. Muat ulang daftar." });
    return res.json({ message: "Pengajuan deposit ditolak." });
  } catch (err) {
    return fail(res, err, "Gagal menolak pengajuan");
  }
}
