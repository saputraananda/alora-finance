import { mainPool, myWaschenPool } from "../../db/pool.js";
import { loadMe } from "../../utils/pengajuanAccess.js";
import { httpError } from "../../utils/posWallet.js";

// Persetujuan hapus nota (Void Nota). Aturannya disamakan dengan SuperApp (approve-delete / reject-delete),
// menulis ke POS: tr_transaction, tr_transaction_status_log, dan tr_transaction_refund (saat ditolak).
async function decide(req, res, approve) {
  let conn;
  try {
    const me = await loadMe(req);
    if (!me?.employee_id) return res.status(403).json({ message: "Data karyawan Anda tidak ditemukan, keputusan tidak bisa diteruskan ke POS." });
    const notes = String(req.body?.notes || "").replace(/\s+/g, " ").trim().slice(0, 300);
    const [[emp]] = await mainPool.query("SELECT employee_code, full_name FROM mst_employee WHERE employee_id = ?", [me.employee_id]);
    const tag = `[${approve ? "APPROVED" : "REJECTED"} by ${emp?.employee_code || me.employee_id} — ${me.full_name} @ ${new Date().toISOString()}]${notes ? ` Catatan: ${notes}` : ""}`;

    conn = await myWaschenPool.getConnection();
    await conn.beginTransaction();
    const [[order]] = await conn.query("SELECT id, order_no, is_delete_requested, delete_approval_status FROM tr_transaction WHERE id = ? FOR UPDATE", [req.params.id]);
    if (!order) throw httpError(404, "Nota tidak ditemukan.");
    if (!order.is_delete_requested) throw httpError(409, Number(order.delete_approval_status) === 2 ? "Pengajuan hapus sudah ditolak." : "Nota tidak dalam pengajuan hapus.");
    if (Number(order.delete_approval_status) === 1) throw httpError(409, "Pengajuan hapus sudah disetujui.");

    await conn.query(
      `UPDATE tr_transaction SET delete_approval_status = ?, ${approve ? "" : "is_delete_requested = 0, "}
              delete_reason = CONCAT(COALESCE(delete_reason, ''), '\n', ?), updated_at = NOW()
       WHERE id = ?`,
      [approve ? 1 : 2, tag, order.id]
    );
    if (approve) {
      await conn.query(
        "INSERT INTO tr_transaction_status_log (transaction_id, status, employee_id, notes) VALUES (?, 'Dibatalkan', ?, ?)",
        [order.id, me.employee_id, `Approve hapus nota oleh ${me.full_name}${notes ? ` — ${notes.slice(0, 200)}` : ""}`]
      );
    } else {
      // Refund otomatis "Hapus Nota" yang masih menunggu ikut ditolak
      await conn.query(
        `UPDATE tr_transaction_refund SET status = 'Rejected', reviewed_by_employee_id = ?, reviewed_at = NOW(), decline_notes = ?
         WHERE transaction_id = ? AND source = 'Hapus Nota' AND status = 'Pending'`,
        [me.employee_id, `Pengajuan hapus nota ditolak${notes ? ` — ${notes}` : ""}`.slice(0, 500), order.id]
      );
    }
    await conn.commit();
    return res.json({ message: approve ? `Hapus nota ${order.order_no} disetujui.` : `Pengajuan hapus ${order.order_no} ditolak, nota aktif kembali.` });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (!err.status) console.error("[voidDecision]", err);
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Gagal memproses pengajuan hapus nota." });
  } finally {
    conn?.release();
  }
}

export const approveVoid = (req, res) => decide(req, res, true);
export const rejectVoid = (req, res) => decide(req, res, false);
