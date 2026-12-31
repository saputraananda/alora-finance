import { pool, safeQuery, myWaschenPool } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { lockedOutlets, dayLockMessage, lockDateMessage } from "../../utils/dayLock.js";
import { loadOutletOverrides } from "../../utils/accountResolver.js";
import crypto from "crypto";
import { loadStartDates, beforeStart, startMessage } from "../../utils/outletStart.js";
import { activeNota, voidNota } from "../../utils/notaActive.js";
import { revenueOnRecon, RECON_ROLES } from "../../utils/revenueOnRecon.js";

// ════════════════════════════════════════════════════════════════════════════
// INTEGRASI POS (my-waschen → Jurnal alfi)
// Sumber data: DB my-waschen (BACA SAJA). Hasil: satu jurnal per outlet per hari.
//
//   Pendapatan diakui saat nota dibuat (order_date):
//       Dr Piutang Usaha            Cr Pendapatan Layanan
//   Pembayaran yang masuk hari itu (tr_payment_log):
//       Dr Kas / Bank / Piutang QRIS / Piutang EDC / Deposit Member
//       Cr Piutang Usaha
// ════════════════════════════════════════════════════════════════════════════

// Peran akun → akun COA bawaan (kode). Bisa diganti lewat tabel mst_account_map.
export const ROLES = {
  KAS: { label: "Kas (Tunai)", code: "1-1201" },
  BANK: { label: "Bank (Transfer Bank)", code: "1-1301" },
  PIUTANG_QRIS: { label: "Piutang QRIS", code: "1-1410" },
  PIUTANG_EDC: { label: "Piutang EDC", code: "1-1420" },
  PIUTANG_USAHA: { label: "Piutang Usaha (Nota)", code: "1-1401" },
  DEPOSIT_MEMBER: { label: "Deposit Member", code: "2-1200" },
  SALDO_GRATIS: { label: "Pemakaian saldo Kompensasi / Partnership / KOL", code: "6-2400" },
  SALDO_DEPOSIT: { label: "Pemakaian saldo Deposit (non-member)", code: "2-1200" },
  PENDAPATAN: { label: "Pendapatan Layanan (bawaan)", code: "4-1100" },
  PENDAPATAN_B2B: { label: "Pendapatan B2B / Event", code: "4-1200" },
  // Bawaan sama dengan Pendapatan Layanan agar angka tidak berubah sampai finance memetakan akun sendiri
  PENDAPATAN_KECEPATAN: { label: "Pendapatan Ekspres (biaya kecepatan)", code: "4-1100" },
  DISKON_PENJUALAN: { label: "Diskon Penjualan", code: "4-1100" },
  BIAYA_REFUND: { label: "Biaya Refund (Refund Pendapatan)", code: "6-2210" },
  BONUS_DEPOSIT: { label: "Beban Bonus Deposit (bonus top up membership)", code: "6-2410" },
};

// Peran sisi pembayaran (urutan tampil)
const PAYMENT_ROLES = ["KAS", "BANK", "PIUTANG_QRIS", "PIUTANG_EDC", "DEPOSIT_MEMBER", "SALDO_GRATIS", "SALDO_DEPOSIT"];

export function methodToRole(method = "") {
  const m = String(method).trim().toLowerCase();
  if (m.startsWith("tunai")) return "KAS";
  if (m.startsWith("transfer")) return "BANK";
  if (m.startsWith("qris")) return "PIUTANG_QRIS";
  if (m.startsWith("edc")) return "PIUTANG_EDC";
  // Hanya saldo member yang memotong akun Deposit Member
  if (/^potong saldo (kompensasi|partnership|kol)\b/.test(m)) return "SALDO_GRATIS";
  if (/^potong saldo deposit\b/.test(m)) return "SALDO_DEPOSIT";
  if (m.startsWith("potong saldo")) return "DEPOSIT_MEMBER";
  return null;
}

export async function loadAccountMap() {
  const [rows] = await pool.query(
    `SELECT m.role, m.account_id, a.code, a.name
     FROM mst_account_map m LEFT JOIN mst_coa a ON a.id = m.account_id`
  );
  const map = {};
  rows.forEach((r) => (map[r.role] = r));
  return map;
}

function isValidDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

// ── Hitung data POS satu hari untuk semua outlet ────────────────────────
export async function computeDay(date) {
  const [outlets] = await myWaschenPool.query(
    `SELECT * FROM mst_outlet ORDER BY id`
  );

  const [revRows] = await myWaschenPool.query(
    `SELECT outlet_id, COUNT(*) AS notes, COALESCE(SUM(grand_total), 0) AS revenue,
            COALESCE(SUM(speed_surcharge), 0) AS surcharge, COALESCE(SUM(discount_amount), 0) AS discount,
            COALESCE(SUM(total_weight_kg), 0) AS kg
     FROM tr_transaction
     WHERE order_date >= ? AND order_date < DATE_ADD(?, INTERVAL 1 DAY)
       AND ${activeNota("")}
     GROUP BY outlet_id`,
    [date, date]
  );

  // Rincian pendapatan per kategori layanan (grand_total = Σ rincian + biaya kecepatan − diskon)
  const [partRows] = await myWaschenPool.query(
    `SELECT t.outlet_id, sv.category_id, COALESCE(sc.name, 'Tanpa kategori') AS category_name, SUM(d.subtotal) AS amount
     FROM tr_transaction_detail d
     JOIN tr_transaction t ON t.id = d.transaction_id
     LEFT JOIN mst_service sv ON sv.id = d.service_id
     LEFT JOIN mst_service_category sc ON sc.id = sv.category_id
     WHERE t.order_date >= ? AND t.order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${activeNota("t")}
     GROUP BY t.outlet_id, sv.category_id, sc.name`,
    [date, date]
  );
  const [svcMapRows] = await pool.query(
    `SELECT m.category_id, m.account_id, a.code, a.name
     FROM mst_service_account_map m LEFT JOIN mst_coa a ON a.id = m.account_id AND a.is_active = 1 AND a.is_header = 0`
  );
  const svcMap = new Map(svcMapRows.map((r) => [Number(r.category_id), r]));
  const partsBy = new Map();
  partRows.forEach((r) => {
    const k = Number(r.outlet_id);
    if (!partsBy.has(k)) partsBy.set(k, []);
    const m = r.category_id != null ? svcMap.get(Number(r.category_id)) : null;
    partsBy.get(k).push({
      category_id: r.category_id == null ? null : Number(r.category_id),
      category_name: r.category_name,
      amount: toFixed2(r.amount),
      account: m && m.code ? { account_id: m.account_id, code: m.code, name: m.name } : null,
    });
  });

  const [payRows] = await myWaschenPool.query(
    `SELECT t.outlet_id, l.payment_method, COALESCE(SUM(l.amount), 0) AS amount
     FROM tr_payment_log l
     JOIN tr_transaction t ON t.id = l.transaction_id
     WHERE l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       AND l.log_type IN ('DP', 'Lunas', 'Pelunasan')
       AND ${activeNota("t")}
     GROUP BY t.outlet_id, l.payment_method`,
    [date, date]
  );

  // Validasi: nomor nota dobel & pembayaran tanpa metode bayar
  const [dupRows] = await myWaschenPool.query(
    `SELECT outlet_id, order_no, COUNT(*) AS n
     FROM tr_transaction
     WHERE order_date >= ? AND order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${activeNota("")}
     GROUP BY outlet_id, order_no HAVING COUNT(*) > 1`,
    [date, date]
  );
  const [noMethodRows] = await myWaschenPool.query(
    `SELECT t.outlet_id, t.order_no, l.amount
     FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
     WHERE l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       AND l.log_type IN ('DP', 'Lunas', 'Pelunasan') AND ${activeNota("t")}
       AND (l.payment_method IS NULL OR TRIM(l.payment_method) = '')
     LIMIT 100`,
    [date, date]
  );
  const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
  const issuesBy = new Map();
  const pushIssue = (oid, issue) => {
    const k = Number(oid);
    if (!issuesBy.has(k)) issuesBy.set(k, []);
    issuesBy.get(k).push(issue);
  };
  dupRows.forEach((r) => pushIssue(r.outlet_id, { type: "DUP_NOTA", order_no: r.order_no, text: `Nomor nota ${r.order_no} dobel (${r.n}x)` }));
  noMethodRows.forEach((r) =>
    pushIssue(r.outlet_id, { type: "NO_METHOD", order_no: r.order_no, text: `Nota ${r.order_no} senilai ${rp(r.amount)} tidak punya metode bayar` })
  );

  // Aturan baru (pendapatan dijurnal setelah rekon): jurnal POS hanya memuat bagian nota yang belum dibayar pada hari nota dibuat
  const unpaidBy = new Map();
  if (revenueOnRecon(date)) {
    const [notes] = await myWaschenPool.query(
      `SELECT id, outlet_id, grand_total, speed_surcharge, discount_amount FROM tr_transaction
       WHERE order_date >= ? AND order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${activeNota("")}`,
      [date, date]
    );
    const ids = notes.map((n) => Number(n.id));
    const [paidRows] = ids.length
      ? await myWaschenPool.query(
          `SELECT transaction_id AS tx, payment_method, COALESCE(SUM(amount), 0) AS amount FROM tr_payment_log
           WHERE transaction_id IN (?) AND created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) AND log_type IN ('DP', 'Lunas', 'Pelunasan')
           GROUP BY transaction_id, payment_method`,
          [ids, date, date]
        )
      : [[]];
    const paidTx = new Map();
    paidRows.forEach((p) => {
      if (RECON_ROLES.includes(methodToRole(p.payment_method))) paidTx.set(Number(p.tx), toFixed2((paidTx.get(Number(p.tx)) || 0) + Number(p.amount)));
    });
    const [dRows] = ids.length
      ? await myWaschenPool.query(
          `SELECT d.transaction_id AS tx, sv.category_id, COALESCE(sc.name, 'Tanpa kategori') AS category_name, SUM(d.subtotal) AS amount
           FROM tr_transaction_detail d LEFT JOIN mst_service sv ON sv.id = d.service_id LEFT JOIN mst_service_category sc ON sc.id = sv.category_id
           WHERE d.transaction_id IN (?) GROUP BY d.transaction_id, sv.category_id, sc.name`,
          [ids]
        )
      : [[]];
    const detBy = new Map();
    dRows.forEach((r) => { const k = Number(r.tx); if (!detBy.has(k)) detBy.set(k, []); detBy.get(k).push(r); });
    for (const n of notes) {
      const gt = toFixed2(n.grand_total);
      if (!(gt > 0)) continue;
      const u = Math.max(0, gt - (paidTx.get(Number(n.id)) || 0)) / gt;
      const o = Number(n.outlet_id);
      if (!unpaidBy.has(o)) unpaidBy.set(o, { revenue: 0, surcharge: 0, discount: 0, notes: 0, parts: new Map() });
      const g = unpaidBy.get(o);
      if (u > 0) g.notes += 1;
      g.revenue = toFixed2(g.revenue + gt * u);
      g.surcharge = toFixed2(g.surcharge + toFixed2(n.speed_surcharge) * u);
      g.discount = toFixed2(g.discount + toFixed2(n.discount_amount) * u);
      for (const p of detBy.get(Number(n.id)) || []) {
        const key = p.category_id == null ? "null" : String(p.category_id);
        const cur = g.parts.get(key) || { category_id: p.category_id == null ? null : Number(p.category_id), category_name: p.category_name, amount: 0 };
        cur.amount = toFixed2(cur.amount + Number(p.amount) * u);
        g.parts.set(key, cur);
      }
    }
  }

  const revByOutlet = new Map(revRows.map((r) => [Number(r.outlet_id), r]));
  const payByOutlet = new Map();
  payRows.forEach((r) => {
    const k = Number(r.outlet_id);
    if (!payByOutlet.has(k)) payByOutlet.set(k, []);
    payByOutlet.get(k).push(r);
  });

  return outlets.map((o) => {
    const rev = revByOutlet.get(Number(o.id));
    const revenue = toFixed2(rev?.revenue || 0);
    const pay = {};
    PAYMENT_ROLES.forEach((r) => (pay[r] = 0));
    const unmapped = [];
    const issues = [...(issuesBy.get(Number(o.id)) || [])];
    for (const p of payByOutlet.get(Number(o.id)) || []) {
      const role = methodToRole(p.payment_method);
      const amt = toFixed2(p.amount);
      if (!role) {
        unmapped.push({ method: p.payment_method, amount: amt });
        // metode kosong sudah dilaporkan per nota di atas
        if (String(p.payment_method ?? "").trim()) {
          issues.push({ type: "UNKNOWN_METHOD", method: p.payment_method, text: `Metode bayar "${p.payment_method}" belum dikenal (Rp ${rp(amt)})` });
        }
      } else pay[role] = toFixed2(pay[role] + amt);
    }
    const paymentsTotal = toFixed2(PAYMENT_ROLES.reduce((s, r) => s + pay[r], 0));
    const isEvent = Number(o.is_event ?? o.is_drop_point) === 1; // event (POS lama) atau drop point (POS baru)
    const revenueParts = partsBy.get(Number(o.id)) || [];
    // Kategori layanan yang belum dipetakan ke akun → gagal validasi (outlet Event memakai akun B2B, tidak perlu)
    if (!isEvent) {
      revenueParts
        .filter((p) => !p.account && p.amount)
        .forEach((p) =>
          issues.push({
            type: "UNMAPPED_SERVICE",
            category_id: p.category_id,
            text: `Kategori layanan "${p.category_name}" belum dipetakan ke akun pendapatan (Rp ${rp(p.amount)})`,
          })
        );
    }
    let unpaid = null;
    if (revenueOnRecon(date)) {
      const g = unpaidBy.get(Number(o.id));
      unpaid = {
        revenue: toFixed2(g?.revenue || 0),
        surcharge: toFixed2(g?.surcharge || 0),
        discount: toFixed2(g?.discount || 0),
        notes_count: g?.notes || 0,
        revenue_parts: [...(g?.parts.values() || [])].filter((p) => p.amount > 0.004).map((p) => {
          const m = p.category_id != null ? svcMap.get(Number(p.category_id)) : null;
          return { ...p, account: m && m.code ? { account_id: m.account_id, code: m.code, name: m.name } : null };
        }),
      };
    }
    return {
      unpaid,
      outlet_id: Number(o.id),
      outlet_name: o.name,
      outlet_code: o.outlet_code,
      is_event: isEvent,
      notes_count: Number(rev?.notes || 0),
      volume_kg: toFixed2(rev?.kg || 0),
      revenue_parts: revenueParts,
      surcharge: toFixed2(rev?.surcharge || 0),
      discount: toFixed2(rev?.discount || 0),
      revenue,
      payments: pay,
      payments_total: paymentsTotal,
      unmapped,
      issues,
    };
  });
}

// Susun baris jurnal dari hasil hitung + pemetaan akun
function buildLines(row, accMap) {
  const lines = [];
  const missing = [];
  const need = (role) => {
    const a = accMap[role];
    if (!a || !a.account_id) {
      if (!missing.includes(role)) missing.push(role);
      return null;
    }
    return a;
  };

  // Aturan baru: pendapatan bagian yang sudah dibayar dijurnal saat rekonsiliasi, jadi yang dijurnal di sini hanya bagian belum dibayar
  const src = row.unpaid ? { ...row, ...row.unpaid } : row;
  if (src.revenue > 0) {
    lines.push({ account: need("PIUTANG_USAHA"), debit: src.revenue, credit: 0, memo: `Nota dibuat ${src.notes_count} transaksi${row.unpaid ? " (belum dibayar)" : ""}` });
    if (row.is_event) {
      // Outlet Event/B2B: seluruh pendapatan ke akun B2B
      lines.push({ account: need("PENDAPATAN_B2B"), debit: 0, credit: src.revenue, memo: `Pendapatan ${row.outlet_name}` });
    } else {
      // Pendapatan dipecah per akun hasil pemetaan kategori layanan
      const byAcc = new Map();
      let partsTotal = 0;
      for (const p of src.revenue_parts || []) {
        partsTotal += p.amount;
        if (!p.account) continue; // sudah jadi isu "belum dipetakan"
        const k = p.account.account_id;
        if (!byAcc.has(k)) byAcc.set(k, { account: p.account, amount: 0, names: [] });
        const g = byAcc.get(k);
        g.amount = toFixed2(g.amount + p.amount);
        g.names.push(p.category_name);
      }
      for (const g of byAcc.values()) {
        const memo = g.names.length > 3 ? `${g.names.slice(0, 3).join(", ")} +${g.names.length - 3} kategori` : g.names.join(", ");
        lines.push({ account: g.account, debit: 0, credit: g.amount, memo: `Pendapatan: ${memo}` });
      }
      if (src.surcharge > 0) lines.push({ account: need("PENDAPATAN_KECEPATAN"), debit: 0, credit: src.surcharge, memo: "Biaya kecepatan / ekspres" });
      if (src.discount > 0) lines.push({ account: need("DISKON_PENJUALAN"), debit: src.discount, credit: 0, memo: "Diskon penjualan" });
      // Sisa pembulatan (seharusnya 0) agar jurnal tetap seimbang dengan total nota
      const residual = toFixed2(src.revenue - (partsTotal + src.surcharge - src.discount));
      if (Math.abs(residual) > 0.004) {
        lines.push({ account: need("PENDAPATAN"), debit: residual < 0 ? -residual : 0, credit: residual > 0 ? residual : 0, memo: "Selisih pembulatan nota" });
      }
    }
  }
  // Aturan baru: tunai/transfer/QRIS/EDC dijurnal saat rekonsiliasi; di sini hanya pembayaran lain (potong saldo/deposit)
  const payTotal = row.unpaid
    ? toFixed2(PAYMENT_ROLES.filter((r) => !RECON_ROLES.includes(r)).reduce((s, r) => s + row.payments[r], 0))
    : row.payments_total;
  if (payTotal > 0) {
    for (const role of PAYMENT_ROLES) {
      if (row.unpaid && RECON_ROLES.includes(role)) continue;
      if (row.payments[role] > 0) {
        lines.push({ account: need(role), debit: row.payments[role], credit: 0, memo: ROLES[role].label });
      }
    }
    lines.push({
      account: need("PIUTANG_USAHA"),
      debit: 0,
      credit: payTotal,
      memo: "Pelunasan / pembayaran nota",
    });
  }
  return { lines, missing };
}

function lineView(l) {
  return {
    account_code: l.account?.code || null,
    account_name: l.account?.name || null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo,
  };
}

export async function loadBatches(date) {
  const [rows] = await pool.query(
    `SELECT b.*, je.entry_no, je.status AS journal_status
     FROM tr_pos_batch b LEFT JOIN tr_journal_entries je ON je.id = b.journal_id
     WHERE b.batch_date = ?`,
    [date]
  );
  return new Map(rows.map((r) => [Number(r.outlet_id), r]));
}

// Status batch: KOSONG · VALID (siap posting) · GAGAL (gagal validasi) · TERKUNCI ·
//               DIPOSTING · BERUBAH (data POS berubah setelah diposting) · DIBALIK
export function statusOf(row, batch, locked = false) {
  if (!batch || batch.journal_status === "REVERSED") {
    const empty = row.revenue === 0 && row.payments_total === 0 && !row.unmapped.length && !row.issues.length;
    if (!batch && empty) return "KOSONG";
    if (locked) return "TERKUNCI";
    if (row.issues.length || row.unmapped.length) return "GAGAL";
    return batch ? "DIBALIK" : "VALID";
  }
  const changed =
    Math.abs(toFixed2(batch.revenue) - row.revenue) > 0.001 ||
    Math.abs(toFixed2(batch.payments) - row.payments_total) > 0.001;
  return changed ? "BERUBAH" : "DIPOSTING";
}

// ── Tarik & catat data POS satu hari (jadwal malam, tombol "Tarik ulang data", tampilan pertama) ──
export async function syncDay(date, source = "MANUAL", preRows = null) {
  const rows = preRows || (await computeDay(date));
  let changed = 0;
  let count = 0;
  for (const r of rows) {
    const empty = r.revenue === 0 && r.payments_total === 0 && !r.issues.length && !r.unmapped.length;
    if (empty) continue; // cabang tanpa transaksi tidak dicatat
    count += 1;
    const hash = crypto
      .createHash("sha1")
      .update(JSON.stringify([r.revenue, r.payments_total, r.notes_count, r.payments, r.issues.map((i) => i.type + (i.order_no || i.method || ""))]))
      .digest("hex");
    const status = r.issues.length || r.unmapped.length ? "GAGAL" : "VALID";
    const [old] = await pool.query(`SELECT data_hash FROM tr_pos_sync_log WHERE outlet_id=? AND sync_date=?`, [r.outlet_id, date]);
    if (old[0] && old[0].data_hash !== hash) changed += 1;
    await pool.query(
      `INSERT INTO tr_pos_sync_log (outlet_id, sync_date, status, revenue, payments, notes_count, issues_count, data_hash, source, first_received_at, last_synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
       ON DUPLICATE KEY UPDATE status=VALUES(status), revenue=VALUES(revenue), payments=VALUES(payments), notes_count=VALUES(notes_count),
         issues_count=VALUES(issues_count), data_hash=VALUES(data_hash), source=VALUES(source), last_synced_at=NOW()`,
      [r.outlet_id, date, status, r.revenue, r.payments_total, r.notes_count, r.issues.length + r.unmapped.length, hash, source]
    );
  }
  return { date, outlets: count, changed };
}

async function loadSyncLog(date) {
  const [rows] = await pool.query(`SELECT * FROM tr_pos_sync_log WHERE sync_date = ?`, [date]);
  return new Map(rows.map((r) => [Number(r.outlet_id), r]));
}

// ── POST /pos/sync {date} — "Tarik ulang data" ──────────────────────────
export async function postSync(req, res) {
  try {
    const { date } = req.body || {};
    if (!isValidDate(date)) return res.status(422).json({ message: "Tanggal tidak valid." });
    const r = await syncDay(date, "MANUAL");
    const a = await autoPostDay(date, req.user?.id || null);
    const base = r.changed ? `Data ditarik ulang. ${r.changed} cabang berubah sejak penarikan sebelumnya.` : "Data ditarik ulang. Tidak ada perubahan.";
    return res.json({ message: a.posted ? `${base} ${a.posted} cabang otomatis dijurnalkan.` : base, ...r, auto: a });
  } catch (err) {
    console.error("[postSync] Error:", err);
    return res.status(500).json({ message: "Gagal menarik data POS", error: err.message });
  }
}

// ── GET /pos/day?date=YYYY-MM-DD ────────────────────────────────────────
export async function getPosDay(req, res) {
  try {
    const date = req.query.date;
    if (!isValidDate(date)) return res.status(422).json({ message: "Tanggal tidak valid (YYYY-MM-DD)." });

    // Jurnal otomatis: hari yang sudah lewat dan valid langsung dijurnal (tanpa tombol). Gagal di sini tidak menghalangi tampilan.
    try {
      await autoPostDay(date, req.user?.id || null);
    } catch (e) {
      console.warn("[getPosDay] jurnal otomatis gagal:", e.message);
    }

    const [accMap, rows, batches, ov, starts] = await Promise.all([loadAccountMap(), computeDay(date), loadBatches(date), loadOutletOverrides(), loadStartDates()]);
    // Hari yang belum pernah ditarik dicatat saat pertama dibuka
    let syncLog = await loadSyncLog(date);
    if (syncLog.size === 0 && rows.some((r) => r.revenue || r.payments_total)) {
      await syncDay(date, "AUTO", rows);
      syncLog = await loadSyncLog(date);
    }
    const lockedIds = new Set(await lockedOutlets(date, rows.map((r) => r.outlet_id)));
    const dateLocked = Boolean(await lockDateMessage(date)); // batas kunci tanggal (Pengaturan › Kunci Tanggal)
    const ymd = date.replace(/-/g, "");

    const data = rows.map((row) => {
      const batch = batches.get(row.outlet_id);
      const locked = dateLocked || lockedIds.has(row.outlet_id);
      const { lines, missing } = buildLines(row, ov.forOutlet(row.outlet_id, accMap));
      return {
        ...row,
        status: !batch && beforeStart(starts, row.outlet_id, date) ? "BELUM_MULAI" : statusOf(row, batch, locked),
        start_note: beforeStart(starts, row.outlet_id, date) ? startMessage(starts, row.outlet_id, row.outlet_name) : null,
        locked,
        batch_code: `POS-${row.outlet_code || row.outlet_id}-${ymd}`,
        received_at: syncLog.get(row.outlet_id)?.first_received_at || null,
        synced_at: syncLog.get(row.outlet_id)?.last_synced_at || null,
        posted_at: batch?.posted_at || null,
        journal_id: batch?.journal_id || null,
        journal_no: batch?.entry_no || null,
        missing_roles: missing,
        lines: lines.map(lineView),
      };
    });

    const mapping = Object.entries(ROLES).map(([role, def]) => ({
      role,
      label: def.label,
      account_code: accMap[role]?.code || null,
      account_name: accMap[role]?.name || null,
    }));

    return res.json({ date, data, mapping });
  } catch (err) {
    console.error("[getPosDay] Error:", err);
    return res.status(500).json({ message: "Gagal mengambil data POS", error: err.message });
  }
}

// ── Posting satu outlet (dipakai juga oleh post-all) ────────────────────
// replace = {revenue, payments} → "Perbarui jurnal": jurnal lama dibalik lalu dibuat ulang dalam satu transaksi.
// Nilainya = angka yang dilihat Finance di perbandingan; bila POS sudah berubah lagi, dibatalkan.
async function postOutletDay(date, outletId, actorId, replace = null) {
  const conn = await pool.getConnection();
  try {
    const [accMap, rows, ov] = await Promise.all([loadAccountMap(), computeDay(date), loadOutletOverrides()]);
    const row = rows.find((r) => r.outlet_id === Number(outletId));
    if (!row) return { ok: false, message: "Outlet tidak ditemukan." };
    const starts = await loadStartDates();
    if (beforeStart(starts, row.outlet_id, date)) return { ok: false, message: startMessage(starts, row.outlet_id, row.outlet_name) };
    const lockMsg = await dayLockMessage(date, [row.outlet_id]);
    if (lockMsg) return { ok: false, message: lockMsg };
    if (row.issues.length || row.unmapped.length) {
      const shown = row.issues.slice(0, 3).map((i) => i.text).join("; ");
      const more = row.issues.length > 3 ? ` (+${row.issues.length - 3} lainnya)` : "";
      return { ok: false, message: `Gagal validasi: ${shown || "metode bayar tidak dikenal"}${more}.` };
    }
    const { lines, missing } = buildLines(row, ov.forOutlet(row.outlet_id, accMap));
    if (missing.length) {
      return { ok: false, message: `Pemetaan akun belum lengkap: ${missing.map((m) => ROLES[m].label).join(", ")}.` };
    }
    if (!lines.length && !replace) return { ok: false, message: "Tidak ada transaksi untuk diposting." };
    if (replace && (Math.abs(row.revenue - Number(replace.revenue)) > 0.001 || Math.abs(row.payments_total - Number(replace.payments)) > 0.001)) {
      return { ok: false, message: "Data POS baru saja berubah lagi. Buka perbandingannya sekali lagi." };
    }

    const totalDebit = toFixed2(lines.reduce((s, l) => s + l.debit, 0));
    const totalCredit = toFixed2(lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(totalDebit - totalCredit) > 0.001) {
      return { ok: false, message: "Jurnal tidak seimbang, posting dibatalkan." };
    }

    await conn.beginTransaction();

    const [existing] = await conn.query(
      `SELECT b.id, b.journal_id, je.status AS journal_status
       FROM tr_pos_batch b LEFT JOIN tr_journal_entries je ON je.id = b.journal_id
       WHERE b.outlet_id = ? AND b.batch_date = ? FOR UPDATE`,
      [row.outlet_id, date]
    );
    const posted = existing.length > 0 && existing[0].journal_status !== "REVERSED";
    if (replace ? !posted || existing[0].journal_status !== "POSTED" : posted) {
      await conn.rollback();
      return { ok: false, message: replace ? "Jurnal ini sudah dibalik atau belum ada. Muat ulang halaman." : "Hari ini untuk outlet ini sudah diposting." };
    }
    const reversedNo = replace ? await reverseForRefresh(conn, existing[0].journal_id, date, actorId) : null;
    if (!lines.length) {
      // Semua transaksi hari itu sudah hilang di POS: cukup dibalik
      await conn.query(`UPDATE tr_pos_batch SET revenue=0, payments=0, notes_count=? WHERE id=?`, [row.notes_count, existing[0].id]);
      await conn.commit();
      return { ok: true, entry_no: null, reversed_no: reversedNo, outlet_name: row.outlet_name };
    }

    const base = `JU-POS-${row.outlet_code || row.outlet_id}-${date.slice(2, 4)}${date.slice(5, 7)}${date.slice(8, 10)}`;
    const [cnt] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_ref = ?`, [base]);
    const entryNo = cnt[0].n === 0 ? base : `${base}-v${cnt[0].n + 1}`;
    const description = `Penjualan POS ${row.outlet_name} ${date}`;

    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries
         (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id)
       VALUES (?, ?, ?, 'POSTED', ?, ?, 'POS', ?, ?)`,
      [entryNo, date, description, totalDebit, actorId, base, row.outlet_id]
    );
    const entryId = h.insertId;

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      await conn.query(
        `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [entryId, i + 1, l.account.account_id, l.debit, l.credit, l.memo, row.outlet_id]
      );
    }

    if (existing.length) {
      await conn.query(
        `UPDATE tr_pos_batch SET revenue=?, payments=?, notes_count=?, journal_id=?, posted_by=?, posted_at=NOW() WHERE id=?`,
        [row.revenue, row.payments_total, row.notes_count, entryId, actorId, existing[0].id]
      );
    } else {
      await conn.query(
        `INSERT INTO tr_pos_batch (outlet_id, batch_date, revenue, payments, notes_count, journal_id, posted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.outlet_id, date, row.revenue, row.payments_total, row.notes_count, entryId, actorId]
      );
    }

    try {
      await conn.query(
        `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value)
         VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`,
        [entryId, actorId, JSON.stringify({ entry_no: entryNo, source: "POS", outlet_id: row.outlet_id, date })]
      );
    } catch (e) {
      console.warn("[postOutletDay] audit log gagal:", e.message);
    }

    await conn.commit();
    return { ok: true, entry_no: entryNo, id: entryId, reversed_no: reversedNo, outlet_name: row.outlet_name };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error("[postOutletDay] Error:", err);
    return { ok: false, message: `Gagal memposting: ${err.message}` };
  } finally {
    conn.release();
  }
}

// Jurnal pembalik (debit ↔ kredit) di tanggal yang sama, supaya angka tanggal itu bersih. Jurnal lama tetap tersimpan.
async function reverseForRefresh(conn, journalId, date, actorId) {
  const [[orig]] = await conn.query(`SELECT * FROM tr_journal_entries WHERE id = ? FOR UPDATE`, [journalId]);
  const entryNo = `${orig.entry_no}-B`;
  const [h] = await conn.query(
    `INSERT INTO tr_journal_entries
       (entry_no, entry_date, description, status, total_amount, reverses_entry_id, created_by, source_type, source_ref, outlet_id)
     VALUES (?, ?, ?, 'POSTED', ?, ?, ?, 'POS', ?, ?)`,
    [entryNo, date, `Pembalik ${orig.entry_no}: data POS diperbarui`, orig.total_amount, orig.id, actorId, entryNo, orig.outlet_id]
  );
  await conn.query(
    `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id)
     SELECT ?, line_no, account_id, credit, debit, CONCAT('[Pembalik] ', COALESCE(memo, '')), outlet_id FROM tr_journal_lines WHERE entry_id = ?`,
    [h.insertId, orig.id]
  );
  await conn.query(`UPDATE tr_journal_entries SET status = 'REVERSED', reversed_by_entry_id = ? WHERE id = ?`, [h.insertId, orig.id]);
  await conn.query(
    `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'REVERSE', ?, ?)`,
    [orig.id, actorId, JSON.stringify({ reversed_by: entryNo, reason: "Perbarui jurnal POS" })]
  );
  return entryNo;
}

// ── GET /pos/refresh/list?from=&to= — jurnal POS yang penjualan/pembayarannya tidak lagi sama dengan POS ──
// Satu query per sumber untuk seluruh rentang (definisi sama dengan computeDay).
export async function getRefreshList(req, res) {
  try {
    const { from, to } = req.query;
    if (!isValidDate(from) || !isValidDate(to)) return res.status(422).json({ message: "Rentang tanggal tidak valid." });
    const [batches] = await pool.query(
      `SELECT b.outlet_id, DATE_FORMAT(b.batch_date, '%Y-%m-%d') AS d, b.revenue, b.payments, b.journal_id, je.entry_no
       FROM tr_pos_batch b JOIN tr_journal_entries je ON je.id = b.journal_id AND je.status = 'POSTED'
       WHERE b.batch_date BETWEEN ? AND ? ORDER BY b.batch_date DESC, b.outlet_id`,
      [from, to]
    );
    if (!batches.length) return res.json({ rows: [] });
    const [sales] = await myWaschenPool.query(
      `SELECT outlet_id, DATE_FORMAT(order_date, '%Y-%m-%d') AS d, SUM(grand_total) AS amount
       FROM tr_transaction WHERE order_date >= ? AND order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${activeNota("")}
       GROUP BY outlet_id, d`,
      [from, to]
    );
    const [pays] = await myWaschenPool.query(
      `SELECT t.outlet_id, DATE_FORMAT(l.created_at, '%Y-%m-%d') AS d, l.payment_method, SUM(l.amount) AS amount
       FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
       WHERE l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         AND l.log_type IN ('DP', 'Lunas', 'Pelunasan') AND ${activeNota("t")}
       GROUP BY t.outlet_id, d, l.payment_method`,
      [from, to]
    );
    const key = (r) => `${r.outlet_id}|${r.d}`;
    const salesBy = new Map(sales.map((r) => [key(r), Number(r.amount) || 0]));
    const paysBy = new Map();
    for (const r of pays) if (methodToRole(r.payment_method)) paysBy.set(key(r), (paysBy.get(key(r)) || 0) + (Number(r.amount) || 0));
    const [outlets] = await myWaschenPool.query(`SELECT id, name FROM mst_outlet`);
    const nameOf = new Map(outlets.map((o) => [Number(o.id), o.name]));
    const rows = batches
      .map((b) => ({
        journal_id: b.journal_id,
        journal_no: b.entry_no,
        date: b.d,
        outlet_name: nameOf.get(Number(b.outlet_id)) || `Outlet #${b.outlet_id}`,
        revenue_diff: toFixed2((salesBy.get(key(b)) || 0) - Number(b.revenue)),
        payments_diff: toFixed2((paysBy.get(key(b)) || 0) - Number(b.payments)),
      }))
      .filter((r) => Math.abs(r.revenue_diff) > 0.001 || Math.abs(r.payments_diff) > 0.001);
    return res.json({ rows });
  } catch (err) {
    console.error("[getRefreshList]", err);
    return res.status(500).json({ message: "Gagal memeriksa jurnal POS" });
  }
}

// ── GET /pos/refresh?date=&outlet_id= — perbandingan jurnal sekarang vs data POS sekarang ──
// Semua nota tanggal itu yang dihapus, untuk menjelaskan selisih (penyebab paling umum).
// Nota keluar dari hitungan POS sejak DIAJUKAN hapus; after_journal = diajukan setelah jurnal dibuat.
// Info persetujuan dibaca dari teks delete_reason POS: "[APPROVED by KODE — Nama @ waktu ISO] Catatan: ...".
async function deletedNotes(date, outletId, journalId) {
  const [[je]] = await pool.query(`SELECT created_at FROM tr_journal_entries WHERE id = ?`, [journalId]);
  const journalAt = je?.created_at ? new Date(je.created_at) : null;
  const [rows] = await myWaschenPool.query(
    `SELECT order_no, grand_total, delete_reason, delete_approval_status, delete_requested_at
     FROM tr_transaction WHERE outlet_id = ? AND order_date >= ? AND order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${voidNota("")}
     ORDER BY delete_requested_at, id`,
    [outletId, date, date]
  );
  const wib = (d) => (d ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta", dateStyle: "short", timeStyle: "short" }).format(d) : null);
  return rows
    .map((r) => {
      const text = String(r.delete_reason || "");
      const m = text.match(/\[APPROVED by [^\]]*?—\s*([^@\]]+?)\s*@\s*([^\]]+)\]/);
      const approvedAt = m ? new Date(m[2].trim()) : null;
      const note = (text.match(/Catatan:\s*([\s\S]*)$/) || [])[1];
      const requestedAt = r.delete_requested_at ? new Date(r.delete_requested_at) : null;
      return {
        order_no: r.order_no,
        amount: toFixed2(r.grand_total),
        reason: text.split("[APPROVED")[0].trim() || "-",
        note: note ? note.trim() : null,
        approved: Number(r.delete_approval_status) === 1,
        approved_by: m ? m[1].trim() : null,
        approved_at: approvedAt && !Number.isNaN(approvedAt.getTime()) ? wib(approvedAt) : null,
        requested_at: wib(requestedAt),
        after_journal: Boolean(journalAt && requestedAt && requestedAt > journalAt),
      };
    });
}

export async function getRefreshPreview(req, res) {
  try {
    const { date } = req.query;
    const outletId = Number(req.query.outlet_id);
    if (!isValidDate(date) || !outletId) return res.status(422).json({ message: "Tanggal dan outlet wajib diisi." });
    const [accMap, rows, batches, ov, starts] = await Promise.all([loadAccountMap(), computeDay(date), loadBatches(date), loadOutletOverrides(), loadStartDates()]);
    const row = rows.find((r) => r.outlet_id === outletId);
    const batch = batches.get(outletId);
    if (!row || !batch || batch.journal_status !== "POSTED") return res.status(409).json({ message: "Cabang ini belum punya jurnal untuk tanggal tersebut." });

    const { lines, missing } = buildLines(row, ov.forOutlet(outletId, accMap));
    const blocked =
      (beforeStart(starts, outletId, date) && startMessage(starts, outletId, row.outlet_name)) ||
      (await dayLockMessage(date, [outletId])) ||
      (row.issues.length || row.unmapped.length ? `Gagal validasi: ${row.issues.slice(0, 3).map((i) => i.text).join("; ") || "metode bayar tidak dikenal"}.` : null) ||
      (missing.length ? `Pemetaan akun belum lengkap: ${missing.map((m) => ROLES[m].label).join(", ")}.` : null);

    const [oldLines] = await pool.query(
      `SELECT a.code, a.name, l.debit, l.credit FROM tr_journal_lines l JOIN mst_coa a ON a.id = l.account_id WHERE l.entry_id = ?`,
      [batch.journal_id]
    );
    const byAccount = new Map();
    const add = (side, code, name, debit, credit) => {
      if (!byAccount.has(code)) byAccount.set(code, { code, name, old_debit: 0, old_credit: 0, new_debit: 0, new_credit: 0 });
      const a = byAccount.get(code);
      a[`${side}_debit`] = toFixed2(a[`${side}_debit`] + Number(debit));
      a[`${side}_credit`] = toFixed2(a[`${side}_credit`] + Number(credit));
    };
    oldLines.forEach((l) => add("old", l.code, l.name, l.debit, l.credit));
    if (!missing.length) lines.map(lineView).forEach((l) => add("new", l.account_code, l.account_name, l.debit, l.credit));
    const accounts = [...byAccount.values()]
      .map((a) => ({ ...a, changed: Math.abs(a.old_debit - a.new_debit) > 0.001 || Math.abs(a.old_credit - a.new_credit) > 0.001 }))
      .sort((x, y) => x.code.localeCompare(y.code));

    const [[old]] = await pool.query(`SELECT revenue, payments, notes_count FROM tr_pos_batch WHERE outlet_id = ? AND batch_date = ?`, [outletId, date]);
    const deleted = await deletedNotes(date, outletId, batch.journal_id);
    const [[jc]] = await pool.query(`SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS at FROM tr_journal_entries WHERE id = ?`, [batch.journal_id]);
    return res.json({
      deleted,
      journal_created_at: jc?.at || null,
      journal_no: batch.entry_no,
      old: { revenue: toFixed2(old.revenue), payments: toFixed2(old.payments), notes_count: Number(old.notes_count) },
      new: { revenue: row.revenue, payments: row.payments_total, notes_count: row.notes_count },
      accounts,
      same: !blocked && !accounts.some((a) => a.changed),
      blocked,
    });
  } catch (err) {
    console.error("[getRefreshPreview]", err);
    return res.status(500).json({ message: "Gagal membuat perbandingan" });
  }
}

// ── POST /pos/refresh {date, outlet_id, revenue, payments} ──
export async function postRefresh(req, res) {
  const { date, outlet_id, revenue, payments } = req.body || {};
  if (!isValidDate(date) || !outlet_id || revenue == null || payments == null) return res.status(422).json({ message: "Data tidak lengkap." });
  const r = await postOutletDay(date, outlet_id, req.user?.id || null, { revenue, payments });
  if (!r.ok) return res.status(422).json({ message: r.message });
  return res.json({ message: r.entry_no ? `Jurnal diperbarui: ${r.entry_no}. Jurnal lama dibalik (${r.reversed_no}).` : `Jurnal lama dibalik (${r.reversed_no}). Tidak ada transaksi pada tanggal ini.` });
}

// ── Jurnal otomatis: data POS yang sudah valid langsung dijurnal (tanpa tombol posting) ──
// Hanya hari yang sudah lewat (hari ini belum lengkap). Cabang yang gagal validasi, terkunci, atau
// belum go-live dilewati; alasannya terlihat di Status Sinkron POS dan Dashboard "Perlu tindakan".
const todayWibStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

export async function autoPostDay(date, actorId = null) {
  if (String(date) >= todayWibStr()) return { date, posted: 0, skipped: 0, failed: [] };
  const [rows, batches] = await Promise.all([computeDay(date), loadBatches(date)]);
  let posted = 0;
  let skipped = 0;
  const failed = [];
  for (const r of rows) {
    const b = batches.get(r.outlet_id);
    const empty = r.revenue === 0 && r.payments_total === 0;
    if (empty || (b && b.journal_status !== "REVERSED")) continue; // kosong atau sudah dijurnal
    const res = await postOutletDay(date, r.outlet_id, actorId);
    if (res.ok) posted += 1;
    else if (/Gagal validasi|dikunci|mulai memakai|Pemetaan akun/.test(res.message || "")) skipped += 1;
    else failed.push({ outlet: r.outlet_name, message: res.message });
  }
  return { date, posted, skipped, failed };
}

// ── POST /pos/post {date, outlet_id} ────────────────────────────────────
export async function postPos(req, res) {
  const { date, outlet_id } = req.body || {};
  if (!isValidDate(date) || !outlet_id) return res.status(422).json({ message: "Tanggal dan outlet wajib diisi." });
  const r = await postOutletDay(date, outlet_id, req.user?.id || null);
  if (!r.ok) return res.status(422).json({ message: r.message });
  return res.status(201).json({ message: `Jurnal ${r.entry_no} berhasil diposting.`, ...r });
}

// ── POST /pos/post-all {date} : posting semua outlet yang siap ──────────
export async function postPosAll(req, res) {
  const { date } = req.body || {};
  if (!isValidDate(date)) return res.status(422).json({ message: "Tanggal tidak valid." });
  const [rows, batches, starts] = await Promise.all([computeDay(date), loadBatches(date), loadStartDates()]);
  const results = [];
  for (const row of rows) {
    if (beforeStart(starts, row.outlet_id, date)) continue;
    const st = statusOf(row, batches.get(row.outlet_id), false);
    if (st !== "VALID" && st !== "DIBALIK") continue;
    const r = await postOutletDay(date, row.outlet_id, req.user?.id || null);
    results.push({ outlet_id: row.outlet_id, outlet_name: row.outlet_name, ...r });
  }
  const ok = results.filter((r) => r.ok).length;
  return res.json({
    message: results.length ? `${ok} dari ${results.length} outlet berhasil diposting.` : "Tidak ada outlet yang perlu diposting.",
    results,
  });
}

// ── GET /pos/detail?date=&outlet_id= — rincian batch sampai ke setiap nota ─
// Data POS hanya dibaca, tidak bisa diubah dari sini.
export async function getPosDetail(req, res) {
  try {
    const { date, outlet_id } = req.query;
    if (!isValidDate(date) || !outlet_id) return res.status(422).json({ message: "Tanggal dan outlet wajib diisi." });
    const oid = Number(outlet_id);

    const [nota] = await myWaschenPool.query(
      `SELECT t.id, t.order_no, DATE_FORMAT(t.order_date, '%H:%i') AS jam, c.name AS customer,
              t.order_category, t.total_weight_kg, t.total_pcs, t.grand_total, t.payment_status, t.payment_method,
              (SELECT GROUP_CONCAT(DISTINCT d.service_name ORDER BY d.id SEPARATOR ', ')
                 FROM tr_transaction_detail d WHERE d.transaction_id = t.id) AS layanan
       FROM tr_transaction t LEFT JOIN mst_customer c ON c.id = t.customer_id
       WHERE t.outlet_id = ? AND t.order_date >= ? AND t.order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${activeNota("t")}
       ORDER BY t.order_date, t.id LIMIT 2000`,
      [oid, date, date]
    );
    const [pembayaran] = await myWaschenPool.query(
      `SELECT DATE_FORMAT(l.created_at, '%H:%i') AS jam, t.order_no, l.log_type, l.payment_method, l.amount
       FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
       WHERE t.outlet_id = ? AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         AND l.log_type IN ('DP', 'Lunas', 'Pelunasan') AND ${activeNota("t")}
       ORDER BY l.created_at, l.id LIMIT 2000`,
      [oid, date, date]
    );
    const [deposit] = await myWaschenPool.query(
      `SELECT DATE_FORMAT(d.created_at, '%H:%i') AS jam, c.name AS customer, d.type, d.amount, d.payment_method, d.notes
       FROM tr_customer_deposit d LEFT JOIN mst_customer c ON c.id = d.customer_id
       WHERE d.outlet_id = ? AND d.created_at >= ? AND d.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       ORDER BY d.created_at, d.id LIMIT 2000`,
      [oid, date, date]
    );
    const [voids] = await myWaschenPool.query(
      `SELECT t.order_no, DATE_FORMAT(t.order_date, '%H:%i') AS jam, t.grand_total, t.delete_reason, t.delete_approval_status
       FROM tr_transaction t
       WHERE t.outlet_id = ? AND t.order_date >= ? AND t.order_date < DATE_ADD(?, INTERVAL 1 DAY) AND ${voidNota("t")}
       ORDER BY t.order_date LIMIT 500`,
      [oid, date, date]
    );

    return res.json({
      date,
      outlet_id: oid,
      nota: nota.map((n) => ({ ...n, grand_total: toFixed2(n.grand_total), total_weight_kg: Number(n.total_weight_kg) || 0, total_pcs: Number(n.total_pcs) || 0 })),
      pembayaran: pembayaran.map((p) => ({ ...p, amount: toFixed2(p.amount) })),
      deposit: deposit.map((d) => ({ ...d, amount: toFixed2(d.amount) })),
      void: voids.map((v) => ({ ...v, grand_total: toFixed2(v.grand_total) })),
    });
  } catch (err) {
    console.error("[getPosDetail] Error:", err);
    return res.status(500).json({ message: "Gagal mengambil rincian batch POS", error: err.message });
  }
}
