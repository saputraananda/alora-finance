import fs from 'fs';
import path from 'path';
import { mainPool } from '../../db/pool.js';
import { mstOutlet } from '../../utils/outletSource.js';
import { loadMe } from '../../utils/pengajuanAccess.js';
import { postPurchaseJournal, postAffiliateShareJournal, businessName } from '../../utils/purchaseJournal.js';
import { businessOfCompany } from '../../config/businesses.js';
import { pool as alfiPool } from '../../db/pool.js';
import { normalizeFaktur, fakturDebitLines, saveFaktur } from '../../utils/purchaseFaktur.js';
import { removeUploaded } from '../../utils/purchaseUpload.js';
import { sanitize, audit, loadPr, writeLog } from './pengajuanActions.controller.js';

// ════════════════════════════════════════════════════════════════════════════
// BAYAR  (status 5 → 6 pengajuan biasa · 5 → 7 reimburse) — MENULIS ke database SuperApp.
// Meniru processPayment di SuperApp (backend-superapp/.../pengajuan.controller.js).
//
// multipart/form-data:
//   classification_ids (JSON array / "1,2"), payment_method (cash|kredit),
//   termin_value + termin_unit (hari|bulan|tahun, wajib bila kredit),
//   nominal_bayar, admin_fee, payment_note, paid_at (YYYY-MM-DDTHH:mm),
//   allocations (JSON [{classification_id, company_id, outlet_id, nominal}]) bila ada >1 sel,
//   classification_splits (JSON {id: nominal}), attachments[] (bukti baru, maks 5)
//   atau proof_attachment_id (lampiran yang sudah ada dipakai sebagai bukti)
//
// Setelah pembayaran tercatat, jurnal dibuat otomatis. Kegagalan jurnal TIDAK membatalkan
// pembayaran; pengajuan bisa dijurnalkan ulang lewat POST /requests/:id/journal.
// ════════════════════════════════════════════════════════════════════════════

const WASCHEN_COMPANY_ID = 5;
const rpFmt = (n) => `Rp ${new Intl.NumberFormat('id-ID').format(n)}`;

const parseJson = (raw) => {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const parseClassificationIds = (raw) => {
  if (raw == null || raw === '') return [];
  let list = raw;
  if (typeof raw === 'string') {
    const parsed = parseJson(raw);
    list = Array.isArray(parsed) ? parsed : raw.split(',');
  }
  if (!Array.isArray(list)) list = [list];
  return [...new Set(list.map(Number).filter((v) => Number.isInteger(v) && v > 0))];
};

const parseClassificationSplits = (raw, ids, nominal) => {
  if (ids.length === 1) return { [ids[0]]: nominal ?? null };
  const obj = parseJson(raw);
  const out = {};
  for (const id of ids) {
    const v = obj && typeof obj === 'object' ? Number(obj[id] ?? obj[String(id)]) : NaN;
    out[id] = Number.isFinite(v) && v > 0 ? v : null;
  }
  return out;
};

async function getScopesOfPr(conn, prId) {
  const [rows] = await conn.query(
    `SELECT prs.company_id, c.company_name, prs.outlet_id, o.full_name AS outlet_name
     FROM tr_purchase_request_scope prs
     LEFT JOIN mst_company c ON c.company_id = prs.company_id
     LEFT JOIN ${mstOutlet()} o ON o.id         = prs.outlet_id
     WHERE prs.pr_id = ? ORDER BY c.company_name, o.full_name`,
    [prId]
  );
  const companies = [];
  const outlets = [];
  for (const r of rows) {
    if (!companies.some((c) => c.company_id === r.company_id)) companies.push({ company_id: r.company_id, company_name: r.company_name });
    if (r.outlet_id && !outlets.some((o) => o.outlet_id === r.outlet_id)) outlets.push({ outlet_id: r.outlet_id, outlet_name: r.outlet_name });
  }
  return { companies, outlets };
}

const scopePayTargets = ({ companies = [], outlets = [] }) => {
  const targets = [];
  for (const c of companies) {
    const cid = Number(c.company_id);
    if (cid === WASCHEN_COMPANY_ID && outlets.length) {
      for (const o of outlets) targets.push({ company_id: cid, outlet_id: Number(o.outlet_id), company_name: c.company_name, outlet_name: o.outlet_name });
    } else {
      targets.push({ company_id: cid, outlet_id: null, company_name: c.company_name, outlet_name: null });
    }
  }
  return targets;
};

const sameAlloc = (a, b) =>
  Number(a.classification_id) === Number(b.classification_id) &&
  Number(a.company_id) === Number(b.company_id) &&
  Number(a.outlet_id || 0) === Number(b.outlet_id || 0);

function parseAllocations(raw, classIds, targets, nominalBayar, splitsRaw) {
  if (!targets.length) return { rows: [], error: null };
  const cells = [];
  for (const cid of classIds) {
    for (const t of targets) cells.push({ classification_id: cid, company_id: t.company_id, outlet_id: t.outlet_id, company_name: t.company_name, outlet_name: t.outlet_name });
  }
  if (cells.length === 1) return { rows: [{ ...cells[0], nominal: nominalBayar ?? null }], error: null };

  const list = parseJson(raw);
  if ((!Array.isArray(list) || !list.length) && targets.length === 1) {
    const splits = parseClassificationSplits(splitsRaw, classIds, nominalBayar);
    return {
      rows: classIds.map((cid) => ({
        classification_id: cid,
        company_id: targets[0].company_id,
        outlet_id: targets[0].outlet_id,
        company_name: targets[0].company_name,
        outlet_name: targets[0].outlet_name,
        nominal: splits[cid] ?? null,
      })),
      error: null,
    };
  }
  if (!Array.isArray(list) || !list.length) return { rows: [], error: 'Alokasi per kategori wajib diisi.' };

  const rows = cells.map((cell) => {
    const hit = list.find((r) => sameAlloc(r, cell));
    const n = hit == null ? NaN : Number(hit.nominal);
    return { ...cell, nominal: Number.isFinite(n) && n > 0 ? Math.round(n) : null };
  });
  if (nominalBayar) {
    const sum = rows.reduce((s, r) => s + (Number(r.nominal) || 0), 0);
    if (sum !== Math.round(Number(nominalBayar))) return { rows: [], error: 'Total alokasi harus sama dengan nominal bayar.' };
  }
  return { rows, error: null };
}

const splitsFromAllocations = (classIds, rows) => {
  const out = {};
  for (const id of classIds) {
    const sum = rows.filter((r) => Number(r.classification_id) === Number(id)).reduce((s, r) => s + (Number(r.nominal) || 0), 0);
    out[id] = sum || null;
  }
  return out;
};

function classificationLabel(classRows, splits, allocRows, targetsCount) {
  const nameById = new Map(classRows.map((c) => [Number(c.id), c.classification_name]));
  if (allocRows.length > 1 && targetsCount > 1) {
    return allocRows
      .map((r) => `${nameById.get(Number(r.classification_id)) || '—'} · ${r.outlet_name || r.company_name || '—'}${r.nominal ? ` (${rpFmt(r.nominal)})` : ''}`)
      .join(', ');
  }
  return classRows.map((c) => (splits[c.id] ? `${c.classification_name} (${rpFmt(splits[c.id])})` : c.classification_name)).join(', ');
}

// postings = { debit: [{account_id, nominal}], credit: [{account_id, nominal}] } — baris jurnal yang diisi Finance di modal Bayar.
// Biaya admin = baris Debit berakun Beban Administrasi Bank (tidak ada isian terpisah).
const parseSide = (v) =>
  (Array.isArray(v) ? v : []).map((it) => {
    const id = Number(it?.account_id);
    const n = Math.round(Number(it?.nominal));
    return { account_id: Number.isInteger(id) && id > 0 ? id : null, nominal: Number.isFinite(n) && n > 0 ? n : null };
  });
const parsePostings = (raw) => {
  const p = parseJson(raw);
  return { debit: parseSide(p?.debit), credit: parseSide(p?.credit) };
};

const adminFeeAccountId = async () => {
  const [[row]] = await alfiPool.query(`SELECT account_id FROM mst_account_map WHERE role = 'BEBAN_ADMIN_BANK'`);
  return row?.account_id ? Number(row.account_id) : null;
};

// Keterangan pengajuan campuran: porsi per bisnis dalam persen, mis. "Cleanox 50% · Waschen 50%". null = bukan campuran.
function campuranLabel(allocRows, nominal) {
  const byBiz = new Map();
  for (const r of allocRows) {
    const b = businessOfCompany(r.company_id);
    if (b) byBiz.set(b, (byBiz.get(b) || 0) + Number(r.nominal || 0));
  }
  if (byBiz.size < 2 || !nominal) return null;
  const pct = (v) => Math.round((v / nominal) * 10000) / 100;
  return `Pengajuan campuran (${[...byBiz].map(([b, v]) => `${businessName(b)} ${pct(v)}%`).join(' · ')})`;
}

// GET /purchasing/pay-accounts — akun bawaan untuk modal Bayar (per buku bisnis aktif)
export async function getPayAccounts(req, res) {
  try {
    const [[bank]] = await alfiPool.query(`SELECT account_id FROM mst_account_map WHERE role = 'BANK'`);
    const [[utang]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE code = '2-1100' AND (is_active IS NULL OR is_active = 1)`);
    res.json({
      admin_fee_account_id: await adminFeeAccountId(),
      bank_account_id: bank?.account_id ? Number(bank.account_id) : null,
      utang_usaha_account_id: utang?.id ? Number(utang.id) : null,
    });
  } catch (err) {
    console.error('[purchasing.getPayAccounts]', err);
    res.status(500).json({ success: false, message: 'Gagal memuat akun pembayaran.' });
  }
}

// Setiap baris wajib punya akun & nominal, akun tidak berulang, total Debit = total Kredit.
function checkLines(pk) {
  for (const [label, list] of [['Debit', pk.debit], ['Kredit', pk.credit]]) {
    if (!list.length) return `Isi minimal satu baris ${label}.`;
    if (list.some((x) => !x.account_id || !x.nominal)) return `Setiap baris ${label} wajib punya akun dan nominal.`;
    if (new Set(list.map((x) => x.account_id)).size !== list.length) return `Akun ${label} tidak boleh dipakai dua kali.`;
  }
  const sum = (list) => list.reduce((a, x) => a + x.nominal, 0);
  if (sum(pk.debit) !== sum(pk.credit)) return `Total Debit (${rpFmt(sum(pk.debit))}) harus sama dengan total Kredit (${rpFmt(sum(pk.credit))}).`;
  return null;
}

// Akun harus aktif dan bukan header. Mengembalikan pesan galat atau null.
async function checkPostingAccounts(pk) {
  const ids = [...pk.debit, ...pk.credit].map((x) => x.account_id);
  if (!ids.length) return null;
  if (pk.debit.some((d) => pk.credit.some((c) => c.account_id === d.account_id))) return 'Akun Debit dan Kredit tidak boleh sama.';
  const [rows] = await alfiPool.query(
    `SELECT id, code, name FROM mst_coa WHERE id IN (?) AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`,
    [ids]
  );
  if (rows.length !== new Set(ids).size) return 'Akun Debit/Kredit tidak valid (tidak aktif atau akun induk).';
  return null;
}

// Alokasi per perusahaan/outlet (tanpa klasifikasi). Hanya perlu bila pengajuan mencakup lebih dari satu target.
function parsePayAlloc(raw, targets, nominal) {
  if (targets.length <= 1) return { rows: [], error: null };
  const list = parseJson(raw);
  if (!Array.isArray(list) || !list.length) return { rows: [], error: 'Alokasi nominal per outlet wajib diisi.' };
  const rows = targets.map((t) => {
    const hit = list.find((r) => Number(r.company_id) === Number(t.company_id) && Number(r.outlet_id || 0) === Number(t.outlet_id || 0));
    const n = Math.round(Number(hit?.nominal));
    return { company_id: t.company_id, outlet_id: t.outlet_id || 0, nominal: Number.isFinite(n) && n > 0 ? n : 0 };
  });
  if (rows.some((r) => !r.nominal)) return { rows: [], error: 'Setiap outlet/perusahaan wajib punya nominal alokasi.' };
  if (nominal && rows.reduce((a, r) => a + r.nominal, 0) !== Math.round(nominal)) return { rows: [], error: 'Total alokasi harus sama dengan nominal bayar.' };
  return { rows, error: null };
}

async function savePostingAccounts(prId, pk, allocRows, actorId) {
  if (!pk.debit.length && !pk.credit.length && !allocRows.length) return;
  await alfiPool.query(`DELETE FROM tr_purchase_pay_account WHERE pr_id = ?`, [prId]);
  await alfiPool.query(`DELETE FROM tr_purchase_pay_alloc WHERE pr_id = ?`, [prId]);
  const rows = [
    ...pk.debit.map((x) => [prId, 0, 'D', x.account_id, x.nominal, actorId]),
    ...pk.credit.map((x) => [prId, 0, 'K', x.account_id, x.nominal, actorId]),
  ];
  if (rows.length) {
    await alfiPool.query(
      `INSERT INTO tr_purchase_pay_account (pr_id, classification_id, side, account_id, nominal, created_by) VALUES ${rows.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
      rows.flat()
    );
  }
  if (allocRows.length) {
    await alfiPool.query(
      `INSERT INTO tr_purchase_pay_alloc (pr_id, company_id, outlet_id, nominal) VALUES ${allocRows.map(() => '(?, ?, ?, ?)').join(', ')}`,
      allocRows.flatMap((r) => [prId, r.company_id, r.outlet_id, r.nominal])
    );
  }
}

// POST /purchasing/requests/:id/pay
export async function payRequest(req, res) {
  const files = req.files || [];
  const fail = (code, message) => {
    removeUploaded(files);
    return res.status(code).json({ success: false, message });
  };
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return fail(400, 'ID tidak valid.');
  const me = await loadMe(req);
  if (!me) return fail(422, 'Akun ini belum terhubung ke data karyawan, sehingga tidak bisa melakukan aksi. Hubungi admin.');

  const b = req.body || {};
  const classIds = parseClassificationIds(b.classification_ids ?? b.classification_id);
  const pk = parsePostings(b.postings);
  if (!classIds.length && !(pk.debit.length && pk.credit.length)) return fail(400, 'Akun Debit dan Kredit wajib dipilih.');
  {
    const bad = await checkPostingAccounts(pk);
    if (bad) return fail(400, bad);
  }
  // Pengajuan yang punya alokasi Kas Kecil (Cash Central): beban transaksi itu sudah dijurnal saat transaksi POS disetujui,
  // jadi bagian itu wajib Debit Cash Central. Akun beban lain hanya boleh untuk kelebihan nominal pengajuan di atas total
  // transaksi Kas Kecil (mis. rekap yang juga memuat biaya lain), supaya biaya tidak tercatat dua kali.
  {
    const [[pa]] = await alfiPool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS t FROM tr_petty_allocation WHERE pr_id = ?`, [id]);
    if (Number(pa?.n) > 0) {
      const [[cc]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE code = '1-1101' LIMIT 1`);
      const feeId = await adminFeeAccountId();
      const centralId = cc ? Number(cc.id) : null;
      const allocTotal = Math.round(Number(pa.t) || 0);
      const central = pk.debit.filter((x) => x.account_id === centralId).reduce((a, x) => a + x.nominal, 0);
      const other = pk.debit.filter((x) => x.account_id !== centralId && x.account_id !== feeId).reduce((a, x) => a + x.nominal, 0);
      const room = Math.max(0, central + other - allocTotal); // kelebihan di atas total Kas Kecil
      if (classIds.length || !central || other > room) {
        return fail(400, `Pengajuan ini berisi transaksi Kas Kecil Cash Central (${rpFmt(allocTotal)}). Bagian itu harus Debit Cash Central (1-1101), bukan akun beban, karena bebannya sudah dijurnal saat transaksi disetujui. Akun beban hanya untuk kelebihan di atas ${rpFmt(allocTotal)}.`);
      }
      if (pk.credit.some((x) => x.account_id === centralId)) return fail(400, 'Akun Kredit tidak boleh Cash Central. Pilih Bank sebagai sumber uang penggantinya.');
    }
  }
  // Alur baris jurnal: nominal bayar = total Debit di luar biaya admin; biaya admin = baris Debit akun Beban Administrasi Bank
  let lineNominal = null;
  let lineFee = null;
  if (!classIds.length) {
    const bad = checkLines(pk);
    if (bad) return fail(400, bad);
    const feeId = await adminFeeAccountId();
    lineFee = pk.debit.filter((x) => x.account_id === feeId).reduce((a, x) => a + x.nominal, 0) || null;
    lineNominal = pk.debit.reduce((a, x) => a + x.nominal, 0) - (lineFee || 0);
    if (lineNominal <= 0) return fail(400, 'Isi baris Debit untuk nilai pengajuan, bukan hanya biaya admin.');
  }
  // Faktur Pembelian terlampir (draf dari form Buat Faktur) — divalidasi dulu, disimpan setelah pembayaran tercatat
  let faktur = null;
  if (b.faktur) {
    if (classIds.length) return fail(400, 'Faktur hanya untuk alur akun Debit/Kredit.');
    let raw;
    try { raw = JSON.parse(b.faktur); } catch { return fail(400, 'Data faktur tidak valid.'); }
    const r = await normalizeFaktur(raw, { fromPr: true, prId: id });
    if (r.error) return fail(r.status || 400, r.error);
    const need = fakturDebitLines(r.data);
    for (const n of need) {
      const have = pk.debit.filter((x) => x.account_id === n.account_id).reduce((a, x) => a + x.nominal, 0);
      if (have + 0.005 < n.nominal) return fail(400, 'Baris Debit tidak sesuai dengan akun pada faktur. Buka ulang form bayar.');
    }
    const diffReason = sanitize(String(raw.diff_reason || '')).slice(0, 255);
    if (Math.abs(r.data.total - lineNominal) > 0.5 && !diffReason) return fail(400, 'Total faktur berbeda dengan total pengajuan. Isi alasan selisih.');
    faktur = { data: r.data, diffReason: diffReason || null };
  }
  const method = ['cash', 'kredit'].includes(b.payment_method) ? b.payment_method : null;
  if (!method) return fail(400, 'Metode pembayaran (Tunai/Kredit) wajib dipilih.');
  // Bukti boleh berupa file baru atau lampiran pengajuan yang sudah ada
  const proofAttachmentId = Number(b.proof_attachment_id) || 0;
  if (!files.length && !proofAttachmentId) return fail(400, 'Bukti pembayaran wajib dilampirkan.');

  let terminValue = null;
  let terminUnit = null;
  let jatuhTempo = null;
  if (method === 'kredit') {
    terminValue = b.termin_value ? Number(b.termin_value) : null;
    terminUnit = ['hari', 'bulan', 'tahun'].includes(b.termin_unit) ? b.termin_unit : null;
    if (!terminValue || !terminUnit) return fail(400, 'Termin wajib diisi untuk pembayaran kredit.');
    const d = new Date();
    if (terminUnit === 'hari') d.setDate(d.getDate() + terminValue);
    else if (terminUnit === 'bulan') d.setMonth(d.getMonth() + terminValue);
    else d.setFullYear(d.getFullYear() + terminValue);
    jatuhTempo = d.toISOString().split('T')[0];
  }
  const note = b.payment_note ? sanitize(b.payment_note) : null;
  const nominal = classIds.length ? Number(b.nominal_bayar) || null : lineNominal;
  const adminFee = classIds.length ? Number(b.admin_fee) || null : lineFee;
  const paidRaw = b.paid_at ? String(b.paid_at).trim() : '';
  const paidAt = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(paidRaw) ? paidRaw.replace('T', ' ') : null;

  const conn = await mainPool.getConnection();
  try {
    await conn.beginTransaction();
    const pr = await loadPr(conn, id);
    if (!pr) {
      await conn.rollback();
      return fail(404, 'Pengajuan tidak ditemukan.');
    }
    if (Number(pr.status) !== 5) {
      await conn.rollback();
      return fail(400, 'Pengajuan belum siap untuk pembayaran, atau sudah diproses.');
    }

    const classRows = classIds.length
      ? (await conn.query(
          `SELECT id, classification_name FROM mst_purchase_classification WHERE is_active = 1 AND id IN (?) ORDER BY classification_name`,
          [classIds]
        ))[0]
      : [];
    if (classIds.length && !classRows.length) {
      await conn.rollback();
      return fail(400, 'Klasifikasi tidak valid.');
    }
    const cIds = classRows.map((c) => c.id);

    const targets = scopePayTargets(await getScopesOfPr(conn, id));
    // Alur lama (klasifikasi) tetap didukung; alur baru memakai akun Debit/Kredit + alokasi per outlet
    const parsed = cIds.length ? parseAllocations(b.allocations, cIds, targets, nominal, b.classification_splits) : { rows: [], error: null };
    if (parsed.error) {
      await conn.rollback();
      return fail(400, parsed.error);
    }
    const payAlloc = cIds.length ? { rows: [], error: null } : parsePayAlloc(b.allocations, targets, nominal);
    if (payAlloc.error) {
      await conn.rollback();
      return fail(400, payAlloc.error);
    }
    const splits = !cIds.length ? {} : parsed.rows.length ? splitsFromAllocations(cIds, parsed.rows) : parseClassificationSplits(b.classification_splits, cIds, nominal);
    let classLabel = classificationLabel(classRows, splits, parsed.rows, targets.length);
    if (!cIds.length) {
      const [acc] = await alfiPool.query(`SELECT id, code, name FROM mst_coa WHERE id IN (?)`, [[...pk.debit, ...pk.credit].map((x) => x.account_id)]);
      const nm = (x) => { const a = acc.find((y) => Number(y.id) === x.account_id); return `${a ? `${a.code} ${a.name}` : x.account_id}${(pk.debit.length > 1 || pk.credit.length > 1) ? ` (${rpFmt(x.nominal)})` : ''}`; };
      classLabel = `Debit ${pk.debit.map(nm).join(', ')} / Kredit ${pk.credit.map(nm).join(', ')}`;
    }

    const reimburse = pr.type === 'reimburse';
    const toStatus = reimburse ? 7 : 6;
    let proofPath = null;
    if (proofAttachmentId) {
      const [[att]] = await conn.query(`SELECT file_path FROM tr_purchase_request_attachment WHERE attachment_id = ? AND pr_id = ?`, [proofAttachmentId, id]);
      if (!att) {
        await conn.rollback();
        return fail(400, 'Lampiran yang dipilih sebagai bukti tidak ditemukan.');
      }
      proofPath = att.file_path;
    }
    proofPath = proofPath || `purchase/${files[0].filename}`;
    const paidSql = paidAt ? '?' : 'NOW()';
    const paidParam = paidAt ? [paidAt] : [];
    const completeSql = reimburse ? `, completed_by = ?, completed_at = ${paidSql}, invoice_proof_path = ?` : '';

    const [upd] = await conn.query(
      `UPDATE tr_purchase_request SET
          status = ?, classification_id = ?, payment_method = ?,
          termin_value = ?, termin_unit = ?, jatuh_tempo = ?,
          nominal_bayar = ?, admin_fee = ?,
          paid_by = ?, paid_at = ${paidSql},
          payment_proof_path = ?, payment_note = ?
          ${completeSql},
          updated_at = NOW()
       WHERE pr_id = ? AND status = 5`,
      [
        toStatus, cIds[0] ?? null, method, terminValue, terminUnit, jatuhTempo, nominal, adminFee,
        me.employee_id, ...paidParam, proofPath, note,
        ...(reimburse ? [me.employee_id, ...paidParam, proofPath] : []),
        id,
      ]
    );
    if (!upd.affectedRows) {
      await conn.rollback();
      return fail(409, 'Status pengajuan baru saja berubah. Muat ulang daftar.');
    }

    // Klasifikasi & alokasi
    if (cIds.length) {
      await conn.query(`DELETE FROM tr_purchase_request_classification WHERE pr_id = ?`, [id]);
      await conn.query(
        `INSERT IGNORE INTO tr_purchase_request_classification (pr_id, classification_id, nominal) VALUES ${cIds.map(() => '(?, ?, ?)').join(', ')}`,
        cIds.flatMap((cid) => [id, cid, splits[cid] ?? null])
      );
    }
    if (parsed.rows.length) {
      await conn.query(`DELETE FROM tr_purchase_request_allocation WHERE pr_id = ?`, [id]);
      await conn.query(
        `INSERT INTO tr_purchase_request_allocation (pr_id, classification_id, company_id, outlet_id, nominal) VALUES ${parsed.rows.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
        parsed.rows.flatMap((r) => [id, r.classification_id, r.company_id, r.outlet_id, r.nominal])
      );
    }

    // Riwayat bayar (tunai). Kredit dicatat lewat cicilan.
    if (method === 'cash') {
      await conn.query(
        `INSERT INTO tr_purchase_request_payment (pr_id, nominal_bayar, proof_path, note, paid_by, paid_by_name, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, ${paidSql})`,
        [id, nominal || 0, proofPath, note, me.employee_id, me.full_name, ...paidParam]
      );
    }
    for (const f of files) {
      await conn.query(
        `INSERT INTO tr_purchase_request_attachment (pr_id, file_path, original_name, mime_type, file_size_kb) VALUES (?, ?, ?, ?, ?)`,
        [id, `purchase/${f.filename}`, f.originalname, f.mimetype, Math.round(f.size / 1024)]
      );
    }

    const termLbl = method === 'kredit' ? ` | Termin: ${terminValue} ${terminUnit} (jatuh tempo: ${jatuhTempo})` : '';
    const nomLbl = nominal ? ` | ${method === 'kredit' ? 'Total Tagihan Kredit' : 'Nominal Bayar'}: ${rpFmt(nominal)}` : '';
    const feeLbl = adminFee ? ` | Biaya Admin: ${rpFmt(adminFee)}` : '';
    const campuran = cIds.length ? null : campuranLabel(payAlloc.rows, nominal);
    const noteLbl = `${campuran ? ` | ${campuran}` : ''}${note ? ` | ${note}` : ''}`;
    await writeLog(
      conn, id, 'paid', me.employee_id, me.full_name,
      reimburse
        ? `Pembayaran reimburse dilakukan | Metode: ${method} | Klasifikasi: ${classLabel}${nomLbl}${feeLbl}${noteLbl}`
        : `${method === 'kredit' ? 'PR diterbitkan (Kredit)' : 'Pembayaran dilakukan'} | Metode: ${method} | Klasifikasi: ${classLabel}${termLbl}${nomLbl}${feeLbl}${noteLbl}`
    );
    if (reimburse) {
      await writeLog(conn, id, 'completed', me.employee_id, me.full_name, 'Reimburse selesai — bukti pembayaran dilampirkan oleh Team Finance');
    }
    await conn.commit();
    await audit(req, id, 'UPDATE', { pr_code: pr.pr_code, action: 'bayar', from: 5, to: toStatus, method, nominal, by: me.full_name, via: 'alfi' });

    // Akun Debit/Kredit pilihan Finance (disimpan di alfi; kosong = pemetaan otomatis)
    try {
      await savePostingAccounts(id, pk, cIds.length ? [] : (parsePayAlloc(b.allocations, targets, nominal).rows), req.user?.id ?? null);
    } catch (e) {
      console.error('[purchasing.payRequest/postings]', e);
    }
    let journal;
    try {
      journal = await postPurchaseJournal(id, req.user?.id ?? null);
    } catch (e) {
      console.error('[purchasing.payRequest/journal]', e);
      journal = { status: 'GAGAL', message: 'Pembayaran tercatat, tetapi jurnal gagal dibuat. Coba jurnalkan ulang.' };
    }
    let fakturInfo = null;
    if (faktur) {
      try {
        fakturInfo = await saveFaktur(faktur.data, { prId: id, prCode: pr.pr_code, diffReason: faktur.diffReason, req });
      } catch (e) {
        console.error('[purchasing.payRequest/faktur]', e);
        fakturInfo = { error: e.http ? e.message : 'Faktur gagal disimpan. Pembayaran tercatat; buat faktur dari menu Faktur Pembelian.' };
      }
    }
    res.json({
      success: true,
      faktur: fakturInfo,
      message: reimburse ? 'Pembayaran reimburse dicatat — reimburse selesai.' : method === 'kredit' ? 'PR kredit diterbitkan.' : 'Pembayaran dicatat.',
      journal,
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    removeUploaded(files);
    console.error('[purchasing.payRequest]', err);
    res.status(500).json({ success: false, message: 'Gagal memproses pembayaran.' });
  } finally {
    conn.release();
  }
}

// POST /purchasing/requests/:id/reject-payment   body: { reason }   (status 5 → 9)
export async function rejectPayment(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'ID tidak valid.' });
  const me = await loadMe(req);
  if (!me) return res.status(422).json({ success: false, message: 'Akun ini belum terhubung ke data karyawan, sehingga tidak bisa melakukan aksi. Hubungi admin.' });
  const reason = sanitize(req.body?.reason);
  if (!reason) return res.status(400).json({ success: false, message: 'Alasan penolakan wajib diisi.' });

  const conn = await mainPool.getConnection();
  try {
    await conn.beginTransaction();
    const pr = await loadPr(conn, id);
    if (!pr) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Pengajuan tidak ditemukan.' });
    }
    if (Number(pr.status) !== 5) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Pengajuan tidak bisa ditolak pada status ini.' });
    }
    const [upd] = await conn.query(
      `UPDATE tr_purchase_request SET status = 9, rejected_by = ?, rejected_at = NOW(), rejection_reason = ?, updated_at = NOW()
       WHERE pr_id = ? AND status = 5`,
      [me.employee_id, reason, id]
    );
    if (!upd.affectedRows) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Status pengajuan baru saja berubah. Muat ulang daftar.' });
    }
    await writeLog(conn, id, 'rejected_payment', me.employee_id, me.full_name, reason);
    await conn.commit();
    await audit(req, id, 'REJECT', { pr_code: pr.pr_code, from: 5, to: 9, by: me.full_name, reason, via: 'alfi' });
    res.json({ success: true, message: `${pr.pr_code} ditolak.` });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[purchasing.rejectPayment]', err);
    res.status(500).json({ success: false, message: 'Gagal menolak pembayaran.' });
  } finally {
    conn.release();
  }
}

// POST /purchasing/requests/:id/journal — jurnalkan (ulang) pengajuan yang sudah dibayar
export async function journalRequest(req, res) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'ID tidak valid.' });
    // debit_account_id: jurnal porsi afiliasi (pengajuan campuran yang dibayar lewat buku bisnis lain)
    const debitAcc = Number(req.body?.debit_account_id) || 0;
    const journal = debitAcc
      ? await postAffiliateShareJournal(id, debitAcc, req.user?.id ?? null)
      : await postPurchaseJournal(id, req.user?.id ?? null);
    const ok = ['DIJURNAL', 'SUDAH'].includes(journal.status);
    res.status(ok ? 200 : 422).json({ success: ok, message: journal.message, journal });
  } catch (err) {
    console.error('[purchasing.journalRequest]', err);
    res.status(500).json({ success: false, message: 'Gagal membuat jurnal.' });
  }
}

// GET /purchasing/requests/:id/attachments/:attachmentId/file — isi file lampiran (baca saja) untuk preview.
// Diambil dari folder assets SuperApp; bila tidak ada di komputer ini, diambil dari server SuperApp.
export async function getAttachmentFile(req, res) {
  try {
    const [[row]] = await mainPool.query(
      `SELECT file_path FROM tr_purchase_request_attachment WHERE attachment_id = ? AND pr_id = ?`,
      [Number(req.params.attachmentId) || 0, Number(req.params.id) || 0]
    );
    if (!row?.file_path) return res.status(404).end();
    const file = path.basename(String(row.file_path));
    const local = process.env.SUPERAPP_ASSETS_DIR ? path.resolve(process.env.SUPERAPP_ASSETS_DIR, 'purchase', file) : null;
    if (local && fs.existsSync(local)) return res.sendFile(local);
    const remote = String(process.env.SUPERAPP_ASSET_BASE_URL || '').replace(/[/]+$/, '');
    if (!remote) return res.status(404).end();
    const r = await fetch(`${remote}/assets/purchase/${encodeURIComponent(file)}`);
    if (!r.ok) return res.status(404).end();
    res.type(r.headers.get('content-type') || 'application/octet-stream').send(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    console.error('[purchasing.getAttachmentFile]', err);
    res.status(500).end();
  }
}

// POST /purchasing/requests/:id/attachments — tambah lampiran dari detail (multipart: attachments[], maks 10).
// Meniru addAttachments di SuperApp: lampiran ditambahkan, riwayat dicatat, status tidak berubah.
export async function addAttachments(req, res) {
  const files = req.files || [];
  const fail = (code, message) => {
    removeUploaded(files);
    return res.status(code).json({ success: false, message });
  };
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return fail(400, 'ID tidak valid.');
    const me = await loadMe(req);
    if (!me) return fail(422, 'Akun ini belum terhubung ke data karyawan, sehingga tidak bisa melakukan aksi. Hubungi admin.');
    if (!files.length) return fail(400, 'Tidak ada file yang diunggah.');

    const conn = await mainPool.getConnection();
    try {
      await conn.beginTransaction();
      const pr = await loadPr(conn, id);
      if (!pr) {
        await conn.rollback();
        return fail(404, 'Pengajuan tidak ditemukan.');
      }
      for (const f of files) {
        await conn.query(
          `INSERT INTO tr_purchase_request_attachment (pr_id, file_path, original_name, mime_type, file_size_kb) VALUES (?, ?, ?, ?, ?)`,
          [id, `purchase/${f.filename}`, f.originalname, f.mimetype, Math.round(f.size / 1024)]
        );
      }
      await writeLog(conn, id, 'updated', me.employee_id, me.full_name, `Lampiran ditambahkan oleh Finance (${files.length} file)`);
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
    res.json({ success: true, message: `${files.length} lampiran ditambahkan.` });
  } catch (err) {
    removeUploaded(files);
    console.error('[purchasing.addAttachments]', err);
    res.status(500).json({ success: false, message: 'Gagal menambah lampiran.' });
  }
}
