import { pool, myWaschenPool, getOutlets } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { loadAccountMap, autoPostDay } from "../pos/pos.controller.js";
import { loadOutletOverrides } from "../../utils/accountResolver.js";
import { lockDateMessage } from "../../utils/dayLock.js";
import { ACTIVE_MATCH, outletMap } from "./reconWorkspace.controller.js";
import { usesCleanoxPos, cleanoxTrfRefs, cleanoxUnjournaled } from "./cleanoxRecon.js";
import { baseMethod } from "../../utils/payMethod.js";
import { loadDeposits, depositCode } from "./reconDeposit.controller.js";
import { revenueOnRecon, loadNoteRevenue, splitRevenue } from "../../utils/revenueOnRecon.js";
import { loadMemberTopups } from "./reconMembership.controller.js";
import { loadPosTopups, topupCode } from "../../utils/memberTopup.js";

// ════════════════════════════════════════════════════════════════════════════
// HASIL REKONSILIASI (Account Receivable › Hasil Rekonsiliasi)
// Satu baris = satu pencocokan (Rekonsiliasi transaksi). Finance memilih baris lalu "Transfer to GL":
// satu jurnal REKONSILIASI per pencocokan, bertanggal mutasi bank.
//
//   Tunai (POS_CASH)      : Dr Bank · Cr Kas (Cr Kas Sentral bila sudah dijurnal Setoran Kasir)
//   QRIS/EDC (POS_ONLINE) : Dr Bank · Cr Piutang QRIS / Piutang EDC
//   Transfer nota (POS_TRF) & jurnal (JOURNAL): sudah masuk Bank lewat jurnal asalnya → tanpa jurnal baru,
//                           kecuali ada selisih yang dialokasikan (jurnal koreksi Bank).
//   Selisih kurang: Bank Charge → Beban MDR (QRIS/EDC) / Beban Administrasi Bank (lainnya); Piutang → Piutang Karyawan (tunai) / Piutang Usaha
//   Selisih lebih : Deposit → Deposit Member; Pelunasan → kredit piutang yang dilunasi
//   Pemakaian deposit (metode "Deposit", tanpa mutasi bank): item POS_DEPOSIT sudah dijurnal POS (Dr Deposit Member saat bayar) → tanpa jurnal baru;
//                           item POS_NOTA (nota belum lunas dilunasi deposit): Dr Deposit Member · Cr Piutang Usaha sebesar nota tsb.
// ════════════════════════════════════════════════════════════════════════════

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const TOL = 0.5;
const ALLOC_LABEL = { BANK_CHARGE: "Bank Charge", PIUTANG: "Piutang", DEPOSIT: "Deposit", PELUNASAN: "Pelunasan kekurangan" };

// Muat pencocokan aktif + itemnya. filter: {from,to} (tanggal mutasi bank) atau {ids}
async function loadMatches({ from, to, ids }) {
  const where = ids ? `m.id IN (?)` : `(EXISTS (SELECT 1 FROM tr_recon_match_item b JOIN tr_bank_statement s ON s.id = CAST(b.ref_key AS UNSIGNED) WHERE b.match_id = m.id AND b.side = 'BANK' AND s.trx_date BETWEEN ? AND ?)
      OR (EXISTS (SELECT 1 FROM tr_recon_deposit_use du WHERE du.match_id = m.id) AND DATE_FORMAT(m.created_at,'%Y-%m-%d') BETWEEN ? AND ?)
      OR EXISTS (SELECT 1 FROM tr_recon_member_match mm WHERE mm.match_id = m.id AND mm.use_date BETWEEN ? AND ?))`;
  const [ms] = await pool.query(
    `SELECT m.id, m.bank_account_id, m.status, m.difference, m.explanation, m.alloc_type, m.alloc_party, m.alloc_ref_match_id, m.gl_journal_id,
            m.move_bank_json, gj.entry_no AS gl_entry_no, gj.status AS gl_status, DATE_FORMAT(m.created_at,'%Y-%m-%d') AS created_date
     FROM tr_recon_match m LEFT JOIN tr_journal_entries gj ON gj.id = m.gl_journal_id
     WHERE ${ACTIVE_MATCH} AND ${where} ORDER BY m.id DESC`,
    ids ? [ids] : [from, to, from, to, from, to]
  );
  if (!ms.length) return [];
  const [items] = await pool.query(
    `SELECT i.match_id, i.side, i.ref_type, i.ref_key, i.outlet_id, i.amount, i.counter_amount,
            s.trx_date, DATE_FORMAT(s.trx_date,'%Y-%m-%d') AS bank_date, s.description AS bank_desc, s.amount AS bank_amount, s.bank_account_id AS stmt_bank,
            sm.recon_code
     FROM tr_recon_match_item i
     LEFT JOIN tr_bank_statement s ON i.side = 'BANK' AND s.id = CAST(i.ref_key AS UNSIGNED)
     LEFT JOIN tr_bank_statement_meta sm ON sm.statement_id = s.id
     WHERE i.match_id IN (?) ORDER BY i.id`,
    [ms.map((m) => m.id)]
  ).catch(async (e) => {
    if (!/recon_code|statement_meta/.test(e.message)) throw e;
    return pool.query(
      `SELECT i.match_id, i.side, i.ref_type, i.ref_key, i.outlet_id, i.amount, i.counter_amount,
              s.trx_date, DATE_FORMAT(s.trx_date,'%Y-%m-%d') AS bank_date, s.description AS bank_desc, s.amount AS bank_amount, s.bank_account_id AS stmt_bank, NULL AS recon_code
       FROM tr_recon_match_item i LEFT JOIN tr_bank_statement s ON i.side = 'BANK' AND s.id = CAST(i.ref_key AS UNSIGNED)
       WHERE i.match_id IN (?) ORDER BY i.id`,
      [ms.map((m) => m.id)]
    );
  });
  const by = new Map(ms.map((m) => [m.id, { ...m, bank: [], internal: [], uses: [], member: null }]));
  // Pemakaian saldo membership (Step 2): tanggal pemakaian, akun Debit/Kredit pilihan Finance, dan top up sumber saldo
  const [mmRows] = await pool.query(`SELECT match_id, DATE_FORMAT(use_date,'%Y-%m-%d') AS use_date, outlet_id, debit_account_id, credit_account_id FROM tr_recon_member_match WHERE match_id IN (?)`, [ms.map((m) => m.id)]);
  mmRows.forEach((r) => { const m = by.get(Number(r.match_id)); if (m) m.member = { use_date: r.use_date, outlet_id: Number(r.outlet_id) || null, debit_account_id: Number(r.debit_account_id), credit_account_id: Number(r.credit_account_id), uses: [] }; });
  const [muRows] = await pool.query(`SELECT match_id, topup_ref_key, amount FROM tr_recon_member_use WHERE match_id IN (?) ORDER BY id`, [ms.map((m) => m.id)]);
  muRows.forEach((r) => by.get(Number(r.match_id))?.member?.uses.push({ topup_ref_key: String(r.topup_ref_key), amount: Number(r.amount) }));
  // Pemakaian deposit (pencocokan tanpa mutasi bank): tautan ke deposit sumber
  const [uses] = await pool.query(`SELECT match_id, deposit_match_id, amount FROM tr_recon_deposit_use WHERE match_id IN (?) ORDER BY id`, [ms.map((m) => m.id)]);
  uses.forEach((u) => by.get(u.match_id)?.uses.push({ deposit_match_id: Number(u.deposit_match_id), amount: Number(u.amount) }));
  items.forEach((it) => {
    const m = by.get(it.match_id);
    if (!m) return;
    (it.side === "BANK" ? m.bank : m.internal).push(it);
  });
  return [...by.values()];
}

// Detail nota transfer (POS_TRF = id log pembayaran POS) dan baris jurnal (JOURNAL = id baris jurnal)
async function loadRefs(matches) {
  const trfIds = [...new Set(matches.flatMap((m) => m.internal.filter((i) => i.ref_type === "POS_TRF").map((i) => Number(i.ref_key))))];
  const jlIds = [...new Set(matches.flatMap((m) => m.internal.filter((i) => i.ref_type === "JOURNAL").map((i) => Number(i.ref_key))))];
  const payIds = [...new Set(matches.flatMap((m) => m.internal.filter((i) => i.ref_type === "POS_DEPOSIT" || i.ref_type === "POS_MEMBER_PAY").map((i) => Number(i.ref_key))))];
  const topIds = [...new Set(matches.flatMap((m) => m.internal.filter((i) => i.ref_type === "POS_TOPUP").map((i) => Number(i.ref_key))))];
  const topup = new Map((topIds.length ? await loadPosTopups({ ids: topIds }) : []).map((t) => [t.id, t]));
  const notaIds = [...new Set(matches.flatMap((m) => m.internal.filter((i) => i.ref_type === "POS_NOTA").map((i) => Number(i.ref_key))))];
  const pay = new Map();
  const nota = new Map();
  const trf = new Map();
  const jl = new Map();
  if (payIds.length) {
    const [r] = await myWaschenPool.query(
      `SELECT l.id, t.order_no, t.outlet_id, c.name AS customer, DATE_FORMAT(l.created_at,'%Y-%m-%d') AS d, DATE_FORMAT(t.order_date,'%Y-%m-%d') AS od FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id LEFT JOIN mst_customer c ON c.id = t.customer_id WHERE l.id IN (?)`,
      [payIds]
    );
    r.forEach((x) => pay.set(Number(x.id), x));
  }
  if (notaIds.length) {
    const [r] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, t.outlet_id, c.name AS customer, DATE_FORMAT(t.order_date,'%Y-%m-%d') AS d FROM tr_transaction t LEFT JOIN mst_customer c ON c.id = t.customer_id WHERE t.id IN (?)`,
      [notaIds]
    );
    r.forEach((x) => nota.set(Number(x.id), x));
  }
  if (trfIds.length && usesCleanoxPos()) {
    for (const [k, v] of await cleanoxTrfRefs(trfIds)) trf.set(k, v);
  } else if (trfIds.length) {
    const [r] = await myWaschenPool.query(
      `SELECT l.id, t.id AS tx_id, t.order_no, t.outlet_id, DATE_FORMAT(l.created_at,'%Y-%m-%d') AS d FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id WHERE l.id IN (?)`,
      [trfIds]
    );
    r.forEach((x) => trf.set(Number(x.id), x));
  }
  if (jlIds.length) {
    const [r] = await pool.query(`SELECT jl.id, je.id AS jid, je.entry_no, DATE_FORMAT(je.entry_date,'%Y-%m-%d') AS d FROM tr_journal_lines jl JOIN tr_journal_entries je ON je.id = jl.entry_id WHERE jl.id IN (?)`, [jlIds]);
    r.forEach((x) => jl.set(Number(x.id), x));
  }
  return { trf, jl, pay, nota, topup };
}

// Pilihan "pindah bank" tersimpan sebagai JSON: [{outlet_id, debit_account_id, credit_account_id}]
function parseMoves(raw) {
  if (!raw) return [];
  try {
    const a = JSON.parse(raw);
    return (Array.isArray(a) ? a : []).map((x) => ({ outlet_id: Number(x.outlet_id), debit_account_id: Number(x.debit_account_id), credit_account_id: Number(x.credit_account_id) })).filter((x) => x.outlet_id && x.debit_account_id && x.credit_account_id);
  } catch { return []; }
}

// GET /rekon/workspace/move-suggestion?bank_account_id=&outlets=1,2
// Untuk nota transfer yang dipilih: cabang mana yang uangnya masuk rekening BUKAN milik akun bank POS cabang itu,
// beserta usulan akun debit (bank tempat uang masuk) dan kredit (bank yang didebit jurnal POS). Finance boleh mengganti.
export async function getMoveSuggestion(req, res) {
  try {
    const bankId = Number(req.query.bank_account_id);
    const outletIds = [...new Set(String(req.query.outlets || "").split(",").map(Number).filter(Boolean))];
    const empty = { needed: [], accounts: [], bank_label: null };
    if (usesCleanoxPos() || !bankId || !outletIds.length) return res.json(empty);
    const [[bank]] = await pool.query(
      `SELECT b.id, b.bank_name, b.account_no, b.outlet_id, b.account_id, a.code, a.name FROM mst_bank_account b LEFT JOIN mst_coa a ON a.id = b.account_id WHERE b.id = ?`,
      [bankId]
    ).then(([r]) => [r.length ? r : [null]]);
    if (!bank || !bank.account_id) return res.json(empty);
    const [outlets, accMap, ov] = await Promise.all([getOutlets(), loadAccountMap(), loadOutletOverrides()]);
    const oname = new Map(outlets.map((o) => [Number(o.id), o.name]));
    const needed = [];
    for (const oid of outletIds) {
      const posBank = ov.forOutlet(oid, accMap).BANK;
      if (!posBank?.account_id || Number(posBank.account_id) === Number(bank.account_id)) continue; // bank sama: tidak perlu pindah
      needed.push({
        outlet_id: oid,
        outlet_name: oname.get(oid) || `Outlet #${oid}`,
        debit: { account_id: Number(bank.account_id), code: bank.code, name: bank.name },
        credit: { account_id: Number(posBank.account_id), code: posBank.code, name: posBank.name },
      });
    }
    const [accounts] = needed.length
      ? await pool.query(`SELECT id, code, name FROM mst_coa WHERE type = 'ASET' AND is_header = 0 AND is_active = 1 AND code REGEXP '^1-1[123]' ORDER BY code`)
      : [[]];
    return res.json({ needed, accounts, bank_label: `${bank.bank_name} ${bank.account_no}`, bank_outlet: bank.outlet_id ? oname.get(Number(bank.outlet_id)) || null : null });
  } catch (err) {
    console.error("[getMoveSuggestion]", err);
    return res.status(500).json({ message: "Gagal memuat usulan pindah bank", error: err.message });
  }
}

// Hitung tampilan + jurnal tiap pencocokan
async function buildResults(matches, { skipBankLock = false } = {}) {
  if (!matches.length) return [];
  const [outlets, accMap, ov, refs, om] = await Promise.all([getOutlets(), loadAccountMap(), loadOutletOverrides(), loadRefs(matches), outletMap()]);
  const oname = new Map(outlets.map((o) => [Number(o.id), o.name]));
  const cleanox = usesCleanoxPos();
  if (cleanox) oname.set(0, om.get(0)?.name || "Cleanox");
  const [banks] = await pool.query(`SELECT b.id, b.bank_name, b.account_no, b.outlet_id, b.account_id, a.code, a.name FROM mst_bank_account b LEFT JOIN mst_coa a ON a.id = b.account_id`);
  const bankOf = new Map(banks.map((b) => [Number(b.id), b]));
  // Akun pilihan Finance untuk jurnal pindah bank (disimpan di pencocokan saat dialog Cocokkan)
  const moveIds = new Set();
  matches.forEach((m) => parseMoves(m.move_bank_json).forEach((x) => { moveIds.add(x.debit_account_id); moveIds.add(x.credit_account_id); }));
  const coaOf = new Map();
  if (moveIds.size) {
    const [cr] = await pool.query(`SELECT id, code, name FROM mst_coa WHERE id IN (?) AND is_active = 1`, [[...moveIds]]);
    cr.forEach((x) => coaOf.set(Number(x.id), { account_id: Number(x.id), code: x.code, name: x.name }));
  }

  // Hari (cabang|tanggal) yang jurnal penjualan POS-nya sudah ada, dan jurnal Setoran Kasir per hari
  const days = new Set();
  matches.forEach((m) => m.internal.forEach((i) => {
    if (i.ref_type === "POS_CASH" || i.ref_type === "POS_ONLINE") days.add(String(i.ref_key).split("|").slice(0, 2).join("|"));
  }));
  const posted = new Set();
  const posNo = new Map();
  const setoran = new Map();
  if (days.size) {
    const dates = [...new Set([...days].map((k) => k.split("|")[1]))];
    const [pr] = await pool.query(
      `SELECT b.outlet_id, DATE_FORMAT(b.batch_date,'%Y-%m-%d') AS d, je.id AS jid, je.entry_no FROM tr_pos_batch b JOIN tr_journal_entries je ON je.id = b.journal_id AND je.status = 'POSTED' WHERE b.batch_date IN (?)`,
      [dates]
    );
    pr.forEach((r) => { posted.add(`${r.outlet_id}|${r.d}`); posNo.set(`${r.outlet_id}|${r.d}`, { id: r.jid, no: r.entry_no }); });
    const [sr] = await pool.query(
      `SELECT outlet_id, DATE_FORMAT(entry_date,'%Y-%m-%d') AS d, SUM(total_amount) AS amt FROM tr_journal_entries
       WHERE source_type = 'SETORAN_KASIR' AND status = 'POSTED' AND reverses_entry_id IS NULL AND entry_date IN (?) GROUP BY outlet_id, d`,
      [dates]
    ).catch(() => [[]]);
    sr.forEach((r) => setoran.set(`${r.outlet_id}|${r.d}`, Number(r.amt)));
  }
  // Jurnal POS untuk nota transfer (tanggal bayar nota)
  const trfDays = [...new Set([...refs.trf.values()].map((t) => t.d))];
  if (trfDays.length) {
    const [pr] = await pool.query(
      `SELECT b.outlet_id, DATE_FORMAT(b.batch_date,'%Y-%m-%d') AS d, je.id AS jid, je.entry_no FROM tr_pos_batch b JOIN tr_journal_entries je ON je.id = b.journal_id AND je.status = 'POSTED' WHERE b.batch_date IN (?)`,
      [trfDays]
    );
    pr.forEach((r) => { posted.add(`${r.outlet_id}|${r.d}`); posNo.set(`${r.outlet_id}|${r.d}`, { id: r.jid, no: r.entry_no }); });
  }
  // Jenis baris yang dilunasi (untuk Pelunasan)
  const refIds = [...new Set(matches.map((m) => Number(m.alloc_ref_match_id)).filter(Boolean))];
  const refKind = new Map();
  if (refIds.length) {
    const [rt] = await pool.query(`SELECT match_id, MIN(ref_type) AS t FROM tr_recon_match_item WHERE match_id IN (?) AND side = 'INTERNAL' GROUP BY match_id`, [refIds]);
    rt.forEach((r) => refKind.set(Number(r.match_id), r.t));
  }
  const setoranLeft = new Map(setoran);
  const out = [];
  // Aturan baru (pendapatan dijurnal saat Transfer to GL): rincian nota yang dibayar
  const newRuleTx = new Set();
  if (!cleanox) {
    matches.forEach((m) => m.internal.forEach((i) => {
      const p = String(i.ref_key).split("|");
      if ((i.ref_type === "POS_CASH" || i.ref_type === "POS_ONLINE") && p.length >= 4 && revenueOnRecon(p[1])) newRuleTx.add(Number(p[3]));
      if (i.ref_type === "POS_TRF") { const t = refs.trf.get(Number(i.ref_key)); if (t?.tx_id && revenueOnRecon(t.d)) newRuleTx.add(Number(t.tx_id)); }
    }));
  }
  const noteRev = newRuleTx.size ? await loadNoteRevenue([...newRuleTx]) : new Map();

  // Pemakaian deposit: baris tanpa mutasi bank, sisi bank berupa deposit sumber
  const depIds = [...new Set(matches.flatMap((m) => m.uses.map((u) => u.deposit_match_id)))];
  const depInfo = new Map((depIds.length ? await loadDeposits(pool, depIds, { includeSpent: true }) : []).map((d) => [d.deposit_match_id, d]));
  const buildDepositRow = async (m) => {
    const internal = m.internal.map((i) => {
      if (i.ref_type === "POS_DEPOSIT") {
        const p = refs.pay.get(Number(i.ref_key));
        return { type: i.ref_type, label: `Nota ${p?.order_no || i.ref_key} · ${p?.customer || "-"} (dibayar deposit)`, method: "Deposit", date: p?.d || null, outlet_id: Number(p?.outlet_id || i.outlet_id) || null, amount: toFixed2(i.amount) };
      }
      const n = refs.nota.get(Number(i.ref_key));
      return { type: i.ref_type, label: `Nota ${n?.order_no || i.ref_key} · ${n?.customer || "-"} (belum lunas)`, method: "Deposit", date: n?.d || null, outlet_id: Number(n?.outlet_id || i.outlet_id) || null, amount: toFixed2(i.amount) };
    });
    const internalTotal = toFixed2(internal.reduce((s, i) => s + i.amount, 0));
    const bank = m.uses.map((u) => {
      const d = depInfo.get(u.deposit_match_id);
      return { date: d?.date || null, description: `Deposit ${depositCode(u.deposit_match_id)}${d?.bank_description ? ` (${d.bank_description})` : ""}`, amount: toFixed2(u.amount), recon_code: d?.recon_code || null };
    });
    const bankTotal = toFixed2(m.uses.reduce((s, u) => s + u.amount, 0));
    const notaItems = internal.filter((i) => i.type === "POS_NOTA");
    const blockers = [];
    const lines = [];
    // Dr Deposit Member · Cr Piutang Usaha, per cabang nota (akun mengikuti pemetaan cabang)
    const byOutlet = new Map();
    notaItems.forEach((i) => byOutlet.set(i.outlet_id, toFixed2((byOutlet.get(i.outlet_id) || 0) + i.amount)));
    for (const [outlet, amt] of byOutlet) {
      const acc = ov.forOutlet(outlet, accMap);
      for (const role of ["DEPOSIT_MEMBER", "PIUTANG_USAHA"]) {
        if (!acc[role]?.account_id && !blockers.some((b) => b.includes(role))) blockers.push(`Pemetaan akun belum lengkap: ${role}.`);
      }
      lines.push({ role: "DEPOSIT_MEMBER", account: acc.DEPOSIT_MEMBER, debit: amt, credit: 0, memo: "Pelunasan nota memakai deposit", outlet_id: outlet || null });
      lines.push({ role: "PIUTANG_USAHA", account: acc.PIUTANG_USAHA, debit: 0, credit: amt, memo: "Pelunasan piutang nota dari deposit", outlet_id: outlet || null });
    }
    if (!blockers.length && notaItems.length && m.created_date && !skipBankLock) {
      const lockMsg = await lockDateMessage(m.created_date);
      if (lockMsg) blockers.push(lockMsg);
    }
    const done = m.gl_journal_id && m.gl_status === "POSTED";
    const state = done ? "DONE" : blockers.length ? "BLOCKED" : lines.length ? "READY" : "VIA_SOURCE";
    const firstOutlet = m.internal.find((i) => i.outlet_id)?.outlet_id || null;
    const bankLabels = [...new Set(m.uses.map((u) => depInfo.get(u.deposit_match_id)?.bank_label).filter(Boolean))];
    return {
      match_id: m.id,
      date: m.created_date,
      outlet_id: firstOutlet,
      outlet_name: firstOutlet ? oname.get(Number(firstOutlet)) || `Outlet #${firstOutlet}` : "Pusat",
      method: "Deposit",
      methods: ["Deposit"],
      internal,
      bank,
      bank_label: bankLabels.join(", ") || null,
      internal_total: internalTotal,
      bank_total: bankTotal,
      diff: toFixed2(bankTotal - internalTotal),
      alloc: null,
      status: "Matched",
      state,
      via_text: state === "VIA_SOURCE" ? "Sudah di GL lewat jurnal POS" : null,
      journal_no: done ? m.gl_entry_no : null,
      journal_id: done ? m.gl_journal_id : null,
      source_journals: [],
      blockers: done ? [] : blockers,
      lines: lines.map((l) => ({ account_id: l.account?.account_id || null, account_code: l.account?.code || null, account_name: l.account?.name || l.role, debit: l.debit, credit: l.credit, memo: l.memo, outlet_id: l.outlet_id })),
    };
  };

  // Pemakaian saldo membership (Step 2): tanpa mutasi bank. Dr akun Deposit · Cr akun Pendapatan sebesar total nota (akun dipilih Finance saat mencocokkan).
  const memKeys = [...new Set(matches.flatMap((m) => (m.member ? m.member.uses.map((u) => u.topup_ref_key) : [])))];
  const memTops = new Map((memKeys.length ? await loadMemberTopups({ ids: memKeys }) : []).map((t) => [t.ref_key, t]));
  const memAccIds = [...new Set(matches.flatMap((m) => (m.member ? [m.member.debit_account_id, m.member.credit_account_id] : [])))];
  const memAcc = new Map();
  if (memAccIds.length) {
    const [ar] = await pool.query(`SELECT id, code, name FROM mst_coa WHERE id IN (?) AND is_active = 1`, [memAccIds]);
    ar.forEach((x) => memAcc.set(Number(x.id), { account_id: Number(x.id), code: x.code, name: x.name }));
  }
  const buildMemberRow = async (m) => {
    const mem = m.member;
    const internal = m.internal.map((i) => {
      const p = refs.pay.get(Number(i.ref_key));
      return { type: i.ref_type, label: `Nota ${p?.order_no || i.ref_key} · ${p?.customer || "-"}`, method: "Saldo Member", date: p?.d || mem.use_date, outlet_id: Number(p?.outlet_id || i.outlet_id) || null, amount: toFixed2(i.amount), nota: p?.order_no || null, customer: p?.customer || null, piutang: Boolean(p?.od) && p.od !== p.d };
    });
    const total = toFixed2(internal.reduce((s, i) => s + i.amount, 0));
    const tops = mem.uses.map((u) => ({ use: u, top: memTops.get(u.topup_ref_key) }));
    const bank = tops.map(({ use, top }) => ({ date: top?.date || null, description: `Top up ${top?.code || use.topup_ref_key} · ${top?.customer || "-"}`, amount: toFixed2(use.amount), recon_code: null }));
    const dr = memAcc.get(mem.debit_account_id);
    const cr = memAcc.get(mem.credit_account_id);
    const blockers = [];
    if (!dr || !cr) blockers.push("Akun Debit/Kredit pemakaian saldo tidak ditemukan atau sudah nonaktif.");
    const outletId = mem.outlet_id || internal[0]?.outlet_id || null;
    // Nota yang dibuat di hari sebelum saldo dipakai = pelunasan piutang → Kredit Piutang Usaha (pendapatannya sudah diakui saat nota dibuat)
    const piutangAmt = toFixed2(internal.filter((i) => i.piutang).reduce((s, i) => s + i.amount, 0));
    const revAmt = toFixed2(total - piutangAmt);
    const piutangAcc = ov.forOutlet(outletId, accMap).PIUTANG_USAHA;
    if (piutangAmt > 0 && !piutangAcc?.account_id) blockers.push("Pemetaan akun belum lengkap: PIUTANG_USAHA.");
    const lines = dr && cr && total > 0
      ? [
          { account: dr, debit: total, credit: 0, memo: `Saldo member terpakai ${mem.use_date}`, outlet_id: outletId },
          ...(revAmt > 0 ? [{ account: cr, debit: 0, credit: revAmt, memo: `Pendapatan dari nota potong saldo ${mem.use_date}`, outlet_id: outletId }] : []),
          ...(piutangAmt > 0 && piutangAcc?.account_id ? [{ account: piutangAcc, debit: 0, credit: piutangAmt, memo: `Pelunasan piutang nota dari saldo member ${mem.use_date}`, outlet_id: outletId }] : []),
        ]
      : [];
    if (!blockers.length && !skipBankLock) {
      const lockMsg = await lockDateMessage(mem.use_date);
      if (lockMsg) blockers.push(lockMsg);
    }
    const done = m.gl_journal_id && m.gl_status === "POSTED";
    const state = done ? "DONE" : blockers.length ? "BLOCKED" : lines.length ? "READY" : "VIA_SOURCE";
    return {
      match_id: m.id, kind: "MEMBERSHIP", category: "Membership", date: mem.use_date, revenue_date: mem.use_date, revenue_date_to: mem.use_date,
      outlet_id: outletId, outlet_name: outletId ? oname.get(Number(outletId)) || `Outlet #${outletId}` : "Pusat",
      method: "Saldo Member", methods: ["Saldo Member"], internal, bank, bank_label: null, internal_total: total, bank_total: total, diff: 0, alloc: null, status: "Matched", state,
      journal_no: done ? m.gl_entry_no : null, journal_id: done ? m.gl_journal_id : null, source_journals: [], blockers: done ? [] : blockers,
      lines: lines.map((l) => ({ account_id: l.account.account_id, account_code: l.account.code, account_name: l.account.name, debit: l.debit, credit: l.credit, memo: l.memo, outlet_id: l.outlet_id })),
      nota_count: internal.length, customers: [...new Set(internal.map((i) => i.customer).filter(Boolean))],
      topups: tops.map(({ use, top }) => ({ ref_key: use.topup_ref_key, code: top?.code || use.topup_ref_key, customer: top?.customer || null, used: toFixed2(use.amount), saldo: top?.saldo ?? null, remaining: top?.remaining ?? null, status: top?.status || null })),
      saldo_remaining: toFixed2(tops.reduce((s, { top }) => s + (top?.remaining || 0), 0)),
    };
  };

  for (const m of [...matches].sort((a, b) => a.id - b.id)) {
    if (m.member) { out.push(await buildMemberRow(m)); continue; }
    if (m.uses.length) { out.push(await buildDepositRow(m)); continue; }
    const bankDate = m.bank.map((b) => b.bank_date).filter(Boolean).sort().pop() || null;
    const bankTotal = toFixed2(m.bank.reduce((s, b) => s + Math.abs(Number(b.amount)), 0));
    const outDir = m.bank.some((b) => Number(b.bank_amount) < 0);
    const firstOutlet = m.internal.find((i) => i.outlet_id)?.outlet_id || null;
    const bacc = bankOf.get(Number(m.bank_account_id)) || null;
    const internal = m.internal.map((i) => {
      const parts = String(i.ref_key).split("|");
      if (i.ref_type === "POS_CASH") return { type: i.ref_type, label: `Penjualan tunai ${parts[1]}`, method: "Tunai", date: parts[1], outlet_id: Number(parts[0]), amount: toFixed2(i.amount) };
      if (i.ref_type === "POS_ONLINE") return { type: i.ref_type, label: `Penjualan ${parts[2]} ${parts[1]}`, method: parts[2], date: parts[1], outlet_id: Number(parts[0]), amount: toFixed2(i.amount) };
      if (i.ref_type === "POS_TRF") { const t = refs.trf.get(Number(i.ref_key)); return { type: i.ref_type, label: `Nota ${t?.order_no || i.ref_key}`, method: "Transfer", date: t?.d || null, outlet_id: Number(t?.outlet_id || i.outlet_id) || null, amount: toFixed2(i.amount) }; }
      if (i.ref_type === "POS_TOPUP") { const t = refs.topup.get(Number(i.ref_key)); return { type: i.ref_type, label: `Top up ${topupCode(om.get(Number(t?.outlet_id || i.outlet_id))?.code || i.outlet_id, t?.date, i.ref_key)} · ${t?.customer || "-"}`, method: t?.method || "Top Up Membership", date: t?.date || null, outlet_id: Number(t?.outlet_id || i.outlet_id) || null, amount: toFixed2(i.amount), saldo: t?.saldo || 0, bonus: t?.bonus || 0 }; }
      if (i.ref_type === "JOURNAL") { const j = refs.jl.get(Number(i.ref_key)); return { type: i.ref_type, journal: j ? { id: j.jid, no: j.entry_no } : null, label: `Jurnal ${j?.entry_no || i.ref_key}`, method: "Jurnal", date: j?.d || null, outlet_id: Number(i.outlet_id) || null, amount: toFixed2(i.amount) }; }
      return { type: i.ref_type, label: `${i.ref_type} ${i.ref_key}`, method: "-", date: null, outlet_id: Number(i.outlet_id) || null, amount: toFixed2(i.amount) };
    });
    // Aturan baru: item pembayaran tunai/QRIS/EDC/transfer pada hari berlaku dijurnal pendapatannya di sini
    internal.forEach((it, n) => {
      const src = m.internal[n];
      const p = String(src.ref_key).split("|");
      if (cleanox || !it.date || !revenueOnRecon(it.date)) return;
      if ((it.type === "POS_CASH" || it.type === "POS_ONLINE")) { it.newRule = true; it.tx_id = p.length >= 4 ? Number(p[3]) : null; }
      else if (it.type === "POS_TRF") { it.newRule = true; it.tx_id = Number(refs.trf.get(Number(src.ref_key))?.tx_id) || null; }
    });
    const internalTotal = toFixed2(internal.reduce((s, i) => s + i.amount, 0));
    const diff = toFixed2(bankTotal - internalTotal); // + bank lebih, − bank kurang
    const methods = [...new Set(internal.map((i) => i.method))];
    const onlineOnly = internal.length && internal.every((i) => i.type === "POS_ONLINE");
    const cashOnly = internal.length && internal.every((i) => i.type === "POS_CASH");
    const viaSource = internal.every((i) => (i.type === "POS_TRF" && !i.newRule) || i.type === "JOURNAL");
    const statusLabel = m.status === "DIFF" || Math.abs(diff) > TOL ? "Difference" : "Matched";

    const blockers = [];
    const lines = [];
    const acc = ov.forOutlet(firstOutlet, accMap);
    const need = (role) => {
      const a = role === "BANK" && bacc?.account_id ? { account_id: bacc.account_id, code: bacc.code, name: bacc.name } : acc[role];
      if (!a?.account_id) { if (!blockers.some((b) => b.includes(role))) blockers.push(`Pemetaan akun belum lengkap: ${role}.`); return null; }
      return a;
    };
    const add = (role, debit, credit, memo, outlet = firstOutlet) => {
      if (debit < 0) { credit = -debit; debit = 0; } else if (credit < 0) { debit = -credit; credit = 0; }
      if (debit > 0.004 || credit > 0.004) lines.push({ role, account: need(role), debit: toFixed2(debit), credit: toFixed2(credit), memo, outlet_id: outlet || null });
    };

    // Alokasi selisih
    let alloc = m.alloc_type || null;
    if (Math.abs(diff) > TOL && !alloc && onlineOnly && m.explanation && diff < 0) alloc = "BANK_CHARGE"; // lama: selisih QRIS/EDC dijelaskan = MDR
    if (Math.abs(diff) > TOL) {
      if (!alloc) blockers.push("Selisih belum dialokasikan. Alokasikan di Rekonsiliasi transaksi (mis. Bank Charge atau Piutang).");
      else if (diff < 0 && !["BANK_CHARGE", "PIUTANG"].includes(alloc)) blockers.push("Alokasi tidak sesuai: bank menerima lebih sedikit.");
      else if (diff > 0 && !["DEPOSIT", "PELUNASAN"].includes(alloc)) blockers.push("Alokasi tidak sesuai: bank menerima lebih banyak.");
    }
    if (outDir && Math.abs(diff) > TOL) blockers.push("Selisih pada pengeluaran bank: koreksi lewat jurnal manual.");
    // Top up yang mendapat bonus: jurnal bonus belum diputuskan Finance, jadi belum boleh ditransfer ke GL (nominal bonus ditandai di layar)
    const bonusTop = internal.filter((i) => i.type === "POS_TOPUP" && i.bonus > TOL);
    if (bonusTop.length) blockers.push(`Top up ini mendapat bonus Rp ${toFixed2(bonusTop.reduce((s, i) => s + i.bonus, 0)).toLocaleString("id-ID")} (saldo member lebih besar dari uang masuk). Jurnal bonus menunggu keputusan Finance, belum bisa ditransfer ke General Ledger.`);
    // Cleanox: pembayaran di baris internal harus sudah dijurnal lewat Transaksi Pendapatan
    if (cleanox) {
      const miss = await cleanoxUnjournaled(internal.map((i, n) => ({ ...i, ref_key: m.internal[n].ref_key })));
      if (miss) blockers.push(miss);
    }
    // Jurnal penjualan POS harus sudah ada
    for (const i of internal) {
      if (i.newRule) {
        if (!i.tx_id || !noteRev.has(Number(i.tx_id))) { blockers.push(`Pencocokan ${i.label} dibuat dengan format lama (tanpa nomor nota). Batalkan lalu cocokkan ulang.`); break; }
        continue;
      }
      if ((i.type === "POS_CASH" || i.type === "POS_ONLINE" || i.type === "POS_TRF") && i.date && i.outlet_id && !posted.has(`${i.outlet_id}|${i.date}`)) {
        blockers.push(`Jurnal penjualan POS ${oname.get(i.outlet_id) || ""} ${i.date} belum terbentuk. Cek di Frontliner Kasir › Status Sinkron POS.`);
        break;
      }
    }

    if (!blockers.length && !outDir) {
      const viaTotal = toFixed2(internal.filter((i) => (i.type === "POS_TRF" && !i.newRule) || i.type === "JOURNAL").reduce((s, i) => s + i.amount, 0));
      add("BANK", toFixed2(bankTotal - viaTotal), 0, "Uang masuk rekening");
      if (diff < -TOL) {
        const role = alloc === "BANK_CHARGE" ? (onlineOnly ? "BEBAN_MDR" : "BEBAN_ADMIN_BANK") : cashOnly ? "PIUTANG_KARYAWAN" : "PIUTANG_USAHA";
        add(role, -diff, 0, alloc === "BANK_CHARGE" ? (onlineOnly ? "MDR / biaya bank" : "Biaya bank") : `Kekurangan${m.alloc_party ? `, piutang ${m.alloc_party}` : ""}`);
      }
      for (const i of internal) {
        if (i.newRule) {
          // Debit Bank sudah di atas. Kredit: pendapatan nota yang dibuat di hari bayar yang sama, atau Piutang Usaha bila nota dari hari lain
          const note = noteRev.get(Number(i.tx_id));
          if (!note) continue;
          const outlet = note.outlet_id || i.outlet_id;
          if (note.date === i.date) {
            const sp = splitRevenue(note, i.amount, acc);
            sp.missing.forEach((r) => { if (!blockers.some((b) => b.includes(r))) blockers.push(r === "KATEGORI_LAYANAN" ? `Kategori layanan nota ${i.label} belum dipetakan ke akun pendapatan.` : `Pemetaan akun belum lengkap: ${r}.`); });
            sp.lines.forEach((l) => lines.push({ role: "PENDAPATAN", account: l.account, debit: l.debit, credit: l.credit, memo: `${l.memo} · ${i.label}`, outlet_id: outlet || null }));
          } else {
            add("PIUTANG_USAHA", 0, i.amount, `Pelunasan piutang ${i.label}`, outlet);
          }
          continue;
        }
        if (i.type === "POS_CASH") {
          const k = `${i.outlet_id}|${i.date}`;
          const viaSet = Math.min(setoranLeft.get(k) || 0, i.amount);
          if (viaSet > 0) setoranLeft.set(k, (setoranLeft.get(k) || 0) - viaSet);
          add("KAS_SENTRAL", 0, viaSet, `Setoran kasir ${i.date} diterima di bank`, i.outlet_id);
          add("KAS", 0, toFixed2(i.amount - viaSet), `Kas penjualan tunai ${i.date}`, i.outlet_id);
        } else if (i.type === "POS_ONLINE") {
          add(baseMethod(i.method) === "QRIS" ? "PIUTANG_QRIS" : "PIUTANG_EDC", 0, i.amount, `Pelunasan piutang ${i.method} ${i.date}`, i.outlet_id);
        } else if (i.type === "POS_TOPUP") {
          add("DEPOSIT_MEMBER", 0, i.amount, `Top up membership ${i.label}`, i.outlet_id);
        }
      }
      if (diff > TOL) {
        const role = alloc === "DEPOSIT" ? "DEPOSIT_MEMBER" : refKind.get(Number(m.alloc_ref_match_id)) === "POS_CASH" ? "PIUTANG_KARYAWAN" : "PIUTANG_USAHA";
        add(role, 0, diff, alloc === "DEPOSIT" ? "Kelebihan disimpan sebagai deposit" : "Pelunasan kekurangan sebelumnya");
      }
      if (viaSource && Math.abs(diff) <= TOL) lines.length = 0; // nota transfer / jurnal tanpa selisih: tidak ada yang dipindahkan
      // Pindah bank: nota transfer satu cabang yang uangnya masuk rekening cabang lain. Pendapatan tetap milik cabang nota;
      // yang dipindah hanya posisi banknya (jurnal POS sudah mendebit bank cabang nota).
      for (const mv of cleanox ? [] : parseMoves(m.move_bank_json)) {
        const amt = toFixed2(internal.filter((i) => i.type === "POS_TRF" && !i.newRule && Number(i.outlet_id) === mv.outlet_id).reduce((s, i) => s + i.amount, 0));
        if (amt <= TOL) continue;
        const dr = coaOf.get(mv.debit_account_id);
        const cr = coaOf.get(mv.credit_account_id);
        if (!dr || !cr) { blockers.push("Akun jurnal pindah bank tidak ditemukan atau sudah nonaktif."); break; }
        const memo = `Pindah bank: nota ${oname.get(mv.outlet_id) || "cabang"} masuk ${bacc ? `${bacc.bank_name} ${bacc.account_no}` : "rekening lain"}`;
        lines.push({ role: "PINDAH_BANK", account: dr, debit: amt, credit: 0, memo, outlet_id: Number(bacc?.outlet_id) || mv.outlet_id });
        lines.push({ role: "PINDAH_BANK", account: cr, debit: 0, credit: amt, memo, outlet_id: mv.outlet_id });
      }
    }
    if (!blockers.length && bankDate && !skipBankLock) {
      const lockMsg = await lockDateMessage(bankDate);
      if (lockMsg) blockers.push(lockMsg);
    }
    const debit = toFixed2(lines.reduce((s, l) => s + l.debit, 0));
    const credit = toFixed2(lines.reduce((s, l) => s + l.credit, 0));
    if (lines.length && Math.abs(debit - credit) > 0.01) blockers.push("Jurnal tidak seimbang. Periksa nominal pencocokan.");

    const done = m.gl_journal_id && m.gl_status === "POSTED";
    let state = done ? "DONE" : blockers.length ? "BLOCKED" : lines.length ? "READY" : "VIA_SOURCE";
    const srcNo = viaSource
      ? internal.map((i) => (i.type === "POS_TRF" ? posNo.get(`${i.outlet_id}|${i.date}`) : i.type === "JOURNAL" ? i.journal : null)).filter(Boolean)
      : [];
    // Tanggal revenue = tanggal nota dibayar / pembayarannya masuk (dari transaksi internal), bukan tanggal mutasi bank
    const revDates = internal.filter((i) => i.type !== "JOURNAL").map((i) => i.date).filter(Boolean).sort();
    const revAll = revDates.length ? revDates : internal.map((i) => i.date).filter(Boolean).sort();
    const isTopup = internal.length > 0 && internal.every((i) => i.type === "POS_TOPUP");
    out.push({
      match_id: m.id,
      kind: isTopup ? "TOPUP" : "SALES",
      category: isTopup ? "Top Up Membership" : "Penjualan",
      date: bankDate,
      revenue_date: revAll[0] || bankDate,
      revenue_date_to: revAll[revAll.length - 1] || bankDate,
      outlet_id: firstOutlet,
      outlet_name: firstOutlet ? oname.get(Number(firstOutlet)) || `Outlet #${firstOutlet}` : cleanox ? oname.get(0) : "Pusat",
      method: methods.join(", "),
      methods,
      internal,
      bank: m.bank.map((b) => ({ date: b.bank_date, description: b.bank_desc, amount: toFixed2(Math.abs(Number(b.amount))), recon_code: b.recon_code || null })),
      bank_label: bacc ? `${bacc.bank_name} ${bacc.account_no}` : null,
      internal_total: internalTotal,
      bank_total: bankTotal,
      diff,
      alloc: alloc ? { type: alloc, label: ALLOC_LABEL[alloc], party: m.alloc_party || null } : null,
      status: statusLabel,
      state,
      journal_no: done ? m.gl_entry_no : null,
      journal_id: done ? m.gl_journal_id : null,
      source_journals: [...new Map(srcNo.map((j) => [j.id, j])).values()],
      blockers: done ? [] : blockers,
      lines: lines.map((l) => ({ account_id: l.account?.account_id || null, account_code: l.account?.code || null, account_name: l.account?.name || l.role, debit: l.debit, credit: l.credit, memo: l.memo, outlet_id: l.outlet_id })),
    });
  }
  return out.sort((a, b) => String(b.revenue_date).localeCompare(String(a.revenue_date)) || b.match_id - a.match_id);
}

// ── GET /rekon/results?from=&to=&outlet=&method=&status=&gl= ─────────────
export async function getResults(req, res) {
  try {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to) || from > to) return res.status(422).json({ message: "Periode tidak valid." });
    const matches = await loadMatches({ from, to });
    let rows = await buildResults(matches);
    // Jurnal penjualan POS belum ada untuk hari yang dibutuhkan → jurnalkan otomatis (hari lampau saja), lalu hitung ulang
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const need = [...new Set(rows.filter((r) => r.blockers.some((b) => b.startsWith("Jurnal penjualan POS"))).flatMap((r) => r.internal.map((i) => i.date)).filter((d) => d && d < today))].slice(0, 31);
    if (need.length) {
      let posted = 0;
      for (const d of need) {
        try { posted += (await autoPostDay(d, req.user?.id || null)).posted; } catch (e) { console.warn("[getResults] jurnal POS otomatis gagal:", d, e.message); }
      }
      if (posted) rows = await buildResults(matches);
    }
    // Pemakaian saldo membership (Step 2) punya tampilan sendiri: tidak ikut hitungan kartu Mutasi Bank
    const memRows = rows.filter((r) => r.kind === "MEMBERSHIP");
    const all = rows.filter((r) => r.kind !== "MEMBERSHIP");
    const outlet = req.query.outlet ? Number(req.query.outlet) : null;
    const methods = String(req.query.method || "").split(",").filter(Boolean);
    const status = String(req.query.status || "");
    const gl = String(req.query.gl || "");
    if (outlet) rows = rows.filter((r) => Number(r.outlet_id) === outlet);
    if (methods.length) rows = rows.filter((r) => r.methods.some((m) => methods.includes(m)));
    if (status) rows = rows.filter((r) => r.status === status);
    if (gl === "BELUM") rows = rows.filter((r) => r.state === "READY" || r.state === "BLOCKED");
    else if (gl === "SUDAH") rows = rows.filter((r) => r.state === "DONE" || r.state === "VIA_SOURCE");
    const count = (st) => all.filter((r) => st.includes(r.state)).length;
    const topRows = all.filter((r) => r.kind === "TOPUP");
    const memCount = (st) => memRows.filter((r) => st.includes(r.state)).length;
    const memTops = await loadMemberTopups();
    return res.json({
      data: rows,
      summary: { total: all.length, ready: count(["READY"]), blocked: count(["BLOCKED"]), done: count(["DONE", "VIA_SOURCE"]) },
      kind_summary: { sales: all.length - topRows.length, topup: topRows.length, topup_amount: toFixed2(topRows.reduce((s, r) => s + r.bank_total, 0)) },
      membership_summary: {
        total: memRows.length, revenue: toFixed2(memRows.reduce((s, r) => s + r.internal_total, 0)), ready: memCount(["READY"]), blocked: memCount(["BLOCKED"]), done: memCount(["DONE"]),
        saldo_remaining: toFixed2(memTops.reduce((s, t) => s + t.remaining, 0)), partial: memTops.filter((t) => t.status === "Sebagian terpakai").length,
      },
      member_topups: memTops,
    });
  } catch (err) {
    console.error("[getResults]", err);
    return res.status(500).json({ message: "Gagal memuat hasil rekonsiliasi", error: err.message });
  }
}

// ── POST /rekon/results/transfer {match_ids:[...], entry_date?:'YYYY-MM-DD'} — satu jurnal per pencocokan ────────
export async function transferResults(req, res) {
  const ids = [...new Set((Array.isArray(req.body?.match_ids) ? req.body.match_ids : []).map(Number).filter(Boolean))];
  if (!ids.length) return res.status(422).json({ message: "Pilih minimal satu hasil rekonsiliasi." });
  if (ids.length > 300) return res.status(422).json({ message: "Maksimal 300 baris sekali transfer." });
  const actor = req.user?.id || null;
  // Tanggal jurnal opsional (YYYY-MM-DD): bila kosong, tiap jurnal bertanggal mutasi bank pencocokannya
  const rawDate = req.body?.entry_date;
  const chosen = rawDate === undefined || rawDate === null || rawDate === "" ? null : String(rawDate).trim();
  try {
    if (chosen) {
      const real = /^\d{4}-\d{2}-\d{2}$/.test(chosen) && !Number.isNaN(Date.parse(`${chosen}T00:00:00Z`)) && new Date(`${chosen}T00:00:00Z`).toISOString().slice(0, 10) === chosen;
      if (!real) return res.status(422).json({ message: "Tanggal jurnal tidak valid. Gunakan format tanggal yang benar (YYYY-MM-DD)." });
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
      if (chosen > today) return res.status(422).json({ message: "Tanggal jurnal tidak boleh melewati hari ini." });
      const lockMsg = await lockDateMessage(chosen);
      if (lockMsg) return res.status(422).json({ message: lockMsg });
    }
    const rows = await buildResults(await loadMatches({ ids }), { skipBankLock: !!chosen });
    const results = [];
    for (const id of ids) {
      const r = rows.find((x) => x.match_id === id);
      if (!r) { results.push({ match_id: id, ok: false, message: "Pencocokan tidak ditemukan atau sudah dibatalkan." }); continue; }
      if (r.state === "DONE") { results.push({ match_id: id, ok: false, message: `Sudah di GL (${r.journal_no}).` }); continue; }
      if (r.state === "VIA_SOURCE") { results.push({ match_id: id, ok: false, message: "Tidak perlu jurnal: sudah masuk GL lewat jurnal asalnya." }); continue; }
      if (r.state === "BLOCKED") { results.push({ match_id: id, ok: false, message: r.blockers[0] }); continue; }
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [[lock]] = await conn.query(`SELECT m.gl_journal_id, je.status FROM tr_recon_match m LEFT JOIN tr_journal_entries je ON je.id = m.gl_journal_id WHERE m.id = ? FOR UPDATE`, [id]).then(([x]) => [x]);
        if (lock?.gl_journal_id && lock.status === "POSTED") { await conn.rollback(); results.push({ match_id: id, ok: false, message: "Sudah di GL." }); continue; }
        const base = `JU-REK-M${id}`;
        const [[cnt]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_ref = ?`, [`MATCH-${id}`]).then(([x]) => [x]);
        const entryNo = cnt.n ? `${base}-v${cnt.n + 1}` : base;
        const total = toFixed2(r.lines.reduce((s, l) => s + l.debit, 0));
        const entryDate = chosen || r.date;
        const dmyStr = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
        const note = chosen && r.date && chosen !== r.date ? ` (mutasi bank ${dmyStr(r.date)}, dibukukan ${dmyStr(chosen)})` : "";
        const desc = `Rekonsiliasi ${r.outlet_name} — ${r.internal.map((i) => i.label).join(", ")}`.slice(0, 500 - note.length) + note;
        const [h] = await conn.query(
          `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
           VALUES (?, ?, ?, 'POSTED', ?, ?, 'REKONSILIASI', ?, ?, ?, NOW())`,
          [entryNo, entryDate, desc, total, actor, `MATCH-${id}`, r.outlet_id || null, actor]
        );
        for (let n = 0; n < r.lines.length; n++) {
          const l = r.lines[n];
          await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, [h.insertId, n + 1, l.account_id, l.debit, l.credit, String(l.memo || "").slice(0, 200), l.outlet_id]);
        }
        await conn.query(`UPDATE tr_recon_match SET gl_journal_id = ?, gl_at = NOW(), gl_by = ? WHERE id = ?`, [h.insertId, actor, id]);
        await conn.query(`INSERT INTO tr_recon_history (action, ref_type, ref_key, detail, user_id) VALUES ('APPROVE', 'MATCH', ?, ?, ?)`, [String(id), `Pencocokan #${id} ditransfer ke General Ledger (${entryNo})`, actor]);
        try {
          await conn.query(`INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`, [h.insertId, actor, JSON.stringify({ entry_no: entryNo, source: "REKONSILIASI", match_id: id })]);
        } catch { /* audit tidak menggagalkan */ }
        await conn.commit();
        results.push({ match_id: id, ok: true, entry_no: entryNo, message: `Ditransfer (${entryNo}).` });
      } catch (err) {
        await conn.rollback().catch(() => { });
        console.error("[transferResults]", err);
        results.push({ match_id: id, ok: false, message: `Gagal: ${err.message}` });
      } finally {
        conn.release();
      }
    }
    const okN = results.filter((x) => x.ok).length;
    const bad = results.length - okN;
    return res.status(okN ? 200 : 422).json({
      message: okN ? `${okN} hasil rekonsiliasi ditransfer ke General Ledger${bad ? `, ${bad} gagal` : ""}.` : results[0]?.message || "Tidak ada yang ditransfer.",
      done: okN, failed: bad, results,
    });
  } catch (err) {
    console.error("[transferResults]", err);
    return res.status(500).json({ message: "Gagal mentransfer ke General Ledger", error: err.message });
  }
}
