// Tambah saldo pelanggan di POS. Aturannya disalin dari SuperApp/POS (controllers/MyWaschen/utils/wallet.js) — jaga tetap sama.
// Saldo punya lima kategori (kolom tr_customer_deposit.wallet); mst_customer.deposit_balance = jumlah semuanya.

const OTHER_WALLETS = ["Deposit", "Kompensasi", "Partnership", "KOL"];

/** Kategori saldo dari metode bayar nota; null bila nota tidak dibayar pakai saldo. */
export function walletFromMethod(method) {
  const m = String(method || "");
  if (/saldo\s*member/i.test(m)) return "Member";
  const hit = m.match(/potong\s*saldo\s*(deposit|kompensasi|partnership|kol)\b/i);
  if (!hit) return null;
  return OTHER_WALLETS.find((w) => w.toLowerCase() === hit[1].toLowerCase()) || null;
}

/** Kategori saldo dari nama paket deposit. */
export function walletFromCategory(name) {
  const n = String(name || "");
  if (/kompensasi/i.test(n)) return "Kompensasi";
  if (/partnership/i.test(n)) return "Partnership";
  if (/\bkol\b/i.test(n)) return "KOL";
  return /deposit/i.test(n) ? "Deposit" : "Member";
}

export const httpError = (status, message) => Object.assign(new Error(message), { status });

/**
 * Kunci baris pelanggan, tambah saldonya, dan catat mutasinya.
 * Wajib dipanggil di dalam transaksi myWaschenPool milik pemanggil.
 */
export async function addDepositBalance(conn, { customerId, amount, wallet, type, orderId = null, outletId = null, employeeId = null, paymentMethod, notes }) {
  if (!(amount > 0)) throw httpError(422, "Nominal harus lebih dari 0.");
  const [[cust]] = await conn.query("SELECT id, deposit_balance FROM mst_customer WHERE id = ? FOR UPDATE", [customerId]);
  if (!cust) throw httpError(404, "Pelanggan tidak ditemukan.");
  const before = Number(cust.deposit_balance) || 0;
  const after = before + amount;
  await conn.query("UPDATE mst_customer SET deposit_balance = ?, updated_at = NOW() WHERE id = ?", [after, cust.id]);
  const [ins] = await conn.query(
    `INSERT INTO tr_customer_deposit
       (customer_id, order_id, outlet_id, cashier_employee_id, type, wallet, amount, balance_before, balance_after, payment_method, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [cust.id, orderId, outletId, employeeId, type, wallet, amount, before, after, paymentMethod, String(notes || "").slice(0, 2000)]
  );
  return { mutationId: ins.insertId, balanceAfter: after };
}
