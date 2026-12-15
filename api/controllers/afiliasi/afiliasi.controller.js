import { pool, cleanoxPosPool, myWaschenPoolRaw, runWithBusiness } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { methodRole, isCancelled, getStartDate, SOURCE as CLEANOX_SOURCE } from "../cleanox/cleanox.controller.js";

// ════════════════════════════════════════════════════════════════════════════
// ANTAR PERUSAHAAN (Cleanox ↔ Waschen)   — Tahap 7, aiAgent/cleanox.md
// Rekap bulanan tagihan antar-perusahaan; Finance klik "Buat jurnal" per komponen → jurnal di dua buku.
//
//   Bagi hasil "Cleanox by Waschen" (item is_cleanox di POS Waschen, nota lunas bulan itu):
//       porsi Cleanox per nota = grand_total × (subtotal item Cleanox / subtotal semua item) × 70%
//       Cleanox: Dr Piutang Afiliasi – Waschen        Cr Pendapatan Bagi Hasil Waschen
//       Waschen: Dr Beban Bagi Hasil Cleanox          Cr Utang Afiliasi – Cleanox
//   Compensation (nota Cleanox dibayar "Compensation"; buku Cleanox sudah mencatat Piutang Afiliasi):
//       Waschen: Dr Biaya Ganti Rugi                  Cr Utang Afiliasi – Cleanox
//   Saldo E-Payment (top-up masuk rekening Waschen):
//       Waschen: Dr Saldo E-Payment Pelanggan         Cr Utang Afiliasi – Cleanox
//   Transfer BCA 5977 (uang pelanggan Cleanox masuk rekening Waschen), per pembayaran, tanggal bayar:
//       Waschen: Dr Bank BCA 5977                     Cr Utang Afiliasi – Cleanox
// Komponen Cleanox hanya dari pembayaran yang sudah dijurnal di buku Cleanox (Transaksi Pendapatan).
// Tanggal jurnal = akhir bulan (kecuali Transfer BCA). Bulan harus sudah selesai.
// source_type AFILIASI, source_ref AF-<YYYY-MM>-<KOMPONEN> / AF-BCA-<id pembayaran>.
// ════════════════════════════════════════════════════════════════════════════

const SOURCE = "AFILIASI";
const SHARE = 0.7; // porsi Cleanox

const BOOK_NAME = { waschen: "Waschen", cleanox: "Cleanox" };
const ROLE_LABEL = {
  PIUTANG_AFILIASI: "Piutang Afiliasi",
  UTANG_AFILIASI: "Utang Afiliasi",
  PENDAPATAN_BAGI_HASIL: "Pendapatan Bagi Hasil Waschen",
  BEBAN_BAGI_HASIL: "Beban Bagi Hasil Cleanox",
  BIAYA_KOMPENSASI: "Biaya Kompensasi (Ganti Rugi)",
  SALDO_E_PAYMENT: "Saldo E-Payment Pelanggan",
  BANK_BCA_5977: "Bank BCA 5977",
};

const COMPONENTS = {
  BAGI_HASIL: { label: "Bagi hasil Cleanox by Waschen (70%)", code: "BH" },
  COMPENSATION: { label: "Compensation (komplain Waschen)", code: "KMP" },
  E_PAYMENT: { label: "Saldo E-Payment", code: "EP" },
  TRANSFER_BCA: { label: "Transfer BCA 5977", code: "BCA" },
};

const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const isMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ""));
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const monthEndOf = (m) => {
  const [y, mo] = m.split("-").map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
};
const nextMonthStart = (m) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01`;
};
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");

// ── Data per buku (dijalankan di dalam runWithBusiness) ─────────────────────
async function bookRoles() {
  const [rows] = await pool.query(
    `SELECT m.role, a.id AS account_id, a.code, a.name FROM mst_account_map m
       JOIN mst_coa a ON a.id = m.account_id AND a.is_active = 1 AND a.is_header = 0`,
  );
  const map = Object.fromEntries(rows.map((r) => [r.role, r]));
  return map;
}

async function lockBefore() {
  const [r] = await pool.query(`SELECT v FROM mst_app_setting WHERE k = 'lock_before_date'`);
  const v = String(r[0]?.v || "").slice(0, 10);
  return isDate(v) ? v : null;
}

// Jurnal AFILIASI yang masih berlaku, per source_ref (beserta baris)
async function afJournals(refs) {
  if (!refs.length) return new Map();
  const [heads] = await pool.query(
    `SELECT id, entry_no, source_ref, DATE_FORMAT(entry_date, '%Y-%m-%d') AS entry_date, total_amount
       FROM tr_journal_entries WHERE source_type = ? AND status = 'POSTED' AND reverses_entry_id IS NULL AND source_ref IN (?)`,
    [SOURCE, refs],
  );
  const by = new Map(heads.map((h) => [h.source_ref, { ...h, lines: [] }]));
  if (heads.length) {
    const [lines] = await pool.query(`SELECT entry_id, account_id, debit, credit FROM tr_journal_lines WHERE entry_id IN (?)`, [heads.map((h) => h.id)]);
    const byId = new Map([...by.values()].map((h) => [h.id, h]));
    lines.forEach((l) => byId.get(l.entry_id)?.lines.push(l));
  }
  return by;
}

// Saldo akun (debit − kredit) s/d tanggal
async function balanceOf(accountId, asOf) {
  if (!accountId) return null;
  const [[r]] = await pool.query(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS bal FROM tr_journal_lines l
       JOIN tr_journal_entries e ON e.id = l.entry_id
      WHERE l.account_id = ? AND e.status IN ('POSTED','REVERSED') AND e.entry_date <= ?`,
    [accountId, asOf],
  );
  return toFixed2(r.bal);
}

// Pengajuan campuran: jurnal pembayaran pengajuan di buku ini yang mendebit Piutang Afiliasi (porsi bisnis lain)
async function mixedPurchases(piutangId, from, toExcl) {
  if (!piutangId) return [];
  const [rows] = await pool.query(
    `SELECT e.entry_no, e.source_ref AS pr_code, DATE_FORMAT(e.entry_date, '%Y-%m-%d') AS entry_date, e.description, SUM(l.debit) AS amount
       FROM tr_journal_entries e JOIN tr_journal_lines l ON l.entry_id = e.id AND l.account_id = ?
      WHERE e.source_type = 'PENGAJUAN' AND e.status = 'POSTED' AND e.reverses_entry_id IS NULL
        AND e.entry_no NOT LIKE '%-AF' AND e.entry_date >= ? AND e.entry_date < ?
      GROUP BY e.id ORDER BY e.entry_date, e.id`,
    [piutangId, from, toExcl],
  );
  return rows.map((r) => ({ ...r, amount: toFixed2(r.amount) }));
}

async function existingEntries(entryNos) {
  if (!entryNos.length) return new Set();
  const [rows] = await pool.query(`SELECT entry_no FROM tr_journal_entries WHERE status = 'POSTED' AND entry_no IN (?)`, [entryNos]);
  return new Set(rows.map((r) => r.entry_no));
}

// ── Sumber Cleanox: pembayaran Piutang Afiliasi yang sudah dijurnal (Compensation / E-Payment / Transfer BCA) ──
function cleanoxKind(m) {
  const g = String(m?.group || "").toLowerCase();
  if (g === "compensation") return "COMPENSATION";
  if (g === "e-payment") return "E_PAYMENT";
  if (g === "transfer bank") return "TRANSFER_BCA";
  return null;
}

async function cleanoxAffiliatePayments(from, toExcl) {
  // Jurnal CLEANOX (uang muka / lunas) yang bertanggal di bulan ini
  const [heads] = await pool.query(
    `SELECT source_ref, DATE_FORMAT(entry_date, '%Y-%m-%d') AS entry_date FROM tr_journal_entries
      WHERE source_type = ? AND status = 'POSTED' AND reverses_entry_id IS NULL AND entry_date >= ? AND entry_date < ?`,
    [CLEANOX_SOURCE, from, toExcl],
  );
  const dpIds = new Map();
  const lnIds = new Map();
  heads.forEach((h) => {
    const m = String(h.source_ref).match(/^CLX-(DP|LN)-(\d+)$/);
    if (m?.[1] === "DP") dpIds.set(Number(m[2]), h.entry_date);
    if (m?.[1] === "LN") lnIds.set(Number(m[2]), h.entry_date);
  });
  if (!dpIds.size && !lnIds.size) return [];
  const [methods] = await cleanoxPosPool.query("SELECT id, `group`, sub_group, label, name FROM mst_payment_method");
  const affMethods = methods.filter((m) => methodRole(m) === "PIUTANG_AFILIASI" && cleanoxKind(m));
  if (!affMethods.length) return [];
  const methodBy = new Map(affMethods.map((m) => [Number(m.id), m]));
  const conds = [];
  const params = [[...methodBy.keys()]];
  if (dpIds.size) { conds.push("p.id IN (?)"); params.push([...dpIds.keys()]); }
  if (lnIds.size) { conds.push("p.transaction_id IN (?)"); params.push([...lnIds.keys()]); }
  const [pays] = await cleanoxPosPool.query(
    `SELECT p.id, p.transaction_id, p.payment_kind, p.payment_method_id, p.amount, DATE_FORMAT(p.paid_date, '%Y-%m-%d') AS paid_date,
            t.transaction_no, t.customer_name, t.status, t.compensation_complaint_outlet
       FROM tr_transaction_payments p JOIN tr_transactions t ON t.id = p.transaction_id
      WHERE p.voided_at IS NULL AND p.payment_method_id IN (?) AND (${conds.join(" OR ")})`,
    params,
  );
  // Pembayaran pelunasan (bukan uang muka) dijurnal di jurnal lunas; uang muka di jurnal DP-nya sendiri.
  const [dpJournaled] = pays.length
    ? await pool.query(
        `SELECT source_ref FROM tr_journal_entries WHERE source_type = ? AND status = 'POSTED' AND reverses_entry_id IS NULL AND source_ref IN (?)`,
        [CLEANOX_SOURCE, pays.map((p) => `CLX-DP-${p.id}`)],
      )
    : [[]];
  const hasDp = new Set(dpJournaled.map((r) => r.source_ref));
  const out = [];
  for (const p of pays) {
    const isDeposit = p.payment_kind === "dp" || hasDp.has(`CLX-DP-${p.id}`);
    const journalDate = isDeposit ? dpIds.get(Number(p.id)) : lnIds.get(Number(p.transaction_id));
    if (!journalDate) continue; // jurnalnya bukan di bulan ini
    const m = methodBy.get(Number(p.payment_method_id));
    // Compensation hanya ditagihkan bila outlet Waschen yang dikomplain terisi dan notanya tidak batal
    if (cleanoxKind(m) === "COMPENSATION" && (isCancelled(p) || !String(p.compensation_complaint_outlet || "").trim())) continue;
    out.push({
      id: Number(p.id),
      kind: cleanoxKind(m),
      method: m.label || m.name,
      transaction_no: p.transaction_no,
      customer_name: p.customer_name,
      paid_date: p.paid_date,
      journal_date: journalDate,
      amount: toFixed2(p.amount),
    });
  }
  return out.filter((p) => p.amount > 0).sort((a, b) => (a.journal_date < b.journal_date ? -1 : a.journal_date > b.journal_date ? 1 : a.id - b.id));
}

// ── Sumber Waschen: nota lunas berisi item "Cleanox by Waschen" ──────────────
async function bagiHasilNotes(from, toExcl) {
  // Langkah 1: nota yang punya item Cleanox (kolom is_cleanox terindeks), langkah 2: saring nota lunas di periode
  const [ids] = await myWaschenPoolRaw.query(`SELECT DISTINCT transaction_id FROM tr_transaction_detail WHERE is_cleanox = 1`);
  if (!ids.length) return [];
  const [txs] = await myWaschenPoolRaw.query(
    `SELECT t.id, t.order_no, t.outlet_id, t.grand_total, DATE_FORMAT(COALESCE(t.settled_at, t.paid_at), '%Y-%m-%d') AS settled_date
       FROM tr_transaction t
      WHERE t.id IN (?) AND t.payment_status = 'Lunas' AND COALESCE(t.delete_approval_status, 0) <> 1
        AND COALESCE(t.settled_at, t.paid_at) >= ? AND COALESCE(t.settled_at, t.paid_at) < ?`,
    [ids.map((r) => r.transaction_id), from, toExcl],
  );
  if (!txs.length) return [];
  const [sums] = await myWaschenPoolRaw.query(
    `SELECT transaction_id, SUM(subtotal) AS all_sub, SUM(CASE WHEN is_cleanox = 1 THEN subtotal ELSE 0 END) AS cx_sub
       FROM tr_transaction_detail WHERE transaction_id IN (?) GROUP BY transaction_id`,
    [txs.map((t) => t.id)],
  );
  const sumBy = new Map(sums.map((s) => [Number(s.transaction_id), s]));
  const [outlets] = await myWaschenPoolRaw.query(`SELECT id, name FROM mst_outlet`).catch(() => [[]]);
  const outletBy = new Map(outlets.map((o) => [Number(o.id), o.name]));
  return txs
    .map((t) => {
      const s = sumBy.get(Number(t.id)) || {};
      const all = Number(s.all_sub) || 0;
      const cx = Number(s.cx_sub) || 0;
      const base = all > 0 ? toFixed2((Number(t.grand_total) * cx) / all) : 0;
      return {
        id: Number(t.id),
        order_no: t.order_no,
        outlet: outletBy.get(Number(t.outlet_id)) || "-",
        date: t.settled_date,
        grand_total: toFixed2(t.grand_total),
        cleanox_subtotal: toFixed2(cx),
        base,
        share: toFixed2(base * SHARE),
      };
    })
    .filter((n) => n.base > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
}

// ── Susun pekerjaan jurnal (job) per komponen ───────────────────────────────
// job: { key, component, date, amount, memo, books: { cleanox?: [{role, debit, credit}], waschen?: [...] } }
function buildJobs(month, monthEnd, notes, pays) {
  const jobs = [];
  const sum = (arr) => toFixed2(arr.reduce((s, x) => s + x, 0));
  const bh = sum(notes.map((n) => n.share));
  const mon = month.replace("-", "/");
  jobs.push({
    key: `AF-${month}-BAGI_HASIL`, component: "BAGI_HASIL", date: monthEnd, amount: bh,
    desc: `Bagi hasil Cleanox by Waschen ${mon} (70%, ${notes.length} nota)`,
    books: {
      cleanox: [{ role: "PIUTANG_AFILIASI", debit: bh, credit: 0 }, { role: "PENDAPATAN_BAGI_HASIL", debit: 0, credit: bh }],
      waschen: [{ role: "BEBAN_BAGI_HASIL", debit: bh, credit: 0 }, { role: "UTANG_AFILIASI", debit: 0, credit: bh }],
    },
  });
  const kmp = sum(pays.filter((p) => p.kind === "COMPENSATION").map((p) => p.amount));
  jobs.push({
    key: `AF-${month}-COMPENSATION`, component: "COMPENSATION", date: monthEnd, amount: kmp,
    desc: `Compensation Cleanox ${mon} (komplain Waschen)`,
    books: { waschen: [{ role: "BIAYA_KOMPENSASI", debit: kmp, credit: 0 }, { role: "UTANG_AFILIASI", debit: 0, credit: kmp }] },
  });
  const ep = sum(pays.filter((p) => p.kind === "E_PAYMENT").map((p) => p.amount));
  jobs.push({
    key: `AF-${month}-E_PAYMENT`, component: "E_PAYMENT", date: monthEnd, amount: ep,
    desc: `Pemakaian saldo E-Payment di Cleanox ${mon}`,
    books: { waschen: [{ role: "SALDO_E_PAYMENT", debit: ep, credit: 0 }, { role: "UTANG_AFILIASI", debit: 0, credit: ep }] },
  });
  for (const p of pays.filter((x) => x.kind === "TRANSFER_BCA")) {
    jobs.push({
      key: `AF-BCA-${p.id}`, component: "TRANSFER_BCA", date: p.paid_date, amount: p.amount, payment: p,
      desc: `Transfer BCA 5977 pelanggan Cleanox ${p.transaction_no} · ${p.customer_name || "-"}`,
      books: { waschen: [{ role: "BANK_BCA_5977", debit: p.amount, credit: 0 }, { role: "UTANG_AFILIASI", debit: 0, credit: p.amount }] },
    });
  }
  return jobs;
}

const sig = (lines) => lines.map((l) => `${l.account_id}:${toFixed2(l.debit).toFixed(2)}:${toFixed2(l.credit).toFixed(2)}`).sort().join("|");

// Status satu job di satu buku
//   SUDAH · BERUBAH (jurnal beda dengan hitungan sekarang) · BELUM · KOSONG (Rp0) · PERLU_DICEK (akun belum dipetakan) · TERKUNCI
function bookStatus(job, book, ctx) {
  const tpl = job.books[book];
  const journal = ctx[book].journals.get(job.key) || null;
  const missing = tpl.map((l) => l.role).filter((r) => !ctx[book].roles[r]);
  const lines = missing.length || !(job.amount > 0) ? [] : tpl.map((l) => ({ ...l, account: ctx[book].roles[l.role] }));
  const lock = ctx[book].lock;
  const lockedOn = (d) => lock && d && d <= lock;
  let status;
  if (journal) {
    const same = lines.length && journal.entry_date === job.date && sig(journal.lines) === sig(lines.map((l) => ({ account_id: l.account.account_id, debit: l.debit, credit: l.credit })));
    status = same ? "SUDAH" : "BERUBAH";
  } else if (!(job.amount > 0)) status = "KOSONG";
  else if (missing.length) status = "PERLU_DICEK";
  else status = "BELUM";
  if (["BELUM", "BERUBAH"].includes(status) && (lockedOn(job.date) || (journal && lockedOn(journal.entry_date)))) status = "TERKUNCI";
  return {
    book, status, journal, lines, missing,
    issue: missing.length ? `Pemetaan akun ${BOOK_NAME[book]} belum diisi: ${missing.map((r) => ROLE_LABEL[r] || r).join(", ")}` : null,
  };
}

const RANK = ["PERLU_DICEK", "BERUBAH", "TERKUNCI", "BELUM", "SUDAH", "KOSONG"];
const worst = (list) => RANK.find((s) => list.includes(s)) || "KOSONG";

async function loadBookCtx(book, refs, monthEnd) {
  return runWithBusiness(book, async () => {
    const roles = await bookRoles();
    if (book === "waschen") {
      // Rekening BCA 5977 (tujuan "Transfer BCA" di POS Cleanox) = akun bank Waschen
      const [[b]] = await pool.query(
        `SELECT a.id AS account_id, a.code, a.name FROM mst_bank_account ba JOIN mst_coa a ON a.id = ba.account_id
          WHERE ba.bank_name = 'BCA' AND ba.account_no LIKE '%5977' AND ba.is_active = 1 ORDER BY ba.id LIMIT 1`,
      ).then(([r]) => [r]);
      if (b) roles.BANK_BCA_5977 = b;
    }
    const [lock, journals] = await Promise.all([lockBefore(), afJournals(refs)]);
    const [piutang, utang] = await Promise.all([balanceOf(roles.PIUTANG_AFILIASI?.account_id, monthEnd), balanceOf(roles.UTANG_AFILIASI?.account_id, monthEnd)]);
    return { roles, lock, journals, balance: { piutang, utang: utang == null ? null : toFixed2(-utang) } };
  });
}

// Hitung rekap satu bulan lengkap dengan status jurnal per buku
async function computeMonth(month) {
  const from = `${month}-01`;
  const toExcl = nextMonthStart(month);
  const monthEnd = monthEndOf(month);
  const today = todayWib();

  const cx = await runWithBusiness("cleanox", async () => {
    const start = await getStartDate();
    const pays = start ? (await cleanoxAffiliatePayments(from, toExcl)).filter((p) => p.journal_date >= start) : [];
    return { start, pays };
  });
  const start = cx.start;
  // Bagi hasil tetap dihitung (pratinjau) walau tanggal mulai belum diatur; jurnal menunggu tanggal mulai
  const notes = (await bagiHasilNotes(from, toExcl)).filter((n) => !start || n.date >= start);
  const jobs = buildJobs(month, monthEnd, notes, cx.pays);
  const refs = jobs.map((j) => j.key);
  const [cleanoxCtx, waschenCtx] = await Promise.all([loadBookCtx("cleanox", refs, monthEnd), loadBookCtx("waschen", refs, monthEnd)]);
  const ctx = { cleanox: cleanoxCtx, waschen: waschenCtx };

  // Pengajuan campuran (info): ditalangi satu buku, porsi buku lain dijurnal di menu Pengajuan (-AF)
  const mixed = [];
  for (const [payer, other] of [["waschen", "cleanox"], ["cleanox", "waschen"]]) {
    const rows = await runWithBusiness(payer, () => mixedPurchases(ctx[payer].roles.PIUTANG_AFILIASI?.account_id, from, toExcl));
    const afDone = await runWithBusiness(other, () => existingEntries(rows.map((r) => `${r.entry_no}-AF`)));
    rows.forEach((r) => mixed.push({ ...r, payer, payer_name: BOOK_NAME[payer], other_name: BOOK_NAME[other], af_done: afDone.has(`${r.entry_no}-AF`) }));
  }

  const monthOpen = monthEnd >= today;
  const view = jobs.map((j) => {
    const books = Object.keys(j.books).map((b) => bookStatus(j, b, ctx));
    let status = worst(books.map((b) => b.status));
    if (!start) status = books.some((b) => b.journal) ? status : "BELUM_AKTIF";
    else if (monthOpen && ["BELUM", "BERUBAH"].includes(status)) status = "BULAN_BERJALAN";
    return { ...j, status, bookStates: books };
  });
  return { month, from, monthEnd, start, today, notes, pays: cx.pays, jobs: view, ctx, mixed };
}

// ── Posting ────────────────────────────────────────────────────────────────
async function reverseJournal(conn, journalId, actorId, reason) {
  const [[orig]] = await conn.query(`SELECT * FROM tr_journal_entries WHERE id = ? FOR UPDATE`, [journalId]);
  if (!orig || orig.status !== "POSTED") return null;
  const entryNo = `${orig.entry_no}-B`;
  const [h] = await conn.query(
    `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, reverses_entry_id, created_by, source_type, source_ref)
     VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, ?)`,
    [entryNo, orig.entry_date, `Pembalik ${orig.entry_no}: ${reason}`, orig.total_amount, orig.id, actorId, SOURCE, entryNo],
  );
  await conn.query(
    `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo)
     SELECT ?, line_no, account_id, credit, debit, CONCAT('[Pembalik] ', COALESCE(memo, '')) FROM tr_journal_lines WHERE entry_id = ?`,
    [h.insertId, orig.id],
  );
  await conn.query(`UPDATE tr_journal_entries SET status = 'REVERSED', reversed_by_entry_id = ? WHERE id = ?`, [h.insertId, orig.id]);
  await conn.query(
    `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'REVERSE', ?, ?)`,
    [orig.id, actorId, JSON.stringify({ reversed_by: entryNo, reason })],
  );
  return entryNo;
}

const entryBase = (job) => {
  if (job.component === "TRANSFER_BCA") return `JU-AF-BCA-${job.payment.id}`;
  const [y, m] = job.key.slice(3, 10).split("-");
  return `JU-AF-${y.slice(2)}${m}-${COMPONENTS[job.component].code}`;
};

// Jurnalkan satu job di satu buku (BELUM → buat; BERUBAH → balik jurnal lama lalu buat ulang bila nominal > 0)
async function postJobInBook(job, st, actorId) {
  return runWithBusiness(st.book, async () => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [cur] = await conn.query(
        `SELECT id FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND status = 'POSTED' AND reverses_entry_id IS NULL FOR UPDATE`,
        [SOURCE, job.key],
      );
      if (st.status === "BELUM" && cur.length) { await conn.rollback(); return { ok: false, message: "Sudah dijurnal, muat ulang halaman" }; }
      let reversed = null;
      if (st.status === "BERUBAH") {
        if (!cur.length || cur[0].id !== st.journal?.id) { await conn.rollback(); return { ok: false, message: "Jurnal sudah berubah, muat ulang halaman" }; }
        reversed = await reverseJournal(conn, cur[0].id, actorId, "rekap antar perusahaan diperbarui");
      }
      let entryNo = null;
      if (st.lines.length) {
        const base = entryBase(job);
        const [[cnt]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_type = ? AND source_ref = ?`, [SOURCE, job.key]);
        entryNo = Number(cnt.n) === 0 ? base : `${base}-v${Number(cnt.n) + 1}`;
        const [h] = await conn.query(
          `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref)
           VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?)`,
          [entryNo, job.date, job.desc.slice(0, 500), job.amount, actorId, SOURCE, job.key],
        );
        for (let i = 0; i < st.lines.length; i++) {
          const l = st.lines[i];
          await conn.query(
            `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?)`,
            [h.insertId, i + 1, l.account.account_id, l.debit, l.credit, job.desc.slice(0, 200)],
          );
        }
        await conn.query(
          `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`,
          [h.insertId, actorId, JSON.stringify({ entry_no: entryNo, source: SOURCE, ref: job.key })],
        );
      }
      await conn.commit();
      return { ok: true, entry_no: entryNo, reversed_no: reversed };
    } catch (err) {
      await conn.rollback();
      return { ok: false, message: err.code === "ER_DUP_ENTRY" ? "Nomor jurnal sudah dipakai, muat ulang halaman" : err.message };
    } finally {
      conn.release();
    }
  });
}

// ── Tampilan ───────────────────────────────────────────────────────────────
const linesView = (st) =>
  st.lines.map((l) => ({ account_code: l.account.code, account_name: l.account.name, debit: l.debit, credit: l.credit }));

function componentView(comp, jobs) {
  const list = jobs.filter((j) => j.component === comp);
  const statuses = list.map((j) => j.status);
  const status = list.length ? (["BELUM_AKTIF", "BULAN_BERJALAN"].find((s) => statuses.includes(s)) || worst(statuses)) : "KOSONG";
  const books = {};
  for (const j of list) {
    for (const st of j.bookStates) {
      const b = (books[st.book] ||= { book: st.book, name: BOOK_NAME[st.book], statuses: [], entries: [], lines: [] });
      b.statuses.push(st.status);
      if (st.journal) b.entries.push({ id: st.journal.id, entry_no: st.journal.entry_no });
      if (comp !== "TRANSFER_BCA") b.lines = linesView(st);
    }
  }
  const issues = [...new Set(list.flatMap((j) => j.bookStates.map((s) => s.issue).filter(Boolean)))];
  return {
    component: comp,
    label: COMPONENTS[comp].label,
    amount: toFixed2(list.reduce((s, j) => s + j.amount, 0)),
    count: list.length,
    status,
    issues,
    books: Object.values(books).map((b) => ({ book: b.book, name: b.name, status: worst(b.statuses), entries: b.entries, lines: b.lines })),
  };
}

// GET /afiliasi/recap?month=YYYY-MM
export async function getAfiliasiRecap(req, res) {
  try {
    const month = String(req.query.month || "");
    if (!isMonth(month)) return res.status(422).json({ message: "Bulan tidak valid." });
    const r = await computeMonth(month);
    const c = r.ctx.cleanox.balance;
    const w = r.ctx.waschen.balance;
    return res.json({
      month,
      month_end: r.monthEnd,
      start_date: r.start,
      components: Object.keys(COMPONENTS).map((k) => componentView(k, r.jobs)),
      notes: r.notes,
      payments: r.pays.map((p) => ({ ...p, status: r.jobs.find((j) => j.key === `AF-BCA-${p.id}`)?.status || null })),
      mixed: r.mixed,
      balances: {
        as_of: r.monthEnd,
        cleanox: c,
        waschen: w,
        // Utang Waschen ke Cleanox (bersih) menurut buku Cleanox; selisih = ada yang belum dijurnal di salah satu buku
        net_cleanox: c.piutang == null || c.utang == null ? null : toFixed2(c.piutang - c.utang),
        net_waschen: w.piutang == null || w.utang == null ? null : toFixed2(w.utang - w.piutang),
      },
    });
  } catch (err) {
    console.error("[getAfiliasiRecap]", err);
    return res.status(500).json({ message: "Gagal menghitung rekap antar perusahaan", error: err.message });
  }
}

// POST /afiliasi/journal {month, component} — buat / perbarui jurnal satu komponen di kedua buku
export async function postAfiliasiJournal(req, res) {
  try {
    const { month, component } = req.body || {};
    if (!isMonth(month)) return res.status(422).json({ message: "Bulan tidak valid." });
    if (!COMPONENTS[component]) return res.status(422).json({ message: "Komponen tidak dikenal." });
    const r = await computeMonth(month);
    const jobs = r.jobs.filter((j) => j.component === component);
    if (!r.start) return res.status(422).json({ message: "Tanggal mulai jurnal Cleanox belum diatur (menu Transaksi Pendapatan di bisnis Cleanox)." });
    if (r.monthEnd >= r.today) return res.status(422).json({ message: `Bulan ${month} belum selesai. Jurnal dibuat setelah ${dmy(r.monthEnd)}.` });
    const todo = jobs.flatMap((j) => j.bookStates.filter((s) => ["BELUM", "BERUBAH", "TERKUNCI", "PERLU_DICEK"].includes(s.status)).map((s) => ({ j, s })));
    if (!todo.length) return res.status(422).json({ message: "Tidak ada jurnal yang perlu dibuat atau diperbarui." });
    const blocked = todo.find(({ s }) => ["TERKUNCI", "PERLU_DICEK"].includes(s.status));
    if (blocked) {
      const msg = blocked.s.status === "TERKUNCI"
        ? `Tanggal ${dmy(blocked.j.date)} sudah dikunci di buku ${BOOK_NAME[blocked.s.book]} (Pengaturan › Kunci Tanggal).`
        : blocked.s.issue;
      return res.status(422).json({ message: msg });
    }
    const actor = req.user?.id || null;
    const done = [];
    for (const { j, s } of todo) {
      const out = await postJobInBook(j, s, actor);
      if (!out.ok) return res.status(422).json({ message: `${BOOK_NAME[s.book]}: ${out.message}`, done });
      const parts = [out.entry_no, out.reversed_no ? `dibalik ${out.reversed_no}` : null].filter(Boolean).join(", ");
      done.push(`${BOOK_NAME[s.book]} ${parts}`);
    }
    const shown = done.length > 6 ? [...done.slice(0, 6), `dan ${done.length - 6} lainnya`] : done;
    return res.json({ message: `Jurnal dibuat: ${shown.join("; ")}.`, count: done.length });
  } catch (err) {
    console.error("[postAfiliasiJournal]", err);
    return res.status(500).json({ message: "Gagal membuat jurnal antar perusahaan", error: err.message });
  }
}

