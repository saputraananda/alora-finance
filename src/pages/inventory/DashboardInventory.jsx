import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { HiOutlineArchiveBox, HiOutlineArrowDownTray, HiOutlineArrowRight, HiOutlineBuildingStorefront, HiOutlineChartBarSquare, HiOutlineClock, HiOutlineCube, HiOutlineExclamationTriangle, HiOutlineMagnifyingGlass, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import PageHeader, { RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import { cn, dmyTime } from "../purchasing/utils/format";
import { MOVE_CLS, fmtDate, fmtQty } from "./utils";
import { exportInventoryData } from "./exportInventoryData";

const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wide text-slate-500";

const STAT_TONE = {
  slate: { card: "border-slate-200 bg-white text-slate-800", icon: "bg-slate-100 text-slate-600" },
  brand: { card: "border-brand-200 bg-brand-50 text-brand-900", icon: "bg-brand-700 text-white" },
  rose: { card: "border-rose-100 bg-rose-50/70 text-rose-900", icon: "bg-rose-100 text-rose-700" },
  amber: { card: "border-amber-100 bg-amber-50/70 text-amber-900", icon: "bg-amber-100 text-amber-700" },
};

function Stat({ icon: Icon, label, value, sub, tone = "slate", onClick }) {
  const t = STAT_TONE[tone];
  return (
    <button type="button" onClick={onClick} className={cn("rounded-2xl border p-4 text-left shadow-sm transition hover:border-brand-400 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30", t.card)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-wider opacity-60">{label}</p>
          <p className="mt-1 truncate text-xl font-extrabold tabular-nums">{value}</p>
          {sub && <p className="mt-0.5 text-[11px] opacity-70">{sub}</p>}
          <p className="mt-1 text-[10px] font-semibold opacity-50">Klik untuk rincian</p>
        </div>
        <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", t.icon)}><Icon className="h-[18px] w-[18px]" /></div>
      </div>
    </button>
  );
}

const DETAIL = {
  outlets: { title: "Daftar Outlet", subtitle: "Semua cabang" },
  catalog: { title: "Katalog Item", subtitle: "Master item inventory aktif" },
  stock: { title: "Baris Stok", subtitle: "Stok aktif per outlet × item" },
  low: { title: "Di bawah Min", subtitle: "Qty ≤ min stock" },
  zero: { title: "Stok Kosong", subtitle: "Qty ≤ 0" },
  moves: { title: "Gerakan 7 Hari", subtitle: "Log stok 7 hari terakhir" },
};
const kelola = (id) => `/finance-ho/inventory/manajemen?outlet=${id}`;
const Kelola = ({ id, onClick }) => <Link state={{ newTab: true }} to={kelola(id)} onClick={onClick} className="text-[11px] font-bold text-brand-700 hover:underline">Kelola</Link>;

// Modal rincian satu kartu ringkasan, dengan kolom filter.
function DetailModal({ kind, data, onClose }) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const m = (...v) => !t || v.some((x) => String(x || "").toLowerCase().includes(t));
    if (kind === "outlets") return data.outlets.filter((o) => m(o.outlet_code, o.name, o.full_name));
    if (kind === "catalog") return data.catalog.filter((r) => m(r.code, r.name, r.unit));
    if (kind === "stock") return data.stockRows.filter((r) => m(r.outlet_code, r.outlet_name, r.item_code, r.item_name));
    if (kind === "low") return data.lowStock.filter((r) => m(r.outlet_code, r.outlet_name, r.item_code, r.item_name));
    if (kind === "zero") return data.zeroStock.filter((r) => m(r.outlet_code, r.outlet_name, r.item_code, r.item_name));
    return data.movements7d.filter((r) => m(r.outlet_code, r.item_code, r.item_name, r.movement_type, r.employee_name));
  }, [kind, q, data]);
  const meta = DETAIL[kind];
  const outletCell = (r) => <td className="px-4 py-2.5"><span className="font-bold text-brand-700">{r.outlet_code}</span><span className="ml-1.5 text-xs text-slate-500">{r.outlet_name}</span></td>;
  const itemCell = (r) => <td className="px-4 py-2.5"><p className="font-semibold text-slate-800">{r.item_name}</p><p className="text-[11px] text-slate-400">{r.unit || "—"}</p></td>;
  const R = "px-4 py-2.5 text-right";
  const H = (t, right) => <th key={t} className={cn("px-4 py-2.5 font-semibold", right ? "text-right" : "text-left")}>{t}</th>;
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div><h3 className="text-sm font-bold text-slate-800">{meta.title}</h3><p className="text-xs text-slate-500">{meta.subtitle} · {rows.length} baris</p></div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="border-b border-slate-100 px-5 py-3">
          <div className="relative">
            <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter di sini…" className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                {kind === "outlets" && [H("Kode"), H("Nama"), H("Item", 1), H("Min", 1), H("Kosong", 1), H("", 1)]}
                {kind === "catalog" && [H("Nama"), H("Satuan"), H("Baris Stok", 1)]}
                {(kind === "stock" || kind === "zero") && [H("Outlet"), H("Item"), H("Qty", 1), H("Min", 1), H("", 1)]}
                {kind === "low" && [H("Outlet"), H("Item"), H("Qty", 1), H("Min", 1), H("Kurang", 1), H("", 1)]}
                {kind === "moves" && [H("Waktu"), H("Outlet"), H("Item"), H("Tipe"), H("Qty", 1), H("Oleh")]}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">Tidak ada data</td></tr>}
              {kind === "outlets" && rows.map((o) => (
                <tr key={o.outlet_id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 font-bold text-brand-700">{o.outlet_code}</td><td className="px-4 py-2.5 font-semibold text-slate-800">{o.name}</td>
                  <td className={R}>{o.total_items}</td><td className={cn(R, "font-semibold text-rose-700")}>{o.low_stock_count}</td><td className={R}>{o.zero_stock_count}</td>
                  <td className={R}><Kelola id={o.outlet_id} onClick={onClose} /></td>
                </tr>
              ))}
              {kind === "catalog" && rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100"><td className="px-4 py-2.5 font-semibold text-slate-800">{r.name}</td><td className="px-4 py-2.5 text-slate-600">{r.unit || "—"}</td><td className={R}>{r.stock_rows}</td></tr>
              ))}
              {(kind === "stock" || kind === "zero") && rows.map((r) => (
                <tr key={r.stock_id} className="border-t border-slate-100">{outletCell(r)}{itemCell(r)}
                  <td className={cn(R, "font-bold", r.qty_current <= 0 ? "text-amber-700" : "text-slate-800")}>{fmtQty(r.qty_current)}</td><td className={cn(R, "text-slate-600")}>{fmtQty(r.min_stock)}</td>
                  <td className={R}><Kelola id={r.outlet_id} onClick={onClose} /></td>
                </tr>
              ))}
              {kind === "low" && rows.map((r) => (
                <tr key={r.stock_id} className="border-t border-slate-100 hover:bg-rose-50/40">{outletCell(r)}{itemCell(r)}
                  <td className={cn(R, "font-bold text-rose-700")}>{fmtQty(r.qty_current)}</td><td className={cn(R, "text-slate-600")}>{fmtQty(r.min_stock)}</td><td className={cn(R, "font-semibold text-rose-600")}>{fmtQty(r.shortage)}</td>
                  <td className={R}><Kelola id={r.outlet_id} onClick={onClose} /></td>
                </tr>
              ))}
              {kind === "moves" && rows.map((l) => (
                <tr key={l.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{dmyTime(l.created_at)}</td>
                  <td className="px-4 py-2.5 text-xs font-bold text-brand-700">{l.outlet_code}</td>
                  <td className="px-4 py-2.5"><p className="text-xs font-semibold text-slate-800">{l.item_name}</p><p className="text-[10px] text-slate-400">{l.unit || ""}</p></td>
                  <td className="px-4 py-2.5"><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", MOVE_CLS[l.movement_type] || "border-slate-200 bg-slate-50 text-slate-600")}>{l.movement_type}</span></td>
                  <td className={cn(R, "text-xs font-semibold tabular-nums")}>{fmtQty(l.qty_before)} → {fmtQty(l.qty_after)}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{l.employee_name || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">Tutup</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function Card({ title, note, children }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-bold text-slate-800">{title}</h2>
        {note && <p className="text-[11px] text-slate-400">{note}</p>}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ text }) => <p className="py-10 text-center text-xs text-slate-400">{text}</p>;

// Dashboard Inventory: tampilan disamakan dengan Dashboard Inventory SuperApp. Data dibaca dari POS (alfi tidak mengubah apa pun).
export default function DashboardInventory() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => { document.title = "Alora Finance | Dashboard Inventory"; }, []);
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (lowOnly) qs.set("lowOnly", "1");
      setData(await api(`/finance-ho/inventory/dashboard?${qs}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [search, lowOnly]);
  useEffect(() => { load(); }, [load]);

  const download = async () => {
    setExporting(true);
    setError("");
    try {
      await exportInventoryData({ outlets: data.outlets, catalog: data.catalog, stockRows: data.stockRows });
    } catch (e) {
      setError(e.message || "Gagal mengunduh Excel");
    } finally {
      setExporting(false);
    }
  };

  const o = data?.overview;
  const outlets = data?.outlets || [];
  const lowStock = data?.lowStock || [];
  const matrix = data?.matrix || { outlets: [], items: [] };
  const recentLogs = data?.recentLogs || [];
  const worst = useMemo(() => (outlets.length ? [...outlets].sort((x, y) => y.low_stock_count - x.low_stock_count)[0] : null), [outlets]);
  const first = loading && !data;
  const v = (x) => (first ? "…" : x ?? 0);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title="Dashboard Inventory" subtitle="Resume stok terkini semua outlet — pantau cepat sebelum masuk rincian manajemen">
        <button type="button" onClick={download} disabled={exporting || !data} className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700 disabled:opacity-50">
          <HiOutlineArrowDownTray className="h-4 w-4" /> {exporting ? "Mengunduh..." : "Unduh"}
        </button>
        <RefreshButton onClick={load} spinning={loading} />
      </PageHeader>

      {error && <p className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700"><HiOutlineExclamationTriangle className="h-4 w-4 shrink-0" />{error}</p>}
      {detail && data && <DetailModal kind={detail} data={data} onClose={() => setDetail(null)} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Stat icon={HiOutlineBuildingStorefront} tone="brand" label="Outlet" value={v(o?.outletCount)} onClick={() => setDetail("outlets")} />
        <Stat icon={HiOutlineCube} label="Katalog Item" value={v(o?.catalogItems)} onClick={() => setDetail("catalog")} />
        <Stat icon={HiOutlineArchiveBox} label="Baris Stok" value={v(o?.stockRows)} onClick={() => setDetail("stock")} />
        <Stat icon={HiOutlineExclamationTriangle} tone="rose" label="Di bawah Min" value={v(o?.lowStockCount)} sub={worst?.low_stock_count ? `Terbanyak: ${worst.outlet_code}` : undefined} onClick={() => setDetail("low")} />
        <Stat icon={HiOutlineChartBarSquare} tone="amber" label="Stok Kosong" value={v(o?.zeroStockCount)} onClick={() => setDetail("zero")} />
        <Stat icon={HiOutlineClock} label="Gerakan 7 Hari" value={v(o?.movements7d)} onClick={() => setDetail("moves")} />
      </div>

      <section>
        <div className="mb-3">
          <h2 className="text-sm font-bold text-slate-800">Ringkasan per Outlet</h2>
          <p className="text-xs text-slate-500">Klik outlet untuk buka manajemen stok cabang tersebut</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {first && Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-36 animate-pulse rounded-2xl border border-slate-100 bg-slate-100" />)}
          {!first && outlets.map((r) => {
            const hasLow = Number(r.low_stock_count) > 0;
            return (
              <Link state={{ newTab: true }} key={r.outlet_id} to={kelola(r.outlet_id)} className={cn("group rounded-2xl border bg-white p-4 shadow-sm transition hover:border-brand-400 hover:shadow-md", hasLow ? "border-rose-200" : "border-slate-200")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-brand-700">{r.outlet_code}</p>
                    <p className="mt-0.5 truncate text-sm font-bold text-slate-800">{r.name}</p>
                  </div>
                  <HiOutlineArrowRight className="h-4 w-4 text-slate-300 transition group-hover:text-brand-700" />
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div><p className="text-[9px] font-bold uppercase text-slate-400">Item</p><p className="text-sm font-bold text-slate-800">{r.total_items}</p></div>
                  <div><p className="text-[9px] font-bold uppercase text-rose-400">Min</p><p className={cn("text-sm font-bold", hasLow ? "text-rose-700" : "text-slate-800")}>{r.low_stock_count}</p></div>
                  <div><p className="text-[9px] font-bold uppercase text-amber-500">Kosong</p><p className="text-sm font-bold text-slate-800">{r.zero_stock_count}</p></div>
                </div>
                <p className="mt-3 text-[10px] text-slate-400">Gerakan terakhir: {fmtDate(r.last_movement_at)}</p>
              </Link>
            );
          })}
        </div>
      </section>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative max-w-md flex-1">
          <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Cari item / outlet…" className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
        </div>
        <label className="inline-flex cursor-pointer select-none items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-600">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="rounded border-slate-300 accent-brand-600" />
          Matriks: hanya item low stock
        </label>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div><h2 className="text-sm font-bold text-slate-800">Peringatan Stok Menipis</h2><p className="text-xs text-slate-500">Semua outlet · qty ≤ min stock</p></div>
          <button type="button" onClick={() => setDetail("low")} className="rounded-full border border-rose-100 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100">{lowStock.length} item</button>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr><th className="px-4 py-2.5 text-left font-semibold">Outlet</th><th className="px-4 py-2.5 text-left font-semibold">Item</th><th className="px-4 py-2.5 text-right font-semibold">Qty</th><th className="px-4 py-2.5 text-right font-semibold">Min</th><th className="px-4 py-2.5 text-right font-semibold">Kurang</th><th className="px-4 py-2.5 text-right font-semibold" /></tr>
            </thead>
            <tbody>
              {first && <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">Memuat…</td></tr>}
              {!first && lowStock.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">Tidak ada stok di bawah minimum{o?.lowStockCount === 0 ? " — atau min stock belum di-set." : "."}</td></tr>}
              {!first && lowStock.slice(0, 15).map((r) => (
                <tr key={r.stock_id} className="border-t border-slate-100 hover:bg-rose-50/40">
                  <td className="px-4 py-2.5"><span className="font-bold text-brand-700">{r.outlet_code}</span><span className="ml-1.5 text-xs text-slate-500">{r.outlet_name}</span></td>
                  <td className="px-4 py-2.5"><p className="font-semibold text-slate-800">{r.item_name}</p><p className="text-[11px] text-slate-400">{r.unit || "—"}</p></td>
                  <td className="px-4 py-2.5 text-right font-bold text-rose-700">{fmtQty(r.qty_current)}</td>
                  <td className="px-4 py-2.5 text-right text-slate-600">{fmtQty(r.min_stock)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-rose-600">{fmtQty(r.shortage)}</td>
                  <td className="px-4 py-2.5 text-right"><Kelola id={r.outlet_id} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lowStock.length > 15 && (
          <div className="border-t border-slate-100 px-4 py-2.5 text-center">
            <button type="button" onClick={() => setDetail("low")} className="text-xs font-semibold text-brand-700 hover:underline">Lihat semua {lowStock.length} item</button>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-bold text-slate-800">Matriks Stok Lintas Outlet</h2>
          <p className="text-xs text-slate-500">Satu layar untuk bandingkan qty tiap item di semua cabang{matrix.items?.length ? ` · menampilkan ${matrix.items.length} item` : ""}</p>
        </div>
        <div className="max-h-[28rem] overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 shadow-sm">
              <tr>
                <th className="sticky left-0 z-20 min-w-[200px] bg-slate-50 px-4 py-2.5 text-left font-semibold">Item</th>
                {matrix.outlets.map((c) => <th key={c.id} className="min-w-[88px] whitespace-nowrap px-3 py-2.5 text-center font-semibold"><span className="text-brand-700">{c.outlet_code}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {first && <tr><td colSpan={matrix.outlets.length + 1} className="px-4 py-8 text-center text-xs text-slate-400">Memuat matriks…</td></tr>}
              {!first && matrix.items.length === 0 && <tr><td colSpan={matrix.outlets.length + 1} className="px-4 py-8 text-center text-xs text-slate-400">Tidak ada item untuk ditampilkan</td></tr>}
              {!first && matrix.items.map((it) => (
                <tr key={it.id} className="border-t border-slate-100 hover:bg-slate-50/80">
                  <td className="sticky left-0 z-[1] border-r border-slate-100 bg-white px-4 py-2"><p className="font-semibold leading-tight text-slate-800">{it.name}</p><p className="text-[10px] text-slate-400">{it.unit || "—"}</p></td>
                  {matrix.outlets.map((c) => {
                    const cell = it.byOutlet?.[c.id];
                    if (!cell) return <td key={c.id} className="px-3 py-2 text-center text-[11px] text-slate-300">—</td>;
                    return (
                      <td key={c.id} title={`Min ${fmtQty(cell.min)} · Par ${fmtQty(cell.par)}`}
                        className={cn("px-3 py-2 text-center font-semibold tabular-nums", cell.is_low ? "bg-rose-50 text-rose-700" : cell.qty <= 0 ? "bg-amber-50/80 text-amber-800" : "text-slate-700")}>
                        {fmtQty(cell.qty)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-bold text-slate-800">Gerakan Stok Terbaru</h2><p className="text-xs text-slate-500">25 entri terakhir lintas outlet</p></div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr><th className="px-4 py-2.5 text-left font-semibold">Waktu</th><th className="px-4 py-2.5 text-left font-semibold">Outlet</th><th className="px-4 py-2.5 text-left font-semibold">Item</th><th className="px-4 py-2.5 text-left font-semibold">Tipe</th><th className="px-4 py-2.5 text-right font-semibold">Qty</th><th className="px-4 py-2.5 text-left font-semibold">Oleh</th></tr>
            </thead>
            <tbody>
              {first && <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">Memuat…</td></tr>}
              {!first && recentLogs.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">Belum ada gerakan stok</td></tr>}
              {!first && recentLogs.map((l) => (
                <tr key={l.id} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{fmtDate(l.created_at)}</td>
                  <td className="px-4 py-2.5 text-xs font-bold text-brand-700">{l.outlet_code}</td>
                  <td className="px-4 py-2.5"><p className="text-xs font-semibold text-slate-800">{l.item_name}</p><p className="text-[10px] text-slate-400">{l.unit || ""}</p></td>
                  <td className="px-4 py-2.5"><span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold", MOVE_CLS[l.movement_type] || MOVE_CLS.Adjust)}>{l.movement_type}</span></td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{fmtQty(l.qty_before)} → {fmtQty(l.qty_after)}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{l.employee_name || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
