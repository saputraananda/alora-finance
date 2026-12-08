import { useEffect, useState } from "react";
import { HiOutlineChevronDown, HiOutlineExclamationTriangle } from "react-icons/hi2";
import { api } from "../../lib/api";

const rupiah = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const signed = (n) => (n ? `${n > 0 ? "+" : "−"}Rp ${rupiah(Math.abs(n))}` : "-");
const dmy = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const th = "px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400";

// Peringatan di menu Jurnal: jurnal POS yang angkanya tidak lagi sama dengan data POS (periode & cabang terpilih).
export default function StalePosJournals({ from, to, outletName, tick, onOpen }) {
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    api(`/finance-ho/pos/refresh/list?from=${from}&to=${to}`)
      .then((r) => alive && setRows(r.rows || []))
      .catch(() => alive && setRows([])); // peringatan saja; daftar jurnal tetap tampil
    return () => { alive = false; };
  }, [from, to, tick]);

  const list = outletName ? rows.filter((r) => r.outlet_name === outletName) : rows;
  if (!list.length) return null;

  return (
    <section className="overflow-hidden rounded-2xl border border-amber-300 bg-white">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 bg-amber-50 px-4 py-3 text-left text-xs font-bold text-amber-800">
        <HiOutlineExclamationTriangle className="h-4 w-4 shrink-0" />
        <span className="flex-1">{list.length} jurnal POS berbeda dengan data POS pada periode ini</span>
        <HiOutlineChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50">
              <tr><th className={th}>Tanggal</th><th className={th}>Cabang</th><th className={th}>No. jurnal</th><th className={`${th} text-right`}>Selisih penjualan</th><th className={`${th} text-right`}>Selisih pembayaran</th><th className={th} /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((r) => (
                <tr key={r.journal_id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2 tabular-nums text-slate-600">{dmy(r.date)}</td>
                  <td className="px-3 py-2 font-semibold text-slate-800">{r.outlet_name}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">{r.journal_no}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{signed(r.revenue_diff)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{signed(r.payments_diff)}</td>
                  <td className="px-3 py-2 text-right">
                    <button type="button" onClick={() => onOpen(r.journal_id)} className="whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100">Periksa</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
