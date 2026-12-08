import { mainPool, pool as alfiPool } from '../../db/pool.js';
import { loadMe } from '../../utils/pengajuanAccess.js';
import { postInstallmentJournal } from '../../utils/purchaseJournal.js';
import { removeUploaded } from '../../utils/purchaseUpload.js';
import { sanitize, audit, writeLog } from './pengajuanActions.controller.js';

// ════════════════════════════════════════════════════════════════════════════
// CICILAN / PELUNASAN KREDIT — MENULIS ke database SuperApp.
// Meniru addInstallment di SuperApp: hanya kredit berstatus 6, bukti wajib, status tetap 6.
// Tambahan di alfi: akun Bank dipilih untuk jurnal (Dr utang, Cr bank).
// ════════════════════════════════════════════════════════════════════════════

const rpFmt = (n) => `Rp ${new Intl.NumberFormat('id-ID').format(n)}`;
const todayWib = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const PR_SQL = `SELECT pr_id, pr_code, nama_barang, status, payment_method, nominal_bayar,
  DATE_FORMAT(jatuh_tempo, '%Y-%m-%d') AS jatuh_tempo FROM tr_purchase_request WHERE pr_id = ? AND is_deleted = 0`;

const isBankAccount = async (id) => {
  const [[row]] = await alfiPool.query(
    `SELECT id FROM mst_coa WHERE id = ? AND code REGEXP '^1-13[0-9]{2}$' AND (is_active IS NULL OR is_active = 1) AND (is_header IS NULL OR is_header = 0)`,
    [id]
  );
  return !!row;
};

const tryJournal = async (prId, paymentId, bankId, actorId) => {
  try {
    return await postInstallmentJournal(prId, paymentId, bankId, actorId);
  } catch (e) {
    console.error('[purchasing.installment/journal]', e);
    return { status: 'GAGAL', message: 'Jurnal gagal dibuat. Coba jurnalkan ulang.' };
  }
};

// GET /purchasing/requests/:id/installments
export async function getInstallments(req, res) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'ID tidak valid.' });
    const [[pr]] = await mainPool.query(PR_SQL, [id]);
    if (!pr) return res.status(404).json({ success: false, message: 'Pengajuan tidak ditemukan.' });
    const [payments] = await mainPool.query(
      `SELECT payment_id, nominal_bayar, note, paid_by_name, DATE_FORMAT(paid_at, '%Y-%m-%d') AS paid_date
       FROM tr_purchase_request_payment WHERE pr_id = ? ORDER BY paid_at ASC, payment_id ASC`,
      [id]
    );
    const [journals] = await alfiPool.query(
      `SELECT pj.payment_id, e.entry_no FROM tr_purchase_journal pj
       LEFT JOIN tr_journal_entries e ON e.id = pj.journal_id WHERE pj.pr_id = ? AND pj.event_type = 'CICILAN'`,
      [id]
    );
    const entryOf = new Map(journals.map((j) => [Number(j.payment_id), j.entry_no]));
    const target = Number(pr.nominal_bayar) || 0;
    const paid = payments.reduce((s, p) => s + (Number(p.nominal_bayar) || 0), 0);
    res.json({
      pr,
      payments: payments.map((p) => ({ ...p, entry_no: entryOf.get(Number(p.payment_id)) || null })),
      summary: { target, paid, sisa: Math.max(0, target - paid) },
    });
  } catch (err) {
    console.error('[purchasing.getInstallments]', err);
    res.status(500).json({ success: false, message: 'Gagal memuat riwayat pembayaran.' });
  }
}

// POST /purchasing/requests/:id/installments   multipart: nominal_bayar, bank_account_id, paid_at?, note?, attachments (1 file)
export async function addInstallment(req, res) {
  const files = req.files || [];
  const fail = (code, message) => {
    removeUploaded(files);
    return res.status(code).json({ success: false, message });
  };
  let conn;
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return fail(400, 'ID tidak valid.');
    const me = await loadMe(req);
    if (!me) return fail(422, 'Akun ini belum terhubung ke data karyawan, sehingga tidak bisa melakukan aksi. Hubungi admin.');

    const b = req.body || {};
    const nominal = Number(b.nominal_bayar) || 0;
    if (nominal <= 0) return fail(400, 'Nominal bayar wajib diisi.');
    const bankId = Number(b.bank_account_id) || 0;
    if (!(await isBankAccount(bankId))) return fail(400, 'Pilih akun Bank yang valid.');
    const paidDate = String(b.paid_at || '').trim();
    if (paidDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDate) || Number.isNaN(Date.parse(paidDate))) return fail(400, 'Tanggal bayar tidak valid.');
      if (paidDate > todayWib()) return fail(400, 'Tanggal bayar tidak boleh di masa depan.');
    }
    if (files.length !== 1) return fail(400, 'Lampirkan satu bukti pembayaran.');
    const proofPath = `purchase/${files[0].filename}`;
    const note = b.note ? sanitize(b.note) : null;

    conn = await mainPool.getConnection();
    await conn.beginTransaction();
    // Baris pengajuan dikunci supaya dua pembayaran bersamaan tidak melebihi sisa
    const [[pr]] = await conn.query(`${PR_SQL} FOR UPDATE`, [id]);
    const reject = async (code, message) => {
      await conn.rollback();
      return fail(code, message);
    };
    if (!pr) return await reject(404, 'Pengajuan tidak ditemukan.');
    if (pr.payment_method !== 'kredit') return await reject(400, 'Hanya pembayaran kredit yang dapat dicicil.');
    if (Number(pr.status) !== 6) return await reject(400, 'Pengajuan ini tidak dalam tahap pembayaran.');
    const [[sum]] = await conn.query(`SELECT COALESCE(SUM(nominal_bayar), 0) AS paid FROM tr_purchase_request_payment WHERE pr_id = ?`, [id]);
    const sisa = Math.max(0, (Number(pr.nominal_bayar) || 0) - Number(sum.paid));
    if (sisa <= 0) return await reject(400, 'Pengajuan ini sudah lunas.');
    if (nominal > sisa + 0.01) return await reject(400, `Nominal bayar (${rpFmt(nominal)}) melebihi sisa hutang (${rpFmt(sisa)}).`);

    const paidSql = paidDate ? '?' : 'NOW()';
    const paidParam = paidDate ? [`${paidDate} ${new Date().toTimeString().slice(0, 8)}`] : [];
    const [ins] = await conn.query(
      `INSERT INTO tr_purchase_request_payment (pr_id, nominal_bayar, proof_path, note, paid_by, paid_by_name, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ${paidSql})`,
      [id, nominal, proofPath, note, me.employee_id, me.full_name, ...paidParam]
    );
    await conn.query(`UPDATE tr_purchase_request SET updated_at = NOW() WHERE pr_id = ?`, [id]);
    const left = Math.max(0, sisa - nominal);
    const lunas = left <= 0;
    const tail = note ? ` | ${note}` : '';
    await writeLog(
      conn, id, lunas ? 'paid_full' : 'paid_installment', me.employee_id, me.full_name,
      lunas
        ? `Pelunasan kredit | Cicilan: ${rpFmt(nominal)} (LUNAS)${tail}`
        : `Cicilan kredit | Bayar: ${rpFmt(nominal)} | Sisa: ${rpFmt(left)}${tail}`
    );
    await conn.commit();
    // Pembayaran sudah tercatat: bukti tidak boleh ikut terhapus bila langkah berikutnya gagal
    files.length = 0;

    await audit(req, id, 'UPDATE', { pr_code: pr.pr_code, action: 'cicilan', nominal, sisa: left, by: me.full_name, via: 'alfi' });
    const journal = await tryJournal(id, ins.insertId, bankId, req.user?.id ?? null);
    res.json({ success: true, message: lunas ? 'Pembayaran lunas.' : 'Cicilan tercatat.', sisa: left, is_lunas: lunas, journal });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    removeUploaded(files);
    console.error('[purchasing.addInstallment]', err);
    res.status(500).json({ success: false, message: 'Gagal mencatat pembayaran.' });
  } finally {
    conn?.release();
  }
}

// POST /purchasing/requests/:id/installments/:paymentId/journal   body: { bank_account_id }
export async function journalInstallment(req, res) {
  const id = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  if (!Number.isInteger(id) || !Number.isInteger(paymentId)) return res.status(400).json({ success: false, message: 'ID tidak valid.' });
  const journal = await tryJournal(id, paymentId, Number(req.body?.bank_account_id) || 0, req.user?.id ?? null);
  const ok = ['DIJURNAL', 'SUDAH'].includes(journal.status);
  res.status(ok ? 200 : 422).json({ success: ok, message: journal.message, journal });
}
