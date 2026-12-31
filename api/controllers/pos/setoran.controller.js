import { pool, myWaschenPool, currentBusiness } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { dayLockMessage } from "../../utils/dayLock.js";
import { loadOutletOverrides } from "../../utils/accountResolver.js";
import { loadStartDates, beforeStart } from "../../utils/outletStart.js";
import { loadAccountMap } from "./pos.controller.js";
import { employeeNames } from "./nota.controller.js";
import { loadMe } from "../../utils/pengajuanAccess.js";
import multer from "multer";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { activeNota } from "../../utils/notaActive.js";

// ════════════════════════════════════════════════════════════════════════════
// JURNAL SETORAN KASIR
// Satu jurnal per closing shift "Final" di POS (tr_cashier_shift), dibuat otomatis:
//     Dr Kas Sentral (dipegang Finance)     Cr Kas cabang
// Nominal = penerimaan TUNAI cabang pada hari closing sampai jam closing (pembayaran tr_payment_log bermetode Tunai).
// POS hanya menyimpan bukti setor, bukan nominal yang disetor, jadi Finance mengoreksi lewat "Edit" bila setoran aktual berbeda.
// ════════════════════════════════════════════════════════════════════════════

export const SETORAN_ROLES = { KAS_SENTRAL: { label: "Kas Sentral", code: "1-1101" } };
const SOURCE = "SETORAN_KASIR";
const UPLOAD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../uploads/setoran");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const MONTH = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const longDate = (d) => `${Number(d.slice(8, 10))} ${MONTH[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

const assetUrl = (p) => {
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  const base = String(process.env.POS_ASSET_BASE_URL || "").replace(/\/+$/, "");
  return base ? `${base}${p.startsWith("/") ? "" : "/"}${p}` : null;
};

async function finalShifts(from, to, outlets = []) {
  const p = [from, to];
  let extra = "";
  if (outlets.length) { extra = " AND s.outlet_id IN (?)"; p.push(outlets); }
  const [rows] = await myWaschenPool.query(
    `SELECT s.id, s.outlet_id, s.shift_number, s.cashier_employee_id, s.closed_by_employee_id, s.closed_at, DATE_FORMAT(s.closed_at, '%Y-%m-%d') AS d,
            s.deposit_proof_url, s.deposit_notes, o.name AS outlet_name, o.outlet_code
     FROM tr_cashier_shift s LEFT JOIN mst_outlet o ON o.id = s.outlet_id
     WHERE s.status = 'Closed' AND s.close_type = 'Final' AND s.closed_at >= ? AND s.closed_at < DATE_ADD(?, INTERVAL 1 DAY)${extra}
     ORDER BY s.closed_at DESC, s.id DESC`,
    p
  );
  return rows;
}

async function cashReceived(shift) {
  const [r] = await myWaschenPool.query(
    `SELECT COALESCE(SUM(l.amount), 0) AS amt
     FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
     WHERE t.outlet_id = ? AND ${activeNota("t")} AND l.payment_method LIKE 'Tunai%'
       AND l.log_type IN ('DP', 'Lunas', 'Pelunasan')
       AND l.created_at >= DATE(?) AND l.created_at <= ?`,
    [shift.outlet_id, shift.closed_at, shift.closed_at]
  );
  return toFixed2(r[0].amt);
}

const refOf = (shiftId) => `SHIFT-${shiftId}`;

// Buat jurnal untuk closing shift yang belum punya jurnal. Mengembalikan {created, skipped:[{shift, reason}]}
export async function syncSetoran(from, to, actorId = null) {
  // Setoran tunai adalah pendapatan outlet, bukan perpindahan ke Cash Central: jurnal setoran tidak dibuat lagi (keputusan 2026-12-30).
  // Data setoran (tanggal, nominal, foto bukti) tetap ada. Jurnal lama dibalik terpisah, bukan dihapus.
  if (process.env.ALFI_SETORAN_JOURNAL !== "1") return { created: 0, skipped: [] };
  const shifts = await finalShifts(from, to);
  if (!shifts.length) return { created: 0, skipped: [] };
  const [accMap, ov, starts] = await Promise.all([loadAccountMap(), loadOutletOverrides(), loadStartDates()]);
  const [have] = await pool.query(
    `SELECT source_ref FROM tr_journal_entries WHERE source_type = ? AND source_ref IN (?) AND status <> 'REVERSED'`,
    [SOURCE, shifts.map((s) => refOf(s.id))]
  );
  const done = new Set(have.map((r) => r.source_ref));
  const names = await employeeNames(shifts.flatMap((s) => [s.cashier_employee_id, s.closed_by_employee_id]));
  let created = 0;
  const skipped = [];
  for (const s of shifts) {
    if (done.has(refOf(s.id))) continue;
    // Koreksi yang sudah pernah dibuat (jurnal lama dibalik, versi baru aktif) juga dianggap ada
    const [any] = await pool.query(`SELECT id FROM tr_journal_entries WHERE source_type = ? AND source_ref = ? LIMIT 1`, [SOURCE, refOf(s.id)]);
    if (any.length) continue;
    if (beforeStart(starts, s.outlet_id, s.d)) { skipped.push({ shift_id: s.id, reason: "Sebelum tanggal mulai cabang" }); continue; }
    const lockMsg = await dayLockMessage(s.d, [s.outlet_id]);
    if (lockMsg) { skipped.push({ shift_id: s.id, reason: lockMsg }); continue; }
    const amount = await cashReceived(s);
    if (amount <= 0) { skipped.push({ shift_id: s.id, reason: "Tidak ada penerimaan tunai" }); continue; }
    const m = ov.forOutlet(s.outlet_id, accMap);
    const sentral = m.KAS_SENTRAL;
    if (!sentral?.account_id) { skipped.push({ shift_id: s.id, reason: "Akun Kas Sentral belum dipetakan (Pengaturan › Pemetaan Akun)" }); continue; }
    if (!m.KAS?.account_id) { skipped.push({ shift_id: s.id, reason: "Akun Kas belum dipetakan" }); continue; }
    const kasir = names.get(Number(s.closed_by_employee_id)) || names.get(Number(s.cashier_employee_id)) || "kasir";
    const entryNo = `SK-${s.outlet_code || s.outlet_id}-${s.d.slice(2, 4)}${s.d.slice(5, 7)}${s.d.slice(8, 10)}-${s.id}`;
    const desc = `Setoran ${s.outlet_name} tanggal ${longDate(s.d)}`;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [h] = await conn.query(
        `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id)
         VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, ?)`,
        [entryNo, s.d, desc, amount, actorId, SOURCE, refOf(s.id), s.outlet_id]
      );
      const lines = [
        [sentral.account_id, amount, 0, `Setoran tunai ${s.outlet_name} shift ${s.shift_number} (${kasir})`],
        [m.KAS.account_id, 0, amount, `Tunai penjualan ${s.outlet_name} ${s.d}`],
      ];
      for (let i = 0; i < lines.length; i++) {
        await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, [h.insertId, i + 1, lines[i][0], lines[i][1], lines[i][2], lines[i][3], s.outlet_id]);
      }
      await conn.commit();
      created += 1;
    } catch (err) {
      await conn.rollback().catch(() => { });
      skipped.push({ shift_id: s.id, reason: `Gagal: ${err.message}` });
    } finally {
      conn.release();
    }
  }
  return { created, skipped };
}

// ── POST /pos/setoran/sync {from,to} ─────────────────────────────────────
export async function postSetoranSync(req, res) {
  try {
    const { from, to } = req.body || {};
    if (!isDate(from) || !isDate(to)) return res.status(422).json({ message: "Tanggal tidak valid." });
    const r = await syncSetoran(from, to, req.user?.id || null);
    return res.json({ message: r.created ? `${r.created} jurnal setoran dibuat.` : "Tidak ada jurnal baru.", ...r });
  } catch (err) {
    console.error("[postSetoranSync]", err);
    return res.status(500).json({ message: "Gagal membuat jurnal setoran", error: err.message });
  }
}

// ── GET /pos/setoran?from=&to=&outlets=&search=&sstatus=&page= ─────────────────
// Daftar CLOSING SHIFT (Final) beserta status bukti setor tunai. Batas upload = hari setelah tanggal closing.
//   Tidak perlu setor = tunai 0 · Sudah upload = ada foto bukti · Terlambat = lewat batas & belum upload · Belum upload = belum lewat batas.
const DAYMS = 86400000;
const wibToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAYMS);
const addDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAYMS).toISOString().slice(0, 10);

// Sinkron jurnal otomatis dibatasi sekali per menit untuk periode yang sama, supaya klik kartu/filter tidak menunggu sinkron ulang.
// Tombol segarkan mengirim fresh=1 untuk memaksa sinkron.
const lastSync = new Map();

export async function getSetoran(req, res) {
  try {
    const { from, to } = req.query;
    if (!isDate(from) || !isDate(to)) return res.status(422).json({ message: "Periode tidak valid." });
    // Jurnal otomatis: closing shift Final yang belum dijurnal langsung dibuatkan jurnalnya (tanpa tombol)
    try {
      const key = `${currentBusiness()}|${from}|${to}`;
      if (req.query.fresh === "1" || Date.now() - (lastSync.get(key) || 0) > 60000) {
        await syncSetoran(from, to, req.user?.id || null);
        lastSync.set(key, Date.now());
      }
    } catch (e) {
      console.warn("[getSetoran] jurnal otomatis gagal:", e.message);
    }
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = [10, 25, 100].includes(Number(req.query.limit)) ? Number(req.query.limit) : 10;
    const outlets = String(req.query.outlets || "").split(",").map(Number).filter(Boolean);
    const search = String(req.query.search || "").trim().toLowerCase();
    const sstatus = ["belum", "sudah", "terlambat"].includes(req.query.sstatus) ? req.query.sstatus : "semua";

    const p = [from, to];
    let extra = "";
    if (outlets.length) { extra = " AND s.outlet_id IN (?)"; p.push(outlets); }
    const [shifts] = await myWaschenPool.query(
      `SELECT s.id, s.outlet_id, s.shift_number, s.cashier_employee_id, s.closed_by_employee_id, DATE_FORMAT(s.closed_at, '%Y-%m-%d') AS d, DATE_FORMAT(s.closed_at, '%H.%i') AS hm,
              s.deposit_proof_url, DATE_FORMAT(s.deposit_uploaded_at, '%Y-%m-%d %H:%i') AS up_at, s.deposit_uploaded_by, o.name AS outlet_name,
              DATE_FORMAT(s.closed_at, '%Y-%m-%d %H:%i:%s') AS closed_full
       FROM tr_cashier_shift s LEFT JOIN mst_outlet o ON o.id = s.outlet_id
       WHERE s.status = 'Closed' AND s.close_type = 'Final' AND s.closed_at >= ? AND s.closed_at < DATE_ADD(?, INTERVAL 1 DAY)${extra}
       ORDER BY s.closed_at DESC, s.id DESC`,
      p
    );

    // Tunai tiap closing: satu kali baca pembayaran tunai pada periode, dijumlahkan per closing di sini
    // (subquery per closing memindai puluhan ribu nota per cabang dan membutuhkan belasan detik)
    const cashBy = new Map();
    if (shifts.length) {
      const [pay] = await myWaschenPool.query(
        `SELECT t.outlet_id, DATE_FORMAT(l.created_at, '%Y-%m-%d %H:%i:%s') AS at, l.amount
         FROM tr_payment_log l JOIN tr_transaction t ON t.id = l.transaction_id
         WHERE l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${activeNota("t")}
           AND l.payment_method LIKE 'Tunai%' AND l.log_type IN ('DP', 'Lunas', 'Pelunasan')`,
        [from, to]
      );
      const byOutlet = new Map();
      pay.forEach((x) => { const k = Number(x.outlet_id); if (!byOutlet.has(k)) byOutlet.set(k, []); byOutlet.get(k).push(x); });
      shifts.forEach((x) => {
        const lo = `${x.d} 00:00:00`;
        cashBy.set(x.id, (byOutlet.get(Number(x.outlet_id)) || []).reduce((a, l) => (l.at >= lo && l.at <= x.closed_full ? a + Number(l.amount) : a), 0));
      });
    }

    // Jurnal setoran tiap closing (versi aktif; bila semua sudah dikoreksi, ambil yang terbaru)
    const jBy = new Map();
    if (shifts.length) {
      const [js] = await pool.query(
        `SELECT id, entry_no, source_ref, status FROM tr_journal_entries WHERE source_type = ? AND source_ref IN (?) AND reverses_entry_id IS NULL ORDER BY id`,
        [SOURCE, shifts.map((x) => refOf(x.id))]
      );
      js.forEach((j) => { const cur = jBy.get(j.source_ref); if (!cur || j.status !== "REVERSED" || cur.status === "REVERSED") jBy.set(j.source_ref, j); });
    }
    const names = await employeeNames(shifts.flatMap((x) => [x.cashier_employee_id, x.closed_by_employee_id, x.deposit_uploaded_by]));
    const today = wibToday();

    let all = shifts.map((x) => {
      const amount = toFixed2(cashBy.get(x.id) || 0);
      const deadline = addDay(x.d, 1);
      const hasProof = Boolean(x.deposit_proof_url);
      const late = dayDiff(today, deadline);
      const state = amount <= 0 && !hasProof ? "tidak_perlu" : hasProof ? "sudah" : late > 0 ? "terlambat" : "belum";
      const j = jBy.get(refOf(x.id));
      const system = !x.closed_by_employee_id;
      return {
        shift_id: Number(x.id),
        journal_id: j ? Number(j.id) : null,
        entry_no: j?.entry_no || null,
        date: x.d,
        time: x.hm,
        shift_number: x.shift_number,
        outlet_name: x.outlet_name || "-",
        closed_by: system ? null : names.get(Number(x.closed_by_employee_id)) || names.get(Number(x.cashier_employee_id)) || null,
        system_closed: system,
        amount,
        state,
        deadline,
        late_days: state === "terlambat" ? late : 0,
        proof: assetUrl(x.deposit_proof_url),
        has_proof: hasProof,
        uploaded_at: x.up_at || null,
        uploaded_by: names.get(Number(x.deposit_uploaded_by)) || null,
      };
    });
    if (search) all = all.filter((r) => r.outlet_name.toLowerCase().includes(search) || String(r.entry_no || "").toLowerCase().includes(search) || String(r.closed_by || "").toLowerCase().includes(search));

    const counts = { semua: all.length, belum: 0, sudah: 0, terlambat: 0 };
    all.forEach((r) => { if (counts[r.state] != null) counts[r.state] += 1; });
    const list = sstatus === "semua" ? all : all.filter((r) => r.state === (sstatus === "belum" ? "belum" : sstatus));
    const total = list.length;
    const rows = list.slice((page - 1) * limit, page * limit);
    // Ringkasan per tanggal untuk header grup (dari seluruh daftar yang sedang ditampilkan, bukan hanya halaman ini)
    const days = {};
    list.forEach((r) => {
      const g = (days[r.date] ||= { closings: 0, amount: 0, unuploaded: 0 });
      g.closings += 1;
      g.amount = toFixed2(g.amount + r.amount);
      if (r.state === "belum" || r.state === "terlambat") g.unuploaded += 1;
    });
    return res.json({ rows, counts, days, today, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
  } catch (err) {
    console.error("[getSetoran]", err);
    return res.status(500).json({ message: "Gagal memuat jurnal setoran", error: err.message });
  }
}

// ── GET /pos/setoran/:id — rincian untuk modal edit ─────────────────────
export async function getSetoranDetail(req, res) {
  try {
    const id = Number(req.params.id);
    const [[je]] = await pool.query(`SELECT * FROM tr_journal_entries WHERE id = ? AND source_type = ?`, [id, SOURCE]);
    if (!je) return res.status(404).json({ message: "Jurnal setoran tidak ditemukan." });
    const [lines] = await pool.query(
      `SELECT jl.line_no, jl.account_id, a.code, a.name, jl.debit, jl.credit, jl.memo
       FROM tr_journal_lines jl JOIN mst_coa a ON a.id = jl.account_id WHERE jl.entry_id = ? ORDER BY jl.line_no`,
      [id]
    );
    const [accounts] = await pool.query(`SELECT id, code, name, type FROM mst_coa WHERE is_active = 1 AND is_header = 0 ORDER BY code`);
    return res.json({
      entry: { id, entry_no: je.entry_no, date: String(je.entry_date instanceof Date ? je.entry_date.toISOString() : je.entry_date).slice(0, 10), description: je.description, status: je.status, source_ref: je.source_ref, outlet_id: je.outlet_id },
      lines: lines.map((l) => ({ ...l, debit: toFixed2(l.debit), credit: toFixed2(l.credit) })),
      accounts,
    });
  } catch (err) {
    return res.status(500).json({ message: "Gagal memuat rincian jurnal", error: err.message });
  }
}

// ── PUT /pos/setoran/:id {description, lines:[{account_id,debit,credit,memo}]} ──
// Jurnal yang sudah tercatat tidak diubah di tempat: dibuat jurnal balik, lalu jurnal baru yang benar (jejak audit utuh).
export async function koreksiSetoran(req, res) {
  const conn = await pool.getConnection();
  try {
    const id = Number(req.params.id);
    const actorId = req.user?.id || null;
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const description = String(req.body?.description || "").trim().slice(0, 500);
    if (lines.length < 2) return res.status(422).json({ message: "Jurnal minimal punya 2 baris." });
    const clean = lines.map((l) => ({ account_id: Number(l.account_id), debit: toFixed2(l.debit || 0), credit: toFixed2(l.credit || 0), memo: String(l.memo || "").slice(0, 255) }));
    if (clean.some((l) => !l.account_id || l.debit < 0 || l.credit < 0 || (l.debit > 0 && l.credit > 0) || (l.debit === 0 && l.credit === 0))) {
      return res.status(422).json({ message: "Setiap baris harus punya akun dan salah satu nominal (debit atau kredit) lebih dari 0." });
    }
    const td = toFixed2(clean.reduce((s, l) => s + l.debit, 0));
    const tc = toFixed2(clean.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(td - tc) > 0.001) return res.status(422).json({ message: `Jurnal tidak seimbang (debit ${td}, kredit ${tc}).` });
    const [acc] = await pool.query(`SELECT id FROM mst_coa WHERE id IN (?) AND is_active = 1 AND is_header = 0`, [[...new Set(clean.map((l) => l.account_id))]]);
    if (acc.length !== new Set(clean.map((l) => l.account_id)).size) return res.status(422).json({ message: "Ada akun yang tidak aktif atau akun induk." });

    await conn.beginTransaction();
    const [[orig]] = await conn.query(`SELECT * FROM tr_journal_entries WHERE id = ? AND source_type = ? FOR UPDATE`, [id, SOURCE]);
    if (!orig) { await conn.rollback(); return res.status(404).json({ message: "Jurnal setoran tidak ditemukan." }); }
    if (orig.status !== "POSTED") { await conn.rollback(); return res.status(422).json({ message: "Jurnal ini sudah dikoreksi sebelumnya. Buka versi terbarunya." }); }
    const date = String(orig.entry_date instanceof Date ? new Date(orig.entry_date.getTime() - orig.entry_date.getTimezoneOffset() * 60000).toISOString() : orig.entry_date).slice(0, 10);
    const lockMsg = await dayLockMessage(date, [orig.outlet_id]);
    if (lockMsg) { await conn.rollback(); return res.status(422).json({ message: lockMsg }); }

    const [origLines] = await conn.query(`SELECT * FROM tr_journal_lines WHERE entry_id = ? ORDER BY line_no`, [id]);
    const [[cnt]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_journal_entries WHERE source_type = ? AND source_ref = ?`, [SOURCE, orig.source_ref]);
    const base = String(orig.entry_no).replace(/-(K|v)\d+$/, "");
    const revNo = `${base}-K${cnt.n}`; // jurnal balik
    const newNo = `${base}-v${Number(cnt.n) + 1}`; // jurnal yang benar

    const [rev] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, reverses_entry_id, created_by, outlet_id, source_type, source_ref)
       VALUES (?, ?, ?, 'POSTED', ?, ?, ?, ?, 'SETORAN_KASIR', ?)`,
      [revNo, date, `Pembalik ${orig.entry_no}: ${orig.description}`, orig.total_amount, orig.id, actorId, orig.outlet_id, orig.source_ref]
    );
    for (let i = 0; i < origLines.length; i++) {
      const l = origLines[i];
      await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, [rev.insertId, i + 1, l.account_id, l.credit, l.debit, l.memo ? `[Pembalik] ${l.memo}` : null, l.outlet_id ?? null]);
    }
    await conn.query(`UPDATE tr_journal_entries SET status = 'REVERSED', reversed_by_entry_id = ? WHERE id = ?`, [rev.insertId, orig.id]);

    const [nw] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, outlet_id, source_type, source_ref)
       VALUES (?, ?, ?, 'POSTED', ?, ?, ?, 'SETORAN_KASIR', ?)`,
      [newNo, date, description || orig.description, td, actorId, orig.outlet_id, orig.source_ref]
    );
    for (let i = 0; i < clean.length; i++) {
      const l = clean[i];
      await conn.query(`INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, [nw.insertId, i + 1, l.account_id, l.debit, l.credit, l.memo || null, orig.outlet_id]);
    }
    try {
      await conn.query(`INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, before_value, after_value) VALUES ('tr_journal_entries', ?, 'UPDATE', ?, ?, ?)`, [
        orig.id, actorId, JSON.stringify({ entry_no: orig.entry_no, lines: origLines.map((l) => ({ a: l.account_id, d: l.debit, c: l.credit })) }), JSON.stringify({ entry_no: newNo, lines: clean }),
      ]);
    } catch (e) { console.warn("[koreksiSetoran] audit log gagal:", e.message); }
    await conn.commit();
    return res.json({ message: `Setoran dikoreksi. Jurnal baru ${newNo}.`, id: nw.insertId, entry_no: newNo });
  } catch (err) {
    await conn.rollback().catch(() => { });
    console.error("[koreksiSetoran]", err);
    return res.status(500).json({ message: "Gagal mengoreksi jurnal setoran", error: err.message });
  } finally {
    conn.release();
  }
}

// ── Upload bukti setor (meniru POS: POST /api/deposit-report/:id/proof) ──────────────
// Menulis tr_cashier_shift.deposit_* di POS (izin user 2026-12-17). File disimpan di server alfi,
// POS menyimpan alamat absolut (ALFI_PUBLIC_URL) ke file itu.
const proofUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "");
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(jpe?g|png|webp|pdf)$/i.test(file.originalname);
    cb(ok ? null : new Error("Bukti harus berupa PDF atau gambar JPG, PNG, WEBP (maks. 5 MB)."), ok);
  },
});
export const proofMiddleware = (req, res, next) =>
  proofUpload.single("proof")(req, res, (err) => (err ? res.status(422).json({ message: err.message }) : next()));

// Isi file harus cocok dengan jenisnya (bukan hanya nama): PDF, PNG, WEBP, JPEG
function validContent(file) {
  const fd = fs.openSync(file, "r");
  try {
    const b = Buffer.alloc(12);
    fs.readSync(fd, b, 0, 12, 0);
    const ext = path.extname(file).toLowerCase();
    if (ext === ".pdf") return b.subarray(0, 4).toString("latin1") === "%PDF";
    if (ext === ".png") return b.subarray(1, 4).toString("latin1") === "PNG";
    if (ext === ".webp") return b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";
    return b[0] === 0xff && b[1] === 0xd8;
  } finally { fs.closeSync(fd); }
}

// POST /pos/setoran/shift/:shiftId/bukti (multipart: proof, notes)
export async function uploadSetoranBukti(req, res) {
  const drop = () => req.file && fs.unlink(req.file.path, () => { });
  try {
    const id = Number(req.params.shiftId);
    if (!req.file) return res.status(422).json({ message: "File bukti setoran tidak ditemukan." });
    if (!id) { drop(); return res.status(400).json({ message: "ID closing tidak valid." }); }
    if (!validContent(req.file.path)) { drop(); return res.status(422).json({ message: "Isi file tidak sesuai jenisnya. Unggah PDF, JPG, PNG, atau WEBP yang asli." }); }
    const base = String(process.env.ALFI_PUBLIC_URL || "").trim().replace(/\/+$/, "");
    if (!base) { drop(); return res.status(409).json({ message: "ALFI_PUBLIC_URL belum diisi di .env alfi, jadi POS belum bisa membuka file ini. Isi dulu lalu restart backend." }); }
    const me = await loadMe(req);
    if (!me?.employee_id) { drop(); return res.status(403).json({ message: "Akun Anda belum terhubung ke data karyawan, jadi pengunggah tidak bisa dicatat." }); }
    const [[sh]] = await myWaschenPool.query("SELECT id, deposit_proof_url, status, close_type FROM tr_cashier_shift WHERE id = ?", [id]);
    if (!sh) { drop(); return res.status(404).json({ message: "Closing tidak ditemukan." }); }
    if (sh.status !== "Closed" || sh.close_type !== "Final") { drop(); return res.status(409).json({ message: "Bukti setor hanya untuk closing Final." }); }
    const notes = String(req.body?.notes || "").trim().slice(0, 500) || null;
    const url = `${base}/api/finance-ho/pos/setoran/bukti/${req.file.filename}`;
    await myWaschenPool.query(
      "UPDATE tr_cashier_shift SET deposit_proof_url = ?, deposit_notes = ?, deposit_uploaded_at = NOW(), deposit_uploaded_by = ?, updated_at = NOW() WHERE id = ?",
      [url, notes, me.employee_id, id]
    );
    // Hapus file lama hanya bila itu file kiriman alfi
    const old = String(sh.deposit_proof_url || "");
    if (old.includes("/pos/setoran/bukti/")) fs.unlink(path.join(UPLOAD_DIR, path.basename(old)), () => { });
    return res.status(201).json({ message: sh.deposit_proof_url ? "Bukti setoran diganti." : "Bukti setoran tersimpan." });
  } catch (err) {
    drop();
    console.error("[uploadSetoranBukti]", err);
    return res.status(500).json({ message: "Gagal menyimpan bukti setoran", error: err.message });
  }
}

// GET /pos/setoran/bukti/:file — tanpa token (dibuka dari POS/<img>; nama file acak)
export function getSetoranBuktiFile(req, res) {
  const file = path.basename(String(req.params.file || ""));
  if (!/^[\w\-.]+$/.test(file)) return res.status(404).end();
  const full = path.join(UPLOAD_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).end();
  res.setHeader("Cache-Control", "public, max-age=86400");
  return res.sendFile(full);
}
