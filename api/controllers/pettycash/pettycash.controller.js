import { pool as alfiPool, myWaschenPool, getOutlets } from '../../db/pool.js';
import { dayLockMessage } from '../../utils/dayLock.js';
import { loadOutletOverrides } from '../../utils/accountResolver.js';
import { employeeNames } from '../pos/nota.controller.js';
import { loadMe } from '../../utils/pengajuanAccess.js';

// ════════════════════════════════════════════════════════════════════════════
// PETTY CASH
// Pengajuan dibuat kasir di POS (myWaschen.tr_petty_cash — HANYA DIBACA di sini).
// Finance memutuskan di alfi: Setujui (langsung dijurnal) atau Tolak. Keputusan disimpan di
// tr_petty_cash_review (alfi) DAN diterapkan ke status di POS. Yang sudah Disetujui di POS otomatis ikut dijurnal.
//
// Status yang tampil:  Pending · Disetujui · Ditolak
//
// Akun jurnal (dapat diganti Finance sebelum approve):
//   Keluar dari laci   : Dr akun beban (dari kategori)      Cr Petty Cash outlet
//   Keluar Central Cash: Dr akun beban (dari kategori)      Cr Cash Central
//   Masuk (isi ulang)  : Dr Petty Cash outlet               Cr Bank outlet (bila ada) / Cash Central
// ════════════════════════════════════════════════════════════════════════════

const CASH_CENTRAL_CODE = '1-1101';
const STATUS = { PENDING: 'PENDING', DONE: 'DONE', REJECTED: 'REJECTED' };
const fx = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

const assetUrl = (p) => {
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  const base = String(process.env.POS_ASSET_BASE_URL || '').replace(/\/+$/, '');
  return base ? `${base}${p.startsWith('/') ? '' : '/'}${p}` : null;
};

const SELECT_POS = `
  SELECT id, outlet_id, type, is_petty_cash, category, amount, description, receipt_photo_url,
         status AS pos_status, rejected_reason, cashier_employee_id, approved_by_employee_id,
         DATE_FORMAT(transaction_date, '%Y-%m-%d %H:%i:%s') AS tx_at,
         DATE_FORMAT(approved_at, '%Y-%m-%d %H:%i:%s') AS pos_approved_at
  FROM tr_petty_cash`;

async function reviewMap(ids = null) {
  const [rows] = await alfiPool.query(
    `SELECT r.pos_id, r.status, r.debit_account_id, r.credit_account_id, r.journal_id, r.note, r.reviewed_by,
            DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i:%s') AS reviewed_at, e.entry_no
     FROM tr_petty_cash_review r LEFT JOIN tr_journal_entries e ON e.id = r.journal_id
     ${ids ? 'WHERE r.pos_id IN (?)' : ''}`,
    ids ? [ids] : []
  );
  return new Map(rows.map((r) => [Number(r.pos_id), r]));
}

function effectiveStatus(row, review) {
  if (review) return review.status === 'APPROVED' ? STATUS.DONE : STATUS.REJECTED;
  if (row.pos_status === 'Ditolak') return STATUS.REJECTED; // ditolak di POS
  return STATUS.PENDING;
}

function shape(row, review, outletName, names) {
  const status = effectiveStatus(row, review);
  return {
    id: Number(row.id),
    outlet_id: Number(row.outlet_id),
    outlet_name: outletName || `Outlet #${row.outlet_id}`,
    type: row.type,
    is_petty_cash: Number(row.is_petty_cash) === 1,
    category: row.category,
    amount: Number(row.amount),
    description: row.description,
    tx_at: row.tx_at,
    status,
    rejected_in_pos: !review && row.pos_status === 'Ditolak',
    approved_in_pos: !review && row.pos_status === 'Disetujui',
    pos_status: row.pos_status,
    requester_name: names?.get(Number(row.cashier_employee_id)) || null,
    has_receipt: Boolean(row.receipt_photo_url),
    receipt_url: assetUrl(row.receipt_photo_url),
    review: review
      ? { status: review.status, note: review.note, reviewed_at: review.reviewed_at, journal_id: review.journal_id, entry_no: review.entry_no }
      : null,
  };
}

// ── Saran akun ──────────────────────────────────────────────────────────────
const STOP = new Set(['biaya', 'dan', 'untuk', 'dll', 'lain', 'lainnya']);
const SYNONYM = { atk: ['alat', 'tulis', 'kantor'], meals: ['makan'], transportasi: ['bbm', 'parkir'], galon: ['air'], grab: ['bbm'], gojek: ['bbm'] };
const tokens = (s) => {
  const out = new Set();
  String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((t) => t && !STOP.has(t)).forEach((t) => {
    out.add(t);
    (SYNONYM[t] || []).forEach((x) => out.add(x));
  });
  return out;
};

/** Cocokkan nama kategori POS ke akun beban COA. Hanya bila satu kandidat jelas terbaik. */
function matchExpenseAccount(category, expenseAccounts) {
  const cat = tokens(category);
  if (!cat.size) return null;
  const norm = (s) => [...tokens(s)].sort().join(' ');
  const exact = expenseAccounts.filter((a) => norm(a.name) === norm(category));
  if (exact.length === 1) return exact[0];
  const scored = expenseAccounts
    .map((a) => {
      const t = tokens(a.name);
      if (!t.size) return { a, score: 0 };
      let hit = 0;
      t.forEach((x) => cat.has(x) && (hit += 1));
      return { a, score: hit / t.size, hit };
    })
    .filter((x) => x.hit > 0 && x.score >= 0.5)
    .sort((x, y) => y.score - x.score || y.hit - x.hit);
  if (!scored.length) return null;
  if (scored[1] && scored[1].score === scored[0].score && scored[1].hit === scored[0].hit) return null;
  return scored[0].a;
}

async function suggestAccounts(row) {
  const [coa] = await alfiPool.query(
    `SELECT id, code, name, type FROM mst_coa WHERE (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`
  );
  const byId = new Map(coa.map((a) => [Number(a.id), a]));
  const central = coa.find((a) => a.code === CASH_CENTRAL_CODE) || null;
  const ov = await loadOutletOverrides();
  const acc = ov.forOutlet(row.outlet_id, {});
  const petty = acc.KAS ? byId.get(Number(acc.KAS.account_id)) || null : null; // Petty Cash outlet
  const bank = acc.BANK ? byId.get(Number(acc.BANK.account_id)) || null : null; // Bank outlet

  let debit = null;
  let credit = null;
  let debitSource = null;
  let creditSource = null;

  if (row.type === 'Keluar') {
    const [[saved]] = await alfiPool.query(`SELECT account_id FROM mst_petty_category_account WHERE category = ?`, [row.category]).then(([r]) => [r]);
    const savedAcc = saved ? byId.get(Number(saved.account_id)) : null;
    if (savedAcc) {
      debit = savedAcc;
      debitSource = 'saved';
    } else {
      const m = matchExpenseAccount(row.category, coa.filter((a) => a.type === 'BEBAN'));
      if (m) {
        debit = m;
        debitSource = 'match';
      }
    }
    if (Number(row.is_petty_cash) === 1) {
      credit = petty;
      creditSource = petty ? 'outlet' : null;
    } else {
      credit = central;
      creditSource = central ? 'central' : null;
    }
  } else {
    debit = petty;
    debitSource = petty ? 'outlet' : null;
    credit = bank || central;
    creditSource = bank ? 'outlet' : central ? 'central' : null;
  }
  return {
    debit_account_id: debit ? Number(debit.id) : null,
    credit_account_id: credit ? Number(credit.id) : null,
    debit_source: debitSource,
    credit_source: creditSource,
  };
}

// ── Daftar ──────────────────────────────────────────────────────────────────
// GET /petty-cash?status=PENDING|DONE|REJECTED&outlet_id=&search=&date_from=&date_to=&page=&limit=
export async function listPettyCash(req, res) {
  try {
    await syncPettyCash().catch(() => {});
    const { status, outlet_id: outletId, search, date_from: from, date_to: to } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = req.query.limit === 'all' ? 1000 : Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 10));

    const reviews = await reviewMap();
    const doneIds = [];
    const rejectedIds = [];
    reviews.forEach((r, id) => (r.status === 'APPROVED' ? doneIds : rejectedIds).push(id));

    const where = ['1=1'];
    const params = [];
    if (Number(outletId)) { where.push('outlet_id = ?'); params.push(Number(outletId)); }
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('DATE(transaction_date) >= ?'); params.push(from); }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('DATE(transaction_date) <= ?'); params.push(to); }
    const s = String(search || '').trim();
    if (s) { where.push('(description LIKE ? OR category LIKE ?)'); params.push(`%${s}%`, `%${s}%`); }

    // Syarat per status (dipakai untuk daftar dan jumlah di tombol filter)
    const statusCond = (st) => {
      const cond = [];
      const p = [];
      if (st === STATUS.DONE) {
        if (!doneIds.length) cond.push('1=0');
        else { cond.push('id IN (?)'); p.push(doneIds); }
      } else if (st === STATUS.REJECTED) {
        cond.push(rejectedIds.length ? `(status = 'Ditolak' OR id IN (?))` : `status = 'Ditolak'`);
        if (rejectedIds.length) p.push(rejectedIds);
        if (doneIds.length) { cond.push('id NOT IN (?)'); p.push(doneIds); }
      } else if (st === STATUS.PENDING) {
        cond.push(`status <> 'Ditolak'`);
        const all = [...doneIds, ...rejectedIds];
        if (all.length) { cond.push('id NOT IN (?)'); p.push(all); }
      }
      return { cond, p };
    };
    const countFor = async (st) => {
      const c = statusCond(st);
      const [[row]] = await myWaschenPool.query(
        `SELECT COUNT(*) AS n FROM tr_petty_cash WHERE ${[...where, ...c.cond].join(' AND ')}`,
        [...params, ...c.p]
      );
      return Number(row.n);
    };
    const [all, pending, done, rejected] = await Promise.all(['', STATUS.PENDING, STATUS.DONE, STATUS.REJECTED].map(countFor));
    const counts = { '': all, [STATUS.PENDING]: pending, [STATUS.DONE]: done, [STATUS.REJECTED]: rejected };

    const picked = statusCond(status);
    where.push(...picked.cond);
    params.push(...picked.p);
    const sqlWhere = where.join(' AND ');
    const total = counts[status || ''] ?? all;
    const [rows] = await myWaschenPool.query(
      `${SELECT_POS} WHERE ${sqlWhere} ORDER BY transaction_date DESC, id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit]
    );

    const outlets = await getOutlets();
    const oName = new Map(outlets.map((o) => [o.id, o.name]));
    const names = await employeeNames(rows.map((r) => r.cashier_employee_id));
    res.json({
      success: true,
      data: rows.map((r) => shape(r, reviews.get(Number(r.id)), oName.get(Number(r.outlet_id)), names)),
      total,
      counts,
      page,
      limit,
      outlets,
    });
  } catch (err) {
    console.error('[petty-cash list]', err);
    res.status(500).json({ success: false, message: 'Gagal memuat petty cash.' });
  }
}

// ── Detail ──────────────────────────────────────────────────────────────────
async function loadOne(id) {
  const [[row]] = await myWaschenPool.query(`${SELECT_POS} WHERE id = ?`, [id]).then(([r]) => [r]);
  return row || null;
}

// GET /petty-cash/:id
export async function getPettyCash(req, res) {
  try {
    const id = Number(req.params.id);
    const row = await loadOne(id);
    if (!row) return res.status(404).json({ success: false, message: 'Pengajuan petty cash tidak ditemukan.' });
    const review = (await reviewMap([id])).get(id) || null;
    const outlets = await getOutlets();
    const names = await employeeNames([row.cashier_employee_id, row.approved_by_employee_id]);
    const data = shape(row, review, outlets.find((o) => o.id === Number(row.outlet_id))?.name, names);
    data.pos_reviewer_name = names.get(Number(row.approved_by_employee_id)) || null;
    data.pos_approved_at = row.pos_approved_at;
    data.pos_rejected_reason = row.rejected_reason;
    data.suggestion = data.status === STATUS.PENDING && !data.rejected_in_pos ? await suggestAccounts(row) : null;
    if (review) {
      const ids = [review.debit_account_id, review.credit_account_id].filter(Boolean);
      const [acc] = ids.length ? await alfiPool.query(`SELECT id, code, name FROM mst_coa WHERE id IN (?)`, [ids]) : [[]];
      const nm = (aid) => acc.find((a) => Number(a.id) === Number(aid)) || null;
      data.review.debit = nm(review.debit_account_id);
      data.review.credit = nm(review.credit_account_id);
    }
    res.json({ success: true, data });
  } catch (err) {
    console.error('[petty-cash detail]', err);
    res.status(500).json({ success: false, message: 'Gagal memuat detail petty cash.' });
  }
}

// ── Menulis keputusan ke POS ────────────────────────────────────────────────
// Keputusan Finance di alfi diterapkan juga ke POS (tabel tr_petty_cash, kolom yang sudah ada — tanpa kolom/tabel baru),
// meniru tombol Setujui/Tolak Management di POS. Hanya baris yang masih 'Pengajuan' yang diubah.

/** Saldo laci disetujui untuk shift yang sedang buka di outlet (sama dengan getApprovedBalance di POS). */
async function posDrawerBalance(outletId) {
  const [[shift]] = await myWaschenPool
    .query(`SELECT id, initial_petty_cash FROM tr_cashier_shift WHERE status = 'Open' AND outlet_id = ? ORDER BY id DESC LIMIT 1`, [outletId])
    .then(([r]) => [r]);
  const [[s]] = await myWaschenPool
    .query(
      `SELECT COALESCE(SUM(CASE WHEN type = 'Masuk' AND status = 'Disetujui' THEN amount ELSE 0 END), 0) AS in_ok,
              COALESCE(SUM(CASE WHEN type = 'Keluar' AND status = 'Disetujui' THEN amount ELSE 0 END), 0) AS out_ok
       FROM tr_petty_cash
       WHERE outlet_id = ? AND COALESCE(is_petty_cash, 1) = 1 AND ${shift ? 'shift_id = ?' : 'shift_id IS NULL'}`,
      shift ? [outletId, shift.id] : [outletId]
    )
    .then(([r]) => [r]);
  return (Number(shift?.initial_petty_cash) || 0) + (Number(s?.in_ok) || 0) - (Number(s?.out_ok) || 0);
}

/** action: 'approve' | 'reject'. Mengembalikan { ok, message }. Tidak melempar galat. */
async function writeBackPos(row, action, employeeId, reason) {
  try {
    if (row.pos_status !== 'Pengajuan') return { ok: true, message: null };
    let result;
    if (action === 'approve') {
      const before = await posDrawerBalance(row.outlet_id);
      const amt = Number(row.amount) || 0;
      const uses = Number(row.is_petty_cash) === 1;
      const after = !uses ? before : row.type === 'Masuk' ? before + amt : before - amt;
      [result] = await myWaschenPool.query(
        `UPDATE tr_petty_cash SET status = 'Disetujui', balance_before = ?, balance_after = ?, approved_by_employee_id = ?,
                approved_at = NOW(), rejected_reason = NULL, updated_at = NOW()
         WHERE id = ? AND status = 'Pengajuan'`,
        [before, after, employeeId || null, row.id]
      );
    } else {
      [result] = await myWaschenPool.query(
        `UPDATE tr_petty_cash SET status = 'Ditolak', rejected_reason = ?, approved_by_employee_id = ?, approved_at = NOW(), updated_at = NOW()
         WHERE id = ? AND status = 'Pengajuan'`,
        [reason || 'Ditolak Finance', employeeId || null, row.id]
      );
    }
    return { ok: true, message: result.affectedRows ? null : 'Status di POS sudah berubah lebih dulu.' };
  } catch (err) {
    console.error('[petty-cash write POS]', err.message);
    return { ok: false, message: 'Status di POS belum bisa diperbarui.' };
  }
}

// ── Membuat jurnal + keputusan "disetujui" ──────────────────────────────────
const fail = (http, message) => Object.assign(new Error(message), { http });

async function validateAccounts(debitId, creditId) {
  if (!debitId) throw fail(400, 'Pilih akun Debit.');
  if (!creditId) throw fail(400, 'Pilih akun Kredit.');
  if (debitId === creditId) throw fail(400, 'Akun Debit dan Kredit tidak boleh sama.');
  const [accs] = await alfiPool.query(
    `SELECT id, code, name FROM mst_coa WHERE id IN (?) AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`,
    [[debitId, creditId]]
  );
  if (accs.length !== 2) throw fail(400, 'Akun tidak valid (tidak aktif atau akun induk).');
  return Number(accs.find((a) => a.code === CASH_CENTRAL_CODE)?.id) || null;
}

const lineOutlet = (accountId, centralId, outletId) => (accountId === centralId ? null : Number(outletId));

async function postPettyJournal(row, debitId, creditId, actorId, note = null) {
  const centralId = await validateAccounts(debitId, creditId);
  const amount = Number(row.amount) || 0;
  if (amount <= 0) throw fail(400, 'Nominal tidak valid.');
  const date = String(row.tx_at).slice(0, 10);
  const lock = await dayLockMessage(date, [row.outlet_id]);
  if (lock) throw fail(400, lock);

  const outlets = await getOutlets();
  const outletName = outlets.find((o) => o.id === Number(row.outlet_id))?.name || `Outlet #${row.outlet_id}`;
  const entryNo = `JU-KK-${row.id}`;
  const desc = `Petty cash ${outletName} - ${row.category}: ${String(row.description || '').trim()}`.slice(0, 500);
  const memo = String(row.category || '').slice(0, 200);
  const lines = [
    { account_id: debitId, debit: amount, credit: 0 },
    { account_id: creditId, debit: 0, credit: amount },
  ];

  const conn = await alfiPool.getConnection();
  try {
    await conn.beginTransaction();
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, attachment_url, approved_by, approved_at)
       VALUES (?, ?, ?, 'POSTED', ?, ?, 'KAS_KECIL', ?, ?, ?, ?, NOW())`,
      [entryNo, date, desc, fx(amount), actorId, `KK-${row.id}`, Number(row.outlet_id), row.receipt_photo_url ? String(row.receipt_photo_url).slice(0, 500) : null, actorId]
    );
    let n = 1;
    for (const l of lines) {
      await conn.query(
        `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [h.insertId, n++, l.account_id, fx(l.debit), fx(l.credit), memo, lineOutlet(l.account_id, centralId, row.outlet_id)]
      );
    }
    await conn.query(
      `INSERT INTO tr_petty_cash_review (pos_id, status, debit_account_id, credit_account_id, journal_id, note, reviewed_by) VALUES (?, 'APPROVED', ?, ?, ?, ?, ?)`,
      [row.id, debitId, creditId, h.insertId, note, actorId]
    );
    if (row.type === 'Keluar' && row.category) {
      await conn.query(
        `INSERT INTO mst_petty_category_account (category, account_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE account_id = VALUES(account_id)`,
        [String(row.category).slice(0, 150), debitId]
      );
    }
    try {
      await conn.query(
        `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`,
        [h.insertId, actorId, JSON.stringify({ entry_no: entryNo, source: 'KAS_KECIL', pos_id: row.id })]
      );
    } catch {
      /* audit tidak menggagalkan */
    }
    await conn.commit();
    return { entry_no: entryNo, journal_id: h.insertId };
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') throw fail(409, 'Pengajuan ini sudah diputuskan.');
    throw err;
  } finally {
    conn.release();
  }
}

const handleError = (res, err, label, fallback) => {
  if (err.http) return res.status(err.http).json({ success: false, message: err.message });
  console.error(`[petty-cash ${label}]`, err);
  return res.status(500).json({ success: false, message: fallback });
};
const toId = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);

// POST /petty-cash/:id/approve  { debit_account_id, credit_account_id }
export async function approvePettyCash(req, res) {
  try {
    const id = Number(req.params.id);
    const row = await loadOne(id);
    if (!row) throw fail(404, 'Pengajuan petty cash tidak ditemukan.');
    if (row.pos_status === 'Ditolak') throw fail(400, 'Pengajuan ini sudah ditolak di POS.');
    if ((await reviewMap([id])).has(id)) throw fail(409, 'Pengajuan ini sudah diputuskan.');
    const out = await postPettyJournal(row, toId(req.body?.debit_account_id), toId(req.body?.credit_account_id), req.user?.id ?? null);
    const me = await loadMe(req);
    const pos = await writeBackPos(row, 'approve', me?.employee_id, null);
    res.json({
      success: true,
      message: `Petty cash disetujui. Jurnal ${out.entry_no} dibuat.${pos.message ? ` ${pos.message}` : ''}`,
      ...out,
      pos_updated: pos.ok && !pos.message,
    });
  } catch (err) {
    handleError(res, err, 'approve', 'Gagal menyetujui petty cash.');
  }
}

// POST /petty-cash/:id/reject  { note }
export async function rejectPettyCash(req, res) {
  try {
    const id = Number(req.params.id);
    const note = String(req.body?.note || '').trim().slice(0, 255);
    if (!note) throw fail(400, 'Alasan penolakan wajib diisi.');
    const row = await loadOne(id);
    if (!row) throw fail(404, 'Pengajuan petty cash tidak ditemukan.');
    if (row.pos_status === 'Ditolak') throw fail(400, 'Pengajuan ini sudah ditolak di POS.');
    if (row.pos_status === 'Disetujui' && !(await reviewMap([id])).has(id)) {
      throw fail(400, 'Pengajuan ini sudah disetujui di POS, tidak bisa ditolak dari sini.');
    }
    try {
      await alfiPool.query(`INSERT INTO tr_petty_cash_review (pos_id, status, note, reviewed_by) VALUES (?, 'REJECTED', ?, ?)`, [id, note, req.user?.id ?? null]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw fail(409, 'Pengajuan ini sudah diputuskan.');
      throw err;
    }
    const me = await loadMe(req);
    const pos = await writeBackPos(row, 'reject', me?.employee_id, note);
    res.json({ success: true, message: `Petty cash ditolak.${pos.message ? ` ${pos.message}` : ''}`, pos_updated: pos.ok && !pos.message });
  } catch (err) {
    handleError(res, err, 'reject', 'Gagal menolak petty cash.');
  }
}

// ── Ubah akun Debit/Kredit pada pengajuan yang sudah disetujui ───────────────
// POST /petty-cash/:id/accounts  { debit_account_id, credit_account_id }
export async function updatePettyAccounts(req, res) {
  try {
    const id = Number(req.params.id);
    const debitId = toId(req.body?.debit_account_id);
    const creditId = toId(req.body?.credit_account_id);
    const row = await loadOne(id);
    if (!row) throw fail(404, 'Pengajuan petty cash tidak ditemukan.');
    const review = (await reviewMap([id])).get(id);
    if (!review || review.status !== 'APPROVED' || !review.journal_id) throw fail(400, 'Pengajuan ini belum disetujui.');
    const centralId = await validateAccounts(debitId, creditId);
    const lock = await dayLockMessage(String(row.tx_at).slice(0, 10), [row.outlet_id]);
    if (lock) throw fail(400, lock);

    const conn = await alfiPool.getConnection();
    try {
      await conn.beginTransaction();
      const set = async (lineNo, accId) =>
        conn.query(`UPDATE tr_journal_lines SET account_id = ?, outlet_id = ? WHERE entry_id = ? AND line_no = ?`, [accId, lineOutlet(accId, centralId, row.outlet_id), review.journal_id, lineNo]);
      await set(1, debitId);
      await set(2, creditId);
      await conn.query(`UPDATE tr_petty_cash_review SET debit_account_id = ?, credit_account_id = ? WHERE pos_id = ?`, [debitId, creditId, id]);
      if (row.type === 'Keluar' && row.category) {
        await conn.query(
          `INSERT INTO mst_petty_category_account (category, account_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE account_id = VALUES(account_id)`,
          [String(row.category).slice(0, 150), debitId]
        );
      }
      try {
        await conn.query(
          `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, before_value, after_value) VALUES ('tr_journal_entries', ?, 'UPDATE', ?, ?, ?)`,
          [review.journal_id, req.user?.id ?? null, JSON.stringify({ debit: review.debit_account_id, credit: review.credit_account_id }), JSON.stringify({ debit: debitId, credit: creditId })]
        );
      } catch {
        /* audit tidak menggagalkan */
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
    res.json({ success: true, message: 'Akun jurnal diperbarui.' });
  } catch (err) {
    handleError(res, err, 'accounts', 'Gagal memperbarui akun.');
  }
}

// ── Sinkron otomatis dengan POS ─────────────────────────────────────────────
// 1) Pengajuan yang sudah Disetujui di POS (Management) dan belum diputuskan di alfi → langsung dijurnal memakai
//    akun yang disarankan, bila lengkap. Yang akunnya belum lengkap (atau Masuk Central Cash) dibiarkan menunggu Finance.
// 2) Keputusan alfi yang belum terterap di POS (gagal tulis sebelumnya) → ditulis ulang.
let syncing = false;
let lastSync = 0;
export async function syncPettyCash({ force = false } = {}) {
  if (syncing || (!force && Date.now() - lastSync < 10000)) return { posted: 0 };
  syncing = true;
  let posted = 0;
  try {
    const [pos] = await myWaschenPool.query(`${SELECT_POS} WHERE status = 'Disetujui' ORDER BY id DESC LIMIT 300`);
    const known = pos.length ? await reviewMap(pos.map((r) => Number(r.id))) : new Map();
    for (const r of pos) {
      if (known.has(Number(r.id))) continue;
      if (r.type === 'Masuk' && Number(r.is_petty_cash) !== 1) continue;
      try {
        const sg = await suggestAccounts(r);
        if (!sg.debit_account_id || !sg.credit_account_id || sg.debit_account_id === sg.credit_account_id) continue;
        await postPettyJournal(r, sg.debit_account_id, sg.credit_account_id, null, 'Otomatis dari persetujuan POS');
        posted += 1;
      } catch (err) {
        if (!err.http) console.error('[petty-cash sync]', r.id, err.message);
      }
    }
    // keputusan alfi yang belum terterap di POS
    const [rv] = await alfiPool.query(`SELECT pos_id, status, note FROM tr_petty_cash_review ORDER BY reviewed_at DESC LIMIT 500`);
    if (rv.length) {
      const [stale] = await myWaschenPool.query(`${SELECT_POS} WHERE status = 'Pengajuan' AND id IN (?)`, [rv.map((x) => Number(x.pos_id))]);
      const by = new Map(rv.map((x) => [Number(x.pos_id), x]));
      for (const r of stale) {
        const d = by.get(Number(r.id));
        await writeBackPos(r, d.status === 'APPROVED' ? 'approve' : 'reject', null, d.note);
      }
    }
  } catch (err) {
    console.error('[petty-cash sync]', err.message);
  } finally {
    syncing = false;
    lastSync = Date.now();
  }
  return { posted };
}

export function startPettyCashSync() {
  if (String(process.env.PETTY_SYNC_ENABLED || '').toLowerCase() === 'false') return;
  setInterval(() => syncPettyCash({ force: true }), 60000);
}
