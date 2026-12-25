import { pool, getOutlets } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import { cancelMatchesOfStatements, ACTIVE_MATCH } from "./reconWorkspace.controller.js";
import { dayLockMessage } from "../../utils/dayLock.js";
import { cutoffRange, currentCutoffMonth } from "../dashboard/dashboard.controller.js";

// ════════════════════════════════════════════════════════════════════════════
// REKONSILIASI > BANK (Referensi hal. 14)
// "Mutasi rekening dicocokkan dengan catatan sistem":
//   • Mutasi rekening koran diimpor (CSV/XLSX) per rekening.
//   • Setiap mutasi dicocokkan ke baris jurnal pada akun bank rekening tsb
//     (setoran tunai, settlement QRIS/EDC, transfer pelanggan, dll.) — otomatis atau manual.
//     Satu mutasi boleh dicocokkan ke beberapa baris (mis. transfer QRIS untuk 2 cabang).
//   • Mutasi keluar yang belum tercatat (biaya admin) → "Buat jurnal biaya admin".
//   • Saldo rekening koran dibandingkan dengan saldo akun bank di sistem.
// ════════════════════════════════════════════════════════════════════════════

const LIVE = "je.status IN ('POSTED','REVERSED')";
const TOL = 1;
const near = (a, b) => Math.abs(Number(a) - Number(b)) <= TOL;
const pad2 = (n) => String(n).padStart(2, "0");
const addDays = (d, n) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);


export const BANK_ROLES = { BEBAN_ADMIN_BANK: { label: "Beban Administrasi Bank", code: "6-1800" } };

function periodOf(q) {
  const cur = currentCutoffMonth();
  const year = parseInt(q.year, 10) || cur.year;
  const month = parseInt(q.month, 10) || cur.month;
  return { year, month, key: `${year}-${pad2(month)}`, ...cutoffRange(year, month) };
}

async function loadBank(id) {
  const [rows] = await pool.query(
    `SELECT b.*, a.code AS account_code, a.name AS account_name FROM mst_bank_account b LEFT JOIN mst_coa a ON a.id = b.account_id WHERE b.id = ?`,
    [id]
  );
  const b = rows[0];
  if (!b) return null;
  // Bila satu akun COA dipakai beberapa rekening, saldo/jurnal disaring per cabang rekening itu
  const [[shared]] = await pool.query(
    `SELECT COUNT(*) AS n FROM mst_bank_account WHERE account_id = ? AND is_active = 1 AND id <> ?`,
    [b.account_id, b.id]
  );
  b.shared_coa = Boolean(b.account_id) && shared.n > 0;
  return b;
}

function lineScope(bank) {
  const sql = bank.shared_coa && bank.outlet_id ? " AND jl.outlet_id = ?" : "";
  const params = bank.shared_coa && bank.outlet_id ? [bank.outlet_id] : [];
  return { sql, params };
}

// Baris jurnal pada akun bank yang belum dicocokkan, dalam rentang tanggal
async function candidateLines(bank, from, to) {
  if (!bank.account_id) return [];
  const sc = lineScope(bank);
  const [rows] = await pool.query(
    `SELECT jl.id, je.entry_no, DATE_FORMAT(je.entry_date,'%Y-%m-%d') AS entry_date, je.description, jl.memo,
            (jl.debit - jl.credit) AS amount, je.source_type
     FROM tr_journal_lines jl
     JOIN tr_journal_entries je ON je.id = jl.entry_id
     LEFT JOIN tr_bank_match m ON m.journal_line_id = jl.id
     WHERE ${LIVE} AND jl.account_id = ? AND m.journal_line_id IS NULL
       AND je.entry_date BETWEEN ? AND ?${sc.sql}
     ORDER BY je.entry_date, jl.id`,
    [bank.account_id, from, to, ...sc.params]
  );
  return rows.map((r) => ({ ...r, amount: toFixed2(r.amount) }));
}

// ── GET /rekon/bank?bank_account_id=&year=&month= ───────────────────────
export async function getBankRecon(req, res) {
  try {
    const p = periodOf(req.query);
    const [banks] = await pool.query(
      `SELECT b.id, b.outlet_id, b.bank_name, b.account_no, b.holder, b.account_id, a.code AS account_code
       FROM mst_bank_account b LEFT JOIN mst_coa a ON a.id = b.account_id WHERE b.is_active = 1 ORDER BY b.outlet_id, b.id`
    );
    const outlets = await getOutlets();
    const nameOf = new Map(outlets.map((o) => [o.id, o.name]));
    const list = banks.map((b) => ({ ...b, outlet_name: b.outlet_id ? nameOf.get(Number(b.outlet_id)) || `Outlet #${b.outlet_id}` : "Pusat" }));
    const bankId = Number(req.query.bank_account_id) || list[0]?.id;
    if (!bankId) return res.json({ period: p, banks: list, bank: null, rows: [], candidates: [], summary: null });
    const bank = await loadBank(bankId);
    if (!bank) return res.status(404).json({ message: "Rekening tidak ditemukan." });

    const [stmts] = await pool.query(
      `SELECT s.*, DATE_FORMAT(s.trx_date,'%Y-%m-%d') AS d FROM tr_bank_statement s
       WHERE s.bank_account_id = ? AND s.trx_date BETWEEN ? AND ? ORDER BY s.trx_date, s.id`,
      [bankId, p.start, p.end]
    );
    const ids = stmts.map((s) => s.id);
    const [matches] = ids.length
      ? await pool.query(
          `SELECT m.statement_id, jl.id AS line_id, je.id AS entry_id, je.entry_no, jl.memo, (jl.debit - jl.credit) AS amount
           FROM tr_bank_match m JOIN tr_journal_lines jl ON jl.id = m.journal_line_id JOIN tr_journal_entries je ON je.id = jl.entry_id
           WHERE m.statement_id IN (?)`,
          [ids]
        )
      : [[]];
    const mBy = new Map();
    matches.forEach((m) => {
      if (!mBy.has(m.statement_id)) mBy.set(m.statement_id, []);
      mBy.get(m.statement_id).push({ ...m, amount: toFixed2(m.amount) });
    });
    // Metadata hasil impor (Rekon Code sistem, nilai asli Excel, baris Excel). Tabel baru bersifat tambahan;
    // bila migrasi 003 belum dijalankan, halaman tetap jalan tanpa metadata.
    const metaBy = new Map();
    if (ids.length) {
      try {
        const [meta] = await pool.query(
          `SELECT statement_id, excel_row, recon_code, bank_code, direction, source_recon_code, source_payment_category, description_full, import_file_id FROM tr_bank_statement_meta WHERE statement_id IN (?)`,
          [ids]
        );
        meta.forEach((m) => metaBy.set(m.statement_id, m));
      } catch (e) {
        console.warn("[getBankRecon] metadata impor tidak tersedia:", e.message);
      }
    }
    // Hasil Rekonsiliasi transaksi (mutasi ↔ nota/transaksi), hanya dibaca untuk label status
    const reconBy = new Map();
    if (ids.length) {
      const [ru] = await pool.query(
        `SELECT CAST(i.ref_key AS UNSIGNED) AS sid, SUM(i.amount) AS used, MAX(m.status = 'DIFF') AS diff, MAX(m.status = 'DIFF' AND ((m.explanation IS NOT NULL AND m.explanation <> '') OR m.alloc_type IS NOT NULL)) AS explained
         FROM tr_recon_match_item i JOIN tr_recon_match m ON m.id = i.match_id AND ${ACTIVE_MATCH}
         WHERE i.side = 'BANK' AND i.ref_key IN (?) GROUP BY i.ref_key`,
        [ids.map(String)]
      );
      ru.forEach((r) => reconBy.set(Number(r.sid), r));
    }
    const reconOf = (s) => {
      const u = reconBy.get(s.id);
      if (!u || Number(u.used) <= 0) return null;
      const full = Number(u.used) >= Math.abs(Number(s.amount)) - 1;
      if (full && Number(u.diff) === 1 && Number(u.explained) !== 1) return "DIFF";
      return full ? "FULL" : "PARTIAL";
    };
    const rows = stmts.map((s) => {
      const ms = mBy.get(s.id) || [];
      const mt = metaBy.get(s.id);
      return {
        id: s.id,
        recon_code: mt?.recon_code || null,
        bank_code: mt?.bank_code || null,
        direction: mt?.direction || null,
        source_recon_code: mt?.source_recon_code || null,
        source_payment_category: mt?.source_payment_category || null,
        description_full: mt?.description_full || null,
        excel_row: mt?.excel_row || null,
        import_file_id: mt?.import_file_id || null,
        payment_category: null, // diisi saat matching dikonfirmasi
        date: s.d,
        description: s.description,
        amount: toFixed2(s.amount),
        balance: s.balance == null ? null : toFixed2(s.balance),
        matched: ms.length > 0,
        match_mode: s.match_mode,
        matches: ms,
        recon: reconOf(s), // FULL | PARTIAL | DIFF | null (status di tab Rekonsiliasi transaksi)
      };
    });

    // Saldo rekening koran: input manual per periode, atau saldo baris terakhir pada file
    const [[bal]] = await pool.query(`SELECT closing_balance FROM tr_bank_balance WHERE bank_account_id = ? AND period_key = ?`, [bankId, p.key]).then(([r]) => [r]);
    const lastWithBalance = [...rows].reverse().find((r) => r.balance != null);
    const statementBalance = bal ? toFixed2(bal.closing_balance) : lastWithBalance ? lastWithBalance.balance : null;

    let systemBalance = null;
    if (bank.account_id) {
      const sc = lineScope(bank);
      const [[sb]] = await pool.query(
        `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal FROM tr_journal_lines jl JOIN tr_journal_entries je ON je.id = jl.entry_id
         WHERE ${LIVE} AND jl.account_id = ? AND je.entry_date <= ?${sc.sql}`,
        [bank.account_id, p.end, ...sc.params]
      ).then(([r]) => [r]);
      systemBalance = toFixed2(sb.bal);
    }

    const candidates = await candidateLines(bank, addDays(p.start, -5), addDays(p.end, 5));
    return res.json({
      period: { year: p.year, month: p.month, key: p.key, from: p.start, to: p.end },
      banks: list,
      bank: {
        id: bank.id, bank_name: bank.bank_name, account_no: bank.account_no, holder: bank.holder,
        outlet_name: bank.outlet_id ? nameOf.get(Number(bank.outlet_id)) || `Outlet #${bank.outlet_id}` : "Pusat",
        account: bank.account_code ? `${bank.account_code} ${bank.account_name}` : null,
        shared_coa: bank.shared_coa,
      },
      rows,
      candidates,
      summary: {
        statement_balance: statementBalance,
        statement_balance_source: bal ? "MANUAL" : lastWithBalance ? "FILE" : null,
        system_balance: systemBalance,
        diff: statementBalance != null && systemBalance != null ? toFixed2(statementBalance - systemBalance) : null,
        total: rows.length,
        matched: rows.filter((r) => r.matched).length,
        unmatched: rows.filter((r) => !r.matched).length,
        recon_only: rows.filter((r) => !r.matched && r.recon === "FULL").length,
      },
    });
  } catch (err) {
    console.error("[getBankRecon]", err);
    return res.status(500).json({ message: "Gagal memuat rekonsiliasi bank", error: err.message });
  }
}

// Impor mutasi rekening koran hanya lewat Import Mutasi (bankImport.controller.js).

// ── POST /rekon/bank/auto-match {bank_account_id, year, month} ──────────
// Mutasi dicocokkan ke satu baris jurnal dengan nominal & arah sama, tanggal jurnal H-3 s/d H+1.
export async function autoMatch(req, res) {
  try {
    const p = periodOf(req.body || {});
    const bank = await loadBank(Number(req.body?.bank_account_id));
    if (!bank) return res.status(404).json({ message: "Rekening tidak ditemukan." });
    if (!bank.account_id) return res.status(422).json({ message: "Rekening ini belum punya akun COA. Atur di Pengaturan › Rekening bank." });
    const [stmts] = await pool.query(
      `SELECT s.id, DATE_FORMAT(s.trx_date,'%Y-%m-%d') AS d, s.amount FROM tr_bank_statement s
       LEFT JOIN tr_bank_match m ON m.statement_id = s.id
       WHERE s.bank_account_id = ? AND s.trx_date BETWEEN ? AND ? AND m.statement_id IS NULL ORDER BY s.trx_date, s.id`,
      [bank.id, p.start, p.end]
    );
    const cands = await candidateLines(bank, addDays(p.start, -5), addDays(p.end, 5));
    const used = new Set();
    let matched = 0;
    for (const s of stmts) {
      const amt = toFixed2(s.amount);
      const pick = cands
        .filter((c) => !used.has(c.id) && near(c.amount, amt))
        .map((c) => ({ c, gap: dayDiff(s.d, c.entry_date) }))
        .filter((x) => x.gap >= -1 && x.gap <= 3)
        .sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap))[0];
      if (!pick) continue;
      used.add(pick.c.id);
      await pool.query(`INSERT IGNORE INTO tr_bank_match (statement_id, journal_line_id) VALUES (?, ?)`, [s.id, pick.c.id]);
      await pool.query(`UPDATE tr_bank_statement SET match_mode='AUTO', matched_by=?, matched_at=NOW() WHERE id=?`, [req.user?.id || null, s.id]);
      matched++;
    }
    return res.json({ message: matched ? `${matched} mutasi dicocokkan otomatis.` : "Tidak ada mutasi yang bisa dicocokkan otomatis.", matched });
  } catch (err) {
    console.error("[autoMatch]", err);
    return res.status(500).json({ message: "Gagal mencocokkan otomatis", error: err.message });
  }
}

// ── POST /rekon/bank/match {statement_id, line_ids:[]} ─ cocokkan manual ─
export async function manualMatch(req, res) {
  const conn = await pool.getConnection();
  try {
    const sid = Number(req.body?.statement_id);
    const lineIds = [...new Set((req.body?.line_ids || []).map(Number).filter(Boolean))];
    if (!sid || !lineIds.length) return res.status(422).json({ message: "Pilih mutasi dan minimal satu baris jurnal." });
    const [[s]] = await conn.query(`SELECT * FROM tr_bank_statement WHERE id = ?`, [sid]).then(([r]) => [r]);
    if (!s) return res.status(404).json({ message: "Mutasi tidak ditemukan." });
    const bank = await loadBank(s.bank_account_id);
    const sc = lineScope(bank);
    const [lines] = await conn.query(
      `SELECT jl.id, (jl.debit - jl.credit) AS amount FROM tr_journal_lines jl JOIN tr_journal_entries je ON je.id = jl.entry_id
       LEFT JOIN tr_bank_match m ON m.journal_line_id = jl.id
       WHERE jl.id IN (?) AND jl.account_id = ? AND ${LIVE} AND m.journal_line_id IS NULL${sc.sql}`,
      [lineIds, bank.account_id, ...sc.params]
    );
    if (lines.length !== lineIds.length) return res.status(422).json({ message: "Ada baris jurnal yang tidak valid atau sudah dicocokkan." });
    const sum = toFixed2(lines.reduce((t, l) => t + Number(l.amount), 0));
    if (!near(sum, s.amount)) {
      return res.status(422).json({ message: `Jumlah baris jurnal (Rp ${new Intl.NumberFormat("id-ID").format(sum)}) tidak sama dengan mutasi (Rp ${new Intl.NumberFormat("id-ID").format(Number(s.amount))}).` });
    }
    await conn.beginTransaction();
    await conn.query(`DELETE FROM tr_bank_match WHERE statement_id = ?`, [sid]);
    for (const id of lineIds) await conn.query(`INSERT INTO tr_bank_match (statement_id, journal_line_id) VALUES (?, ?)`, [sid, id]);
    await conn.query(`UPDATE tr_bank_statement SET match_mode='MANUAL', matched_by=?, matched_at=NOW() WHERE id=?`, [req.user?.id || null, sid]);
    await conn.commit();
    return res.json({ message: "Mutasi dicocokkan." });
  } catch (err) {
    await conn.rollback().catch(() => {});
    return res.status(500).json({ message: "Gagal mencocokkan", error: err.message });
  } finally {
    conn.release();
  }
}

export async function unmatch(req, res) {
  try {
    const sid = Number(req.body?.statement_id);
    await pool.query(`DELETE FROM tr_bank_match WHERE statement_id = ?`, [sid]);
    await pool.query(`UPDATE tr_bank_statement SET match_mode=NULL, matched_by=NULL, matched_at=NULL WHERE id=?`, [sid]);
    return res.json({ message: "Pencocokan dibatalkan." });
  } catch (err) {
    return res.status(500).json({ message: "Gagal membatalkan pencocokan", error: err.message });
  }
}

// ── POST /rekon/bank/admin-fee {statement_id} — "Buat jurnal biaya admin" ─
export async function createAdminFeeJournal(req, res) {
  const conn = await pool.getConnection();
  try {
    const sid = Number(req.body?.statement_id);
    const [[s]] = await conn.query(`SELECT *, DATE_FORMAT(trx_date,'%Y-%m-%d') AS d FROM tr_bank_statement WHERE id = ?`, [sid]).then(([r]) => [r]);
    if (!s) return res.status(404).json({ message: "Mutasi tidak ditemukan." });
    if (Number(s.amount) >= 0) return res.status(422).json({ message: "Jurnal biaya admin hanya untuk mutasi keluar." });
    const [[m]] = await conn.query(`SELECT COUNT(*) AS n FROM tr_bank_match WHERE statement_id = ?`, [sid]).then(([r]) => [r]);
    if (m.n) return res.status(422).json({ message: "Mutasi ini sudah dicocokkan." });
    const bank = await loadBank(s.bank_account_id);
    if (!bank?.account_id) return res.status(422).json({ message: "Rekening belum punya akun COA." });
    const [[role]] = await conn.query(`SELECT account_id FROM mst_account_map WHERE role = 'BEBAN_ADMIN_BANK'`).then(([r]) => [r]);
    if (!role?.account_id) return res.status(422).json({ message: "Peran 'Beban Administrasi Bank' belum dipetakan di Pengaturan." });
    const lockMsg = await dayLockMessage(s.d, [bank.outlet_id]);
    if (lockMsg) return res.status(422).json({ message: lockMsg });

    const amount = toFixed2(Math.abs(Number(s.amount)));
    await conn.beginTransaction();
    const base = `JU-BANK-${s.d.slice(2, 4)}${s.d.slice(5, 7)}${s.d.slice(8, 10)}-${sid}`;
    const [h] = await conn.query(
      `INSERT INTO tr_journal_entries (entry_no, entry_date, description, status, total_amount, created_by, source_type, source_ref, outlet_id, approved_by, approved_at)
       VALUES (?, ?, ?, 'POSTED', ?, ?, 'REKON_BANK', ?, ?, ?, NOW())`,
      [base, s.d, `Biaya administrasi bank ${bank.bank_name} ${bank.account_no}: ${s.description}`.slice(0, 500), amount, req.user?.id || null, base, bank.outlet_id || null, req.user?.id || null]
    );
    await conn.query(
      `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, 1, ?, ?, 0, ?, ?)`,
      [h.insertId, role.account_id, amount, "Biaya administrasi bank", bank.outlet_id || null]
    );
    const [l2] = await conn.query(
      `INSERT INTO tr_journal_lines (entry_id, line_no, account_id, debit, credit, memo, outlet_id) VALUES (?, 2, ?, 0, ?, ?, ?)`,
      [h.insertId, bank.account_id, amount, s.description.slice(0, 200), bank.outlet_id || null]
    );
    await conn.query(`INSERT INTO tr_bank_match (statement_id, journal_line_id) VALUES (?, ?)`, [sid, l2.insertId]);
    await conn.query(`UPDATE tr_bank_statement SET match_mode='JURNAL', matched_by=?, matched_at=NOW() WHERE id=?`, [req.user?.id || null, sid]);
    try {
      await conn.query(
        `INSERT INTO tr_audit_logs (entity, entity_id, action, actor_id, after_value) VALUES ('tr_journal_entries', ?, 'CREATE', ?, ?)`,
        [h.insertId, req.user?.id || null, JSON.stringify({ entry_no: base, source: "REKON_BANK", statement_id: sid })]
      );
    } catch {
      /* audit tidak menggagalkan */
    }
    await conn.commit();
    return res.status(201).json({ message: `Jurnal ${base} dibuat dan mutasi dicocokkan.` });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error("[createAdminFeeJournal]", err);
    return res.status(500).json({ message: "Gagal membuat jurnal biaya admin", error: err.message });
  } finally {
    conn.release();
  }
}

// ── PUT /rekon/bank/balance {bank_account_id, year, month, closing_balance} ─
export async function saveStatementBalance(req, res) {
  try {
    const p = periodOf(req.body || {});
    const bankId = Number(req.body?.bank_account_id);
    const v = req.body?.closing_balance;
    if (!bankId) return res.status(422).json({ message: "Pilih rekening." });
    if (v === "" || v == null) {
      await pool.query(`DELETE FROM tr_bank_balance WHERE bank_account_id = ? AND period_key = ?`, [bankId, p.key]);
      return res.json({ message: "Saldo rekening koran dikosongkan." });
    }
    const n = Number(v);
    if (Number.isNaN(n)) return res.status(422).json({ message: "Saldo tidak valid." });
    await pool.query(
      `INSERT INTO tr_bank_balance (bank_account_id, period_key, closing_balance) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE closing_balance = VALUES(closing_balance)`,
      [bankId, p.key, toFixed2(n)]
    );
    return res.json({ message: "Saldo rekening koran disimpan." });
  } catch (err) {
    return res.status(500).json({ message: "Gagal menyimpan saldo", error: err.message });
  }
}

export async function deleteStatement(req, res) {
  try {
    const [[m]] = await pool.query(`SELECT COUNT(*) AS n FROM tr_bank_match WHERE statement_id = ?`, [req.params.id]).then(([r]) => [r]);
    if (m.n) return res.status(422).json({ message: "Batalkan pencocokan dulu sebelum menghapus mutasi." });
    // Pencocokan baru (Rekonsiliasi transaksi) yang memakai mutasi ini ikut dibatalkan, supaya transaksi internal tidak tersisa "Matched" tanpa pasangan.
    // Bila hari terkait sudah ditransfer ke General Ledger, penghapusan ditolak.
    const c = await cancelMatchesOfStatements([req.params.id], req.user?.id || null);
    if (!c.ok) return res.status(422).json({ message: c.message });
    const files = await importFilesOf([req.params.id]);
    await pool.query(`DELETE FROM tr_bank_statement WHERE id = ?`, [req.params.id]);
    await logFileDeletion(files, req.user?.id || null);
    return res.json({ message: c.matches.length ? `Mutasi dihapus. ${c.matches.length} pencocokan (#${c.matches.join(", #")}) ikut dibatalkan.` : "Mutasi dihapus." });
  } catch (err) {
    return res.status(500).json({ message: "Gagal menghapus mutasi", error: err.message });
  }
}

// File import asal mutasi yang akan dihapus: [{ id, name, n }]. Dibaca SEBELUM mutasinya dihapus.
async function importFilesOf(ids) {
  const [rows] = await pool.query(
    `SELECT f.id, f.original_name AS name, COUNT(*) AS n
     FROM tr_bank_statement_meta m JOIN tr_bank_import_file f ON f.id = m.import_file_id
     WHERE m.statement_id IN (?) GROUP BY f.id, f.original_name`, [ids]);
  return rows;
}

// Catat di Riwayat siapa yang menghapus mutasi dari sebuah file (catatan impornya sendiri tetap ada).
async function logFileDeletion(files, userId) {
  try {
    for (const f of files) {
      await pool.query(`INSERT INTO tr_recon_history (action, ref_type, ref_key, detail, user_id) VALUES ('DELETE', 'BANK_FILE', ?, ?, ?)`,
        [String(f.id), `${f.name} · ${f.n} mutasi dihapus`, userId]);
    }
  } catch (err) {
    console.error('[rekon delete log]', err.message); // riwayat tidak menggagalkan penghapusan
  }
}

// POST /rekon/bank/statements/delete {ids:[...]} — hapus beberapa mutasi sekaligus (semua atau tidak sama sekali)
export async function deleteStatements(req, res) {
  try {
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) return res.status(422).json({ message: "Pilih mutasi yang akan dihapus." });
    if (ids.length > 1000) return res.status(422).json({ message: "Maksimal 1000 mutasi sekali hapus." });
    const [have] = await pool.query(`SELECT id FROM tr_bank_statement WHERE id IN (?)`, [ids]);
    if (have.length !== ids.length) return res.status(404).json({ message: "Sebagian mutasi tidak ditemukan (mungkin sudah dihapus). Muat ulang halaman." });
    const [old] = await pool.query(`SELECT DISTINCT statement_id FROM tr_bank_match WHERE statement_id IN (?)`, [ids]);
    if (old.length) return res.status(422).json({ message: `${old.length} mutasi masih punya pencocokan. Batalkan pencocokannya dulu, lalu hapus.` });
    // Pencocokan baru (Rekonsiliasi transaksi) yang memakai mutasi ini ikut dibatalkan; ditolak bila sudah masuk General Ledger.
    const c = await cancelMatchesOfStatements(ids, req.user?.id || null);
    if (!c.ok) return res.status(422).json({ message: c.message });
    const files = await importFilesOf(ids);
    await pool.query(`DELETE FROM tr_bank_statement WHERE id IN (?)`, [ids]);
    await logFileDeletion(files, req.user?.id || null);
    return res.json({ message: `${ids.length} mutasi dihapus.${c.matches.length ? ` ${c.matches.length} pencocokan (#${c.matches.join(", #")}) ikut dibatalkan.` : ""}`, deleted: ids.length });
  } catch (err) {
    return res.status(500).json({ message: "Gagal menghapus mutasi", error: err.message });
  }
}
