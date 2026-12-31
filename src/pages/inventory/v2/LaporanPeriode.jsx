// Inventory v2: tab Manajemen Inventory = SuperApp › Waschen › Laporan Periode (cutoff 26–25).
import { useState } from "react";
import { fmtQty, todayStr } from "../utils";
import { CENTRAL, Chips, ItemCell, OutletSelect, Page, Search, Table, match, useData, useOutlets } from "./ui";

const inputCls = "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500";
// tanggal ≥ 26 masuk periode bulan berikutnya
const nowPeriod = () => {
  const [y, m, d] = todayStr().split("-").map(Number);
  const idx = y * 12 + (m - 1) + (d >= 26 ? 1 : 0);
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
};

// Selisih = stok sistem − SO Management: positif = barang kurang, negatif = barang lebih.
const Selisih = ({ v }) => {
  if (v == null) return <span className="text-slate-300">-</span>;
  const cls = v > 0 ? "bg-rose-50 text-rose-700" : v < 0 ? "bg-amber-50 text-amber-700" : "text-slate-500";
  return <span title={v > 0 ? "Fisik kurang dari sistem" : v < 0 ? "Fisik lebih dari sistem" : "Sesuai"} className={`inline-block min-w-[2.75rem] rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${cls}`}>{fmtQty(v)}</span>;
};

export default function LaporanPeriode() {
  const o = useOutlets();
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("period");
  const [period, setPeriod] = useState(nowPeriod);
  const [range, setRange] = useState({ from: todayStr(), to: todayStr() });
  const qs = mode === "period" ? `period=${period}` : `date_from=${range.from}&date_to=${range.to}`;
  const central = o.outlet === CENTRAL;
  const outletState = useData(o.outlet && !central ? `/finance-ho/inventory/v2/report?outlet_id=${o.outlet}&${qs}` : null);
  // Gudang Sentral (Warehouse Alora): hanya stok terkini, baca saja. Gudang belum punya hitung stok (SO) dan riwayat, jadi laporan periode belum ada.
  const gudangState = useData(central ? "/finance-ho/inventory/v2/warehouse/stock" : null);
  const state = central ? gudangState : outletState;
  const rows = (state.res?.data || []).filter((r) => match(q, r.item_name || r.name, r.item_code || r.code));
  const p = state.res?.period;
  const val = (r, v) => (r.has_data ? fmtQty(v) : <span className="text-slate-300">-</span>);
  return (
    <Page title="Laporan Periode" subtitle={central ? "Stok terkini Gudang Sentral" : p ? `${p.start} s/d ${p.end}` : "Stok awal, masuk, pemakaian"} state={state}
      toolbar={<>
        <OutletSelect {...o} withCentral />
        {!central && <Chips value={mode} onChange={setMode} options={[["period", "Periode 26–25"], ["custom", "Custom Tanggal"]]} />}
        {central ? null : mode === "period"
          ? <input type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} className={inputCls} aria-label="Periode" />
          : ["from", "to"].map((k) => <input key={k} type="date" value={range[k]} onChange={(e) => setRange((x) => ({ ...x, [k]: e.target.value }))} className={inputCls} aria-label={k === "from" ? "Dari" : "Sampai"} />)}
        <Search value={q} onChange={setQ} />
      </>}>
      {central && <p className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">Gudang Sentral menampilkan stok terkini saja. Stok awal, SO, dan pemakaian per periode belum tersedia karena gudang belum punya hitung stok dan riwayat.</p>}
      {central ? (
        <Table loading={state.loading} rows={rows} empty="Tidak ada item" columns={[
          { label: "No", render: (_r, i) => i + 1 },
          { label: "Item", render: (r) => <ItemCell name={r.name} sub={r.unit} /> },
          { label: "Stok", align: "center", render: (r) => <b className="tabular-nums">{fmtQty(r.qty_current)}</b> },
          { label: "Dikirim", align: "center", render: (r) => (r.in_transit > 0 ? <span className="tabular-nums text-amber-600">{fmtQty(r.in_transit)}</span> : "-") },
          { label: "Tersedia", align: "center", render: (r) => <span className="tabular-nums">{fmtQty(r.available)}</span> },
        ]} />
      ) : (
      <Table loading={state.loading} rows={rows} empty="Tidak ada item" columns={[
        { label: "No", render: (_r, i) => i + 1 },
        { label: "Item", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
        { label: "Stok Awal", align: "center", render: (r) => val(r, r.stok_awal) },
        { label: "Stock In", align: "center", render: (r) => val(r, r.stock_in) },
        { label: "SO Outlet", align: "center", render: (r) => (r.so_outlet ? <span title={r.so_outlet.by || ""}>{fmtQty(r.so_outlet.qty)}</span> : "-") },
        { label: "SO Management", align: "center", render: (r) => (r.so_management ? <span title={r.so_management.by || ""}>{fmtQty(r.so_management.qty)}</span> : "-") },
        { label: "Stok Akhir", align: "center", render: (r) => <b>{val(r, r.stok_akhir)}</b> },
        { label: "Pemakaian", align: "center", render: (r) => val(r, r.pemakaian) },
        { label: "Selisih", align: "center", render: (r) => <Selisih v={r.selisih} /> },
      ]} />
      )}
    </Page>
  );
}
