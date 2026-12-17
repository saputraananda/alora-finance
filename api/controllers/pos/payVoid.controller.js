import { myWaschenPool } from "../../db/pool.js";
import { loadMe } from "../../utils/pengajuanAccess.js";
import { httpError, walletFromMethod, addDepositBalance } from "../../utils/posWallet.js";

// Persetujuan Request Hapus Pelunasan. Aturannya disalin dari SuperApp (PaymentVoidController: approve / reject).
// Menulis ke POS (izin user 2026-12-17): tr_payment_void_request, tr_payment_log, tr_transaction,
// dan saldo pelanggan (mst_customer + tr_customer_deposit) bila pembayaran memakai Potong Saldo.
// Approve: baris pembayaran → log_type 'Dibatalkan' (jejak tetap ada), paid_amount nota dikurangi dan status bayar dihitung ulang.
// Reject: hanya status + catatan; pembayaran tetap.

const num = (v) => Number(v) || 0;
const REVENUE_TYPES = "('DP','Lunas','Pelunasan')";
const resolveStatus = (paid, total) => (paid <= 0 ? "Outstanding" : paid + 0.009 < total ? "DP" : "Lunas");

async function loadPending(conn, id) {
  const [rows] = await conn.query(
    "SELECT v.*, t.order_no FROM tr_payment_void_request v JOIN tr_transaction t ON t.id = v.transaction_id WHERE v.id = ? FOR UPDATE",
    [id]
  );
  if (!rows.length) throw httpError(404, "Pengajuan hapus pelunasan tidak ditemukan.");
  if (rows[0].status !== "Pending") throw httpError(409, `Pengajuan sudah ${rows[0].status === "Approved" ? "disetujui" : "ditolak"}.`);
  return rows[0];
}

async function decide(req, res, approve) {
  let conn;
  try {
    const me = await loadMe(req);
    if (!me?.employee_id) return res.status(403).json({ message: "Data karyawan Anda tidak ditemukan, keputusan tidak bisa diteruskan ke POS." });
    const notes = String(req.body?.notes || "").trim().slice(0, 500);
    conn = await myWaschenPool.getConnection();
    await conn.beginTransaction();
    const v = await loadPending(conn, req.params.id);

    if (!approve) {
      await conn.query("UPDATE tr_payment_void_request SET status = 'Rejected', reviewed_by_employee_id = ?, reviewed_at = NOW(), review_notes = ? WHERE id = ?", [me.employee_id, notes || null, v.id]);
      await conn.commit();
      return res.json({ message: `Pengajuan hapus pelunasan nota ${v.order_no} ditolak, pembayaran tetap.` });
    }

    const [[order]] = await conn.query("SELECT * FROM tr_transaction WHERE id = ? FOR UPDATE", [v.transaction_id]);
    const amount = num(v.amount);
    const trail = `Dibatalkan via Hapus Pelunasan oleh ${me.full_name}${notes ? ` — ${notes}` : ""}`;

    if (v.payment_log_id) {
      const [[log]] = await conn.query("SELECT id, log_type, amount FROM tr_payment_log WHERE id = ? AND transaction_id = ? FOR UPDATE", [v.payment_log_id, v.transaction_id]);
      if (!log || !["DP", "Lunas", "Pelunasan"].includes(log.log_type)) throw httpError(409, "Pembayaran ini sudah tidak aktif (mungkin sudah dibatalkan).");
      await conn.query(
        "UPDATE tr_payment_log SET log_type = 'Dibatalkan', notes = CONCAT(COALESCE(notes, ''), IF(COALESCE(notes, '') = '', '', ' | '), ?) WHERE id = ?",
        [`[${log.log_type}] ${trail}`, log.id]
      );
    } else {
      // Nota lama tanpa log: jejak pembatalan di tanggal bayar aslinya
      await conn.query(
        "INSERT INTO tr_payment_log (transaction_id, log_type, amount, payment_method, notes, cashier_employee_id, created_at) VALUES (?, 'Dibatalkan', ?, ?, ?, ?, COALESCE(?, NOW()))",
        [v.transaction_id, amount, v.payment_method, `[${v.log_type}] ${trail}`, order.settled_by_employee_id || order.cashier_employee_id || null, v.paid_at]
      );
    }

    const newPaid = Math.max(0, num(order.paid_amount) - amount);
    const newStatus = resolveStatus(newPaid, num(order.grand_total));
    const [[prevLog]] = await conn.query(
      `SELECT payment_method FROM tr_payment_log WHERE transaction_id = ? AND log_type IN ${REVENUE_TYPES} AND amount > 0 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [v.transaction_id]
    );
    const stillLunas = newStatus === "Lunas";
    await conn.query(
      `UPDATE tr_transaction SET paid_amount = ?, payment_status = ?, payment_method = ?,
         paid_at = ${stillLunas ? "paid_at" : "NULL"}, settled_by_employee_id = ${stillLunas ? "settled_by_employee_id" : "NULL"}, settled_at = ${stillLunas ? "settled_at" : "NULL"}, updated_at = NOW()
       WHERE id = ?`,
      [newPaid, newStatus, newPaid > 0 ? prevLog?.payment_method || order.payment_method : null, v.transaction_id]
    );

    // Potong Saldo → saldo dikembalikan ke kategorinya
    let depositMutationId = null;
    const wallet = walletFromMethod(v.payment_method);
    if (wallet && order.customer_id && amount > 0) {
      const dep = await addDepositBalance(conn, {
        customerId: order.customer_id, amount, wallet, type: "Refund", orderId: order.id, outletId: order.outlet_id, employeeId: me.employee_id,
        paymentMethod: v.payment_method, notes: `Pengembalian saldo — hapus pelunasan nota ${order.order_no}`,
      });
      depositMutationId = dep.mutationId;
    }

    await conn.query(
      "UPDATE tr_payment_void_request SET status = 'Approved', reviewed_by_employee_id = ?, reviewed_at = NOW(), review_notes = ?, deposit_mutation_id = ? WHERE id = ?",
      [me.employee_id, notes || null, depositMutationId, v.id]
    );
    await conn.commit();
    return res.json({ message: `Pelunasan nota ${order.order_no} dihapus. Status bayar sekarang ${newStatus === "Outstanding" ? "Belum Bayar" : newStatus}${depositMutationId ? `, saldo ${wallet} dikembalikan` : ""}.` });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (!err.status) console.error("[payVoidDecision]", err);
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Gagal memproses pengajuan hapus pelunasan." });
  } finally {
    conn?.release();
  }
}

export const approvePayVoid = (req, res) => decide(req, res, true);
export const rejectPayVoid = (req, res) => decide(req, res, false);
