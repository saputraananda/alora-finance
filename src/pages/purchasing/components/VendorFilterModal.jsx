import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineChevronDown, HiOutlineXMark } from "react-icons/hi2";
import { cutoffMonthLabel, cutoffRangeForKey, cutoffRangeLabel, currentCutoffKey, recentCutoffKeys, todayWib } from "../../../lib/cutoff";
import { cn } from "../utils/format";

const pad = (n) => String(n).padStart(2, "0");
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

// Filter Pembayaran Vendor — tampilan sama dengan filter Transaksi Pendapatan (Frontliner Kasir).
// mode: all | cutoff | year | month | date
export function defaultVendorFilter() {
  const today = todayWib();
  return { sort: "jatuh_tempo", mode: "all", cutoff: currentCutoffKey(), year: today.slice(0, 4), month: today.slice(0, 7), from: today, to: today, dept: "", company: "" };
}

export function vendorRange(f) {
  if (f.mode === "all") return null;
  if (f.mode === "cutoff") return cutoffRangeForKey(f.cutoff);
  if (f.mode === "year") return { from: `${f.year}-01-01`, to: `${f.year}-12-31` };
  if (f.mode === "month") {
    const [y, m] = f.month.split("-").map(Number);
    return { from: `${f.month}-01`, to: `${f.month}-${pad(new Date(y, m, 0).getDate())}` };
  }
  return { from: f.from, to: f.to < f.from ? f.from : f.to };
}

export function vendorActiveCount(f) {
  const d = defaultVendorFilter();
  let n = 0;
  if (f.sort !== d.sort) n++;
  if (f.mode !== d.mode || (f.mode !== "all" && (f.cutoff !== d.cutoff || f.year !== d.year || f.month !== d.month || f.from !== d.from || f.to !== d.to))) n++;
  if (f.dept) n++;
  if (f.company) n++;
  return n;
}

export function vendorPeriodLabel(f) {
  if (f.mode === "all") return "Semua periode";
  if (f.mode === "cutoff") return `Cutoff ${cutoffRangeLabel(f.cutoff)}`;
  if (f.mode === "year") return `Tahun ${f.year}`;
  if (f.mode === "month") return `${MONTHS[Number(f.month.slice(5, 7)) - 1]} ${f.month.slice(0, 4)}`;
  const r = vendorRange(f);
  return r.from === r.to ? r.from.split("-").reverse().join("/") : `${r.from.split("-").reverse().join("/")} – ${r.to.split("-").reverse().join("/")}`;
}

const SORTS = [
  ["jatuh_tempo", "Jatuh tempo terdekat"],
  ["terbaru", "Pengajuan terbaru"],
  ["terlama", "Pengajuan terlama"],
  ["sisa", "Sisa hutang terbesar"],
];
export const sortVendor = (rows, sort) => {
  const r = rows.slice();
  const t = (x) => String(x.jatuh_tempo || "9999-12-31").slice(0, 10);
  if (sort === "jatuh_tempo") r.sort((a, b) => t(a).localeCompare(t(b)));
  else if (sort === "terlama") r.sort((a, b) => String(a.tanggal_pengajuan).localeCompare(String(b.tanggal_pengajuan)));
  else if (sort === "sisa") r.sort((a, b) => b.sisa - a.sisa);
  else r.sort((a, b) => String(b.tanggal_pengajuan).localeCompare(String(a.tanggal_pengajuan)));
  return r;
};

function Section({ title, badge, open, onToggle, children }) {
  return (
    <div className="border-b border-slate-100">
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between px-5 py-3.5 text-left">
        <span className="text-sm font-bold text-slate-800">{title}</span>
        <span className="flex items-center gap-2">
          {badge ? <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-bold text-sky-700">{badge}</span> : null}
          <HiOutlineChevronDown className={cn("h-4 w-4 text-slate-300 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && <div className="px-5 pb-4">{children}</div>}
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 outline-none focus:border-emerald-500";

export default function VendorFilterModal({ value, departments = [], companies = [], onApply, onClose }) {
  const [f, setF] = useState(value);
  const [open, setOpen] = useState("periode");
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const tog = (k) => setOpen(open === k ? "" : k);
  const years = useMemo(() => { const y = Number(todayWib().slice(0, 4)); return [y, y - 1, y - 2, y - 3].map(String); }, []);

  return createPortal(
    <div className="fixed inset-0 z-[9980] flex justify-end">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-extrabold text-slate-800">Filter</h3>
          <button type="button" onClick={onClose} aria-label="Tutup" className="text-slate-400 hover:text-slate-700"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="border-b border-slate-100 px-5 py-4">
            <p className="mb-2 text-sm font-bold text-slate-800">Urut berdasarkan</p>
            <div className="space-y-1.5">
              {SORTS.map(([v, l]) => (
                <label key={v} className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
                  <input type="radio" name="vsort" checked={f.sort === v} onChange={() => set("sort", v)} className="h-4 w-4 accent-emerald-600" /> {l}
                </label>
              ))}
            </div>
          </div>

          <Section title="Periode (tanggal pengajuan)" badge="Diterapkan" open={open === "periode"} onToggle={() => tog("periode")}>
            <p className="mb-1 text-[11px] font-semibold text-slate-500">Jenis periode</p>
            <div className="grid grid-cols-5 gap-1.5">
              {[["all", "Semua"], ["cutoff", "Cutoff"], ["year", "Tahun"], ["month", "Bulan"], ["date", "Tanggal"]].map(([v, l]) => (
                <button key={v} type="button" onClick={() => set("mode", v)} className={cn("rounded-lg border px-1 py-2 text-xs font-bold transition", f.mode === v ? "border-sky-400 bg-sky-50 text-sky-700" : "border-slate-200 text-slate-500 hover:bg-slate-50")}>{l}</button>
              ))}
            </div>
            <div className="mt-3">
              {f.mode === "cutoff" && (
                <>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-500">Periode cutoff (26 – 25)</label>
                  <select value={f.cutoff} onChange={(e) => set("cutoff", e.target.value)} className={inputCls}>
                    {recentCutoffKeys(24).map((k) => <option key={k} value={k}>{cutoffMonthLabel(k)} · {cutoffRangeLabel(k)}</option>)}
                  </select>
                </>
              )}
              {f.mode === "year" && <select value={f.year} onChange={(e) => set("year", e.target.value)} className={inputCls}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>}
              {f.mode === "month" && <input type="month" value={f.month} onChange={(e) => e.target.value && set("month", e.target.value)} className={inputCls} />}
              {f.mode === "date" && (
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="mb-1 block text-[11px] font-semibold text-slate-500">Dari</label><input type="date" value={f.from} max={f.to} onChange={(e) => e.target.value && set("from", e.target.value)} className={inputCls} /></div>
                  <div><label className="mb-1 block text-[11px] font-semibold text-slate-500">Sampai</label><input type="date" value={f.to} min={f.from} onChange={(e) => e.target.value && set("to", e.target.value)} className={inputCls} /></div>
                </div>
              )}
              {f.mode === "all" && <p className="text-[11px] text-slate-400">Seluruh pengajuan kredit, tanpa batas periode.</p>}
            </div>
          </Section>

          <Section title="Departemen" badge={f.dept ? 1 : null} open={open === "dept"} onToggle={() => tog("dept")}>
            <select value={f.dept} onChange={(e) => set("dept", e.target.value)} className={inputCls}>
              <option value="">Semua Departemen</option>
              {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.department_name}</option>)}
            </select>
          </Section>
          <Section title="Kategori" badge={f.company ? 1 : null} open={open === "company"} onToggle={() => tog("company")}>
            <select value={f.company} onChange={(e) => set("company", e.target.value)} className={inputCls}>
              <option value="">Semua Kategori</option>
              {companies.map((c) => <option key={c.company_id} value={c.company_id}>{c.company_name}</option>)}
            </select>
          </Section>
        </div>

        <div className="grid grid-cols-2 gap-3 border-t border-slate-100 p-4">
          <button type="button" onClick={() => setF(defaultVendorFilter())} className="rounded-xl border border-slate-300 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Reset</button>
          <button type="button" onClick={() => onApply(f)} className="rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700">Terapkan</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
