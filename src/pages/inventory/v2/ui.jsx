// Komponen bersama Inventory v2 (percobaan).
import { useCallback, useEffect, useState } from "react";
import { HiOutlineBuildingStorefront, HiOutlineMagnifyingGlass } from "react-icons/hi2";
import { api } from "../../../lib/api";
import PageHeader, { RefreshButton } from "../../../components/ui/PageHeader";
import { cn } from "../../purchasing/utils/format";

export function useData(url) {
  const [state, setState] = useState({ res: null, loading: false, error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    setState({ res: null, loading: true, error: "" });
    api(url)
      .then((res) => alive && setState({ res, loading: false, error: "" }))
      .catch((e) => alive && setState({ res: null, loading: false, error: e.message }));
    return () => { alive = false; };
  }, [url, tick]);
  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export function useOutlets() {
  const [outlets, setOutlets] = useState([]);
  const [outlet, setOutlet] = useState("");
  useEffect(() => {
    api("/finance-ho/inventory/outlets").then((r) => { setOutlets(r.data || []); if (r.data?.[0]) setOutlet(String(r.data[0].id)); }).catch(() => {});
  }, []);
  return { outlets, outlet, setOutlet };
}

export const CENTRAL = "central";
export const OutletSelect = ({ outlets, outlet, setOutlet, withCentral = false }) => (
  <div className="relative min-w-[220px]">
    <HiOutlineBuildingStorefront className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    <select value={outlet} onChange={(e) => setOutlet(e.target.value)} aria-label="Pilih outlet" className="w-full cursor-pointer rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm font-semibold text-slate-700 outline-none focus:border-brand-500">
      {outlets.map((o) => <option key={o.id} value={o.id}>{o.full_name || o.name} ({o.outlet_code})</option>)}
      {withCentral && <option value={CENTRAL}>Gudang Sentral</option>}
    </select>
  </div>
);

export const Search = ({ value, onChange }) => (
  <div className="relative min-w-[160px] flex-1">
    <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Cari..." className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-500" />
  </div>
);

export const Chips = ({ value, onChange, options }) => (
  <div className="flex flex-wrap gap-1.5">
    {options.map(([key, label]) => (
      <button key={key} type="button" onClick={() => onChange(key)} className={cn("rounded-xl border px-3 py-2 text-xs font-bold", value === key ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>{label}</button>
    ))}
  </div>
);

export const match = (q, ...fields) => !q.trim() || fields.join(" ").toLowerCase().includes(q.trim().toLowerCase());

export function Page({ title, subtitle, state, toolbar, notice, children }) {
  useEffect(() => { document.title = `Alora Finance | ${title}`; }, [title]);
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title={title} subtitle={subtitle}><RefreshButton onClick={state.reload} spinning={state.loading} /></PageHeader>
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-700">{notice}</p>}
      {state.error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{state.error}</p>}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4">{toolbar}</div>}
        {children}
      </section>
    </div>
  );
}

/** columns: [{ label, align, width, render(row, i) }] */
export function Table({ columns, rows, loading, onRow, empty = "Belum ada data", rowKey = (r) => r.id ?? r.item_id, fixed, dense }) {
  const al = (a) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");
  return (
    <div className="overflow-x-auto">
      <table className={cn("min-w-full", dense ? "text-xs" : "text-sm", fixed && "w-full table-fixed")}>
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
          <tr>{columns.map((c) => <th key={c.label} style={{ width: c.width }} className={cn("py-3 font-semibold", dense ? "px-4 first:pl-6 last:pr-6" : "px-5", al(c.align))}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr><td colSpan={columns.length} className="px-4 py-14 text-center text-sm font-semibold text-slate-400">{loading ? "Memuat..." : empty}</td></tr>
          ) : rows.map((r, i) => (
            <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={cn("hover:bg-brand-50/60", onRow && "cursor-pointer")}>
              {columns.map((c) => <td key={c.label} className={cn("text-slate-700", dense ? "px-4 py-3.5 first:pl-6 last:pr-6" : "px-5 py-3.5", al(c.align))}>{c.render(r, i)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const ItemCell = ({ name, sub }) => (
  <div><p className="font-semibold text-slate-800">{name}</p>{sub && <p className="text-[11px] text-slate-400">{sub}</p>}</div>
);
