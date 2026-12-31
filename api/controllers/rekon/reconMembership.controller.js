import { pool, myWaschenPool } from "../../db/pool.js";
import { ACTIVE_MATCH, outletMap } from "./reconWorkspace.controller.js";
import { loadPosTopups, topupCode } from "../../utils/memberTopup.js";
import { activeNota } from "../../utils/notaActive.js";
import { loadAccountMap } from "../pos/pos.controller.js";

// ═════════════════════════════════════════════════════════════════
// REKONSILIASI TOP UP MEMBERSHIP — Step 2: pemakaian saldo member (spek: aiAgent/docs/Rekonsiliasi Top Up Membership.pdf)
//   Step 1 (top up ↔ mutasi bank) memakai pencocokan biasa dengan item POS_TOPUP → Dr Bank · Cr Deposit Member.
//   Step 2 (di sini) = pencocokan TANPA mutasi bank: nota "Potong Saldo Member" (item POS_MEMBER_PAY = id tr_payment_log POS)
//   ↔ saldo top up yang sudah Matched di Step 1 (tr_recon_member_use). Jurnal (dibuat di Hasil Rekonsiliasi › Membership):
//   Dr akun Deposit (bawaan 2-1200) · Cr akun Pendapatan (bawaan 4-1100), nominal = total nota yang dicentang.
//   Sisa saldo tersimpan per top up dan tampil sampai Rp 0. POS hanya dibaca.
// ═════════════════════════════════════════════════════════════════

const TOL = 0.5;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const rp = (n) => `Rp ${round2(n).toLocaleString("id-ID")}`;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const addDays = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const topupStatus = (saldo, used) => (used <= TOL ? "Belum terpakai" : saldo - used <= TOL ? "Habis terpakai" : "Sebagian terpakai");

// Top up yang sudah Matched di Step 1 beserta sisa saldonya. ids (opsional) = id top up POS tertentu.
export async function loadMemberTopups({ ids = null, outletId = null } = {}) {
  const [rows] = await pool.query(
    `SELECT i.ref_key, m.id AS match_id, m.bank_account_id, m.gl_journal_id
     FROM tr_recon_match_item i JOIN tr_recon_match m ON m.id = i.match_id AND ${ACTIVE_MATCH}
     WHERE i.side = 'INTERNAL' AND i.ref_type = 'POS_TOPUP' AND m.status = 'MATCHED'${ids ? " AND i.ref_key IN (?)" : ""}`,
    ids ? [ids.map(String)] : []
  );
  if (!rows.length) return [];
  const keys = rows.map((r) => String(r.ref_key));
  const pos = new Map((await loadPosTopups({ ids: keys.map(Number) })).map((t) => [String(t.id), t]));
  const [uses] = await pool.query(
    `SELECT u.topup_ref_key AS k, SUM(u.amount) AS used FROM tr_recon_member_use u JOIN tr_recon_match c ON c.id = u.match_id AND c.undone_at IS NULL WHERE u.topup_ref_key IN (?) GROUP BY u.topup_ref_key`,
    [keys]
  );
  const usedBy = new Map(uses.map((u) => [String(u.k), round2(u.used)]));
  const om = await outletMap();
  const out = [];
  for (const r of rows) {
    const t = pos.get(String(r.ref_key));
    if (!t) continue; // top up dihapus dari POS
    if (outletId && t.outlet_id !== outletId) continue;
    const used = usedBy.get(String(r.ref_key)) || 0;
    const oc = om.get(t.outlet_id);
    out.push({
      ref_key: String(r.ref_key), code: topupCode(oc?.code || t.outlet_id, t.date, t.id), date: t.date, outlet_id: t.outlet_id, outlet_name: oc?.name || `Outlet #${t.outlet_id}`,
      customer_id: t.customer_id, customer: t.customer, phone: t.phone, method: t.method, paid: t.paid, bonus: t.bonus, saldo: t.saldo,
      used, remaining: round2(t.saldo - used), status: topupStatus(t.saldo, used), topup_match_id: Number(r.match_id), bank_account_id: Number(r.bank_account_id),
      gl_done: Boolean(r.gl_journal_id),
    });
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)) || Number(a.ref_key) - Number(b.ref_key));
}

// Nota yang dibayar "Potong Saldo Member" dan belum direkon (satu baris per pembayaran POS).
// logIds (opsional) = ambil id tertentu (dipakai saat validasi pencocokan).
export async function loadMemberNotas({ from, to, outletId = null, q = "", logIds = null, limit = 1500 } = {}) {
  const om = await outletMap();
  const base = `SELECT l.id, l.amount, l.log_type, DATE_FORMAT(l.created_at,'%Y-%m-%d') AS d, DATE_FORMAT(t.order_date,'%Y-%m-%d') AS od, t.id AS tx, t.order_no, t.outlet_id, t.customer_id, c.name AS customer, c.phone
     FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id LEFT JOIN mst_customer c ON c.id = t.customer_id
     WHERE l.log_type IN ('DP','Lunas','Pelunasan') AND l.payment_method LIKE 'Potong Saldo Member%' AND ${activeNota("t")}`;
  let rows = [];
  if (logIds) {
    if (!logIds.length) return [];
    [rows] = await myWaschenPool.query(`${base} AND l.id IN (?)`, [logIds]);
  } else {
    const like = q ? `%${String(q).trim()}%` : null;
    [rows] = await myWaschenPool.query(
      `${base} AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)${outletId ? " AND t.outlet_id = ?" : ""}${like ? " AND (t.order_no LIKE ? OR c.name LIKE ?)" : ""}
       ORDER BY l.created_at DESC, l.id DESC LIMIT ${Number(limit)}`,
      [from, to, ...(outletId ? [outletId] : []), ...(like ? [like, like] : [])]
    );
  }
  // Pembayaran yang sudah direkon (Step 2) atau dipakai mode Deposit tidak muncul lagi (satu nota hanya sekali)
  const [taken] = await pool.query(
    `SELECT i.ref_key FROM tr_recon_match_item i JOIN tr_recon_match m ON m.id = i.match_id AND ${ACTIVE_MATCH}
     WHERE i.side = 'INTERNAL' AND i.ref_type IN ('POS_MEMBER_PAY','POS_DEPOSIT')`
  );
  const used = new Set(taken.map((r) => String(r.ref_key)));
  return rows
    .filter((r) => !used.has(String(r.id)))
    .map((r) => ({
      ref_key: String(r.id), ref_type: "POS_MEMBER_PAY", nota: r.order_no, customer_id: Number(r.customer_id) || null, customer: r.customer || null, phone: r.phone || null,
      date: r.d, outlet_id: Number(r.outlet_id), outlet_name: om.get(Number(r.outlet_id))?.name || `Outlet #${r.outlet_id}`, method: "Saldo Member", amount: round2(r.amount), log_type: r.log_type,
      // nota dibuat di hari sebelum saldo dipakai = pelunasan piutang (jurnal: Cr Piutang Usaha, bukan Pendapatan)
      piutang: Boolean(r.od) && r.od !== r.d, nota_date: r.od || null,
    }));
}

async function coaOptions() {
  const [rows] = await pool.query(`SELECT id, code, name, type FROM mst_coa WHERE is_active = 1 AND is_header = 0 AND type IN ('KEWAJIBAN','PENDAPATAN') ORDER BY code`);
  const map = await loadAccountMap();
  return {
    debit: rows.filter((a) => a.type === "KEWAJIBAN"),
    credit: rows.filter((a) => a.type === "PENDAPATAN"),
    default_debit: map.DEPOSIT_MEMBER?.account_id ? Number(map.DEPOSIT_MEMBER.account_id) : null,
    default_credit: map.PENDAPATAN?.account_id ? Number(map.PENDAPATAN.account_id) : null,
  };
}

// GET /rekon/membership?from=&to=&outlet=&q=   (from/to = tanggal pemakaian saldo / tanggal nota dibayar)
export async function getMembership(req, res) {
  try {
    const to = isDate(req.query.to) ? req.query.to : today();
    const from = isDate(req.query.from) ? req.query.from : addDays(to, -30);
    const outletId = Number(req.query.outlet) || null;
    const q = String(req.query.q || "").trim();
    const [topups, notas, accounts] = await Promise.all([loadMemberTopups({ outletId: null }), loadMemberNotas({ from, to, outletId, q }), coaOptions()]);
    const [[done]] = await pool.query(
      `SELECT COALESCE(SUM(i.amount), 0) AS amt FROM tr_recon_member_match mm JOIN tr_recon_match m ON m.id = mm.match_id AND ${ACTIVE_MATCH}
       JOIN tr_recon_match_item i ON i.match_id = m.id AND i.side = 'INTERNAL' WHERE mm.use_date BETWEEN ? AND ?${outletId ? " AND mm.outlet_id = ?" : ""}`,
      [from, to, ...(outletId ? [outletId] : [])]
    ).then(([r]) => [r]);
    const count = (s) => topups.filter((t) => t.status === s).length;
    return res.json({
      period: { from, to },
      topups,
      notas: notas.sort((a, b) => String(b.date).localeCompare(String(a.date)) || Number(b.ref_key) - Number(a.ref_key)).slice(0, 500),
      accounts,
      summary: {
        saldo_tersedia: round2(topups.reduce((s, t) => s + t.remaining, 0)),
        nota_count: notas.length,
        nota_total: round2(notas.reduce((s, n) => s + n.amount, 0)),
        sudah_dijurnal: round2(done?.amt || 0),
        sebagian: count("Sebagian terpakai"),
        habis: count("Habis terpakai"),
        belum: count("Belum terpakai"),
      },
    });
  } catch (err) {
    console.error("[getMembership]", err);
    return res.status(500).json({ message: "Gagal memuat Membership", error: err.message });
  }
}

// POST /rekon/membership/match { topup_keys:[id top up POS], log_ids:[id pembayaran POS], debit_account_id, credit_account_id }
export async function createMembershipMatch(req, res) {
  const conn = await pool.getConnection();
  try {
    const topKeys = [...new Set((Array.isArray(req.body?.topup_keys) ? req.body.topup_keys : []).map((x) => String(x)).filter((x) => /^\d+$/.test(x)))];
    const logIds = [...new Set((Array.isArray(req.body?.log_ids) ? req.body.log_ids : []).map(Number).filter(Boolean))];
    const debitId = Number(req.body?.debit_account_id);
    const creditId = Number(req.body?.credit_account_id);
    if (!topKeys.length) return res.status(422).json({ message: "Pilih minimal satu top up (saldo membership)." });
    if (!logIds.length) return res.status(422).json({ message: "Pilih minimal satu nota potong saldo." });
    if (!debitId || !creditId) return res.status(422).json({ message: "Pilih akun Debit dan akun Kredit." });
    const uid = req.user?.id || null;

    const [accs] = await conn.query(`SELECT id, type FROM mst_coa WHERE id IN (?) AND is_active = 1 AND is_header = 0`, [[debitId, creditId]]);
    const typeOf = new Map(accs.map((a) => [Number(a.id), a.type]));
    if (typeOf.get(debitId) !== "KEWAJIBAN") return res.status(422).json({ message: "Akun Debit harus akun Deposit (kewajiban) yang aktif." });
    if (typeOf.get(creditId) !== "PENDAPATAN") return res.status(422).json({ message: "Akun Kredit harus akun Pendapatan yang aktif." });

    await conn.beginTransaction();
    // Kunci pencocokan Step 1 agar dua pemakaian bersamaan tidak melebihi sisa saldo
    const [step1] = await conn.query(
      `SELECT m.id FROM tr_recon_match_item i JOIN tr_recon_match m ON m.id = i.match_id WHERE i.side = 'INTERNAL' AND i.ref_type = 'POS_TOPUP' AND i.ref_key IN (?) FOR UPDATE`,
      [topKeys]
    );
    if (!step1.length) { await conn.rollback(); return res.status(422).json({ message: "Top up hanya bisa dipakai setelah Matched di Step 1." }); }
    const tops = await loadMemberTopups({ ids: topKeys });
    if (tops.length !== topKeys.length) { await conn.rollback(); return res.status(422).json({ message: "Ada top up yang belum Matched di Step 1 atau sudah dibatalkan." }); }
    const empty = tops.find((t) => t.remaining <= TOL);
    if (empty) { await conn.rollback(); return res.status(422).json({ message: `Saldo top up ${empty.code} sudah habis terpakai.` }); }

    const notas = await loadMemberNotas({ logIds });
    if (notas.length !== logIds.length) { await conn.rollback(); return res.status(422).json({ message: "Ada nota yang tidak tersedia (sudah direkon, dibatalkan, atau bukan pembayaran potong saldo member)." }); }
    if (new Set(notas.map((n) => n.date)).size > 1) { await conn.rollback(); return res.status(422).json({ message: "Nota yang dicentang harus satu tanggal." }); }
    if (new Set(notas.map((n) => n.outlet_id)).size > 1) { await conn.rollback(); return res.status(422).json({ message: "Nota yang dicentang harus satu cabang." }); }

    const total = round2(notas.reduce((s, n) => s + n.amount, 0));
    const available = round2(tops.reduce((s, t) => s + t.remaining, 0));
    if (total > available + TOL) { await conn.rollback(); return res.status(422).json({ message: `Total nota (${rp(total)}) melebihi sisa saldo top up yang dipilih (${rp(available)}).` }); }

    // Alokasi ke top up, yang tertua dulu
    let left = total;
    const uses = [];
    for (const t of tops) {
      if (left <= TOL) break;
      const take = round2(Math.min(t.remaining, left));
      uses.push({ topup: t, amount: take });
      left = round2(left - take);
    }

    const useDate = notas[0].date;
    const outletId = notas[0].outlet_id;
    const [mh] = await conn.query(`INSERT INTO tr_recon_match (bank_account_id, status, difference, created_by, alloc_type) VALUES (?, 'MATCHED', 0, ?, 'MEMBERSHIP')`, [uses[0].topup.bank_account_id, uid]);
    for (const n of notas) {
      await conn.query(`INSERT INTO tr_recon_match_item (match_id, side, ref_type, ref_key, outlet_id, amount, counter_amount) VALUES (?, 'INTERNAL', 'POS_MEMBER_PAY', ?, ?, ?, ?)`, [mh.insertId, n.ref_key, n.outlet_id, n.amount, n.amount]);
    }
    for (const u of uses) {
      await conn.query(`INSERT INTO tr_recon_member_use (match_id, topup_ref_key, amount) VALUES (?, ?, ?)`, [mh.insertId, u.topup.ref_key, u.amount]);
    }
    await conn.query(`INSERT INTO tr_recon_member_match (match_id, use_date, outlet_id, debit_account_id, credit_account_id) VALUES (?, ?, ?, ?, ?)`, [mh.insertId, useDate, outletId, debitId, creditId]);
    const detail = `Pemakaian saldo membership ${useDate}: ${uses.map((u) => u.topup.code).join(", ")} ↔ ${notas.map((n) => `${n.nota} (${rp(n.amount)})`).join(", ")} · total ${rp(total)}`;
    await conn.query(`INSERT INTO tr_recon_history (action, ref_type, ref_key, detail, user_id) VALUES ('MATCH', 'MATCH', ?, ?, ?)`, [String(mh.insertId), detail.slice(0, 4000), uid]);
    await conn.commit();
    const after = await loadMemberTopups({ ids: topKeys });
    return res.status(201).json({
      message: "Pemakaian saldo dicocokkan.", match_id: mh.insertId, total,
      remaining_after: after.map((t) => ({ ref_key: t.ref_key, code: t.code, remaining: t.remaining, status: t.status })),
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error("[createMembershipMatch]", err);
    return res.status(500).json({ message: "Gagal mencocokkan pemakaian saldo", error: err.message });
  } finally {
    conn.release();
  }
}
