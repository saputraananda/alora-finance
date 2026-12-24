import { pool, myWaschenPool, getOutlets } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { cutoffRange, currentCutoffMonth } from "../dashboard/dashboard.controller.js";
import { depositJournalMap, isJournalableDeposit, postDepositJournal, suggestDepositJournal } from "../../utils/depositJournal.js";
import { activeNota } from "../../utils/notaActive.js";

// ════════════════════════════════════════════════════════════════════════════
// CUSTOMER > RIWAYAT DEPOSIT — dua tab, dibedakan oleh "dompet" tr_customer_deposit.wallet:
//   • Member     (wallet 'Member')  : uang yang dibayar pelanggan, belum dipakai. Termasuk top-up migrasi
//                                     Smartlink yang tidak terhubung ke tr_membership (jangan pakai membership_id).
//   • Non-member (wallet lainnya)   : Kompensasi, Partnership, KOL (disetujui lewat tr_deposit_request) dan Deposit (mis. refund jadi saldo).
//   mst_customer.deposit_balance = gabungan kedua dompet.
// "Saldo deposit di POS selalu sama dengan akun" — Konsep hal. 10:
//   saldo semua member di POS  =  saldo akun Deposit Member (kewajiban) di jurnal.
// Catatan sumber data POS:
//   • Saldo member           : mst_customer.deposit_balance (saldo SAAT INI).
//   • Top-up                 : tr_customer_deposit (type Topup; selisih balance_after−balance_before−amount = bonus).
//   • Pemakaian saldo member : pembayaran bermetode "Potong Saldo ..." selain dompet non-member (tidak semua tercatat di tr_customer_deposit).
// ════════════════════════════════════════════════════════════════════════════

const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const addMonths = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x.toISOString().slice(0, 10);
};

// Metode bayar yang memakai dompet non-member, mis. "Potong Saldo Kompensasi"
const NON_MEMBER_METHOD = "Saldo (Deposit|Kompensasi|Partnership|KOL)";

// Ada isi di riwayat deposit member (top-up atau pemakaian saldo)? Syaratnya sama dengan getMemberMutations.
export async function hasMemberHistory(id) {
  const [[r]] = await myWaschenPool.query(
    `SELECT EXISTS (SELECT 1 FROM tr_customer_deposit WHERE customer_id = ? AND type <> 'Payment_Debit' AND wallet = 'Member' AND amount > 0)
         OR EXISTS (SELECT 1 FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
                     WHERE t.customer_id = ? AND l.payment_method LIKE 'Potong Saldo%' AND l.payment_method NOT REGEXP ? AND ${activeNota("t")}) AS ada`,
    [id, id, NON_MEMBER_METHOD]
  );
  return Number(r.ada) === 1;
}

// Sisa saldo dompet non-member per customer (diberikan − terpakai)
async function nonMemberBalances() {
  const [rows] = await myWaschenPool.query(
    `SELECT customer_id, SUM(CASE WHEN type = 'Payment_Debit' THEN -ABS(amount) ELSE amount END) AS bal
     FROM tr_customer_deposit WHERE wallet <> 'Member' GROUP BY customer_id`
  );
  return new Map(rows.map((r) => [Number(r.customer_id), Number(r.bal) || 0]));
}

async function accountBalance(asOf) {
  const [m] = await pool.query(`SELECT m.account_id, a.code, a.name FROM mst_account_map m JOIN mst_coa a ON a.id = m.account_id WHERE m.role = 'DEPOSIT_MEMBER'`);
  if (!m[0]) return { account: null, balance: 0 };
  const [r] = await pool.query(
    `SELECT COALESCE(SUM(jl.credit - jl.debit), 0) AS bal
     FROM tr_journal_lines jl JOIN tr_journal_entries je ON je.id = jl.entry_id
     WHERE je.status IN ('POSTED','REVERSED') AND jl.account_id = ? AND je.entry_date <= ?`,
    [m[0].account_id, asOf]
  );
  return { account: `${m[0].code} ${m[0].name}`, balance: toFixed2(r[0].bal) };
}

// ── GET /customers/deposit ──────────────────────────────────────────────
export async function getDepositOverview(req, res) {
  try {
    const cur = currentCutoffMonth();
    const year = parseInt(req.query.year, 10) || cur.year;
    const month = parseInt(req.query.month, 10) || cur.month;
    const outletId = req.query.outlet ? Number(req.query.outlet) : null;
    const search = String(req.query.search || "").trim().toLowerCase();
    const dormantOnly = req.query.dormant === "1";
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 25));

    // Rentang tanggal: from/to (YYYY-MM-DD) bila dikirim, selain itu bulan cutoff year/month
    const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
    const useRange = isDate(req.query.from) && isDate(req.query.to);
    const { start, end } = useRange ? { start: String(req.query.from), end: String(req.query.to) } : cutoffRange(year, month);
    const today = todayWib();
    const dormantBefore = addMonths(today, -12);

    const [members] = await myWaschenPool.query(
      `SELECT c.id, c.name, c.phone, c.preferred_outlet_id, c.deposit_balance,
              DATE_FORMAT(c.last_transaction_at, '%Y-%m-%d') AS last_tx
       FROM mst_customer c
       WHERE c.id IN (SELECT DISTINCT customer_id FROM tr_customer_deposit WHERE wallet = 'Member')`
    );
    const nonMember = await nonMemberBalances();
    const [topups] = await myWaschenPool.query(
      `SELECT customer_id, SUM(amount) AS amt, SUM(balance_after - balance_before - amount) AS bonus
       FROM tr_customer_deposit
       WHERE type = 'Topup' AND wallet = 'Member' AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY customer_id`,
      [start, end]
    );
    const [used] = await myWaschenPool.query(
      `SELECT t.customer_id, SUM(l.amount) AS amt
       FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
       WHERE l.payment_method LIKE 'Potong Saldo%' AND l.payment_method NOT REGEXP ? AND ${activeNota("t")}
         AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY t.customer_id`,
      [NON_MEMBER_METHOD, start, end]
    );
    const topBy = new Map(topups.map((r) => [Number(r.customer_id), r]));
    const usedBy = new Map(used.map((r) => [Number(r.customer_id), Number(r.amt)]));
    const outlets = await getOutlets();
    const nameOf = new Map(outlets.map((o) => [o.id, o.name]));

    const all = members
      .map((m) => {
        const balance = toFixed2(Number(m.deposit_balance) - (nonMember.get(Number(m.id)) || 0));
        const dormant = balance > 0 && (!m.last_tx || m.last_tx < dormantBefore);
        const t = topBy.get(Number(m.id));
        return {
          id: Number(m.id),
          name: m.name,
          phone: m.phone,
          outlet_id: m.preferred_outlet_id ? Number(m.preferred_outlet_id) : null,
          outlet_name: m.preferred_outlet_id ? nameOf.get(Number(m.preferred_outlet_id)) || `Outlet #${m.preferred_outlet_id}` : "-",
          topup: toFixed2(t?.amt || 0),
          bonus: toFixed2(t?.bonus || 0),
          used: toFixed2(usedBy.get(Number(m.id)) || 0),
          balance,
          last_tx: m.last_tx,
          dormant,
        };
      })
      .filter((m) => !outletId || m.outlet_id === outletId);

    // Dua kartu: total deposit (top-up reguler pada periode) dan jumlah customer yang pernah deposit
    const posBalance = toFixed2(all.reduce((s, m) => s + m.balance, 0));
    const acc = await accountBalance(end < today ? end : today);
    const diff = toFixed2(posBalance - acc.balance);
    const dormantList = all.filter((m) => m.dormant);

    let rows = all.filter((m) => m.balance !== 0 || m.topup || m.used);
    if (search) rows = rows.filter((m) => `${m.name} ${m.phone || ""}`.toLowerCase().includes(search));
    if (dormantOnly) rows = rows.filter((m) => m.dormant);
    rows.sort((a, b) => b.balance - a.balance);
    const total = rows.length;

    return res.json({
      period: { year, month, from: start, to: end },
      kpis: {
        pos_balance: posBalance,
        account: acc.account,
        account_balance: acc.balance,
        diff,
        matched: Math.abs(diff) < 1,
        active_members: all.filter((m) => m.balance > 0 && !m.dormant).length,
        members_with_balance: all.filter((m) => m.balance > 0).length,
        dormant_count: dormantList.length,
        dormant_amount: toFixed2(dormantList.reduce((s, m) => s + m.balance, 0)),
        topup_period: toFixed2(all.reduce((s, m) => s + m.topup, 0)),
        bonus_period: toFixed2(all.reduce((s, m) => s + m.bonus, 0)),
        used_period: toFixed2(all.reduce((s, m) => s + m.used, 0)),
        total_customers: all.length,
        customers_period: all.filter((m) => m.topup || m.used).length,
      },
      outlets: outlets.map((o) => ({ id: o.id, name: o.name })),
      rows: rows.slice((page - 1) * limit, page * limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  } catch (err) {
    console.error("[getDepositOverview]", err);
    return res.status(500).json({ message: "Gagal memuat deposit member", error: err.message });
  }
}

// ── GET /customers/deposit/non-member — saldo tanpa membership (Deposit, Kompensasi, Partnership, KOL) ──
export async function getNonMemberDeposits(req, res) {
  try {
    const outletId = req.query.outlet ? Number(req.query.outlet) : null;
    const search = String(req.query.search || "").trim().toLowerCase();
    const [wallets] = await myWaschenPool.query(
      `SELECT d.customer_id, d.wallet, c.name, c.phone, c.preferred_outlet_id,
              SUM(CASE WHEN d.type <> 'Payment_Debit' THEN d.amount ELSE 0 END) AS given,
              SUM(CASE WHEN d.type = 'Payment_Debit' THEN ABS(d.amount) ELSE 0 END) AS used,
              MAX(CASE WHEN d.type <> 'Payment_Debit' THEN d.outlet_id END) AS outlet_id
       FROM tr_customer_deposit d JOIN mst_customer c ON c.id = d.customer_id
       WHERE d.wallet <> 'Member'
       GROUP BY d.customer_id, d.wallet, c.name, c.phone, c.preferred_outlet_id`
    );
    const [requests] = await myWaschenPool.query(
      `SELECT r.customer_id, d.wallet, r.reason, r.reviewed_by_name, DATE_FORMAT(r.reviewed_at, '%Y-%m-%d') AS reviewed_date
       FROM tr_deposit_request r JOIN tr_customer_deposit d ON d.id = r.deposit_id
       WHERE r.status = 'Disetujui' AND d.wallet <> 'Member'
       ORDER BY r.reviewed_at DESC, r.id DESC`
    );
    const outlets = await getOutlets();
    const nameOf = new Map(outlets.map((o) => [o.id, o.name]));
    const rows = wallets
      .map((w) => {
        const reqs = requests.filter((r) => Number(r.customer_id) === Number(w.customer_id) && r.wallet === w.wallet);
        const oid = Number(w.outlet_id || w.preferred_outlet_id) || null;
        return {
          id: Number(w.customer_id),
          name: w.name,
          phone: w.phone,
          category: w.wallet,
          reason: [...new Set(reqs.map((r) => r.reason).filter(Boolean))].join("; "),
          approved_by: reqs[0]?.reviewed_by_name || null,
          approved_date: reqs[0]?.reviewed_date || null,
          outlet_id: oid,
          outlet_name: oid ? nameOf.get(oid) || `Outlet #${oid}` : "-",
          given: toFixed2(w.given),
          used: toFixed2(w.used),
          balance: toFixed2(Number(w.given) - Number(w.used)),
        };
      })
      .filter((r) => (!outletId || r.outlet_id === outletId) && (!search || `${r.name} ${r.phone || ""} ${r.category} ${r.reason}`.toLowerCase().includes(search)))
      .sort((x, y) => y.balance - x.balance);
    const sum = (key) => toFixed2(rows.reduce((t, r) => t + r[key], 0));
    return res.json({
      rows,
      kpis: { given: sum("given"), used: sum("used"), balance: sum("balance"), customers: new Set(rows.map((r) => r.id)).size },
      outlets: outlets.map((o) => ({ id: o.id, name: o.name })),
    });
  } catch (err) {
    console.error("[getNonMemberDeposits]", err);
    return res.status(500).json({ message: "Gagal memuat deposit non-member" });
  }
}

// ── GET /customers/deposit/:id?wallet=non-member — riwayat saldo satu customer (Masuk / Keluar) ──
export async function getMemberMutations(req, res) {
  try {
    const id = Number(req.params.id);
    const nonMemberOnly = req.query.wallet === "non-member";
    const outlets = await getOutlets();
    const nameOf = new Map(outlets.map((o) => [o.id, o.name]));
    const base = String(process.env.POS_ASSET_BASE_URL || "").replace(/\/+$/, "");
    const proof = (u) => (!u ? null : /^https?:\/\//i.test(u) ? u : base ? `${base}${u.startsWith("/") ? "" : "/"}${u}` : null);
    const row = (key, r, extra) => ({
      key, at: r.at, sumber: r.payment_method || "-", proof: proof(r.payment_proof_url), has_proof: Boolean(r.payment_proof_url),
      outlet_name: nameOf.get(Number(r.outlet_id)) || "-", transaction_id: null, order_no: null, ...extra,
    });

    let rows;
    if (nonMemberOnly) {
      const [list] = await myWaschenPool.query(
        `SELECT d.id, DATE_FORMAT(d.created_at, '%Y-%m-%d %H:%i') AS at, d.outlet_id, d.type, d.wallet, d.amount,
                d.payment_method, d.payment_proof_url, d.notes, d.order_id, t.id AS transaction_id, t.order_no
         FROM tr_customer_deposit d LEFT JOIN tr_transaction t ON t.id = d.order_id
         WHERE d.customer_id = ? AND d.wallet <> 'Member' ORDER BY d.created_at DESC, d.id DESC LIMIT 200`,
        [id]
      );
      const jmap = await depositJournalMap(list.filter(isJournalableDeposit).map((r) => r.id));
      // Refund jadi deposit: cek jurnalnya di Refund Pendapatan (source REFUND, ref RF-<id refund POS>)
      const refundTx = list.filter((r) => r.type === "Refund" && r.order_id).map((r) => Number(r.order_id));
      const rfJournal = new Map(); // transaction_id → nomor jurnal
      if (refundTx.length) {
        const [rfs] = await myWaschenPool.query(`SELECT id, transaction_id FROM tr_transaction_refund WHERE refund_type = 'Deposit' AND transaction_id IN (?)`, [refundTx]);
        if (rfs.length) {
          const [js] = await pool.query(
            `SELECT source_ref, entry_no FROM tr_journal_entries WHERE source_type = 'REFUND' AND source_ref IN (?) AND status <> 'REVERSED' AND reverses_entry_id IS NULL`,
            [rfs.map((x) => `RF-${x.id}`)]
          );
          const byRef = new Map(js.map((j) => [j.source_ref, j.entry_no]));
          for (const x of rfs) if (byRef.has(`RF-${x.id}`)) rfJournal.set(Number(x.transaction_id), byRef.get(`RF-${x.id}`));
        }
      }
      rows = list.map((r) => {
        const out = r.type === "Payment_Debit";
        return row(`d${r.id}`, r, {
          tipe: out ? "Keluar" : "Masuk", kategori: r.wallet,
          keterangan: out && r.order_no ? `Nota ${r.order_no}` : r.notes || "-",
          nominal: out ? -toFixed2(Math.abs(r.amount)) : toFixed2(r.amount),
          transaction_id: r.transaction_id ? Number(r.transaction_id) : null, order_no: r.order_no,
          deposit_id: Number(r.id), deposit_type: r.type, journalable: isJournalableDeposit(r), journal_entry_no: jmap.get(Number(r.id)) || (r.type === "Refund" ? rfJournal.get(Number(r.order_id)) || null : null),
        });
      });
    } else {
      const [topups] = await myWaschenPool.query(
        `SELECT id, type, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS at, outlet_id, amount, (balance_after - balance_before - amount) AS bonus,
                payment_method, payment_proof_url, notes
         FROM tr_customer_deposit WHERE customer_id = ? AND type <> 'Payment_Debit' AND wallet = 'Member' AND amount > 0 ORDER BY created_at DESC LIMIT 200`,
        [id]
      );
      const [usage] = await myWaschenPool.query(
        `SELECT l.id, DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i') AS at, t.outlet_id, l.amount, l.payment_method, l.payment_proof_url,
                t.id AS transaction_id, t.order_no
         FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
         WHERE t.customer_id = ? AND l.payment_method LIKE 'Potong Saldo%' AND l.payment_method NOT REGEXP ? AND ${activeNota("t")}
         ORDER BY l.created_at DESC LIMIT 200`,
        [id, NON_MEMBER_METHOD]
      );
      rows = [
        ...topups.map((r) => row(`t${r.id}`, r, {
          tipe: "Masuk", kategori: r.type === "Refund" ? "Refund jadi saldo" : r.type === "Bonus" ? "Bonus" : r.bonus > 0 ? "Top-up + bonus" : "Top-up deposit", keterangan: r.notes || "-", nominal: toFixed2(r.amount),
        })),
        ...usage.map((r) => row(`u${r.id}`, r, {
          tipe: "Keluar", kategori: "Pakai saldo", keterangan: `Nota ${r.order_no}`, nominal: -toFixed2(r.amount),
          transaction_id: Number(r.transaction_id), order_no: r.order_no,
        })),
      ].sort((x, y) => (x.at < y.at ? 1 : -1));
    }

    const [c] = await myWaschenPool.query(`SELECT name, phone, deposit_balance FROM mst_customer WHERE id = ?`, [id]);
    const other = (await nonMemberBalances()).get(id) || 0;
    const balance = nonMemberOnly ? other : Number(c[0]?.deposit_balance || 0) - other;
    return res.json({ member: { id, name: c[0]?.name || "-", phone: c[0]?.phone || null, balance: toFixed2(balance) }, rows });
  } catch (err) {
    console.error("[getMemberMutations]", err);
    return res.status(500).json({ message: "Gagal memuat riwayat deposit" });
  }
}

// ── GET /customers/deposit/entry/:depositId/journal — saran jurnal deposit non-member yang masuk ──
export async function getDepositJournalSuggestion(req, res) {
  try {
    const id = Number(req.params.depositId);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "ID tidak valid." });
    return res.json(await suggestDepositJournal(id));
  } catch (err) {
    console.error("[getDepositJournalSuggestion]", err);
    return res.status(500).json({ message: "Gagal menyiapkan saran jurnal", error: err.message });
  }
}

// ── POST /customers/deposit/entry/:depositId/journal {debit_account_id, credit_account_id, amount} ──
export async function journalDeposit(req, res) {
  try {
    const id = Number(req.params.depositId);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "ID tidak valid." });
    const j = await postDepositJournal(id, req.user?.id ?? null, req.body || {});
    return res.status(["DIJURNAL", "SUDAH"].includes(j.status) ? 200 : 422).json(j);
  } catch (err) {
    console.error("[journalDeposit]", err);
    return res.status(500).json({ message: "Gagal membuat jurnal", error: err.message });
  }
}
