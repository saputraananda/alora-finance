import { pool, cleanoxPosPool, runWithBusiness } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { lockDateMessage } from "../../utils/dayLock.js";

// ════════════════════════════════════════════════════════════════════════════
// TRANSAKSI PENDAPATAN CLEANOX (cleanox_pos → jurnal alfi_cleanox)   — Tahap 3, aiAgent/cleanox.md
// Sumber: cleanox_pos (BACA SAJA). Satu jurnal per kejadian per nota:
//
//   Uang muka (DP, atau pembayaran saat nota belum lunas), tanggal bayar:
//       Dr Kas / Bank / Piutang QRIS / Piutang EDC / Piutang Afiliasi    Cr Uang Muka Pelanggan
//   Lunas (pendapatan diakui saat pelanggan lunas), tanggal lunas:
//       Dr pembayaran pelunasan (per metode) + Dr Uang Muka Pelanggan (DP sebelumnya)
//       Cr Pendapatan Jasa Cleaning (= tagihan akhir nota)
//
// Metode bayar → akun: Tunai → Kas; Transfer BSI → Bank BSI 1342; EDC → Piutang EDC; QRIS → Piutang QRIS;
// Transfer BCA (rekening BCA 5977 yang juga dipakai Waschen), Saldo E-Payment, Compensation → Piutang Afiliasi – Waschen;
// Collaboration (Rp0) → tidak dijurnal.
// Compensation hanya ditagihkan ke Waschen bila "outlet Waschen yang dikomplain" terisi; bila kosong → Perlu dicek.
// Nota dibatalkan tidak pernah diakui otomatis sebagai pendapatan: uang yang sudah diterima tetap Uang Muka dan notanya
// Perlu dicek (Finance memutuskan dikembalikan atau diakui lewat jurnal manual yang memuat nomor nota).
// Jurnal hanya untuk tanggal ≥ "tanggal mulai jurnal" (mst_app_setting.journal_start_date) dan < hari ini.
// ════════════════════════════════════════════════════════════════════════════

export const SOURCE = "CLEANOX";
export const START_KEY = "journal_start_date";

export const CLEANOX_ROLES = {
  KAS: { label: "Kas (Tunai)", code: "1-1101" },
  BANK: { label: "Bank (Transfer BSI 1342)", code: "1-1307" },
  PIUTANG_QRIS: { label: "Piutang QRIS", code: "1-1410" },
  PIUTANG_EDC: { label: "Piutang EDC", code: "1-1420" },
  PIUTANG_AFILIASI: { label: "Piutang Afiliasi – Waschen (Transfer BCA 5977, Saldo E-Payment, Compensation, porsi Waschen yang dibayar Cleanox)", code: "1-1440" },
  UTANG_AFILIASI: { label: "Utang Afiliasi – Waschen (porsi Cleanox yang dibayar Waschen)", code: "2-1400" },
  PENDAPATAN_BAGI_HASIL: { label: "Pendapatan Bagi Hasil Waschen (70%)", code: "4-1200" },
  UANG_MUKA_PELANGGAN: { label: "Uang Muka Pelanggan (DP)", code: "2-1300" },
  PENDAPATAN: { label: "Pendapatan Jasa Cleaning", code: "4-1100" },
};

const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));

// Metode bayar cleanox_pos → peran akun. undefined = tidak dikenal, null = tidak dijurnal (Collaboration).
export function methodRole(m) {
  if (!m) return undefined;
  const g = String(m.group || "").toLowerCase();
  const sub = String(m.sub_group || "").toUpperCase();
  if (g === "tunai") return "KAS";
  if (g === "transfer bank") return sub === "BSI" ? "BANK" : sub === "BCA" ? "PIUTANG_AFILIASI" : undefined;
  if (g === "edc") return "PIUTANG_EDC";
  if (g === "qris") return "PIUTANG_QRIS";
  if (g === "e-payment" || g === "compensation") return "PIUTANG_AFILIASI";
  if (g === "collaboration") return null;
  return undefined;
}

export async function getStartDate() {
  const [r] = await pool.query(`SELECT v FROM mst_app_setting WHERE k = ?`, [START_KEY]);
  const v = String(r[0]?.v || "").slice(0, 10);
  return isDate(v) ? v : null;
}

async function loadAccounts() {
  const [rows] = await pool.query(
    `SELECT m.role, a.id AS account_id, a.code, a.name FROM mst_account_map m
       JOIN mst_coa a ON a.id = m.account_id AND a.is_active = 1 AND a.is_header = 0`,
  );
  return Object.fromEntries(rows.map((r) => [r.role, r]));
}

export const isCompensation = (m) => String(m?.group || "").toLowerCase() === "compensation";
export const isCancelled = (t) => t?.status === "Cancelled";

// ── Data cleanox_pos ────────────────────────────────────────────────────────
async function loadSource(txIds = null) {
  const where = txIds ? "WHERE t.id IN (?)" : "";
  const [txs] = await cleanoxPosPool.query(
    `SELECT t.id, t.transaction_no, t.customer_name, t.customer_phone, t.status, t.payment_status, t.final_amount,
            t.subtotal_amount, t.discount_amount, t.transport_fee, t.notes, t.is_history_entry, t.compensation_complaint_outlet,
            DATE_FORMAT(t.service_date, '%Y-%m-%d %H:%i') AS service_date,
            DATE_FORMAT(t.payment_settled_date, '%Y-%m-%d') AS settled_date
       FROM tr_transactions t ${where}`,
    txIds ? [txIds] : [],
  );
  const ids = txs.map((t) => t.id);
  const [pays] = ids.length
    ? await cleanoxPosPool.query(
        `SELECT id, transaction_id, payment_kind, payment_method_id, amount, DATE_FORMAT(paid_date, '%Y-%m-%d') AS paid_date
           FROM tr_transaction_payments WHERE voided_at IS NULL AND transaction_id IN (?) ORDER BY paid_date, id`,
        [ids],
      )
    : [[]];
  const [methods] = await cleanoxPosPool.query("SELECT id, `group`, sub_group, code, name, label FROM mst_payment_method");
  return { txs, pays, methods: new Map(methods.map((m) => [Number(m.id), m])) };
}

// Jurnal CLEANOX yang masih berlaku (POSTED), per source_ref, beserta barisnya
async function loadJournals(refs = null) {
  const [heads] = await pool.query(
    `SELECT id, entry_no, source_ref, DATE_FORMAT(entry_date, '%Y-%m-%d') AS entry_date, total_amount
       FROM tr_journal_entries WHERE source_type = ? AND status = 'POSTED' AND reverses_entry_id IS NULL ${refs ? "AND source_ref IN (?)" : ""}`,
    refs ? [SOURCE, refs.length ? refs : [""]] : [SOURCE],
  );
  const byRef = new Map(heads.map((h) => [h.source_ref, { ...h, lines: [] }]));
  if (heads.length) {
    const [lines] = await pool.query(`SELECT entry_id, account_id, debit, credit FROM tr_journal_lines WHERE entry_id IN (?)`, [heads.map((h) => h.id)]);
    const byId = new Map([...byRef.values()].map((h) => [h.id, h]));
    lines.forEach((l) => byId.get(l.entry_id)?.lines.push(l));
  }
  return byRef;
}

// Sidik baris jurnal (akun + debit + kredit) untuk membandingkan jurnal tersimpan dengan data POS sekarang
const sig = (lines) =>
  lines
    .map((l) => `${l.account_id}:${toFixed2(l.debit).toFixed(2)}:${toFixed2(l.credit).toFixed(2)}`)
    .sort()
    .join("|");

// ── Susun kejadian (event) per nota ─────────────────────────────────────────
// key: CLX-DP-<id pembayaran> (uang muka) · CLX-LN-<id nota> (lunas)
function buildEvents(src, acc, journals, handled) {
  const paysBy = new Map();
  src.pays.forEach((p) => {
    if (!paysBy.has(p.transaction_id)) paysBy.set(p.transaction_id, []);
    paysBy.get(p.transaction_id).push(p);
  });
  const events = [];
  const need = (role, missing) => {
    const a = acc[role];
    if (!a) missing.add(role);
    return a || null;
  };
  const isComp = (p) => isCompensation(src.methods.get(Number(p.payment_method_id)));
  // Kompensasi tanpa outlet Waschen yang dikomplain tidak boleh masuk tagihan → kejadiannya ditahan
  const holdComp = (t, list, issues) => {
    if (String(t.compensation_complaint_outlet || "").trim()) return false;
    const total = list.filter(isComp).reduce((s, p) => s + Number(p.amount), 0);
    if (!(total > 0)) return false;
    issues.push(`Kompensasi Rp ${rp(total)} tanpa outlet Waschen yang dikomplain. Isi outletnya di POS Cleanox bila memang komplain Waschen, atau batalkan notanya`);
    return true;
  };
  const methodOf = (p, issues) => {
    const m = src.methods.get(Number(p.payment_method_id));
    const role = methodRole(m);
    if (role === undefined) issues.push(`Metode bayar "${m?.label || m?.name || p.payment_method_id}" belum dikenal (Rp ${rp(p.amount)})`);
    return { m, role, label: m?.label || m?.name || "-" };
  };

  for (const t of src.txs) {
    const cancelled = isCancelled(t);
    // Kompensasi pada nota batal bukan uang yang diterima
    const pays = (paysBy.get(t.id) || []).filter((p) => !(cancelled && isComp(p)));
    const lunas = t.payment_status === "lunas" && !cancelled;
    // Nota batal yang pendapatannya sudah terlanjur dijurnal → jurnal itu dibalik dulu, baru uangnya dicatat sebagai uang muka
    const waitReversal = cancelled && journals.has(`CLX-LN-${t.id}`);
    // Pembayaran yang dicatat sebagai uang muka: DP, nota belum lunas, atau sudah terlanjur dijurnal sebagai uang muka
    const asDeposit = (p) => p.payment_kind === "dp" || (!lunas && !waitReversal) || journals.has(`CLX-DP-${p.id}`);
    for (const p of pays.filter(asDeposit)) {
      const issues = [];
      const missing = new Set();
      const { role, label } = methodOf(p, issues);
      const hold = holdComp(t, [p], issues);
      const amount = toFixed2(p.amount);
      const lines = [];
      if (amount > 0 && role && !hold) {
        lines.push({ account: need(role, missing), debit: amount, credit: 0, memo: `${t.transaction_no} · ${label}` });
        lines.push({ account: need("UANG_MUKA_PELANGGAN", missing), debit: 0, credit: amount, memo: `Uang muka ${t.transaction_no} · ${t.customer_name || "-"}` });
      }
      events.push({ key: `CLX-DP-${p.id}`, kind: "DP", tx: t, date: p.paid_date, amount, lines, issues, missing: [...missing], label: `Uang muka ${label}`, hold });
    }
    if (!lunas) {
      const money = toFixed2(pays.reduce((s, p) => s + Number(p.amount), 0));
      if (cancelled && !waitReversal && money > 0 && !handled.has(t.id)) {
        const msg = `Nota dibatalkan tetapi uang Rp ${rp(money)} sudah diterima (tercatat sebagai Uang Muka). Bila dikembalikan: jurnal manual Uang Muka (debit) ke Kas/Bank; bila tetap diakui: Uang Muka (debit) ke Pendapatan. Tulis nomor nota di keterangan jurnal`;
        events.push({ key: `CLX-BTL-${t.id}`, kind: "BATAL", tx: t, date: pays.map((p) => p.paid_date).sort().pop() || null, amount: money, lines: [], issues: [msg], missing: [], label: "Nota dibatalkan" });
      }
      continue;
    }

    const issues = [];
    const missing = new Set();
    const deposits = pays.filter(asDeposit);
    const direct = pays.filter((p) => !asDeposit(p));
    const hold = holdComp(t, direct, issues);
    const revenue = toFixed2(t.final_amount);
    const paid = toFixed2(pays.reduce((s, p) => s + Number(p.amount), 0));
    if (Math.abs(paid - revenue) > 0.5) issues.push(`Total pembayaran Rp ${rp(paid)} tidak sama dengan tagihan Rp ${rp(revenue)}`);
    const date = t.settled_date || pays.map((p) => p.paid_date).sort().pop() || null;
    if (!date) issues.push("Nota lunas tanpa tanggal lunas maupun pembayaran");
    const lines = [];
    const byRole = new Map();
    for (const p of direct) {
      const { role, label } = methodOf(p, issues);
      if (!role || !(Number(p.amount) > 0)) continue;
      if (!byRole.has(role)) byRole.set(role, { amount: 0, labels: new Set() });
      const g = byRole.get(role);
      g.amount = toFixed2(g.amount + Number(p.amount));
      g.labels.add(label);
    }
    for (const [role, g] of byRole) lines.push({ account: need(role, missing), debit: g.amount, credit: 0, memo: `${t.transaction_no} · ${[...g.labels].join(", ")}` });
    const dpTotal = toFixed2(deposits.reduce((s, p) => s + Number(p.amount), 0));
    if (dpTotal > 0) lines.push({ account: need("UANG_MUKA_PELANGGAN", missing), debit: dpTotal, credit: 0, memo: `Uang muka ${t.transaction_no} dipakai` });
    if (revenue > 0) lines.push({ account: need("PENDAPATAN", missing), debit: 0, credit: revenue, memo: `Pendapatan ${t.transaction_no} · ${t.customer_name || "-"}` });
    // Selisih kecil (pembulatan ≤ Rp0,5) ikut ke pendapatan supaya seimbang
    const diff = toFixed2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
    if (diff && Math.abs(diff) <= 0.5 && revenue > 0) lines[lines.length - 1].credit = toFixed2(lines[lines.length - 1].credit + diff);
    events.push({ key: `CLX-LN-${t.id}`, kind: "LUNAS", tx: t, date, amount: revenue, lines: hold ? [] : lines, issues, missing: [...missing], label: "Lunas · pendapatan", hold });
  }
  return events;
}

// Status satu kejadian
//   DIJURNAL · BERUBAH (data POS beda dengan jurnal) · SIAP (akan dijurnal otomatis) · MENUNGGU (hari ini, dijurnal malam nanti)
//   PERLU_DICEK (gagal validasi) · TIDAK_PERLU (Rp0) · SEBELUM_MULAI · BELUM_AKTIF (tanggal mulai belum diatur) · TERKUNCI
function eventStatus(ev, journal, start, lockBefore) {
  const lines = ev.lines.map((l) => ({ account_id: l.account?.account_id, debit: l.debit, credit: l.credit }));
  if (journal) return sig(journal.lines) === sig(lines) && journal.entry_date === ev.date ? "DIJURNAL" : "BERUBAH";
  if (!ev.lines.length && !ev.issues.length) return "TIDAK_PERLU";
  if (!start) return "BELUM_AKTIF";
  if (!ev.date || ev.date < start) return ev.issues.length ? "PERLU_DICEK" : "SEBELUM_MULAI";
  if (ev.issues.length || ev.missing.length) return "PERLU_DICEK";
  if (lockBefore && ev.date <= lockBefore) return "TERKUNCI";
  if (ev.date >= todayWib()) return "MENUNGGU";
  return "SIAP";
}

async function lockBeforeDate() {
  const [r] = await pool.query(`SELECT v FROM mst_app_setting WHERE k = 'lock_before_date'`);
  const v = String(r[0]?.v || "").slice(0, 10);
  return isDate(v) ? v : null;
}

// Nota batal yang uangnya sudah diputuskan Finance: ada jurnal manual yang memuat nomor notanya
async function handledCancelled(txs) {
  const list = txs.filter(isCancelled);
  if (!list.length) return new Set();
  const [rows] = await pool.query(
    `SELECT description FROM tr_journal_entries WHERE source_type = 'MANUAL' AND status = 'POSTED' AND reverses_entry_id IS NULL
        AND (${list.map(() => "description LIKE ?").join(" OR ")})`,
    list.map((t) => `%${t.transaction_no}%`),
  );
  return new Set(list.filter((t) => rows.some((r) => String(r.description).includes(t.transaction_no))).map((t) => t.id));
}

// Hitung semua kejadian (opsional: nota tertentu) lengkap dengan status & jurnalnya
export async function computeCleanox(txIds = null) {
  const [src, acc, start, lockBefore] = await Promise.all([loadSource(txIds), loadAccounts(), getStartDate(), lockBeforeDate()]);
  const journals = await loadJournals();
  const handled = await handledCancelled(src.txs);
  const events = buildEvents(src, acc, journals, handled).map((ev) => {
    const journal = journals.get(ev.key) || null;
    return { ...ev, journal, status: eventStatus(ev, journal, start, lockBefore) };
  });
  // Jurnal yang kejadiannya sudah hilang di POS (pembayaran dibatalkan / nota tidak lagi lunas) → BERUBAH
  const keys = new Set(events.map((e) => e.key));
  const txById = new Map(src.txs.map((t) => [t.id, t]));
  const orphanRefs = [...journals.keys()].filter((ref) => !keys.has(ref));
  // Pembayaran uang muka yang sudah dibatalkan (voided) tidak ikut loadSource → cari notanya langsung
  const dpIds = orphanRefs.map((r) => r.match(/^CLX-DP-(\d+)$/)?.[1]).filter(Boolean).map(Number);
  const [dpRows] = dpIds.length ? await cleanoxPosPool.query(`SELECT id, transaction_id FROM tr_transaction_payments WHERE id IN (?)`, [dpIds]) : [[]];
  const dpTx = new Map(dpRows.map((r) => [Number(r.id), Number(r.transaction_id)]));
  for (const ref of orphanRefs) {
    const j = journals.get(ref);
    const m = ref.match(/^CLX-(DP|LN)-(\d+)$/);
    let tx = null;
    if (m?.[1] === "LN") tx = txById.get(Number(m[2])) || null;
    if (m?.[1] === "DP") tx = txById.get(dpTx.get(Number(m[2]))) || null;
    if (txIds && !tx) continue; // jurnal nota lain
    events.push({ key: ref, kind: m?.[1] === "DP" ? "DP" : "LUNAS", tx, date: j.entry_date, amount: toFixed2(j.total_amount), lines: [], issues: [isCancelled(tx) ? "Nota dibatalkan di POS Cleanox; jurnal ini perlu dibalik" : "Kejadian ini sudah tidak ada di POS Cleanox"], missing: [], label: "Tidak ada lagi di POS", journal: j, status: "BERUBAH", orphan: true });
  }
  return { events, start, src };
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

// Jurnalkan satu kejadian. Status BERUBAH → jurnal lama dibalik lalu dibuat ulang (bila kejadiannya masih ada).
async function postEvent(ev, actorId) {
  if (!["SIAP", "BERUBAH"].includes(ev.status)) return { ok: false, message: `Status ${ev.status}` };
  // Kejadian ditahan yang sudah terlanjur dijurnal → hanya dibalik
  const reverseOnly = ev.orphan || (ev.hold && ev.status === "BERUBAH");
  if (!reverseOnly && (ev.issues.length || ev.missing.length)) {
    return { ok: false, message: ev.issues[0] || `Pemetaan akun belum lengkap: ${ev.missing.map((r) => CLEANOX_ROLES[r]?.label || r).join(", ")}` };
  }
  const lockMsg = (ev.lines.length ? await lockDateMessage(ev.date) : null) || (ev.journal ? await lockDateMessage(ev.journal.entry_date) : null);
  if (lockMsg) return { ok: false, message: lockMsg };
  const debit = toFixed2(ev.lines.reduce((s, l) => s + l.debit, 0));
  const credit = toFixed2(ev.lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(debit - credit) > 0.001) return { ok: false, message: "Jurnal tidak seimbang" };

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Cegah dobel: kunci jurnal aktif dengan referensi yang sama
    const [cur] = await conn.query(
      `SELECT id FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? AND status = 'POSTED' AND reverses_entry_id IS NULL FOR UPDATE`,
      [SOURCE, ev.key],
    );
    if (ev.status === "SIAP" && cur.length) { await conn.rollback(); return { ok: false, message: "Sudah dijurnal" }; }
    let reversed = null;
    if (ev.status === "BERUBAH") {
      if (!cur.length || cur[0].id !== ev.journal?.id) { await conn.rollback(); return { ok: false, message: "Jurnal sudah berubah, muat ulang halaman" }; }
      reversed = await reverseJournal(conn, cur[0].id, actorId, "data POS Cleanox diperbarui");
    }
    let entryNo = null;
    if (!reverseOnly && ev.lines.length) {
      const base = ev.kind === "DP" ? `JU-${ev.tx.transaction_no}-DP${ev.key.split("-").pop()}` : `JU-${ev.tx.transaction_no}`;
      const [[cnt]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_type = ? AND source_ref = ?`, [SOURCE, ev.key]);
      entryNo = Number(cnt.n) === 0 ? base : `${base}-v${Number(cnt.n) + 1}`;
      const desc = ev.kind === "DP"
        ? `Uang muka ${ev.tx.transaction_no} · ${ev.tx.customer_name || "-"}`
        : `Pendapatan Cleanox ${ev.tx.transaction_no} · ${ev.tx.customer_name || "-"} (lunas)`;
      const [h] = await conn.query(
        `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref)
         VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?)`,
        [entryNo, ev.date, desc, debit, actorId, SOURCE, ev.key],
      );
      for (let i = 0; i < ev.lines.length; i++) {
        const l = ev.lines[i];
        await conn.query(
          `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?)`,
          [h.insertId, i + 1, l.account.account_id, l.debit, l.credit, l.memo],
        );
      }
    }
    await conn.commit();
    return { ok: true, entry_no: entryNo, reversed_no: reversed };
  } catch (err) {
    await conn.rollback();
    return { ok: false, message: err.message };
  } finally {
    conn.release();
  }
}

// Jurnal otomatis: semua kejadian SIAP (tanggal ≥ tanggal mulai, sudah lewat, valid). BERUBAH tidak otomatis (Finance memeriksa dulu).
export async function autoPostCleanox(actorId = null) {
  const { events } = await computeCleanox();
  let posted = 0;
  const failed = [];
  for (const ev of events.filter((e) => e.status === "SIAP").sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const r = await postEvent(ev, actorId);
    if (r.ok) posted += 1;
    else failed.push(`${ev.tx?.transaction_no}: ${r.message}`);
  }
  return { posted, failed };
}

// Dipanggil jadwal malam (di luar permintaan → jalankan dalam konteks bisnis Cleanox)
export async function runCleanoxNightly() {
  try {
    const r = await runWithBusiness("cleanox", () => autoPostCleanox(null));
    if (r.posted || r.failed.length) console.log(`[cleanoxSync] ${r.posted} jurnal otomatis${r.failed.length ? `, gagal: ${r.failed.slice(0, 5).join("; ")}` : ""}`);
  } catch (err) {
    console.error("[cleanoxSync] gagal:", err.message);
  }
}

// ── Tampilan ───────────────────────────────────────────────────────────────
const STATUS_RANK = ["PERLU_DICEK", "BERUBAH", "TERKUNCI", "SIAP", "MENUNGGU", "BELUM_AKTIF", "SEBELUM_MULAI", "DIJURNAL", "TIDAK_PERLU"];
// Ringkasan status jurnal satu nota = status kejadian paling "mendesak"
function txJournalSummary(evs) {
  if (!evs.length) return { status: "BELUM_LUNAS", entries: [] };
  const status = STATUS_RANK.find((s) => evs.some((e) => e.status === s)) || evs[0].status;
  return { status, entries: evs.filter((e) => e.journal).map((e) => ({ id: e.journal.id, entry_no: e.journal.entry_no })) };
}

const evView = (e) => ({
  key: e.key,
  kind: e.kind,
  label: e.label,
  date: e.date,
  amount: e.amount,
  status: e.status,
  issues: [...e.issues, ...e.missing.map((r) => `Pemetaan akun belum diisi: ${CLEANOX_ROLES[r]?.label || r}`)],
  journal: e.journal ? { id: e.journal.id, entry_no: e.journal.entry_no, entry_date: e.journal.entry_date } : null,
  lines: e.lines.map((l) => ({ account_code: l.account?.code || null, account_name: l.account?.name || null, debit: l.debit, credit: l.credit, memo: l.memo })),
});

// GET /cleanox/transactions?from=&to=&q=&paystatus=&journal=&page=
export async function getCleanoxTransactions(req, res) {
  try {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to)) return res.status(422).json({ message: "Periode tidak valid." });
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = [10, 25, 100].includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const q = String(req.query.q || "").trim();
    const conds = ["t.service_date >= ?", "t.service_date < DATE_ADD(?, INTERVAL 1 DAY)"];
    const params = [from, to];
    if (q) { conds.push("(t.transaction_no LIKE ? OR t.customer_name LIKE ? OR t.customer_phone LIKE ?)"); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    if (["lunas", "dp", "belum_lunas"].includes(req.query.paystatus)) { conds.push("t.payment_status = ?"); params.push(req.query.paystatus); }
    const [rows] = await cleanoxPosPool.query(
      `SELECT t.id, t.transaction_no, t.customer_name, t.customer_phone, t.status, t.payment_status, t.final_amount, t.paid_amount,
              DATE_FORMAT(t.service_date, '%Y-%m-%d %H:%i') AS service_date, DATE_FORMAT(t.payment_settled_date, '%Y-%m-%d') AS settled_date,
              (SELECT GROUP_CONCAT(DISTINCT COALESCE(pm.label, pm.name) SEPARATOR ', ') FROM tr_transaction_payments p
                 LEFT JOIN mst_payment_method pm ON pm.id = p.payment_method_id WHERE p.transaction_id = t.id AND p.voided_at IS NULL) AS methods
         FROM tr_transactions t WHERE ${conds.join(" AND ")} ORDER BY t.service_date DESC, t.id DESC`,
      params,
    );
    const { events, start } = rows.length ? await computeCleanox(rows.map((r) => r.id)) : { events: [], start: await getStartDate() };
    const evBy = new Map();
    events.forEach((e) => { if (!e.tx) return; if (!evBy.has(e.tx.id)) evBy.set(e.tx.id, []); evBy.get(e.tx.id).push(e); });
    let list = rows.map((r) => ({ ...r, final_amount: toFixed2(r.final_amount), paid_amount: toFixed2(r.paid_amount), journal: txJournalSummary(evBy.get(r.id) || []) }));
    if (req.query.journal === "cek") list = list.filter((r) => ["PERLU_DICEK", "BERUBAH"].includes(r.journal.status));
    const summary = {
      count: list.length,
      total: toFixed2(list.filter((r) => r.status !== "Cancelled").reduce((s, r) => s + r.final_amount, 0)),
      paid: toFixed2(list.reduce((s, r) => s + r.paid_amount, 0)),
      need_check: list.filter((r) => ["PERLU_DICEK", "BERUBAH"].includes(r.journal.status)).length,
    };
    const totalPages = Math.max(1, Math.ceil(list.length / limit));
    return res.json({
      start_date: start,
      summary,
      rows: list.slice((page - 1) * limit, page * limit),
      pagination: { page, total: list.length, totalPages },
    });
  } catch (err) {
    console.error("[getCleanoxTransactions]", err);
    return res.status(500).json({ message: "Gagal mengambil transaksi Cleanox", error: err.message });
  }
}

// GET /cleanox/transactions/:id — rincian nota, pembayaran, dan jurnalnya
export async function getCleanoxTransaction(req, res) {
  try {
    const id = Number(req.params.id);
    const { events, start, src } = await computeCleanox([id]);
    const t = src.txs[0];
    if (!t) return res.status(404).json({ message: "Nota tidak ditemukan." });
    const [items] = await cleanoxPosPool.query(
      `SELECT i.id, COALESCE(s.name, '-') AS service_name, i.qty, i.meter, i.unit_label, i.final_price_snapshot AS price, i.line_total
         FROM tr_transaction_items i LEFT JOIN mst_services s ON s.id = i.service_id WHERE i.transaction_id = ? ORDER BY i.id`,
      [id],
    );
    const payments = src.pays.map((p) => {
      const m = src.methods.get(Number(p.payment_method_id));
      return { id: p.id, kind: p.payment_kind, date: p.paid_date, amount: toFixed2(p.amount), method: m?.label || m?.name || "-" };
    });
    return res.json({
      start_date: start,
      transaction: { ...t, final_amount: toFixed2(t.final_amount), subtotal_amount: toFixed2(t.subtotal_amount), discount_amount: toFixed2(t.discount_amount), transport_fee: toFixed2(t.transport_fee) },
      items: items.map((i) => ({ ...i, price: toFixed2(i.price), line_total: toFixed2(i.line_total) })),
      payments,
      events: events.map(evView),
    });
  } catch (err) {
    console.error("[getCleanoxTransaction]", err);
    return res.status(500).json({ message: "Gagal mengambil nota Cleanox", error: err.message });
  }
}

// POST /cleanox/transactions/:id/journal — jurnalkan / perbarui jurnal satu nota (kejadian SIAP & BERUBAH)
export async function journalCleanoxTransaction(req, res) {
  try {
    const id = Number(req.params.id);
    const done = [];
    // Dua putaran: setelah jurnal pendapatan nota batal dibalik, uang muka penggantinya langsung dibuat
    for (let pass = 0; pass < 2; pass++) {
      const { events } = await computeCleanox([id]);
      const todo = events.filter((e) => (pass ? e.status === "SIAP" : ["SIAP", "BERUBAH"].includes(e.status)));
      if (!todo.length) break;
      for (const ev of todo) {
        const r = await postEvent(ev, req.user?.id || null);
        if (!r.ok) return res.status(422).json({ message: r.message, done });
        done.push(r.entry_no ? (r.reversed_no ? `${r.entry_no} (jurnal lama dibalik: ${r.reversed_no})` : r.entry_no) : `jurnal lama dibalik: ${r.reversed_no}`);
      }
    }
    if (!done.length) return res.status(422).json({ message: "Tidak ada jurnal yang perlu dibuat atau diperbarui." });
    return res.json({ message: `Selesai: ${done.join("; ")}.` });
  } catch (err) {
    console.error("[journalCleanoxTransaction]", err);
    return res.status(500).json({ message: "Gagal membuat jurnal", error: err.message });
  }
}

// GET /cleanox/journal-settings · PUT {start_date} → simpan lalu langsung jurnalkan yang sudah siap
export async function getCleanoxJournalSettings(_req, res) {
  try {
    return res.json({ start_date: await getStartDate() });
  } catch (err) {
    return res.status(500).json({ message: "Gagal membaca pengaturan", error: err.message });
  }
}

export async function saveCleanoxJournalSettings(req, res) {
  try {
    const d = String(req.body?.start_date || "").slice(0, 10);
    if (!isDate(d)) return res.status(422).json({ message: "Tanggal mulai tidak valid." });
    await pool.query(`INSERT INTO mst_app_setting (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)`, [START_KEY, d]);
    const r = await autoPostCleanox(req.user?.id || null);
    const tail = r.failed.length ? ` ${r.failed.length} nota perlu dicek.` : "";
    return res.json({ message: `Tanggal mulai disimpan. ${r.posted} jurnal dibuat otomatis.${tail}`, ...r });
  } catch (err) {
    console.error("[saveCleanoxJournalSettings]", err);
    return res.status(500).json({ message: "Gagal menyimpan tanggal mulai", error: err.message });
  }
}
