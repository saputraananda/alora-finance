// Inventory v2: tab Stock Opname = SuperApp › Waschen › Stok Outlet.
import { useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";
import { fmtDate, fmtQty } from "../utils";
import { ActionButton, OutletCountModal, WarehouseCountModal } from "./actions";
import { CENTRAL, Chips, ItemCell, OutletSelect, Page, Search, Table, match, useData, useOutlets } from "./ui";

const SOURCE = { outlet: "Set outlet", management: "SO Management", migrasi: "Saldo awal" };

const Count = ({ c }) => (c ? (
  <div><p className="font-semibold">{fmtQty(c.qty)}</p><p className="text-[11px] text-slate-400">{fmtDate(c.at)}{c.by ? ` · ${c.by}` : ""}{c.source === "migrasi" ? " · saldo awal" : ""}</p></div>
) : <span className="text-slate-300">-</span>);

// lebar kolom sama untuk kedua tabel riwayat supaya sejajar
const W = ["21%", "24%", "13%", "14%", "28%"];
const STATUS_TONE = { Dikirim: "bg-amber-50 text-amber-700", Diterima: "bg-emerald-50 text-emerald-700", Ditolak: "bg-rose-50 text-rose-600" };
const Section = ({ title }) => <p className="border-y border-slate-100 bg-white px-6 pb-3 pt-5 text-sm font-bold text-slate-800 first:border-t-0">{title}</p>;

function History({ outlet, row, onClose }) {
  const { res, loading, error } = useData(`/finance-ho/inventory/v2/stock/${outlet}/${row.item_id}/history`);
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div><h3 className="text-lg font-bold text-slate-800">{row.item_name}</h3><p className="text-[13px] text-slate-500">Riwayat hitung stok & barang masuk</p></div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="text-slate-400 hover:text-slate-600"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="overflow-y-auto pb-3">
          {error && <p className="p-4 text-xs text-rose-700">{error}</p>}
          <Section title="Hitung stok" />
          <Table fixed dense loading={loading} rows={res?.counts || []} empty="Belum pernah dihitung" columns={[
            { label: "Waktu", width: W[0], render: (r) => <span className="whitespace-nowrap">{fmtDate(r.at)}</span> },
            { label: "Jenis", width: W[1], render: (r) => SOURCE[r.source] || r.source },
            { label: "Hasil", width: W[2], align: "center", render: (r) => <b className="tabular-nums">{fmtQty(r.qty_counted)}</b> },
            { label: "Sistem", width: W[3], align: "center", render: (r) => <span className="tabular-nums text-slate-500">{r.qty_system_before == null ? "-" : fmtQty(r.qty_system_before)}</span> },
            { label: "Oleh", width: W[4], render: (r) => r.by || "-" },
          ]} />
          <Section title="Barang masuk" />
          <Table fixed dense loading={loading} rows={res?.incoming || []} empty="Belum ada kiriman" columns={[
            { label: "Waktu", width: W[0], render: (r) => <span className="whitespace-nowrap">{fmtDate(r.at)}</span> },
            { label: "No.", width: W[1], render: (r) => <span className="block truncate">{r.transfer_no || r.source}</span> },
            { label: "Dikirim", width: W[2], align: "center", render: (r) => <span className="tabular-nums">{fmtQty(r.qty_expected)}</span> },
            { label: "Diterima", width: W[3], align: "center", render: (r) => <span className="tabular-nums">{r.qty_received == null ? "-" : fmtQty(r.qty_received)}</span> },
            { label: "Status", width: W[4], render: (r) => <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[r.status] || "bg-slate-100 text-slate-500"}`}>{r.status}</span> },
          ]} />
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function StokOutlet() {
  const o = useOutlets();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [row, setRow] = useState(null);
  const [counting, setCounting] = useState(null);
  const [notice, setNotice] = useState("");
  const central = o.outlet === CENTRAL;
  const outletState = useData(o.outlet && !central ? `/finance-ho/inventory/v2/stock?outlet_id=${o.outlet}` : null);
  // Gudang Sentral (Warehouse Alora): stok terkini dan SO Gudang memakai data/aksi gudang yang sudah ada di tab Store Request
  const gudangState = useData(central ? "/finance-ho/inventory/v2/warehouse/stock" : null);
  const state = central ? gudangState : outletState;
  const all = state.res?.data || [];
  const rows = central
    ? all.filter((r) => match(q, r.name, r.code))
    : all.filter((r) => (filter === "low" ? r.is_low : filter === "transit" ? r.in_transit > 0 : true) && match(q, r.item_name, r.item_code));
  return (
    <Page title="Stok Outlet" subtitle={central ? "Stok terkini Gudang Sentral & SO Gudang" : "Stok terkini, Set outlet & SO Management"} state={state} notice={notice}
      toolbar={<>
        <OutletSelect {...o} withCentral /><Search value={q} onChange={setQ} />
        {!central && <Chips value={filter} onChange={setFilter} options={[["all", "Semua"], ["low", `Di Bawah Min (${all.filter((r) => r.is_low).length})`], ["transit", "Dikirim"]]} />}
      </>}>
      {counting && central && <WarehouseCountModal row={counting} onClose={() => setCounting(null)} onDone={(m) => { setCounting(null); setNotice(m); state.reload(); }} />}
      {counting && !central && <OutletCountModal outletId={o.outlet} row={counting} onClose={() => setCounting(null)} onDone={(m) => { setCounting(null); setNotice(m); state.reload(); }} />}
      {row && !central && <History outlet={o.outlet} row={row} onClose={() => setRow(null)} />}
      {central ? (
        <Table loading={state.loading} rows={rows} empty="Tidak ada item" columns={[
          { label: "No", align: "center", width: "5%", render: (_r, i) => <span className="tabular-nums text-slate-400">{i + 1}</span> },
          { label: "Item", width: "35%", render: (r) => <ItemCell name={r.name} sub={r.unit} /> },
          { label: "Stok", align: "center", width: "15%", render: (r) => <b className="tabular-nums">{fmtQty(r.qty_current)}</b> },
          { label: "Dikirim", align: "center", width: "15%", render: (r) => (r.in_transit > 0 ? <span className="tabular-nums text-amber-600">{fmtQty(r.in_transit)}</span> : "-") },
          { label: "Tersedia", align: "center", width: "15%", render: (r) => <span className="tabular-nums">{fmtQty(r.available)}</span> },
          { label: "Aksi", align: "center", width: "15%", render: (r) => <ActionButton onClick={() => { setNotice(""); setCounting(r); }}>SO</ActionButton> },
        ]} />
      ) : (
      <Table loading={state.loading} rows={rows} onRow={setRow} empty="Tidak ada item" columns={[
        { label: "No", align: "center", width: "5%", render: (_r, i) => <span className="tabular-nums text-slate-400">{i + 1}</span> },
        { label: "Item", width: "27%", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
        { label: "Stok", align: "center", width: "11%", render: (r) => <><b className={`tabular-nums ${r.is_low ? "text-rose-600" : ""}`}>{fmtQty(r.qty_current)}</b>{r.in_transit > 0 && <p className="whitespace-nowrap text-[11px] text-amber-600">+{fmtQty(r.in_transit)} dikirim</p>}</> },
        { label: "Min", align: "center", width: "9%", render: (r) => <span className="tabular-nums text-slate-500">{fmtQty(r.min_stock)}</span> },
        { label: "Set Outlet Terakhir", width: "20%", render: (r) => <Count c={r.last_outlet} /> },
        { label: "SO Management Terakhir", width: "20%", render: (r) => <Count c={r.last_management} /> },
        { label: "Aksi", align: "center", width: "8%", render: (r) => <ActionButton onClick={() => { setNotice(""); setCounting(r); }}>SO</ActionButton> },
      ]} />
      )}
    </Page>
  );
}
