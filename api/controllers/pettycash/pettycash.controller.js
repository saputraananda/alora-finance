import ExcelJS from 'exceljs';
import { pool as alfiPool, mainPool, myWaschenPool, getOutlets } from '../../db/pool.js';
import { dayLockMessage } from '../../utils/dayLock.js';
import { loadOutletOverrides } from '../../utils/accountResolver.js';
import { employeeNames } from '../pos/nota.controller.js';
import { loadMe } from '../../utils/pengajuanAccess.js';
import { nextPrCode } from '../purchasing/pengajuanCreate.controller.js';
import { audit, writeLog } from '../purchasing/pengajuanActions.controller.js';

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
    source: Number(row.is_petty_cash) === 1 ? 'petty' : 'central',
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
    // Top up kas kecil outlet selalu dari Cash Central (keputusan Finance 2026-12-31); isi saldo Cash Central dari bank lewat Jurnal Manual
    debit = petty;
    debitSource = petty ? 'outlet' : null;
    credit = central;
    creditSource = central ? 'central' : null;
  }
  return {
    debit_account_id: debit ? Number(debit.id) : null,
    credit_account_id: credit ? Number(credit.id) : null,
    debit_source: debitSource,
    credit_source: creditSource,
  };
}

// ── Alokasi ke Pengajuan Biaya (sumber Cash Central) ─────────────────────────
const centralAccountId = async () => {
  const [[r]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE code = ? LIMIT 1`, [CASH_CENTRAL_CODE]);
  return r ? Number(r.id) : null;
};

/** Alokasi yang pengajuannya sudah ditolak/dihapus dilepas, supaya transaksinya bisa dialokasikan lagi. */
async function releaseDeadAllocations() {
  const [prs] = await alfiPool.query(`SELECT DISTINCT pr_id FROM tr_petty_allocation WHERE pr_id IS NOT NULL`);
  if (!prs.length) return;
  const [dead] = await mainPool.query(`SELECT pr_id FROM tr_purchase_request WHERE pr_id IN (?) AND (status = 9 OR is_deleted = 1)`, [prs.map((r) => r.pr_id)]);
  if (!dead.length) return;
  const deadIds = dead.map((r) => r.pr_id);
  await alfiPool.query(`DELETE FROM tr_petty_allocation WHERE pr_id IN (?)`, [deadIds]);
}

// ── Daftar ──────────────────────────────────────────────────────────────────
// GET /petty-cash?status=PENDING|DONE|REJECTED&source=petty|central&alloc=belum|sudah&outlet_id=&search=&date_from=&date_to=&page=&limit=
export async function listPettyCash(req, res) {
  try {
    await syncPettyCash().catch(() => {});
    await releaseDeadAllocations().catch(() => {});
    const { status, outlet_id: outletId, search, date_from: from, date_to: to } = req.query;
    const alloc = ['belum', 'sudah'].includes(req.query.alloc) ? req.query.alloc : '';
    const source = alloc ? 'central' : ['petty', 'central'].includes(req.query.source) ? req.query.source : '';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = req.query.limit === 'all' ? 1000 : Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 10));

    const [reviews, centralId, [allocRows]] = await Promise.all([
      reviewMap(),
      centralAccountId(),
      alfiPool.query(`SELECT pos_id, pr_id, pr_code FROM tr_petty_allocation`),
    ]);
    const allocById = new Map(allocRows.map((a) => [Number(a.pos_id), a]));
    const allocIds = [...allocById.keys()];
    const doneIds = [];
    const rejectedIds = [];
    const centralDoneIds = []; // disetujui dan dijurnal ke Cash Central: layak dialokasikan
    reviews.forEach((r, id) => {
      (r.status === 'APPROVED' ? doneIds : rejectedIds).push(id);
      if (r.status === 'APPROVED' && centralId && Number(r.credit_account_id) === centralId) centralDoneIds.push(id);
    });

    // Filter dasar (tanpa sumber dana dan status): dipakai untuk kotak ringkasan sumber
    const where = ['1=1'];
    const params = [];
    if (Number(outletId)) { where.push('outlet_id = ?'); params.push(Number(outletId)); }
    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('DATE(transaction_date) >= ?'); params.push(from); }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('DATE(transaction_date) <= ?'); params.push(to); }
    const s = String(search || '').trim();
    if (s) { where.push('(description LIKE ? OR category LIKE ?)'); params.push(`%${s}%`, `%${s}%`); }

    const PETTY = 'is_petty_cash = 1';
    const CENTRAL = 'COALESCE(is_petty_cash, 0) <> 1';
    const srcCond = source === 'petty' ? [PETTY] : source === 'central' ? [CENTRAL] : [];
    const inList = (ids) => (ids.length ? { cond: 'id IN (?)', p: [ids] } : { cond: '1=0', p: [] });

    // Syarat per status (dipakai untuk daftar dan jumlah di tombol filter)
    const statusCond = (st) => {
      const cond = [];
      const p = [];
      if (st === STATUS.DONE) {
        const l = inList(doneIds);
        cond.push(l.cond);
        p.push(...l.p);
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
    // Syarat alokasi: belum = layak (Cash Central, disetujui) dan belum masuk pengajuan; sudah = sudah masuk pengajuan
    const allocCond = (a) => {
      if (a === 'sudah') {
        const l = inList(allocIds);
        return { cond: [l.cond], p: l.p };
      }
      if (a === 'belum') {
        const l = inList(centralDoneIds);
        const cond = [l.cond, `type = 'Keluar'`];
        const p = [...l.p];
        if (allocIds.length) { cond.push('id NOT IN (?)'); p.push(allocIds); }
        return { cond, p };
      }
      return { cond: [], p: [] };
    };
    const countWhere = async (extraCond, extraP) => {
      const [[row]] = await myWaschenPool.query(
        `SELECT COUNT(*) AS n FROM tr_petty_cash WHERE ${[...where, ...extraCond].join(' AND ')}`,
        [...params, ...extraP]
      );
      return Number(row.n);
    };
    const countFor = (st) => {
      const c = statusCond(st);
      return countWhere([...srcCond, ...c.cond], c.p);
    };
    // Kotak sumber dana: jumlah transaksi dan total pengeluaran disetujui (tidak ikut filter status/sumber)
    const sourceBox = async (cond) => {
      const d = inList(doneIds);
      const [[row]] = await myWaschenPool.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN type = 'Keluar' AND ${d.cond} THEN amount ELSE 0 END), 0) AS spent
         FROM tr_petty_cash WHERE ${[...where, cond].join(' AND ')}`,
        [...d.p, ...params]
      );
      return { count: Number(row.n), spent: Number(row.spent) };
    };
    const [all, pending, done, rejected, petty, central, belumN, sudahN] = await Promise.all([
      ...['', STATUS.PENDING, STATUS.DONE, STATUS.REJECTED].map(countFor),
      sourceBox(PETTY),
      sourceBox(CENTRAL),
      countWhere([CENTRAL, ...allocCond('belum').cond], allocCond('belum').p),
      countWhere([CENTRAL, ...allocCond('sudah').cond], allocCond('sudah').p),
    ]);
    const counts = { '': all, [STATUS.PENDING]: pending, [STATUS.DONE]: done, [STATUS.REJECTED]: rejected };

    const picked = statusCond(status);
    const pickedAlloc = allocCond(alloc);
    const listWhere = [...where, ...srcCond, ...picked.cond, ...pickedAlloc.cond].join(' AND ');
    const listParams = [...params, ...picked.p, ...pickedAlloc.p];
    const total = alloc
      ? await countWhere([...srcCond, ...picked.cond, ...pickedAlloc.cond], [...picked.p, ...pickedAlloc.p])
      : counts[status || ''] ?? all;
    const [rows] = await myWaschenPool.query(
      `${SELECT_POS} WHERE ${listWhere} ORDER BY transaction_date DESC, id DESC LIMIT ? OFFSET ?`,
      [...listParams, limit, (page - 1) * limit]
    );

    const outlets = await getOutlets();
    const oName = new Map(outlets.map((o) => [o.id, o.name]));
    const names = await employeeNames(rows.map((r) => r.cashier_employee_id));
    const accIds = [...new Set(rows.map((r) => Number(reviews.get(Number(r.id))?.debit_account_id)).filter(Boolean))];
    const [accRows] = accIds.length ? await alfiPool.query(`SELECT id, code, name FROM mst_coa WHERE id IN (?)`, [accIds]) : [[]];
    const accById = new Map(accRows.map((a) => [Number(a.id), a]));
    res.json({
      success: true,
      data: rows.map((r) => {
        const rv = reviews.get(Number(r.id));
        const item = shape(r, rv, oName.get(Number(r.outlet_id)), names);
        const al = allocById.get(Number(r.id));
        const acc = rv?.debit_account_id ? accById.get(Number(rv.debit_account_id)) : null;
        return {
          ...item,
          account: acc ? { id: Number(acc.id), code: acc.code, name: acc.name } : null,
          alloc: al ? { pr_id: al.pr_id ? Number(al.pr_id) : null, pr_code: al.pr_code || null } : null,
          can_allocate: Boolean(
            !al && acc && r.type === 'Keluar' && item.source === 'central' && rv?.status === 'APPROVED' && centralId && Number(rv.credit_account_id) === centralId
          ),
        };
      }),
      total,
      counts,
      summary: { petty, central, alloc: { belum: belumN, sudah: sudahN, semua: belumN + sudahN } },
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

  // Pengeluaran Cash Central (gas, galon, dll.) belum dijurnal saat disetujui. Baru masuk buku Cash Central setelah
  // dibayar atau dialokasikan di menu Pembelian (jurnalnya dibuat oleh pembayaran pengajuan). Persetujuan hanya menetapkan akun.
  if (row.type === 'Keluar' && centralId && creditId === centralId) {
    try {
      await alfiPool.query(
        `INSERT INTO tr_petty_cash_review (pos_id, status, debit_account_id, credit_account_id, journal_id, note, reviewed_by) VALUES (?, 'APPROVED', ?, ?, NULL, ?, ?)`,
        [row.id, debitId, creditId, note, actorId]
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw fail(409, 'Pengajuan ini sudah diputuskan.');
      throw err;
    }
    if (row.category) {
      await alfiPool.query(
        `INSERT INTO mst_petty_category_account (category, account_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE account_id = VALUES(account_id)`,
        [String(row.category).slice(0, 150), debitId]
      );
    }
    return { entry_no: null, journal_id: null, deferred: true };
  }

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
      message: out.deferred
        ? `Petty cash disetujui. Jurnal Cash Central dibuat saat pengajuannya dibayar di Pembelian.${pos.message ? ` ${pos.message}` : ''}`
        : `Petty cash disetujui. Jurnal ${out.entry_no} dibuat.${pos.message ? ` ${pos.message}` : ''}`,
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
    if (!review || review.status !== 'APPROVED') throw fail(400, 'Pengajuan ini belum disetujui.');
    const centralId = await validateAccounts(debitId, creditId);
    if (!review.journal_id) {
      // Belum dijurnal (pengeluaran Cash Central menunggu pembayaran di Pembelian): cukup ubah akun yang ditetapkan
      const [alloc] = await alfiPool.query(`SELECT pos_id FROM tr_petty_allocation WHERE pos_id = ? LIMIT 1`, [id]);
      if (alloc.length) throw fail(400, 'Transaksi ini sudah dialokasikan ke pengajuan. Lepas alokasinya dulu.');
      await alfiPool.query(`UPDATE tr_petty_cash_review SET debit_account_id = ?, credit_account_id = ? WHERE pos_id = ?`, [debitId, creditId, id]);
      if (row.type === 'Keluar' && row.category) {
        await alfiPool.query(
          `INSERT INTO mst_petty_category_account (category, account_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE account_id = VALUES(account_id)`,
          [String(row.category).slice(0, 150), debitId]
        );
      }
      return res.json({ success: true, message: 'Akun diperbarui. Belum ada jurnal, dibuat saat pengajuan dibayar.' });
    }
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

// ── Alokasi ke Pengajuan Biaya (petty3.png) ──────────────────────────────────
// Transaksi Keluar sumber Cash Central yang sudah Disetujui (dijurnal ke Cash Central), belum dialokasikan, dan akun
// bebannya SAMA dialokasikan ke pengajuan di menu Pembelian:
//   · new   : langsung membuat pengajuan baru di SuperApp (tr_purchase_request + scope + log, sama seperti Buat Pengajuan)
//   · merge : ditautkan ke pengajuan SuperApp yang SUDAH ADA dan belum dibayar (mis. rekap gas dari tim lain).
//             SuperApp tidak diubah; tautannya hanya di alfi. Selisih nominal hanya diperingatkan.
// Pengajuan yang punya alokasi dibayar Debit akun beban / Kredit Cash Central (dijaga di payRequest); biaya tidak
// tercatat dua kali. Lepas alokasi dari detail pengajuan (sebelum dibayar); pengajuan ditolak → alokasi lepas otomatis.
const WASCHEN_COMPANY_ID = 5;
const BOD_EMPLOYEE_ID = 2;
const OPEN_PR_STATUS = [1, 2, 3, 4, 5]; // belum dibayar
const PR_AMOUNT_SQL = `COALESCE(NULLIF(pr.nominal_bayar, 0), pr.estimasi_harga * pr.qty, 0)`;
const dmy = (s) => `${String(s).slice(8, 10)}/${String(s).slice(5, 7)}/${String(s).slice(0, 4)}`;
const rpId = (n) => `Rp ${new Intl.NumberFormat('id-ID').format(Math.round(n))}`;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

/** Akun beban transaksi yang sudah dialokasikan ke pengajuan (null bila belum ada). */
async function prAllocAccount(prId) {
  const [al] = await alfiPool.query(`SELECT pos_id FROM tr_petty_allocation WHERE pr_id = ? LIMIT 1`, [prId]);
  if (!al.length) return null;
  const rv = (await reviewMap([Number(al[0].pos_id)])).get(Number(al[0].pos_id));
  return rv ? Number(rv.debit_account_id) : null;
}

async function createPrFromRows(me, rows, { title, reqDate, account }) {
  const outlets = await getOutlets();
  const oName = new Map(outlets.map((o) => [o.id, o.name]));
  const total = rows.reduce((s, r) => s + Number(r.amount), 0);
  const outletIds = [...new Set(rows.map((r) => Number(r.outlet_id)))];
  const alasan = `Penggantian kas kecil yang dipakai dari Cash Central: ${rows.length} transaksi, akun ${account.code} ${account.name}. Dibayar dengan Debit akun beban dan Kredit Cash Central; jurnalnya baru dibuat saat pengajuan dibayar.`;
  const deskripsi = rows
    .map((r) => `${dmy(String(r.tx_at).slice(0, 10))} · ${oName.get(Number(r.outlet_id)) || `Outlet #${r.outlet_id}`} · ${r.category}${r.description ? ` - ${String(r.description).trim()}` : ''} · ${rpId(r.amount)} (KK-${r.id})`)
    .join('\n');
  const autoSpv = Number(me.job_level_id) <= 3;
  const status = autoSpv ? 5 : 1;
  const conn = await mainPool.getConnection();
  let prId;
  let prCode;
  try {
    await conn.beginTransaction();
    for (let attempt = 0; ; attempt += 1) {
      prCode = await nextPrCode(conn, 'PR');
      try {
        const [ins] = await conn.query(
          `INSERT INTO tr_purchase_request
             (pr_code, type, requires_ga, employee_id, department_id, tanggal_pengajuan, company_id, outlet_id,
              nama_barang, deskripsi, qty, estimasi_harga, alasan_pembelian, status,
              approved_spv_by, approved_spv_at, approved_finance_by, approved_finance_at, approved_bod_by, approved_bod_at)
           VALUES (?, 'pengajuan', 0, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?,
                   ?, ${autoSpv ? 'NOW()' : 'NULL'}, ?, ${autoSpv ? 'NOW()' : 'NULL'}, ?, ${autoSpv ? 'NOW()' : 'NULL'})`,
          [prCode, me.employee_id, me.department_id, reqDate, WASCHEN_COMPANY_ID, outletIds[0], String(title).slice(0, 255), deskripsi, total, alasan, status,
            autoSpv ? me.employee_id : null, autoSpv ? me.employee_id : null, autoSpv ? BOD_EMPLOYEE_ID : null]
        );
        prId = ins.insertId;
        break;
      } catch (err) {
        if (err.code === 'ER_DUP_ENTRY' && attempt < 3) continue;
        throw err;
      }
    }
    await conn.query(`INSERT IGNORE INTO tr_purchase_request_scope (pr_id, company_id, outlet_id) VALUES ?`, [outletIds.map((o) => [prId, WASCHEN_COMPANY_ID, o])]);
    await writeLog(conn, prId, 'created', me.employee_id, me.full_name, `Pengajuan dibuat dari alokasi Kas Kecil (Cash Central): ${rows.length} transaksi, ${rpId(total)}`);
    if (autoSpv) {
      await writeLog(conn, prId, 'approved_spv', me.employee_id, me.full_name, 'Disetujui supervisor (otomatis - pengaju adalah supervisor)');
      await writeLog(conn, prId, 'skip_ga', me.employee_id, me.full_name, 'Skip approval GA - alokasi kas kecil');
      await writeLog(conn, prId, 'approved_finance', me.employee_id, me.full_name, 'Disetujui SPV Finance (otomatis - langsung antrian pembayaran)');
      const [dir] = await conn.query(`SELECT full_name FROM mst_employee WHERE employee_id = ? LIMIT 1`, [BOD_EMPLOYEE_ID]);
      await writeLog(conn, prId, 'approved_bod', BOD_EMPLOYEE_ID, dir[0]?.full_name || 'Direktur', 'Disetujui Direktur (otomatis - alokasi kas kecil)');
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  return { prId, prCode, status, total };
}

// POST /petty-cash/allocate  { ids, mode: 'new'|'merge', pr_id? (merge), title?, req_date? (new) }
export async function allocatePettyCash(req, res) {
  let claimed = [];
  try {
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw fail(400, 'Pilih minimal satu transaksi.');
    if (ids.length > 200) throw fail(400, 'Maksimal 200 transaksi dalam satu pengajuan.');
    const merge = req.body?.mode === 'merge';

    await releaseDeadAllocations().catch(() => {});
    const [rows] = await myWaschenPool.query(`${SELECT_POS} WHERE id IN (?) ORDER BY transaction_date, id`, [ids]);
    if (rows.length !== ids.length) throw fail(404, 'Sebagian transaksi tidak ditemukan.');
    const [reviews, centralId] = await Promise.all([reviewMap(ids), centralAccountId()]);
    const [already] = await alfiPool.query(`SELECT pos_id FROM tr_petty_allocation WHERE pos_id IN (?)`, [ids]);
    if (already.length) throw fail(409, 'Ada transaksi yang sudah dialokasikan. Muat ulang daftar.');

    let debitId = null;
    for (const r of rows) {
      const rv = reviews.get(Number(r.id));
      if (r.type !== 'Keluar' || Number(r.is_petty_cash) === 1) throw fail(400, 'Hanya pengeluaran Cash Central yang bisa dialokasikan.');
      if (!rv || rv.status !== 'APPROVED') throw fail(400, 'Hanya transaksi yang sudah Disetujui yang bisa dialokasikan.');
      if (!centralId || Number(rv.credit_account_id) !== centralId) throw fail(400, 'Akun Kredit transaksi bukan Cash Central.');
      if (debitId === null) debitId = Number(rv.debit_account_id);
      else if (Number(rv.debit_account_id) !== debitId) throw fail(400, 'Hanya transaksi dengan akun yang sama yang bisa dialokasikan bersama.');
    }
    const total = rows.reduce((s, r) => s + Number(r.amount), 0);
    const amountRows = rows.map((r) => [Number(r.id), Number(r.amount), req.user?.id ?? null]);

    if (merge) {
      const prId = Number(req.body?.pr_id) || 0;
      const [[pr]] = await mainPool.query(
        `SELECT pr.pr_id, pr.pr_code, pr.status, pr.is_deleted, ${PR_AMOUNT_SQL} AS amount FROM tr_purchase_request pr WHERE pr.pr_id = ?`,
        [prId]
      );
      if (!pr || Number(pr.is_deleted) === 1) throw fail(404, 'Pengajuan tidak ditemukan.');
      if (!OPEN_PR_STATUS.includes(Number(pr.status))) throw fail(400, `Pengajuan ${pr.pr_code} sudah dibayar atau ditolak, tidak bisa digabung.`);
      const acc = await prAllocAccount(prId);
      if (acc && acc !== debitId) throw fail(400, `Pengajuan ${pr.pr_code} sudah berisi transaksi dengan akun lain.`);
      try {
        await alfiPool.query(`INSERT INTO tr_petty_allocation (pos_id, amount, allocated_by, pr_id, pr_code) VALUES ?`, [amountRows.map((x) => [...x, prId, pr.pr_code])]);
      } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') throw fail(409, 'Ada transaksi yang baru saja dialokasikan orang lain. Muat ulang daftar.');
        throw err;
      }
      const [[sum]] = await alfiPool.query(`SELECT COALESCE(SUM(amount), 0) AS t FROM tr_petty_allocation WHERE pr_id = ?`, [prId]);
      const diff = Math.round(Number(pr.amount) - Number(sum.t));
      await audit(req, prId, 'UPDATE', { pr_code: pr.pr_code, action: 'gabung_kas_kecil', pos_ids: ids, via: 'alfi' });
      return res.status(201).json({
        success: true,
        message: `${rows.length} transaksi (${rpId(total)}) digabung ke ${pr.pr_code}.${diff ? ` Perhatian: nominal pengajuan ${rpId(pr.amount)}, total transaksi Kas Kecil ${rpId(sum.t)} (selisih ${rpId(Math.abs(diff))}).` : ''}`,
        pr_id: prId,
        pr_code: pr.pr_code,
        diff,
      });
    }

    const me = await loadMe(req);
    if (!me) throw fail(422, 'Akun ini belum terhubung ke data karyawan, sehingga tidak bisa membuat pengajuan. Hubungi admin.');
    const title = String(req.body?.title || '').trim().slice(0, 255);
    if (!title) throw fail(400, 'Judul pengajuan wajib diisi.');
    const reqDate = isDate(req.body?.req_date) ? req.body.req_date : new Date().toISOString().slice(0, 10);
    const [[account]] = await alfiPool.query(`SELECT code, name FROM mst_coa WHERE id = ?`, [debitId]);
    if (!account) throw fail(400, 'Akun transaksi tidak ditemukan.');
    // Tandai dulu (pos_id unik) supaya transaksi yang sama tidak masuk dua pengajuan bila diklik bersamaan
    try {
      await alfiPool.query(`INSERT INTO tr_petty_allocation (pos_id, amount, allocated_by) VALUES ?`, [amountRows]);
      claimed = ids;
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw fail(409, 'Ada transaksi yang baru saja dialokasikan orang lain. Muat ulang daftar.');
      throw err;
    }
    const out = await createPrFromRows(me, rows, { title, reqDate, account });
    await alfiPool.query(`UPDATE tr_petty_allocation SET pr_id = ?, pr_code = ? WHERE pos_id IN (?)`, [out.prId, out.prCode, ids]);
    claimed = [];
    await audit(req, out.prId, 'CREATE', { pr_code: out.prCode, status: out.status, via: 'alfi', source: 'petty_alloc', pos_ids: ids });
    res.status(201).json({ success: true, message: `Pengajuan ${out.prCode} dibuat dari ${rows.length} transaksi (${rpId(total)}).`, pr_id: out.prId, pr_code: out.prCode, diff: 0 });
  } catch (err) {
    if (claimed.length) await alfiPool.query(`DELETE FROM tr_petty_allocation WHERE pos_id IN (?) AND pr_id IS NULL`, [claimed]).catch(() => {});
    handleError(res, err, 'allocate', 'Gagal mengalokasikan ke pengajuan.');
  }
}

// GET /petty-cash/pr-options?search=&account_id=   pengajuan SuperApp yang belum dibayar, untuk "Gabungkan ke pengajuan yang ada"
export async function listPrOptions(req, res) {
  try {
    await releaseDeadAllocations().catch(() => {});
    const s = String(req.query.search || '').trim();
    const where = ['pr.is_deleted = 0', `pr.status IN (${OPEN_PR_STATUS.join(',')})`, `pr.type = 'pengajuan'`];
    const params = [];
    if (s) {
      where.push('(pr.pr_code LIKE ? OR pr.nama_barang LIKE ? OR e.full_name LIKE ?)');
      params.push(`%${s}%`, `%${s}%`, `%${s}%`);
    }
    const [rows] = await mainPool.query(
      `SELECT pr.pr_id, pr.pr_code, pr.nama_barang, pr.status, DATE_FORMAT(pr.tanggal_pengajuan, '%Y-%m-%d') AS tanggal,
              ${PR_AMOUNT_SQL} AS amount, e.full_name AS requester
       FROM tr_purchase_request pr LEFT JOIN mst_employee e ON e.employee_id = pr.employee_id
       WHERE ${where.join(' AND ')} ORDER BY pr.pr_id DESC LIMIT 40`,
      params
    );
    const prIds = rows.map((r) => Number(r.pr_id));
    const [al] = prIds.length
      ? await alfiPool.query(`SELECT pr_id, COUNT(*) AS n, SUM(amount) AS t, MIN(pos_id) AS one FROM tr_petty_allocation WHERE pr_id IN (?) GROUP BY pr_id`, [prIds])
      : [[]];
    const reviews = al.length ? await reviewMap(al.map((a) => Number(a.one))) : new Map();
    const alBy = new Map(al.map((a) => [Number(a.pr_id), { n: Number(a.n), total: Number(a.t), account_id: Number(reviews.get(Number(a.one))?.debit_account_id) || null }]));
    const acc = Number(req.query.account_id) || 0;
    res.json({
      success: true,
      data: rows.map((r) => {
        const a = alBy.get(Number(r.pr_id)) || null;
        return {
          pr_id: Number(r.pr_id), pr_code: r.pr_code, title: r.nama_barang, status: Number(r.status), tanggal: r.tanggal,
          amount: Number(r.amount), requester: r.requester, allocated: a,
          other_account: Boolean(acc && a?.account_id && a.account_id !== acc),
        };
      }),
    });
  } catch (err) {
    handleError(res, err, 'pr-options', 'Gagal memuat daftar pengajuan.');
  }
}

// POST /petty-cash/pr/:prId/release   lepas semua alokasi Kas Kecil dari pengajuan (sebelum dibayar). SuperApp tidak diubah.
export async function releasePrAllocation(req, res) {
  try {
    const prId = Number(req.params.prId);
    const [[pr]] = await mainPool.query(`SELECT pr_code, status FROM tr_purchase_request WHERE pr_id = ?`, [prId]);
    if (!pr) throw fail(404, 'Pengajuan tidak ditemukan.');
    if ([6, 7].includes(Number(pr.status))) throw fail(400, 'Pengajuan sudah dibayar, alokasinya tidak bisa dilepas.');
    const [del] = await alfiPool.query(`DELETE FROM tr_petty_allocation WHERE pr_id = ?`, [prId]);
    if (del.affectedRows) await audit(req, prId, 'UPDATE', { pr_code: pr.pr_code, action: 'lepas_kas_kecil', count: del.affectedRows, via: 'alfi' });
    res.json({ success: true, message: `${del.affectedRows} transaksi Kas Kecil dilepas dari ${pr.pr_code} dan kembali "Belum dialokasikan".` });
  } catch (err) {
    handleError(res, err, 'release', 'Gagal melepas alokasi.');
  }
}

// ── Unduh Excel (contoh: aiAgent/petty4.png) ────────────────────────────────
// GET /petty-cash/export?outlet_id=&search=&date_from=&date_to=&source=petty|central
// Satu sheet per outlet. Saldo (BALANCE) = kas laci: Uang Masuk (top up) menambah, Uang Keluar sumber Petty Cash mengurangi,
// hanya yang sudah disetujui. Keluar sumber Cash Central tidak mengurangi laci. Saldo awal = hal yang sama sebelum tanggal awal filter.
const SHEET_NAME = (s) => String(s || 'Outlet').replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Outlet';
export async function exportPettyCash(req, res) {
  try {
    const { outlet_id: outletId, search, date_from: from, date_to: to, source } = req.query;
    const where = ['1=1'];
    const params = [];
    if (Number(outletId)) { where.push('outlet_id = ?'); params.push(Number(outletId)); }
    const okFrom = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : null;
    if (okFrom) { where.push('DATE(transaction_date) >= ?'); params.push(okFrom); }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('DATE(transaction_date) <= ?'); params.push(to); }
    const s = String(search || '').trim();
    if (s) { where.push('(description LIKE ? OR category LIKE ?)'); params.push(`%${s}%`, `%${s}%`); }
    if (source === 'petty') where.push('is_petty_cash = 1');
    if (source === 'central') where.push('COALESCE(is_petty_cash, 0) <> 1');

    const [rows] = await myWaschenPool.query(
      `SELECT id, outlet_id, type, is_petty_cash, category, amount, qty, unit_price, description, status AS pos_status,
              DATE_FORMAT(transaction_date, '%Y-%m-%d') AS d
       FROM tr_petty_cash WHERE ${where.join(' AND ')} ORDER BY outlet_id, transaction_date, id`,
      params
    );
    const ids = rows.map((r) => Number(r.id));
    const reviews = ids.length ? await reviewMap(ids) : new Map();
    const [allocs] = ids.length ? await alfiPool.query(`SELECT pos_id, pr_code AS ref FROM tr_petty_allocation WHERE pos_id IN (?)`, [ids]) : [[]];
    const allocBy = new Map(allocs.map((a) => [Number(a.pos_id), a.ref]));
    const opening = new Map();
    if (okFrom) {
      const [ob] = await myWaschenPool.query(
        `SELECT outlet_id, SUM(CASE WHEN type = 'Masuk' THEN amount ELSE -amount END) AS bal
         FROM tr_petty_cash WHERE (type = 'Masuk' OR is_petty_cash = 1) AND status = 'Disetujui' AND DATE(transaction_date) < ? GROUP BY outlet_id`,
        [okFrom]
      );
      ob.forEach((o) => opening.set(Number(o.outlet_id), Number(o.bal) || 0));
    }

    const outlets = await getOutlets();
    const oName = new Map(outlets.map((o) => [o.id, o.name]));
    const groups = new Map();
    rows.forEach((r) => groups.set(Number(r.outlet_id), [...(groups.get(Number(r.outlet_id)) || []), r]));
    if (!groups.size && Number(outletId)) groups.set(Number(outletId), []);

    const wb = new ExcelJS.Workbook();
    const HEAD = ['TANGGAL', 'STATUS', 'SUMBER', 'SUB KATEGORI', 'KETERANGAN', 'QTY', 'BIAYA', 'DEBIT', 'CREDIT', 'BALANCE', 'CHECK', 'CATATAN'];
    const WIDTH = [13, 15, 15, 26, 40, 7, 13, 13, 13, 14, 12, 34];
    const RP = '"Rp"#,##0;-"Rp"#,##0';
    const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
    const used = new Set();
    const ordered = [...groups.keys()].sort((a, b) => String(oName.get(a) || a).localeCompare(String(oName.get(b) || b)));
    if (!ordered.length) ordered.push(0);
    for (const oid of ordered) {
      let name = SHEET_NAME(oName.get(oid) || (oid ? `Outlet ${oid}` : 'Kas Kecil'));
      while (used.has(name)) name = SHEET_NAME(`${name} ${oid}`);
      used.add(name);
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = WIDTH.map((w) => ({ width: w }));
      const head = ws.addRow(HEAD);
      head.height = 20;
      head.eachCell((c) => {
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = fill('FF3F4A7A');
        c.alignment = { vertical: 'middle', horizontal: 'center' };
      });
      let bal = opening.get(oid) || 0;
      if (okFrom) {
        const r0 = ws.addRow([null, null, null, null, 'SALDO AWAL', null, null, null, null, bal, null, `Saldo laci sebelum ${dmy(okFrom)}`]);
        r0.font = { italic: true, color: { argb: 'FF64748B' } };
      }
      for (const r of groups.get(oid) || []) {
        const rv = reviews.get(Number(r.id));
        const approved = rv ? rv.status === 'APPROVED' : r.pos_status === 'Disetujui';
        const rejected = rv ? rv.status === 'REJECTED' : r.pos_status === 'Ditolak';
        const petty = Number(r.is_petty_cash) === 1;
        const masuk = r.type === 'Masuk';
        const amt = Number(r.amount) || 0;
        const counts = approved && (petty || masuk); // top up (Masuk) selalu masuk ke laci
        if (counts) bal += masuk ? amt : -amt;
        const notes = [];
        if (!approved) notes.push(rejected ? 'Ditolak' : 'Pengajuan (belum disetujui)');
        if (!petty && !masuk) notes.push('Cash Central (tidak mengurangi saldo laci)');
        if (allocBy.get(Number(r.id))) notes.push(`Dialokasikan ${allocBy.get(Number(r.id))}`);
        const row = ws.addRow([
          dmy(r.d),
          masuk ? 'UANG MASUK' : 'UANG KELUAR',
          masuk ? '' : petty ? 'PETTY CASH' : 'CASH CENTRAL',
          r.category || '',
          r.description ? String(r.description).trim() : '',
          Number(r.qty) || 1,
          Number(r.unit_price) || amt,
          masuk ? amt : null,
          masuk ? null : amt,
          counts ? bal : null,
          masuk ? 'TOP UP' : '',
          notes.join(' · '),
        ]);
        const st = row.getCell(2);
        st.fill = fill(masuk ? 'FF86EFAC' : 'FFF87171');
        st.font = { bold: true, color: { argb: masuk ? 'FF14532D' : 'FFFFFFFF' } };
        st.alignment = { horizontal: 'center' };
        if (!masuk) row.getCell(3).fill = fill(petty ? 'FFE5E7EB' : 'FFDBEAFE');
        row.getCell(3).alignment = { horizontal: 'center' };
        if (masuk) {
          const ck = row.getCell(11);
          ck.fill = fill('FF1E40AF');
          ck.font = { bold: true, color: { argb: 'FFFFFFFF' } };
          ck.alignment = { horizontal: 'center' };
        }
        if (rejected) row.font = { color: { argb: 'FF94A3B8' }, strike: true };
      }
      [7, 8, 9, 10].forEach((i) => { ws.getColumn(i).numFmt = RP; });
      ws.getColumn(6).alignment = { horizontal: 'center' };
      ws.getColumn(1).alignment = { horizontal: 'center' };
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: HEAD.length } };
      ws.eachRow((row) => row.eachCell({ includeEmpty: true }, (c) => { c.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } }; }));
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="kas-kecil-${okFrom || 'semua'}_${to || ''}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[petty-cash export]', err);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Gagal membuat file Excel.' });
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
    // Hanya yang BELUM diputuskan di alfi (dulu: 300 terbaru saja, sehingga transaksi lama tidak pernah terjurnal).
    // Masuk bukan-laci (Central Cash) memang menunggu Finance, jadi tidak diambil.
    const [done] = await alfiPool.query(`SELECT pos_id FROM tr_petty_cash_review`);
    const doneIds = done.map((r) => Number(r.pos_id));
    const [pos] = await myWaschenPool.query(
      `${SELECT_POS} WHERE status = 'Disetujui' AND NOT (type = 'Masuk' AND COALESCE(is_petty_cash, 0) <> 1)
       ${doneIds.length ? 'AND id NOT IN (?)' : ''} ORDER BY id LIMIT 500`,
      doneIds.length ? [doneIds] : []
    );
    for (const r of pos) {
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
