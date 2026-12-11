import { mainPool, pool as alfiPool, currentBusiness, runWithBusiness } from '../db/pool.js';
import { getBusinessConfig, activeBusinessIds, businessOfCompany } from '../config/businesses.js';
import { dayLockMessage } from './dayLock.js';

// ════════════════════════════════════════════════════════════════════════════
// JURNAL OTOMATIS PENGAJUAN (pembayaran yang dicatat Finance)
//
//   Tunai : Dr Akun klasifikasi (beban/aset)   Cr Bank
//   Kredit: Dr Akun klasifikasi (beban/aset)   Cr Utang Usaha
//   Biaya admin: baris Debit Beban Administrasi Bank yang diisi di modal Bayar (sisi Kredit ikut baris Kredit).
//   Data lama (admin_fee terpisah): Dr Beban Administrasi Bank   Cr Bank
//   Akun Debit (per klasifikasi) dan Kredit dapat dipilih Finance saat bayar (tr_purchase_pay_account);
//   bila tidak dipilih, dipakai pemetaan di atas.
//
// Aturan sementara (menunggu validasi finance — lihat daftar validasi):
//   • Buku per bisnis (api/config/businesses.js journalCompanyIds): Waschen = 1 & 5, Cleanox = 3.
//   • Pengajuan campuran (aiAgent/cleanox.md Tahap 4): buku yang MEMBAYAR mencatat porsi perusahaan
//     bisnis lain sebagai Piutang Afiliasi (kredit Bank tetap penuh). Buku bisnis lain menjurnal
//     porsinya sendiri: Dr beban pilihan Finance / Cr Utang Afiliasi (postAffiliateShareJournal, no. -AF).
//   • Sumber dana tunai memakai peran akun BANK (SuperApp tidak mencatat kas/bank).
//   • Klasifikasi yang belum dipetakan ke akun → tidak dijurnal, status BELUM_DIPETAKAN.
//   • Satu kejadian = satu jurnal (tr_purchase_journal, unik per pr_id + jenis + payment_id).
// ════════════════════════════════════════════════════════════════════════════

export const journalCompanyIds = (business = currentBusiness()) => getBusinessConfig(business)?.journalCompanyIds || [];
export const businessName = (business) => getBusinessConfig(business)?.name || business;
const AF_SUFFIX = '-AF'; // jurnal porsi afiliasi di buku yang TIDAK membayar

// Buku bisnis lain yang mencatat pembayaran pengajuan ini (buku pembayar), atau null.
// Pembayar = buku yang menyimpan akun pilihan modal Bayar, atau punya jurnal BAYAR yang bukan porsi afiliasi.
export async function findPayerBook(prId) {
  const me = currentBusiness();
  for (const b of activeBusinessIds()) {
    if (b === me) continue;
    try {
      const hit = await runWithBusiness(b, async () => {
        const [[j]] = await alfiPool.query(
          `SELECT pj.journal_id, e.entry_no, DATE_FORMAT(e.entry_date, '%Y-%m-%d') AS entry_date, pj.amount
           FROM tr_purchase_journal pj JOIN tr_journal_entries e ON e.id = pj.journal_id
           WHERE pj.pr_id = ? AND pj.event_type = 'BAYAR' AND pj.payment_id = 0`,
          [prId]
        );
        if (j && !String(j.entry_no).endsWith(AF_SUFFIX)) return { business: b, journal: j };
        if (j) return null;
        const [[pk]] = await alfiPool.query(`SELECT COUNT(*) AS n FROM tr_purchase_pay_account WHERE pr_id = ?`, [prId]);
        return Number(pk.n) ? { business: b, journal: null } : null;
      });
      if (hit) return hit;
    } catch {
      /* buku bisnis itu belum siap (database belum diisi) */
    }
  }
  return null;
}

// Porsi per perusahaan/outlet dari pembayaran (dibaca di buku pembayar).
async function payRows(pr) {
  const [al] = await alfiPool.query(`SELECT company_id, outlet_id, nominal FROM tr_purchase_pay_alloc WHERE pr_id = ?`, [pr.pr_id]);
  if (al.length) return al.map((a) => ({ company_id: Number(a.company_id), outlet_id: Number(a.outlet_id) || null, nominal: Number(a.nominal) }));
  const [sa] = await mainPool.query(`SELECT company_id, outlet_id, nominal FROM tr_purchase_request_allocation WHERE pr_id = ?`, [pr.pr_id]);
  if (sa.length && sa.every((r) => Number(r.nominal) > 0)) {
    return sa.map((a) => ({ company_id: Number(a.company_id), outlet_id: Number(a.outlet_id) || null, nominal: Number(a.nominal) }));
  }
  return [{ company_id: Number(pr.company_id), outlet_id: Number(pr.outlet_id) || null, nominal: Number(pr.nominal_bayar) || 0 }];
}

const roleAccount = async (role) => {
  const [[r]] = await alfiPool.query(`SELECT account_id FROM mst_account_map WHERE role = ?`, [role]).then(([x]) => [x]);
  return r?.account_id ? Number(r.account_id) : null;
};

const UTANG_USAHA_CODE = '2-1100';
const fx = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

export async function postPurchaseJournal(prId, actorId = null) {
  const [[pr]] = await mainPool.query(
    `SELECT pr_id, pr_code, nama_barang, type, status, payment_method, nominal_bayar, admin_fee,
            company_id, outlet_id, DATE_FORMAT(paid_at, '%Y-%m-%d') AS paid_date
     FROM tr_purchase_request WHERE pr_id = ? AND is_deleted = 0`,
    [prId]
  );
  if (!pr) return { status: 'TIDAK_ADA', message: 'Pengajuan tidak ditemukan.' };
  if (![6, 7].includes(Number(pr.status))) return { status: 'BELUM_DIBAYAR', message: 'Pengajuan belum dibayar.' };

  const [[done]] = await alfiPool.query(
    `SELECT pj.journal_id, e.entry_no FROM tr_purchase_journal pj
     LEFT JOIN tr_journal_entries e ON e.id = pj.journal_id
     WHERE pj.pr_id = ? AND pj.event_type = 'BAYAR' AND pj.payment_id = 0`,
    [prId]
  ).then(([r]) => [r]);
  if (done) return { status: 'SUDAH', journal_id: done.journal_id, entry_no: done.entry_no, message: 'Sudah dijurnal.' };

  const payer = await findPayerBook(prId);
  if (payer) {
    return {
      status: 'DIBAYAR_BUKU_LAIN',
      payer: payer.business,
      message: `Pengajuan ini dibayar lewat buku ${businessName(payer.business)}. Jurnalkan porsi ${businessName(currentBusiness())} dengan memilih akun bebannya.`,
    };
  }

  const total = Number(pr.nominal_bayar) || 0;
  if (total <= 0) return { status: 'TANPA_NOMINAL', message: 'Nominal bayar belum terisi — belum bisa dijurnal.' };
  if (!pr.paid_date) return { status: 'TANPA_TANGGAL', message: 'Tanggal bayar belum terisi.' };

  const [picks] = await alfiPool.query(`SELECT classification_id, side, account_id, nominal FROM tr_purchase_pay_account WHERE pr_id = ?`, [prId]);
  const allDebits = picks.filter((x) => x.side === 'D' && Number(x.classification_id) === 0);
  const fee = Number(pr.admin_fee) || 0;
  let feeAcc = null;
  if (fee > 0) {
    const [[f]] = await alfiPool.query(`SELECT account_id FROM mst_account_map WHERE role = 'BEBAN_ADMIN_BANK'`).then(([r]) => [r]);
    feeAcc = f?.account_id;
    if (!feeAcc) return { status: 'AKUN_BELUM_ADA', message: "Peran akun 'Beban Administrasi Bank' belum dipetakan." };
  }
  // Biaya admin sudah menjadi baris Debit bila total baris Debit = nominal bayar + biaya admin
  const feeInLines = fee > 0
    && allDebits.some((x) => Number(x.account_id) === Number(feeAcc))
    && Math.round(allDebits.reduce((a, x) => a + Number(x.nominal || 0), 0)) === Math.round(total + fee);
  const pickedDebits = feeInLines ? allDebits.filter((x) => Number(x.account_id) !== Number(feeAcc)) : allDebits;
  const pickedDebit = pickedDebits[0];
  const pickedCredits = picks.filter((x) => x.side === 'K');
  const pickedCredit = pickedCredits[0];

  // Baris biaya: alur baru = akun Debit pilihan (alokasi per outlet bila ada, jika tidak satu baris total);
  // alur lama = alokasi (klasifikasi × perusahaan × outlet); cadangan: klasifikasi saja
  let rows;
  if (pickedDebit) {
    const [al] = await alfiPool.query(`SELECT company_id, outlet_id, nominal FROM tr_purchase_pay_alloc WHERE pr_id = ?`, [prId]);
    rows = al.length
      ? al.map((a) => ({ classification_id: 0, classification_name: 'Akun debit pilihan', company_id: a.company_id, outlet_id: Number(a.outlet_id) || null, nominal: Number(a.nominal) }))
      : [{ classification_id: 0, classification_name: 'Akun debit pilihan', company_id: pr.company_id, outlet_id: pr.outlet_id, nominal: total }];
  } else {
    [rows] = await mainPool.query(
    `SELECT a.classification_id, c.classification_name, a.company_id, a.outlet_id, a.nominal
     FROM tr_purchase_request_allocation a
     JOIN mst_purchase_classification c ON c.id = a.classification_id
     WHERE a.pr_id = ?`,
      [prId]
    );
  }
  if (!rows.length && !pickedDebit) {
    const [cl] = await mainPool.query(
      `SELECT prc.classification_id, c.classification_name, prc.nominal
       FROM tr_purchase_request_classification prc
       JOIN mst_purchase_classification c ON c.id = prc.classification_id
       WHERE prc.pr_id = ?`,
      [prId]
    );
    rows = cl.map((r) => ({ ...r, company_id: pr.company_id, outlet_id: pr.outlet_id }));
  }
  if (!rows.length) return { status: 'TANPA_KLASIFIKASI', message: 'Klasifikasi belum terisi.' };
  if (rows.length === 1 && !Number(rows[0].nominal)) rows[0].nominal = total;
  if (rows.some((r) => !Number(r.nominal))) {
    return { status: 'TANPA_NOMINAL', message: 'Ada alokasi tanpa nominal — belum bisa dijurnal.' };
  }

  const mine = journalCompanyIds();
  const inScope = rows.filter((r) => mine.includes(Number(r.company_id)));
  // Porsi perusahaan bisnis lain (pengajuan campuran / dibayar untuk bisnis lain) → Piutang Afiliasi
  const affiliate = rows.filter((r) => !mine.includes(Number(r.company_id)) && businessOfCompany(r.company_id));
  if (!inScope.length && !affiliate.length) {
    return { status: 'DILEWATI', message: 'Perusahaan pengajuan ini tidak dibukukan di alfi.' };
  }
  let afAcc = null;
  if (affiliate.length) {
    afAcc = await roleAccount('PIUTANG_AFILIASI');
    if (!afAcc) return { status: 'AKUN_BELUM_ADA', message: "Peran akun 'Piutang Afiliasi' belum dipetakan di Pengaturan › Pemetaan Akun." };
  }

  // Pemetaan klasifikasi → akun
  const ids = [...new Set(inScope.map((r) => Number(r.classification_id)))];
  const [maps] = ids.length
    ? await alfiPool.query(
        `SELECT classification_id, account_id FROM mst_purchase_class_account WHERE classification_id IN (?) AND account_id IS NOT NULL`,
        [ids]
      )
    : [[]];
  const accOf = new Map(maps.map((m) => [Number(m.classification_id), Number(m.account_id)]));
  // Akun debit pilihan Finance berlaku untuk semua baris biaya
  if (pickedDebit) for (const r of inScope) accOf.set(Number(r.classification_id), Number(pickedDebit.account_id));
  // Banyak akun debit: tiap baris biaya dipecah sebanding nominal akun (sisa pembulatan ke akun terakhir)
  const splitDebit = pickedDebits.length > 1 && pickedDebits.every((x) => Number(x.nominal) > 0);
  const missing = [...new Set(inScope.filter((r) => !accOf.has(Number(r.classification_id))).map((r) => r.classification_name))];
  if (missing.length) {
    return { status: 'BELUM_DIPETAKAN', missing, message: `Klasifikasi belum dipetakan ke akun: ${missing.join(', ')}.` };
  }

  // Akun sumber dana
  const kredit = pr.payment_method === 'kredit';
  let fundId = pickedCredit ? Number(pickedCredit.account_id) : null;
  if (fundId) {
    /* akun kredit dipilih Finance */
  } else if (kredit) {
    const [[u]] = await alfiPool.query(`SELECT id FROM mst_coa WHERE code = ? AND is_active = 1`, [UTANG_USAHA_CODE]).then(([r]) => [r]);
    fundId = u?.id;
    if (!fundId) return { status: 'AKUN_BELUM_ADA', message: `Akun Utang Usaha (${UTANG_USAHA_CODE}) tidak ditemukan.` };
  } else {
    const [[b]] = await alfiPool.query(`SELECT account_id FROM mst_account_map WHERE role = 'BANK'`).then(([r]) => [r]);
    fundId = b?.account_id;
    if (!fundId) return { status: 'AKUN_BELUM_ADA', message: "Peran akun 'Bank' belum dipetakan di Pengaturan." };
  }
  let bankId = fundId;
  if (fee > 0 && !feeInLines && kredit) {
    const [[bk]] = await alfiPool.query(`SELECT account_id FROM mst_account_map WHERE role = 'BANK'`).then(([r]) => [r]);
    bankId = bk?.account_id;
    if (!bankId) return { status: 'AKUN_BELUM_ADA', message: "Peran akun 'Bank' belum dipetakan di Pengaturan." };
  }

  // Kunci hari (per outlet yang dipakai)
  const outletIds = [...new Set(inScope.map((r) => r.outlet_id).filter(Boolean).map(Number))];
  const lock = await dayLockMessage(pr.paid_date, outletIds);
  if (lock) return { status: 'TERKUNCI', message: lock };

  // Susun baris: debit per (akun, outlet), lalu kredit
  const debit = new Map();
  const addDebit = (acc, outlet, v) => { const key = `${acc}|${outlet || 0}`; debit.set(key, (debit.get(key) || 0) + v); };
  for (const r of inScope) {
    if (!splitDebit) { addDebit(accOf.get(Number(r.classification_id)), r.outlet_id, Number(r.nominal)); continue; }
    const sumAcc = pickedDebits.reduce((a, x) => a + Number(x.nominal), 0);
    let left = Math.round(Number(r.nominal));
    pickedDebits.forEach((x, i) => {
      const part = i === pickedDebits.length - 1 ? left : Math.round((Number(r.nominal) * Number(x.nominal)) / sumAcc);
      left -= part;
      addDebit(Number(x.account_id), r.outlet_id, part);
    });
  }
  const lines = [...debit.entries()].map(([k, v]) => {
    const [acc, out] = k.split('|');
    return { account_id: Number(acc), outlet_id: Number(out) || null, debit: v, credit: 0, memo: pr.nama_barang };
  });
  const afByBiz = new Map();
  for (const r of affiliate) {
    const b = businessOfCompany(r.company_id);
    afByBiz.set(b, (afByBiz.get(b) || 0) + Math.round(Number(r.nominal)));
  }
  for (const [b, v] of afByBiz) lines.push({ account_id: afAcc, outlet_id: null, debit: v, credit: 0, memo: `Porsi ${businessName(b)} (pengajuan campuran)` });
  if (feeInLines) lines.push({ account_id: Number(feeAcc), outlet_id: null, debit: fee, credit: 0, memo: 'Biaya admin' });
  const debitSum = lines.reduce((s, l) => s + l.debit, 0);
  if (pickedCredits.length > 1 && pickedCredits.every((x) => Number(x.nominal) > 0)) {
    let left = debitSum;
    pickedCredits.forEach((x, i) => {
      const part = i === pickedCredits.length - 1 ? left : Math.min(left, Number(x.nominal));
      left -= part;
      if (part > 0) lines.push({ account_id: Number(x.account_id), outlet_id: null, debit: 0, credit: part, memo: kredit ? 'Utang usaha' : 'Pembayaran pengajuan' });
    });
  } else {
    lines.push({ account_id: fundId, outlet_id: null, debit: 0, credit: debitSum, memo: kredit ? 'Utang usaha' : 'Pembayaran pengajuan' });
  }
  if (fee > 0 && !feeInLines) {
    lines.push({ account_id: feeAcc, outlet_id: null, debit: fee, credit: 0, memo: 'Biaya admin' });
    lines.push({ account_id: bankId, outlet_id: null, debit: 0, credit: fee, memo: 'Biaya admin' });
  }
  const grand = lines.reduce((s, l) => s + l.debit, 0);

  const entryNo = `JU-PGJ-${pr.pr_id}`;
  const conn = await alfiPool.getConnection();
  try {
    await conn.beginTransaction();
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
       VALUES (?, ?, ?, 'POSTED', ?, ?, 'PENGAJUAN', ?, NULL, ?, NOW())`,
      [entryNo, pr.paid_date, `Pengajuan ${pr.pr_code} - ${pr.nama_barang}${affiliate.length ? ' (pengajuan campuran)' : ''}`.slice(0, 500), fx(grand), actorId, pr.pr_code, actorId]
    );
    let n = 1;
    for (const l of lines) {
      await conn.query(
        `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [h.insertId, n++, l.account_id, fx(l.debit), fx(l.credit), String(l.memo || '').slice(0, 200), l.outlet_id]
      );
    }
    await conn.query(
      `INSERT INTO tr_purchase_journal (pr_id, event_type, payment_id, journal_id, amount, created_by) VALUES (?, 'BAYAR', 0, ?, ?, ?)`,
      [prId, h.insertId, fx(grand), actorId]
    );
    try {
      await conn.query(
        `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`,
        [h.insertId, actorId, JSON.stringify({ entry_no: entryNo, source: 'PENGAJUAN', pr_code: pr.pr_code })]
      );
    } catch {
      /* audit tidak menggagalkan */
    }
    await conn.commit();
    return { status: 'DIJURNAL', journal_id: h.insertId, entry_no: entryNo, amount: grand, message: `Jurnal ${entryNo} dibuat.` };
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return { status: 'SUDAH', message: 'Sudah dijurnal.' };
    throw err;
  } finally {
    conn.release();
  }
}

// ── JURNAL PORSI AFILIASI (buku yang tidak membayar) ─────────────────────────
//   Dr akun beban pilihan Finance (per outlet bila ada)   Cr Utang Afiliasi
// Nominal = porsi perusahaan bisnis ini pada pembayaran di buku pembayar; tanggal = tanggal jurnal pembayar.
export async function postAffiliateShareJournal(prId, debitAccountId, actorId = null) {
  const [[done]] = await alfiPool.query(
    `SELECT pj.journal_id, e.entry_no FROM tr_purchase_journal pj LEFT JOIN tr_journal_entries e ON e.id = pj.journal_id
     WHERE pj.pr_id = ? AND pj.event_type = 'BAYAR' AND pj.payment_id = 0`,
    [prId]
  );
  if (done) return { status: 'SUDAH', journal_id: done.journal_id, entry_no: done.entry_no, message: 'Sudah dijurnal.' };

  const [[pr]] = await mainPool.query(
    `SELECT pr_id, pr_code, nama_barang, status, nominal_bayar, company_id, outlet_id FROM tr_purchase_request WHERE pr_id = ? AND is_deleted = 0`,
    [prId]
  );
  if (!pr) return { status: 'TIDAK_ADA', message: 'Pengajuan tidak ditemukan.' };
  if (![6, 7].includes(Number(pr.status))) return { status: 'BELUM_DIBAYAR', message: 'Pengajuan belum dibayar.' };

  const payer = await findPayerBook(prId);
  if (!payer) return { status: 'BUKAN_AFILIASI', message: 'Pengajuan ini tidak dibayar lewat buku perusahaan lain.' };
  if (!payer.journal) {
    return { status: 'PEMBAYAR_BELUM_DIJURNAL', message: `Jurnal pembayaran di buku ${businessName(payer.business)} belum ada. Buat jurnal di sana dulu.` };
  }
  const mine = journalCompanyIds();
  const rows = (await runWithBusiness(payer.business, () => payRows(pr))).filter((r) => mine.includes(Number(r.company_id)) && r.nominal > 0);
  const share = rows.reduce((a, r) => a + Math.round(r.nominal), 0);
  if (!(share > 0)) return { status: 'TANPA_PORSI', message: `Tidak ada porsi ${businessName(currentBusiness())} di pengajuan ini.` };

  const [[acc]] = await alfiPool.query(
    `SELECT id FROM mst_coa WHERE id = ? AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`,
    [Number(debitAccountId) || 0]
  ).then(([r]) => [r]);
  if (!acc) return { status: 'AKUN_TIDAK_VALID', message: 'Pilih akun beban yang valid.' };
  const utang = await roleAccount('UTANG_AFILIASI');
  if (!utang) return { status: 'AKUN_BELUM_ADA', message: "Peran akun 'Utang Afiliasi' belum dipetakan di Pengaturan › Pemetaan Akun." };
  if (utang === Number(acc.id)) return { status: 'AKUN_TIDAK_VALID', message: 'Akun beban tidak boleh sama dengan akun Utang Afiliasi.' };

  const date = payer.journal.entry_date;
  const outletIds = [...new Set(rows.map((r) => r.outlet_id).filter(Boolean))];
  const lock = await dayLockMessage(date, outletIds);
  if (lock) return { status: 'TERKUNCI', message: lock };

  const byOutlet = new Map();
  for (const r of rows) byOutlet.set(r.outlet_id || 0, (byOutlet.get(r.outlet_id || 0) || 0) + Math.round(r.nominal));
  const payerName = businessName(payer.business);
  const lines = [
    ...[...byOutlet].map(([out, v]) => ({ account_id: Number(acc.id), outlet_id: out || null, debit: v, credit: 0, memo: pr.nama_barang })),
    { account_id: utang, outlet_id: null, debit: 0, credit: share, memo: `Ditalangi ${payerName} (${payer.journal.entry_no})` },
  ];

  const entryNo = `JU-PGJ-${pr.pr_id}${AF_SUFFIX}`;
  const conn = await alfiPool.getConnection();
  try {
    await conn.beginTransaction();
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
       VALUES (?, ?, ?, 'POSTED', ?, ?, 'PENGAJUAN', ?, NULL, ?, NOW())`,
      [entryNo, date, `Pengajuan ${pr.pr_code} - ${pr.nama_barang} (pengajuan campuran, dibayar ${payerName})`.slice(0, 500), fx(share), actorId, pr.pr_code, actorId]
    );
    let n = 1;
    for (const l of lines) {
      await conn.query(
        `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [h.insertId, n++, l.account_id, fx(l.debit), fx(l.credit), String(l.memo || '').slice(0, 200), l.outlet_id]
      );
    }
    await conn.query(
      `INSERT INTO tr_purchase_journal (pr_id, event_type, payment_id, journal_id, amount, created_by) VALUES (?, 'BAYAR', 0, ?, ?, ?)`,
      [prId, h.insertId, fx(share), actorId]
    );
    try {
      await conn.query(
        `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`,
        [h.insertId, actorId, JSON.stringify({ entry_no: entryNo, source: 'PENGAJUAN', pr_code: pr.pr_code, payer: payer.business })]
      );
    } catch {
      /* audit tidak menggagalkan */
    }
    await conn.commit();
    return { status: 'DIJURNAL', journal_id: h.insertId, entry_no: entryNo, amount: share, message: `Jurnal ${entryNo} dibuat.` };
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return { status: 'SUDAH', message: 'Sudah dijurnal.' };
    throw err;
  } finally {
    conn.release();
  }
}

// ── JURNAL CICILAN KREDIT ────────────────────────────────────────────────────
//   Dr Akun utang (yang dikredit jurnal pengajuan)   Cr akun Bank yang dipilih
// Jurnal pengajuan (utang) harus ada dulu; bila belum, dibuat sekarang. Bila sebagian pengajuan milik
// perusahaan yang tidak dibukukan di alfi, cicilan dijurnal sebanding dengan utang yang tercatat.
export async function postInstallmentJournal(prId, paymentId, bankAccountId, actorId = null) {
  const [[done]] = await alfiPool.query(
    `SELECT pj.journal_id, e.entry_no FROM tr_purchase_journal pj
     LEFT JOIN tr_journal_entries e ON e.id = pj.journal_id
     WHERE pj.pr_id = ? AND pj.event_type = 'CICILAN' AND pj.payment_id = ?`,
    [prId, paymentId]
  );
  if (done) return { status: 'SUDAH', journal_id: done.journal_id, entry_no: done.entry_no, message: 'Sudah dijurnal.' };

  const [[pay]] = await mainPool.query(
    `SELECT p.nominal_bayar, DATE_FORMAT(p.paid_at, '%Y-%m-%d') AS paid_date,
            pr.pr_code, pr.nama_barang, pr.payment_method, pr.nominal_bayar AS total
     FROM tr_purchase_request_payment p
     JOIN tr_purchase_request pr ON pr.pr_id = p.pr_id AND pr.is_deleted = 0
     WHERE p.pr_id = ? AND p.payment_id = ?`,
    [prId, paymentId]
  );
  if (!pay || pay.payment_method !== 'kredit') return { status: 'TIDAK_ADA', message: 'Pembayaran cicilan tidak ditemukan.' };

  const base = await postPurchaseJournal(prId, actorId);
  if (!['DIJURNAL', 'SUDAH'].includes(base.status)) {
    return { status: base.status, message: `Jurnal utang pengajuan belum bisa dibuat: ${base.message}` };
  }
  const [debts] = await alfiPool.query(
    `SELECT l.account_id, SUM(l.credit) AS amount
     FROM tr_purchase_journal pj
     JOIN tr_journal_lines l ON l.entry_id = pj.journal_id AND l.credit > 0
     JOIN mst_coa c ON c.id = l.account_id AND c.code LIKE '2-%'
     WHERE pj.pr_id = ? AND pj.event_type = 'BAYAR'
     GROUP BY l.account_id ORDER BY amount DESC`,
    [prId]
  );
  if (!debts.length) return { status: 'TANPA_UTANG', message: 'Jurnal pengajuan ini tidak mencatat utang, jadi cicilan tidak dijurnal.' };

  const debtTotal = debts.reduce((s, d) => s + Number(d.amount), 0);
  const ratio = Math.min(1, debtTotal / (Number(pay.total) || debtTotal));
  const amount = Math.round(Number(pay.nominal_bayar) * ratio * 100) / 100;
  if (!(amount > 0)) return { status: 'TANPA_NOMINAL', message: 'Nominal cicilan kosong.' };

  const [[bank]] = await alfiPool.query(
    `SELECT id FROM mst_coa WHERE id = ? AND code REGEXP '^1-13[0-9]{2}$' AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`,
    [bankAccountId]
  );
  if (!bank) return { status: 'AKUN_BELUM_ADA', message: 'Pilih akun Bank yang valid.' };
  const lock = await dayLockMessage(pay.paid_date, []);
  if (lock) return { status: 'TERKUNCI', message: lock };

  const entryNo = `JU-PGJ-${prId}-C${paymentId}`;
  const conn = await alfiPool.getConnection();
  try {
    await conn.beginTransaction();
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
       VALUES (?, ?, ?, 'POSTED', ?, ?, 'PENGAJUAN', ?, NULL, ?, NOW())`,
      [entryNo, pay.paid_date, `Cicilan ${pay.pr_code} - ${pay.nama_barang}`.slice(0, 500), fx(amount), actorId, pay.pr_code, actorId]
    );
    const line = (n, acc, debit, credit, memo) => conn.query(
      `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      [h.insertId, n, acc, fx(debit), fx(credit), memo]
    );
    await line(1, debts[0].account_id, amount, 0, 'Bayar utang');
    await line(2, bank.id, 0, amount, 'Pembayaran cicilan');
    await conn.query(
      `INSERT INTO tr_purchase_journal (pr_id, event_type, payment_id, journal_id, amount, created_by) VALUES (?, 'CICILAN', ?, ?, ?, ?)`,
      [prId, paymentId, h.insertId, fx(amount), actorId]
    );
    await conn.commit();
    return { status: 'DIJURNAL', journal_id: h.insertId, entry_no: entryNo, amount, message: `Jurnal ${entryNo} dibuat.` };
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return { status: 'SUDAH', message: 'Sudah dijurnal.' };
    throw err;
  } finally {
    conn.release();
  }
}
