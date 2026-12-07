export const fmtQty = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
};
export const fmtDate = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};
export const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
export const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
export const lbl = "text-[11px] font-bold text-slate-500";
export const MOVE_CLS = {
  In: "border-success-200 bg-success-50 text-success-700",
  Out: "border-rose-200 bg-rose-50 text-rose-700",
  Adjust: "border-amber-200 bg-amber-50 text-amber-700",
  Usage: "border-slate-200 bg-slate-100 text-slate-700",
};
