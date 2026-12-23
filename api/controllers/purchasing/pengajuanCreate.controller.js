import { mainPool } from '../../db/pool.js';
import { mstOutlet } from '../../utils/outletSource.js';
import { loadMe, isFinance, financeGateOn } from '../../utils/pengajuanAccess.js';
import { removeUploaded } from '../../utils/purchaseUpload.js';
import { sanitize, audit, writeLog } from './pengajuanActions.controller.js';
import { listAllVendors, getVendor, normalizeVendorSource, hasVendorSource } from '../../utils/vendorSources.js';

// ════════════════════════════════════════════════════════════════════════════
// PEMBELIAN › BUAT PENGAJUAN (oleh tim Finance) — MENULIS ke database SuperApp
//
// Meniru POST /pengajuan di SuperApp (createPR: pengajuan jalur pengaju Finance, dan reimburse) supaya Finance tidak
// perlu bolak-balik ke SuperApp. Izin tulis ke SuperApp untuk pembuatan pengajuan diberikan user (2026-11-27);
// berlaku HANYA untuk: tr_purchase_request, tr_purchase_request_scope, tr_purchase_request_attachment,
// tr_purchase_request_log. Reimburse ditambahkan atas permintaan user (2026-12-08). Master bank (mst_bank)
// hanya dibaca: bank dipilih dari daftar, tidak dibuat dari alfi.
//
// Alur status (sama dengan SuperApp, pengaju Finance):
//   Butuh approval GA (bawaan) : job level ≤ 3 → status 2 ; selain itu status 1
//   Tidak butuh GA             : job level ≤ 3 → status 5 (SPV, Finance & Direktur otomatis) ; selain itu status 1
//   Reimburse (kode RM-)       : job level ≤ 3 → status 2 ; selain itu status 1
// ════════════════════════════════════════════════════════════════════════════

const WASCHEN_COMPANY_ID = 5;
const BOD_EMPLOYEE_ID = 2; // Direktur — otomatis, sama seperti SuperApp

const titleCase = (str) => {
  if (str == null) return null;
  return String(str).toLowerCase().replace(/(?:^|\s+)\S/g, (c) => c.toUpperCase()).trim();
};

const digitsOnly = (v) => String(v || '').replace(/[^0-9]/g, '');

const parseIdList = (raw) => {
  if (raw == null || raw === '') return [];
  let list = raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : raw.split(',');
    } catch {
      list = raw.split(',');
    }
  }
  if (!Array.isArray(list)) list = [list];
  return [...new Set(list.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0))];
};

// GET /purchasing/form-options — isi dropdown form Buat Pengajuan
export async function getFormOptions(req, res) {
  try {
    const me = await loadMe(req);
    const q = async (sql) => (await mainPool.query(sql))[0];
    const [companies, outlets, satuan, vendors, banks, myBank] = await Promise.all([
      q(`SELECT company_id, company_name FROM mst_company WHERE is_active = 1 ORDER BY company_name`),
      q(`SELECT id AS outlet_id, name, full_name FROM ${mstOutlet()} ORDER BY name`),
      q(`SELECT satuan_id, satuan_name FROM mst_satuan WHERE is_active = 1 ORDER BY satuan_name`),
      listAllVendors(),
      q(`SELECT bank_id, TRIM(bank_name) AS bank_name FROM mst_bank WHERE is_active = 1 ORDER BY bank_name`),
      me
        ? mainPool.query(`SELECT full_name, bank_id, bank_account_number FROM mst_employee WHERE employee_id = ?`, [me.employee_id]).then(([r]) => r[0] || null)
        : null,
    ]);
    res.json({ success: true, companies, outlets, satuan, vendors, banks, my_bank: myBank, waschen_company_id: WASCHEN_COMPANY_ID });
  } catch (err) {
    console.error('[purchasing.formOptions]', err);
    res.status(500).json({ success: false, message: 'Gagal memuat pilihan form.' });
  }
}

export async function nextPrCode(conn, codeType) {
  const d = new Date();
  const prefix = `${codeType}-${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const exactLen = prefix.length + 3;
  const [rows] = await conn.query(
    `SELECT MAX(CAST(SUBSTRING(pr_code, ${exactLen - 2}) AS UNSIGNED)) AS max_seq
     FROM tr_purchase_request WHERE pr_code LIKE ? AND LENGTH(pr_code) = ?`,
    [`${prefix}%`, exactLen]
  );
  return `${prefix}${String((rows[0]?.max_seq || 0) + 1).padStart(3, '0')}`;
}

// POST /purchasing/requests  (multipart: attachments[] + field form)
export async function createRequest(req, res) {
  const files = req.files || [];
  const bail = (code, message) => {
    removeUploaded(files);
    return res.status(code).json({ success: false, message });
  };

  const me = await loadMe(req);
  if (!me) return bail(422, 'Akun ini belum terhubung ke data karyawan, sehingga tidak bisa membuat pengajuan. Hubungi admin.');
  // Pembatasan Finance ikut sakelar menu Pembelian (PURCHASING_REQUIRE_FINANCE), sementara dimatikan.
  if (financeGateOn() && !isFinance(me.position_name)) return bail(403, 'Buat Pengajuan dari alfi hanya untuk tim Finance.');

  const b = req.body || {};
  const reimburse = b.type === 'reimburse';
  const namaBarang = sanitize(b.nama_barang);
  const alasan = sanitize(b.alasan_pembelian);
  const deskripsi = sanitize(b.deskripsi);
  const merk = titleCase(sanitize(b.merk));
  const qty = Number(b.qty || 1);
  const satuanId = b.satuan_id ? Number(b.satuan_id) : null;
  const estimasi = b.estimasi_harga ? Number(b.estimasi_harga) : null;
  const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(String(b.tanggal_pengajuan || '')) ? b.tanggal_pengajuan : new Date().toISOString().slice(0, 10);

  const bankId = reimburse && b.bank_id ? Number(b.bank_id) : null;
  const nomorRekening = reimburse ? digitsOnly(b.bank_account_number) || null : null;
  const atasNama = reimburse ? titleCase(sanitize(b.atas_nama)) : null;

  if (!namaBarang) return bail(400, reimburse ? 'Nama pengeluaran wajib diisi' : 'Nama barang wajib diisi');
  if (!alasan) return bail(400, 'Alasan pembelian wajib diisi');
  if (reimburse && !atasNama) return bail(400, 'Atas Nama wajib diisi');
  if (!(qty > 0)) return bail(400, 'Jumlah harus lebih dari 0');
  if (!(estimasi > 0)) return bail(400, reimburse ? 'Harga satuan wajib diisi dan harus lebih dari 0' : 'Estimasi harga satuan wajib diisi dan harus lebih dari 0');

  const conn = await mainPool.getConnection();
  try {
    // Kategori (+ outlet bila Waschen)
    const companyIds = parseIdList(b.company_ids);
    if (!companyIds.length) return bail(400, 'Kategori wajib dipilih');
    const [companies] = await conn.query(
      `SELECT company_id, company_name FROM mst_company WHERE is_active = 1 AND company_id IN (?) ORDER BY company_name`,
      [companyIds]
    );
    if (!companies.length) return bail(400, 'Kategori tidak valid');
    const hasWaschen = companies.some((c) => Number(c.company_id) === WASCHEN_COMPANY_ID);
    const outletIds = parseIdList(b.outlet_ids);
    const [outlets] = hasWaschen && outletIds.length
      ? await conn.query(`SELECT id AS outlet_id, full_name FROM ${mstOutlet()} WHERE id IN (?) ORDER BY full_name`, [outletIds])
      : [[]];
    const waschen = companies.find((c) => Number(c.company_id) === WASCHEN_COMPANY_ID);
    const companyId = Number((waschen || companies[0]).company_id);
    const outletId = waschen && outlets.length ? Number(outlets[0].outlet_id) : null;
    const scopeLabel = `${companies.map((c) => c.company_name).join(', ')}${outlets.length ? ` (${outlets.map((o) => o.full_name).join(', ')})` : ''}`;

    // Status awal
    const employeeId = me.employee_id;
    const autoSpv = Number(me.job_level_id) <= 3;
    const skipGa = !reimburse && String(b.requires_ga) === '0';
    const initialStatus = skipGa ? (autoSpv ? 5 : 1) : autoSpv ? 2 : 1;
    const autoAll = skipGa && autoSpv; // SPV + Finance + Direktur otomatis

    // Vendor / sumber (hanya bila Finance melewati GA)
    let linkUrl = b.link_url ? sanitize(b.link_url) : null;
    let linkTitle = b.link_title ? sanitize(b.link_title) : null;
    let vendorMode = linkUrl ? 'link' : null;
    let vendorName = null;
    let vendorId = null;
    let vendorSource = null;
    if (skipGa && b.vendor_mode) {
      vendorMode = b.vendor_mode;
      if (vendorMode === 'vendor') {
        vendorId = b.vendor_id ? Number(b.vendor_id) : null;
        vendorSource = vendorId ? normalizeVendorSource(b.vendor_source) : null;
        vendorName = b.vendor ? titleCase(sanitize(b.vendor)) : null;
        if (vendorId && !vendorName) vendorName = (await getVendor(vendorSource, vendorId))?.nama_vendor || null;
      } else if (vendorMode === 'offline') {
        const off = sanitize(b.offline_desc);
        if (!off) return bail(400, 'Keterangan tempat (offline) wajib diisi');
        vendorName = off;
      } else if (vendorMode === 'link') {
        if (!linkUrl || !linkTitle) return bail(400, 'Judul dan URL link wajib diisi untuk sumber Link');
      } else {
        vendorMode = linkUrl ? 'link' : null;
      }
    }

    const withSource = await hasVendorSource();
    await conn.beginTransaction();
    let prId;
    let prCode;
    for (let attempt = 0; ; attempt += 1) {
      prCode = await nextPrCode(conn, reimburse ? 'RM' : 'PR');
      try {
        const [ins] = await conn.query(
          `INSERT INTO tr_purchase_request
             (pr_code, type, requires_ga, employee_id, department_id, tanggal_pengajuan, company_id, outlet_id,
              nama_barang, deskripsi, merk, qty, satuan_id, estimasi_harga, alasan_pembelian,
              vendor_mode, vendor, vendor_id, link_url, link_title, status,
              bank_id, nomor_rekening, atas_nama,
              approved_spv_by, approved_spv_at, approved_finance_by, approved_finance_at, approved_bod_by, approved_bod_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?,
                   ?, ?, ?, ?, ?, ?, ?,
                   ?, ?, ?, ?, ?, ?,
                   ?, ?, ?,
                   ?, ${autoSpv ? 'NOW()' : 'NULL'}, ?, ${autoAll ? 'NOW()' : 'NULL'}, ?, ${autoAll ? 'NOW()' : 'NULL'})`,
          [prCode, reimburse ? 'reimburse' : 'pengajuan', skipGa ? 0 : 1, employeeId, me.department_id, tanggal, companyId, outletId,
            namaBarang, deskripsi, merk, qty, satuanId, estimasi, alasan,
            vendorMode, vendorName, vendorId, linkUrl, linkTitle, initialStatus,
            bankId, nomorRekening, atasNama,
            autoSpv ? employeeId : null, autoAll ? employeeId : null, autoAll ? BOD_EMPLOYEE_ID : null]
        );
        prId = ins.insertId;
        if (withSource && vendorSource) await conn.query(`UPDATE tr_purchase_request SET vendor_source = ? WHERE pr_id = ?`, [vendorSource, prId]);
        break;
      } catch (err) {
        if (err.code === 'ER_DUP_ENTRY' && attempt < 3) continue; // nomor PR bentrok dengan pengajuan lain → ambil nomor berikutnya
        throw err;
      }
    }

    const pairs = [];
    for (const c of companies) {
      const cid = Number(c.company_id);
      if (cid === WASCHEN_COMPANY_ID && outlets.length) outlets.forEach((o) => pairs.push([prId, cid, Number(o.outlet_id)]));
      else pairs.push([prId, cid, null]);
    }
    await conn.query(`INSERT IGNORE INTO tr_purchase_request_scope (pr_id, company_id, outlet_id) VALUES ?`, [pairs]);

    for (const f of files) {
      await conn.query(
        `INSERT INTO tr_purchase_request_attachment (pr_id, file_path, original_name, mime_type, file_size_kb) VALUES (?, ?, ?, ?, ?)`,
        [prId, `purchase/${f.filename}`, f.originalname, f.mimetype, Math.round(f.size / 1024)]
      );
    }

    await writeLog(conn, prId, 'created', employeeId, me.full_name,
      `${reimburse ? 'Reimburse dibuat & diajukan' : skipGa ? 'Pengajuan dibuat & diajukan (Finance — tanpa approval GA)' : 'Pengajuan dibuat & diajukan'} | Kategori: ${scopeLabel}`);
    if (skipGa && autoSpv) {
      await writeLog(conn, prId, 'approved_spv', employeeId, me.full_name, 'Disetujui supervisor (otomatis — pengaju adalah supervisor)');
      await writeLog(conn, prId, 'skip_ga', employeeId, me.full_name, 'Skip approval GA — dipilih Finance');
      await writeLog(conn, prId, 'approved_finance', employeeId, me.full_name, 'Disetujui SPV Finance (otomatis — pengaju SPV Finance, langsung antrian pembayaran)');
      const [dir] = await conn.query(`SELECT full_name FROM mst_employee WHERE employee_id = ? LIMIT 1`, [BOD_EMPLOYEE_ID]);
      await writeLog(conn, prId, 'approved_bod', BOD_EMPLOYEE_ID, dir[0]?.full_name || 'Direktur', 'Disetujui Direktur (otomatis — Finance skip GA)');
    } else if (autoSpv) {
      await writeLog(conn, prId, 'approved_spv', employeeId, me.full_name, reimburse ? 'Disetujui SPV Departemen (otomatis — pengaju adalah supervisor)' : 'Disetujui supervisor (otomatis — pengaju adalah supervisor)');
    }
    await conn.commit();

    await audit(req, prId, 'CREATE', { pr_code: prCode, status: initialStatus, via: 'alfi' });
    res.status(201).json({ success: true, message: `${reimburse ? 'Reimburse' : 'Pengajuan'} ${prCode} berhasil dibuat.`, pr_id: prId, pr_code: prCode, status: initialStatus });
  } catch (err) {
    await conn.rollback().catch(() => {});
    removeUploaded(files);
    console.error('[purchasing.createRequest]', err);
    res.status(500).json({ success: false, message: 'Gagal membuat pengajuan.' });
  } finally {
    conn.release();
  }
}
