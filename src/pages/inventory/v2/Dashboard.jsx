// Inventory v2: Dashboard — hal yang perlu ditindaklanjuti dari data SuperApp WMS (lihat saja).
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { HiOutlineClipboardDocumentCheck, HiOutlineExclamationTriangle, HiOutlineInboxArrowDown, HiOutlineTruck, HiOutlineXMark } from "react-icons/hi2";
import PageHeader, { RefreshButton } from "../../../components/ui/PageHeader";
import { cn } from "../../purchasing/utils/format";
import { fmtDate, fmtQty } from "../utils";
import { ItemCell, Search, Table, match, useData } from "./ui";

// tanggal saja (tanpa jam); "T00:00:00" supaya tidak dibaca sebagai UTC
const day = (v) => new Date(`${v}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });

const TONE = { rose: "bg-rose-50 text-rose-600", amber: "bg-amber-50 text-amber-600", sky: "bg-sky-50 text-sky-600", brand: "bg-brand-50 text-brand-700" };

function Stat({ icon: Icon, label, value, sub, tone, onClick }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40">
      <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", TONE[tone])}><Icon className="h-5 w-5" /></span>
      <span className="min-w-0">
        <span className="block text-2xl font-bold leading-none tabular-nums text-slate-800">{value ?? "–"}</span>
        <span className="mt-1 block text-xs font-bold text-slate-600">{label}</span>
        <span className="block truncate text-[11px] text-slate-400">{sub}</span>
      </span>
    </button>
  );
}

const qtyCell = (v, cls) => <span className={cn("tabular-nums", cls)}>{fmtQty(v)}</span>;
const low = {
  columns: [
    { label: "Item", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
    { label: "Outlet", render: (r) => r.outlet_name },
    { label: "Stok", align: "center", render: (r) => qtyCell(r.qty, "font-bold text-rose-600") },
    { label: "Min", align: "center", render: (r) => qtyCell(r.min, "text-slate-500") },
    { label: "Kurang", align: "center", render: (r) => qtyCell(r.short, "font-bold") },
  ],
  fields: (r) => [r.item_name, r.outlet_name],
};

// Rincian tiap kartu. `url` = diambil saat dibuka; tanpa url memakai data dashboard.
const DETAIL = {
  low: { title: "Item di bawah minimum", ...low, rows: (d) => d.low },
  so: {
    title: "Outlet belum SO periode ini", rows: (d) => d.outlets.filter((o) => !o.so_management), fields: (r) => [r.name],
    link: ["Buka Stok Outlet", "/finance-ho/inventory/stock-opname"],
    columns: [
      { label: "Outlet", render: (r) => <b>{r.name}</b> },
      { label: "Item di bawah min", align: "center", render: (r) => qtyCell(r.low) },
      { label: "Set Outlet", align: "center", render: (r) => (r.so_outlet ? fmtDate(r.so_outlet.at) : <Status done={false} />) },
    ],
  },
  shipments: {
    title: "Kiriman belum diterima", url: "/finance-ho/inventory/v2/warehouse/distributions", pick: (r) => r.status === "Dikirim",
    fields: (r) => [r.transfer_no, r.item_name, r.outlet_name], link: ["Buka Distribusi", "/finance-ho/inventory/store-request"],
    columns: [
      { label: "No.", render: (r) => <ItemCell name={r.transfer_no} sub={fmtDate(r.created_at)} /> },
      { label: "Tujuan", render: (r) => r.outlet_name || "-" },
      { label: "Item", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
      { label: "Dikirim", align: "center", render: (r) => qtyCell(r.qty_expected, "font-bold") },
      { label: "Oleh", render: (r) => r.created_by_name || "-" },
    ],
  },
  incoming: {
    title: "Barang masuk menunggu diterima", url: "/finance-ho/inventory/v2/warehouse/incoming?status=Menunggu",
    fields: (r) => [r.item_name, r.pr_code, r.requester_name], link: ["Buka Barang Masuk", "/finance-ho/inventory/store-request"],
    columns: [
      { label: "Pengajuan", render: (r) => <ItemCell name={r.pr_code} sub={r.requester_name} /> },
      { label: "Item", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
      { label: "Qty", align: "center", render: (r) => qtyCell(r.qty, "font-bold") },
      { label: "Dibayar", render: (r) => fmtDate(r.date) },
    ],
  },
};

function Detail({ kind, data, onClose }) {
  const c = DETAIL[kind];
  const remote = useData(c.url || null);
  const [q, setQ] = useState("");
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const source = c.url ? (remote.res?.data || []).filter(c.pick || (() => true)) : c.rows(data);
  const rows = source.filter((r) => match(q, ...c.fields(r)));
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-5">
          <div><h3 className="text-lg font-bold text-slate-800">{c.title}</h3><p className="text-[13px] text-slate-500">{rows.length} data</p></div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="text-slate-400 hover:text-slate-600"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex border-b border-slate-100 px-6 py-3"><Search value={q} onChange={setQ} /></div>
        <div className="min-h-0 overflow-y-auto">
          {remote.error && <p className="px-6 py-3 text-xs text-rose-700">{remote.error}</p>}
          <Table dense loading={remote.loading} rows={rows} columns={c.columns} empty="Tidak ada data" />
        </div>
        {c.link && (
          <div className="border-t border-slate-100 px-6 py-3 text-right">
            <Link to={c.link[1]} state={{ newTab: true }} onClick={onClose} className="text-xs font-bold text-brand-600 hover:underline">{c.link[0]} →</Link>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

const Panel = ({ title, sub, action, className, children }) => (
  <section className={cn("overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm", className)}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
      <div><h2 className="text-sm font-bold text-slate-800">{title}</h2><p className="text-[11px] text-slate-400">{sub}</p></div>
      {action}
    </div>
    <div className="max-h-[520px] overflow-y-auto">{children}</div>
  </section>
);

const Status = ({ done }) => (
  <span className={cn("inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold", done ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700")}>{done ? "Sudah" : "Belum"}</span>
);

export default function Dashboard() {
  const state = useData("/finance-ho/inventory/v2/dashboard");
  const [q, setQ] = useState("");
  const [outlet, setOutlet] = useState(null);
  const [detail, setDetail] = useState(null);
  useEffect(() => { document.title = "Alora Finance | Dashboard Inventory"; }, []);
  const d = state.res;
  const outlets = d?.outlets || [];
  const lowRows = d?.low || [];
  const notYet = outlets.filter((o) => !o.so_management);
  const picked = outlets.find((o) => o.id === outlet);
  const rows = lowRows.filter((r) => (!outlet || r.outlet_id === outlet) && match(q, r.item_name, r.outlet_name));

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title="Dashboard Inventory" subtitle={d ? `Periode ${day(d.period.start)} – ${day(d.period.end)}` : "Yang perlu ditindaklanjuti"}>
        <RefreshButton onClick={state.reload} spinning={state.loading} />
      </PageHeader>
      {state.error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{state.error}</p>}

      {detail && d && <Detail kind={detail} data={d} onClose={() => setDetail(null)} />}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon={HiOutlineExclamationTriangle} tone="rose" label="Item di bawah min" onClick={() => setDetail("low")} value={d && lowRows.length} sub={d && `di ${new Set(lowRows.map((l) => l.outlet_id)).size} outlet`} />
        <Stat icon={HiOutlineClipboardDocumentCheck} tone="amber" label="Outlet belum SO" onClick={() => setDetail("so")} value={d && notYet.length} sub={d && `dari ${outlets.length} outlet, periode ini`} />
        <Stat icon={HiOutlineTruck} tone="sky" label="Kiriman belum diterima" value={d?.pending_shipments} sub="Menunggu diterima outlet" onClick={() => setDetail("shipments")} />
        <Stat icon={HiOutlineInboxArrowDown} tone="brand" label="Barang masuk menunggu" value={d?.waiting_incoming} sub="Menunggu diterima gudang" onClick={() => setDetail("incoming")} />
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-5">
        <Panel className="xl:col-span-3" title="Stok di bawah minimum" sub={picked ? `${picked.name} · ${rows.length} item` : `Paling kritis di atas · ${rows.length} item`}
          action={<div className="flex items-center gap-2">
            {picked && <button type="button" onClick={() => setOutlet(null)} className="text-xs font-bold text-brand-600 hover:underline">Semua outlet</button>}
            <Search value={q} onChange={setQ} />
          </div>}>
          <Table dense loading={state.loading} rows={rows} empty="Tidak ada item di bawah minimum" columns={[
            { label: "Item", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
            { label: "Outlet", render: (r) => r.outlet_name },
            { label: "Stok", align: "center", render: (r) => <b className="tabular-nums text-rose-600">{fmtQty(r.qty)}</b> },
            { label: "Min", align: "center", render: (r) => <span className="tabular-nums text-slate-500">{fmtQty(r.min)}</span> },
            { label: "Dikirim", align: "center", render: (r) => (r.in_transit ? <span className="tabular-nums text-amber-600">+{fmtQty(r.in_transit)}</span> : <span className="text-slate-300">-</span>) },
          ]} />
        </Panel>

        <Panel className="xl:col-span-2" title="Status SO periode ini" sub="Klik outlet untuk menyaring daftar stok">
          <Table dense loading={state.loading} rows={outlets} rowKey={(r) => r.id} onRow={(r) => setOutlet((v) => (v === r.id ? null : r.id))} columns={[
            { label: "Outlet", render: (r) => <ItemCell name={r.name} sub={r.low ? `${r.low} item di bawah min` : "Stok aman"} /> },
            { label: "SO Management", align: "center", render: (r) => <><Status done={r.so_management} />{r.so_management && <p className="mt-0.5 text-[10px] text-slate-400">{fmtDate(r.so_management.at)}</p>}</> },
            { label: "Set Outlet", align: "center", render: (r) => <><Status done={r.so_outlet} />{r.so_outlet && <p className="mt-0.5 text-[10px] text-slate-400">{fmtDate(r.so_outlet.at)}</p>}</> },
          ]} />
        </Panel>
      </div>
    </div>
  );
}
