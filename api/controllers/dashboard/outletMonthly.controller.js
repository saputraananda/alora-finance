import { pool, getOutlets } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";

// ════════════════════════════════════════════════════════════════════════════
// DASHBOARD › Pendapatan & Biaya per outlet per bulan (dari jurnal)
//   Baris = outlet (+ "Pusat" untuk baris jurnal tanpa outlet), kolom = Jan…Des satu tahun.
//   Bulan memakai periode cutoff Waschen (26 bulan sebelumnya – 25 bulan itu), sama dengan Laporan Keuangan.
//   Pendapatan = kredit − debit akun PENDAPATAN; Biaya = debit − kredit akun BEBAN (rumus sama dengan widget Laba/Rugi).
//   Tahun = tahun periode cutoff dari tanggal `to` filter dashboard (atau ?year=).
// ════════════════════════════════════════════════════════════════════════════

const MON = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));

/** Periode cutoff dari sebuah tanggal → { year, month } */
function cutoffOf(date) {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + (d >= 26 ? 1 : 0), 1));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
}
const todayWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

// GET /dashboard/outlet-monthly?to=YYYY-MM-DD | ?year=YYYY  (&outlet=ID)
export async function getOutletMonthly(req, res) {
  try {
    const cur = cutoffOf(todayWib());
    const year = Number(req.query.year) || (isDate(req.query.to) ? cutoffOf(req.query.to).year : cur.year);
    const outletId = req.query.outlet ? Number(req.query.outlet) : null;
    const from = `${year - 1}-12-26`;
    const to = `${year}-12-25`;

    const [rows] = await pool.query(
      `SELECT jl.outlet_id, a.type,
              MONTH(DATE_ADD(je.entry_date, INTERVAL IF(DAY(je.entry_date) >= 26, 1, 0) MONTH)) AS m,
              COALESCE(SUM(CASE WHEN a.type = 'PENDAPATAN' THEN jl.credit - jl.debit ELSE jl.debit - jl.credit END), 0) AS amount
       FROM tr_journal_lines jl
       JOIN tr_journal_entries je ON je.id = jl.entry_id
       JOIN mst_coa a ON a.id = jl.account_id
       WHERE je.status IN ('POSTED','REVERSED') AND a.type IN ('PENDAPATAN','BEBAN')
         AND je.entry_date BETWEEN ? AND ?${outletId ? " AND jl.outlet_id = ?" : ""}
       GROUP BY jl.outlet_id, a.type, m`,
      outletId ? [from, to, outletId] : [from, to]
    );

    const outlets = await getOutlets();
    const nameOf = (id) => (id ? outlets.find((o) => o.id === Number(id))?.name || `Outlet #${id}` : "Pusat");

    const build = (type) => {
      const byOutlet = new Map();
      // semua outlet reguler selalu tampil (meski nol), supaya bulan tanpa transaksi terlihat
      outlets.filter((o) => !o.is_event && (!outletId || o.id === outletId)).forEach((o) => byOutlet.set(o.id, Array(12).fill(0)));
      rows.filter((r) => r.type === type).forEach((r) => {
        const key = r.outlet_id ? Number(r.outlet_id) : 0;
        if (!byOutlet.has(key)) byOutlet.set(key, Array(12).fill(0));
        byOutlet.get(key)[Number(r.m) - 1] += Number(r.amount);
      });
      const list = [...byOutlet.entries()]
        .map(([id, vals]) => {
          const values = vals.map(toFixed2);
          return { outlet_id: id || null, name: nameOf(id), values, total: toFixed2(values.reduce((s, v) => s + v, 0)) };
        })
        // Pusat paling bawah; outlet urut sesuai master
        .sort((a, b) => (a.outlet_id === null) - (b.outlet_id === null));
      const totals = MON.map((_, i) => toFixed2(list.reduce((s, r) => s + r.values[i], 0)));
      return { rows: list, totals, grand: toFixed2(totals.reduce((s, v) => s + v, 0)) };
    };

    return res.json({
      data: {
        year,
        months: MON.map((label, i) => ({ month: i + 1, label })),
        // bulan yang sedang berjalan / belum terjadi (untuk menandai kolom)
        current: cur.year === year ? cur.month : cur.year > year ? 13 : 0,
        revenue: build("PENDAPATAN"),
        expense: build("BEBAN"),
      },
    });
  } catch (err) {
    console.error("[dashboard.outletMonthly]", err);
    return res.status(500).json({ message: "Gagal memuat pendapatan & biaya per outlet." });
  }
}
