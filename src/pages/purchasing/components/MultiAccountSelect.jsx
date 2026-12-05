import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineChevronDown, HiOutlineXMark } from "react-icons/hi2";
import { cn, rp } from "../utils/format";
import { buildAccountRows } from "./AccountSelect";

// Dropdown akun dengan centang (boleh banyak). Akun yang dipilih tampil di bawahnya;
// bila lebih dari satu, tiap akun punya kolom nominal dan jumlahnya harus sama dengan total.
// value: [{ id: "12", nominal: "50000" }]
export default function MultiAccountSelect({ accounts, value, onChange, total = 0, placeholder = "— Pilih akun —", ariaLabel }) {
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

  const rows = useMemo(() => buildAccountRows(accounts), [accounts]);
  const needle = q.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!needle) return rows;
    const hit = (r) => `${r.code} ${r.name}`.toLowerCase().includes(needle);
    const out = [];
    rows.forEach((r, i) => {
      if (r.kind === "header") {
        let any = false;
        for (let j = i + 1; j < rows.length && rows[j].depth > 0; j += 1) if (hit(rows[j])) { any = true; break; }
        if (any) out.push(r);
      } else if (hit(r)) out.push(r);
    });
    return out;
  }, [rows, needle]);

  const picked = (id) => value.some((v) => String(v.id) === String(id));
  const toggle = (id) => {
    const sid = String(id);
    onChange(picked(sid) ? value.filter((v) => String(v.id) !== sid) : [...value, { id: sid, nominal: "" }]);
  };
  const setNominal = (id, nominal) => onChange(value.map((v) => (String(v.id) === String(id) ? { ...v, nominal } : v)));
  const nameOf = (id) => {
    const a = accounts.find((x) => String(x.id) === String(id));
    return a ? `${a.code} · ${a.name}` : id;
  };
  const sum = value.reduce((s, v) => s + (Number(v.nominal) || 0), 0);
  const multi = value.length > 1;
  const label = !value.length ? placeholder : value.length === 1 ? nameOf(value[0].id) : `${value.length} akun dipilih`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/10"
      >
        <span className={cn("truncate", !value.length && "text-slate-400")}>{label}</span>
        <HiOutlineChevronDown className={cn("h-4 w-4 shrink-0 text-slate-400 transition", open && "rotate-180")} />
      </button>

      {multi && (
        <div className="mt-1.5 space-y-1">
          {value.map((v) => (
            <div key={v.id} className="flex items-center gap-1.5 rounded-lg border border-slate-100 bg-slate-50/60 px-2 py-1">
              <span className="min-w-0 flex-1 truncate text-[11px] text-slate-600" title={nameOf(v.id)}>{nameOf(v.id)}</span>
              <input
                type="number"
                min="0"
                value={v.nominal}
                onChange={(e) => setNominal(v.id, e.target.value)}
                placeholder="Nominal"
                className="w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-right text-xs outline-none focus:border-emerald-500"
              />
              <button type="button" onClick={() => toggle(v.id)} className="text-slate-400 hover:text-rose-500" aria-label="Hapus akun"><HiOutlineXMark className="h-4 w-4" /></button>
            </div>
          ))}
          <p className={cn("text-[11px] font-semibold", total && Math.round(sum) === Math.round(total) ? "text-emerald-700" : "text-amber-600")}>
            Total Rp {rp(sum)} dari Rp {rp(total)}
          </p>
        </div>
      )}

      {open && pos && createPortal(
        <div ref={panelRef} style={{ position: "fixed", left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }} className="z-[10050] rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari kode atau nama akun…" className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500" />
          </div>
          <div role="listbox" aria-multiselectable="true" style={{ maxHeight: Math.max(120, pos.maxH - 56) }} className="overflow-auto p-1">
            {!visible.length && <p className="px-3 py-2 text-xs text-slate-400">Akun tidak ditemukan.</p>}
            {visible.map((r) =>
              r.kind === "header" ? (
                <p key={r.id} className="mt-1 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{r.code} · {r.name}</p>
              ) : (
                <label key={r.id} className={cn("flex cursor-pointer items-center gap-2 truncate rounded-lg py-1.5 pr-2.5 text-xs hover:bg-emerald-50", r.depth ? "pl-6" : "pl-2.5", picked(r.id) ? "bg-emerald-50 font-bold text-emerald-700" : "text-slate-700")}>
                  <input type="checkbox" checked={picked(r.id)} onChange={() => toggle(r.id)} className="h-3.5 w-3.5 accent-emerald-600" />
                  <span className="truncate"><span className="tabular-nums text-slate-400">{r.code}</span> · {r.name}</span>
                </label>
              )
            )}
          </div>
          <div className="flex justify-end border-t border-slate-100 p-1.5">
            <button type="button" onClick={() => { setOpen(false); setQ(""); }} className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white">Selesai</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
