import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineChevronDown } from "react-icons/hi2";
import { cn } from "../utils/format";

// Dropdown pilihan ganda (dengan kotak centang) yang bisa dicari. Daftar dirender di body (portal)
// supaya tidak terpotong area scroll modal. options: [{ value, label }], value: array string.
export default function MultiSelect({ options, value, onChange, placeholder = "Pilih…", searchPlaceholder = "Cari…", ariaLabel }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => {
      if (ref.current?.contains(e.target) || panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 8;
      const above = r.top - 8;
      const up = below < 260 && above > below;
      const maxH = Math.max(160, Math.min(340, up ? above : below));
      setPos({ left: r.left, width: r.width, maxH, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const chosen = useMemo(() => options.filter((o) => value.includes(String(o.value))), [options, value]);
  const needle = q.trim().toLowerCase();
  const visible = needle ? options.filter((o) => String(o.label).toLowerCase().includes(needle)) : options;
  const toggle = (v) => {
    const s = String(v);
    onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  };
  const text = chosen.length ? chosen.map((o) => o.label).join(", ") : placeholder;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/10"
      >
        <span className={cn("truncate", !chosen.length && "text-slate-400")} title={chosen.length ? text : undefined}>{text}</span>
        <HiOutlineChevronDown className={cn("h-4 w-4 shrink-0 text-slate-400 transition", open && "rotate-180")} />
      </button>
      {open && pos && createPortal(
        <div ref={panelRef} style={{ position: "fixed", left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }} className="z-[10050] rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500" />
          </div>
          <div role="listbox" aria-multiselectable="true" style={{ maxHeight: Math.max(120, pos.maxH - 56) }} className="overflow-auto p-1">
            {!visible.length && <p className="px-3 py-2 text-xs text-slate-400">Tidak ditemukan.</p>}
            {visible.map((o) => {
              const on = value.includes(String(o.value));
              return (
                <label key={o.value} role="option" aria-selected={on} className={cn("flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-emerald-50", on ? "font-semibold text-emerald-700" : "text-slate-700")}>
                  <input type="checkbox" checked={on} onChange={() => toggle(o.value)} className="accent-emerald-600" />
                  <span className="truncate">{o.label}</span>
                </label>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
