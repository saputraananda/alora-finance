import { pool as alfiPool, myWaschenPool } from "../db/pool.js";
import { toFixed2 } from "./currencyHelpers.js";
import { dayLockMessage } from "./dayLock.js";
import { loadOutletOverrides } from "./accountResolver.js";
import { loadAccountMap, methodToRole } from "../controllers/pos/pos.controller.js";
import { walletFromMethod } from "./posWallet.js";

// ════════════════════════════════════════════════════════════════════════════
// Jurnal Refund Pendapatan (keputusan user 2026-12-10)
// TIDAK otomatis: di modal refund yang sudah selesai, Finance melihat form
//   Debit (akun) · Kredit (akun) · Nominal → klik "Buat jurnal".
// alfi hanya mengisi SARAN awalnya:
//   • Refund uang (Manual)        : D 6-2210 Biaya Refund / K bank cabang (atau rekening yang pernah dipilih)
//   • Refund uang (Hapus Nota)    : saran sama, dengan catatan biasanya tidak perlu (sudah tercakup Perbarui jurnal POS)
//   • Refund jadi Deposit (Manual): D Biaya Refund / K akun saldo sesuai jenis (Member / Deposit / saldo gratis)
//   • Refund jadi Deposit (Hapus Nota): D akun asal pembayaran nota / K akun saldo; bila sama → catatan tidak perlu
// Satu refund = satu jurnal (source_type REFUND, source_ref RF-<id POS>).
// ════════════════════════════════════════════════════════════════════════════

export const REFUND_SOURCE = "REFUND";
const refOf = (id) => `RF-${id}`;
const WALLET_ROLE = { Member: "DEPOSIT_MEMBER", Deposit: "SALDO_DEPOSIT", Kompensasi: "SALDO_GRATIS", Partnership: "SALDO_GRATIS", KOL: "SALDO_GRATIS" };

const wibDate = (v) => {
  const t = v ? new Date(v) : new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(Number.isNaN(t.getTime()) ? new Date() : t);
};

/** Jurnal yang sudah ada untuk refund ini (yang tidak dibalik). */
export async function refundJournalOf(posRefundId) {
  const [[j]] = await alfiPool.query(
    `SELECT id, entry_no, status FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND status <> 'REVERSED' AND reverses_entry_id IS NULL ORDER BY id DESC LIMIT 1`,
    [REFUND_SOURCE, refOf(posRefundId)]
  );
  return j || null;
}

async function loadRefundRow(id) {
  const [[r]] = await myWaschenPool.query(
    `SELECT rf.id, rf.refund_type, rf.source, rf.amount, rf.status, rf.reviewed_at, t.order_no, t.outlet_id, t.payment_method, t.id AS transaction_id
     FROM tr_transaction_refund rf JOIN tr_transaction t ON t.id = rf.transaction_id WHERE rf.id = ?`,
    [id]
  );
  if (!r) return null;
  const [[rv]] = await alfiPool.query(`SELECT * FROM tr_refund_review WHERE pos_refund_id = ?`, [id]);
  return { r, rv: rv || null };
}

/**
 * Saran jurnal. Hasil { status, message, debit_account_id?, credit_account_id?, amount?, date?, note? }.
 * status: SARAN | SUDAH | BELUM | GAGAL. note = catatan bila menurut aturan biasanya tidak perlu dijurnal.
 */
export async function suggestRefundJournal(posRefundId) {
  const id = Number(posRefundId);
  const row = await loadRefundRow(id);
  if (!row) return { status: "GAGAL", message: "Refund tidak ditemukan." };
  const { r, rv } = row;
  const approved = r.status !== "Rejected" && (r.status === "Approved" || rv?.status === "APPROVED");
  if (!approved) return { status: "BELUM", message: "Refund belum disetujui." };

  const done = await refundJournalOf(id);
  if (done) return { status: "SUDAH", message: `Sudah dijurnal (${done.entry_no}).`, entry_no: done.entry_no };

  const isDeposit = r.refund_type === "Deposit";
  if (!isDeposit && (!rv?.letter_saved_at || !rv?.proof_url)) return { status: "BELUM", message: "Jurnal bisa dibuat setelah surat tersimpan dan bukti refund diunggah." };

  const [accMap, ov] = await Promise.all([loadAccountMap(), loadOutletOverrides()]);
  const m = ov.forOutlet(r.outlet_id, accMap);
  const acc = (role) => (role && m[role]?.account_id ? Number(m[role].account_id) : null);
  const hapusNota = /hapus\s*nota/i.test(String(r.source || ""));

  let debit = acc("BIAYA_REFUND");
  let credit;
  let note = null;
  if (!isDeposit) {
    credit = rv?.pay_account_id ? Number(rv.pay_account_id) : acc("BANK");
    if (hapusNota) note = "Nota ini dihapus, jadi pendapatan dan pembayarannya biasanya sudah keluar dari jurnal POS lewat Perbarui jurnal. Buat jurnal hanya bila memang perlu.";
  } else {
    const wallet = walletFromMethod(r.payment_method) || "Deposit";
    credit = acc(WALLET_ROLE[wallet] || "SALDO_DEPOSIT");
    if (hapusNota) {
      // Uang pelanggan dari nota yang dihapus jadi saldo: saran debit = akun asal pembayaran nota
      const [[l]] = await myWaschenPool.query(
        `SELECT payment_method FROM tr_payment_log WHERE transaction_id = ? AND log_type IN ('DP','Lunas','Pelunasan') ORDER BY id LIMIT 1`,
        [r.transaction_id]
      );
      const from = acc(methodToRole(l?.payment_method || r.payment_method));
      if (from && from !== credit) debit = from;
      if (from && from === credit) note ="Nota dibayar dengan saldo yang sama dan saldonya kembali ke tempat asal, jadi biasanya tidak perlu jurnal. Buat jurnal hanya bila memang perlu.";
    }
  }
  return {
    status: "SARAN",
    message: "Saran jurnal. Periksa dan ubah bila perlu, lalu klik Buat jurnal.",
    debit_account_id: debit || null,
    credit_account_id: credit || null,
    amount: toFixed2(r.amount),
    date: isDeposit ? wibDate(r.reviewed_at || rv?.reviewed_at) : wibDate(rv?.proof_uploaded_at),
    note,
  };
}

/**
 * Buat jurnal refund dari pilihan Finance. body: { debit_account_id, credit_account_id, amount }.
 * Tanggal jurnal = tanggal saran (unggah bukti / disetujui). Hasil { status: DIJURNAL | SUDAH | GAGAL, message, entry_no? }.
 */
export async function postRefundJournal(posRefundId, actorId, body = {}) {
  const id = Number(posRefundId);
  const sug = await suggestRefundJournal(id);
  if (sug.status === "SUDAH") return sug;
  if (sug.status !== "SARAN") return { status: "GAGAL", message: sug.message };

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

  const { r } = await loadRefundRow(id);
  const date = sug.date;
  const outletId = r.outlet_id || null;
  const lock = await dayLockMessage(date, outletId ? [Number(outletId)] : []);
  if (lock) return { status: "GAGAL", message: lock };

  const conn = await alfiPool.getConnection();
  try {
    await conn.beginTransaction();
    // Cegah dobel bila dua orang menekan Buat jurnal bersamaan
    const [[dup]] = await conn.query(
      `SELECT entry_no FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND status <> 'REVERSED' AND reverses_entry_id IS NULL FOR UPDATE`,
      [REFUND_SOURCE, refOf(id)]
    );
    if (dup) { await conn.rollback(); return { status: "SUDAH", message: `Sudah dijurnal (${dup.entry_no}).`, entry_no: dup.entry_no }; }
    const [[cnt]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND reverses_entry_id IS NULL`, [REFUND_SOURCE, refOf(id)]);
    const base = `JU-RF-${r.order_no}`;
    const entryNo = Number(cnt.n) ? `${base}-v${Number(cnt.n) + 1}` : base;
    const isDeposit = r.refund_type === "Deposit";
    const desc = isDeposit ? `Refund nota ${r.order_no} jadi saldo pelanggan` : `Refund nota ${r.order_no}`;
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id)
       VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, ?)`,
      [entryNo, date, desc, amount, actorId, REFUND_SOURCE, refOf(id), outletId]
    );
    const lines = [
      [debitId, amount, 0, `Refund nota ${r.order_no}`],
      [creditId, 0, amount, isDeposit ? `Refund nota ${r.order_no} jadi saldo` : `Pembayaran refund nota ${r.order_no}`],
    ];
    for (let i = 0; i < lines.length; i++) {
      await conn.query(
        `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [h.insertId, i + 1, lines[i][0], lines[i][1], lines[i][2], lines[i][3], outletId]
      );
    }
    await conn.query(`UPDATE tr_refund_review SET journal_id = ?, pay_account_id = ? WHERE pos_refund_id = ?`, [h.insertId, isDeposit ? null : creditId, id]);
    await conn.commit();
    return { status: "DIJURNAL", message: `Jurnal ${entryNo} dibuat.`, entry_no: entryNo };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error("[postRefundJournal]", err);
    return { status: "GAGAL", message: `Jurnal gagal dibuat: ${err.message}` };
  } finally {
    conn.release();
  }
}
