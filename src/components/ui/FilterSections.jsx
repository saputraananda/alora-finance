import { useState } from "react";
import { HiOutlineChevronDown } from "react-icons/hi2";

const cn = (...c) => c.filter(Boolean).join(" ");

// Bagian filter yang bisa dilipat (akordeon) seperti di FO Kasir. Dipakai di dalam <MoreFilters accordion>.
export function FilterSection({ title, badge, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-slate-100">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between px-5 py-3.5 text-left">
        <span className="text-sm font-bold text-slate-800">{title}</span>
        <span className="flex items-center gap-2">
          {badge ? <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-bold text-sky-700">{badge}</span> : null}
          <HiOutlineChevronDown className={cn("h-4 w-4 text-slate-300 transition-transform duration-300 ease-out motion-reduce:transition-none", open && "rotate-180")} />
        </span>
      </button>
      <div
        className={cn("grid", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
        style={{ visibility: open ? "visible" : "hidden", transition: `grid-template-rows .3s ease-out, opacity .3s ease-out, visibility 0s linear ${open ? "0s" : ".3s"}` }}
        aria-hidden={!open}
      >
        <div className="min-h-0 overflow-hidden"><div className="px-5 pb-4">{children}</div></div>
      </div>
    </div>
  );
}

// Pilihan jamak: kotak centang. options: [[nilai, label], ...]
export function CheckList({ options, value, onChange, cols = 1 }) {
  const toggle = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div className={cn("grid gap-1.5", cols === 2 ? "sm:grid-cols-2" : "grid-cols-1")}>
      {options.map(([v, l]) => (
        <label key={v} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1 text-xs text-slate-700 hover:bg-slate-50">
          <input type="checkbox" checked={value.includes(v)} onChange={() => toggle(v)} className="h-4 w-4 rounded border-slate-300 accent-brand-600" />
          {l}
        </label>
      ))}
    </div>
  );
}

// Pilihan tunggal berbentuk kotak centang: mencentang satu pilihan melepas yang lain; melepas centang kembali ke emptyValue
// (mis. "" = Semua). required: pilihan tidak boleh dikosongkan. options: [[nilai, label], ...]; nilai dibandingkan sebagai teks
export function CheckOne({ options, value, onChange, emptyValue = "", required = false, cols = 1 }) {
  return (
    <div className={cn("grid gap-1.5", cols === 2 ? "sm:grid-cols-2" : "grid-cols-1")}>
      {options.map(([v, l]) => {
        const on = String(value ?? "") === String(v);
        return (
          <label key={String(v)} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1 text-xs text-slate-700 hover:bg-slate-50">
            <input type="checkbox" checked={on} onChange={() => { if (!on) onChange(String(v)); else if (!required) onChange(String(emptyValue)); }} className="h-4 w-4 rounded border-slate-300 accent-brand-600" />
            {l}
          </label>
        );
      })}
    </div>
  );
}
