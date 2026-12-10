import { pool as alfiPool, myWaschenPool } from "../db/pool.js";
import { toFixed2 } from "./currencyHelpers.js";
import { dayLockMessage } from "./dayLock.js";
import { loadOutletOverrides } from "./accountResolver.js";
import { loadAccountMap, methodToRole } from "../controllers/pos/pos.controller.js";

// ════════════════════════════════════════════════════════════════════════════
// Jurnal deposit Non-Member yang MASUK (keputusan user 2026-12-10, opsi b: manual)
// Contoh: kelebihan bayar nota disimpan jadi deposit. Jurnal POS harian hanya mencatat
// pembayaran sebesar tagihan, jadi kelebihannya belum tercatat.
// Di Riwayat Deposit → Non-Member → riwayat pelanggan, Finance mengisi
//   Debit (akun) · Kredit (akun) · Nominal → klik "Buat jurnal".
// Saran awal: D akun metode bayarnya / K akun saldo sesuai jenis (Deposit → 2-1200).
// Hanya baris tipe Topup di dompet non-member. Refund jadi deposit dijurnal dari
// Refund Pendapatan; pemakaian saldo sudah ikut jurnal POS harian.
// Satu baris deposit = satu jurnal (source_type DEPOSIT, source_ref DP-<id POS>).
// ════════════════════════════════════════════════════════════════════════════

export const DEPOSIT_SOURCE = "DEPOSIT";
const refOf = (id) => `DP-${id}`;
const WALLET_ROLE = { Deposit: "SALDO_DEPOSIT", Kompensasi: "SALDO_GRATIS", Partnership: "SALDO_GRATIS", KOL: "SALDO_GRATIS" };

const wibDate = (v) => {
  const t = v ? new Date(v) : new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(Number.isNaN(t.getTime()) ? new Date() : t);
};

/** Baris deposit yang boleh dijurnal dari sini: Topup di dompet non-member. */
export const isJournalableDeposit = (r) => r && r.type === "Topup" && r.wallet !== "Member";

/** Map id deposit POS → nomor jurnal (yang tidak dibalik). */
export async function depositJournalMap(ids) {
  const list = [...new Set(ids.map(Number).filter(Boolean))];
  if (!list.length) return new Map();
  const [rows] = await alfiPool.query(
    `SELECT source_ref, entry_no FROM tr_journal_entries WHERE source_type = ? AND source_ref IN (?) AND status <> 'REVERSED' AND reverses_entry_id IS NULL`,
    [DEPOSIT_SOURCE, list.map(refOf)]
  );
  return new Map(rows.map((r) => [Number(String(r.source_ref).slice(3)), r.entry_no]));
}

async function loadDeposit(id) {
  const [[r]] = await myWaschenPool.query(
    `SELECT d.id, d.type, d.wallet, d.amount, d.payment_method, d.outlet_id, d.created_at, d.notes, c.name AS customer
     FROM tr_customer_deposit d LEFT JOIN mst_customer c ON c.id = d.customer_id WHERE d.id = ?`,
    [id]
  );
  return r || null;
}

/** Saran jurnal. status: SARAN | SUDAH | GAGAL. */
export async function suggestDepositJournal(depositId) {
  const id = Number(depositId);
  const r = await loadDeposit(id);
  if (!r) return { status: "GAGAL", message: "Data deposit tidak ditemukan." };
  if (!isJournalableDeposit(r)) return { status: "GAGAL", message: "Hanya deposit non-member yang masuk (top-up / kelebihan bayar) yang dijurnal dari sini." };
  const done = (await depositJournalMap([id])).get(id);
  if (done) return { status: "SUDAH", message: `Sudah dijurnal (${done}).`, entry_no: done };

  const [accMap, ov] = await Promise.all([loadAccountMap(), loadOutletOverrides()]);
  const m = ov.forOutlet(r.outlet_id, accMap);
  const acc = (role) => (role && m[role]?.account_id ? Number(m[role].account_id) : null);
  return {
    status: "SARAN",
    message: "Saran jurnal. Periksa dan ubah bila perlu, lalu klik Buat jurnal.",
    debit_account_id: acc(methodToRole(r.payment_method)),
    credit_account_id: acc(WALLET_ROLE[r.wallet] || "SALDO_DEPOSIT"),
    amount: toFixed2(r.amount),
    date: wibDate(r.created_at),
    payment_method: r.payment_method || "-",
    note: null,
  };
}

/** Buat jurnal dari pilihan Finance. body: { debit_account_id, credit_account_id, amount }. Tanggal = tanggal deposit masuk. */
export async function postDepositJournal(depositId, actorId, body = {}) {
  const id = Number(depositId);
  const sug = await suggestDepositJournal(id);
  if (sug.status !== "SARAN") return sug;

  const debitId = Number(body.debit_account_id) || 0;
  const creditId = Number(body.credit_account_id) || 0;
  const amount = toFixed2(Number(body.amount) || 0);
  if (!debitId || !creditId) return { status: "GAGAL", message: "Akun debit dan kredit wajib dipilih." };
  if (debitId === creditId) return { status: "GAGAL", message: "Akun debit dan kredit tidak boleh sama." };
  if (!(amount > 0)) return { status: "GAGAL", message: "Nominal harus lebih dari 0." };
  const [accs] = await alfiPool.query(
    `SELECT id FROM mst_coa WHERE id IN (?) AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`,
    [[debitId, creditId]]
  );
  if (accs.length !== 2) return { status: "GAGAL", message: "Ada akun yang tidak valid (nonaktif atau akun induk)." };

  const r = await loadDeposit(id);
  const date = sug.date;
  const outletId = r.outlet_id || null;
  const lock = await dayLockMessage(date, outletId ? [Number(outletId)] : []);
  if (lock) return { status: "GAGAL", message: lock };

  const conn = await alfiPool.getConnection();
  try {
    await conn.beginTransaction();
    const [[dup]] = await conn.query(
      `SELECT entry_no FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND status <> 'REVERSED' AND reverses_entry_id IS NULL FOR UPDATE`,
      [DEPOSIT_SOURCE, refOf(id)]
    );
    if (dup) { await conn.rollback(); return { status: "SUDAH", message: `Sudah dijurnal (${dup.entry_no}).`, entry_no: dup.entry_no }; }
    const [[cnt]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND reverses_entry_id IS NULL`, [DEPOSIT_SOURCE, refOf(id)]);
    const base = `JU-DP-${id}`;
    const entryNo = Number(cnt.n) ? `${base}-v${Number(cnt.n) + 1}` : base;
    const who = r.customer ? ` ${r.customer}` : "";
    const desc = `Deposit masuk${who} (${r.wallet})${r.notes ? ` — ${String(r.notes).slice(0, 150)}` : ""}`;
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id)
       VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, ?)`,
      [entryNo, date, desc, amount, actorId, DEPOSIT_SOURCE, refOf(id), outletId]
    );
    const lines = [
      [debitId, amount, 0, `Deposit masuk${who} via ${r.payment_method || "-"}`],
      [creditId, 0, amount, `Saldo deposit${who}`],
    ];
    for (let i = 0; i < lines.length; i++) {
      await conn.query(
        `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [h.insertId, i + 1, lines[i][0], lines[i][1], lines[i][2], lines[i][3], outletId]
      );
    }
    await conn.commit();
    return { status: "DIJURNAL", message: `Jurnal ${entryNo} dibuat.`, entry_no: entryNo };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error("[postDepositJournal]", err);
    return { status: "GAGAL", message: `Jurnal gagal dibuat: ${err.message}` };
  } finally {
    conn.release();
  }
}
