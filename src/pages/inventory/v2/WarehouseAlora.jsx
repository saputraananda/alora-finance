// Inventory v2: tab Store Request = SuperApp › Warehouse Alora.
import { useState } from "react";
import { fmtDate, fmtQty } from "../utils";
import { ActionButton, CancelModal, DistributionModal, ReceiptModal, ReceiveModal, RejectModal, WarehouseCountModal } from "./actions";
import { Chips, ItemCell, Page, Search, Table, match, useData } from "./ui";

const money = (v) => (v == null ? "-" : `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(v)}`);
const qty = (v) => (v == null ? "-" : fmtQty(v));

const num = (v, strong) => <span className={`tabular-nums ${strong ? "font-bold text-slate-800" : ""}`}>{qty(v)}</span>;
const when = (v) => <span className="whitespace-nowrap text-slate-500">{fmtDate(v)}</span>;
const TONE = {
  IN: "bg-emerald-50 text-emerald-700", OUT: "bg-rose-50 text-rose-600", SO: "bg-sky-50 text-sky-700",
  Dikirim: "bg-amber-50 text-amber-700", Diterima: "bg-emerald-50 text-emerald-700", Ditolak: "bg-rose-50 text-rose-600",
};
const Badge = ({ v }) => <span className={`inline-block min-w-[44px] rounded-md px-2 py-0.5 text-center text-[11px] font-bold ${TONE[v] || "bg-slate-100 text-slate-500"}`}>{v}</span>;
const Note = ({ text, sub }) => <div><p className="text-slate-700">{text || "-"}</p>{sub && <p className="text-[11px] text-slate-400">{sub}</p>}</div>;

// Lebar kolom ditetapkan per tab supaya jaraknya teratur; angka & label status rata tengah.
const TABS = {
  incoming: {
    label: "Barang Masuk", fields: (r) => [r.item_name, r.pr_code, r.requester_name],
    columns: [
      { label: "Tanggal", width: "13%", render: (r) => when(r.date) },
      { label: "No. Pengajuan", width: "20%", render: (r) => <ItemCell name={r.pr_code} sub={r.requester_name} /> },
      { label: "Item", width: "22%", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
      { label: "Qty", width: "9%", align: "center", render: (r) => num(r.qty) },
      { label: "Diterima", width: "9%", align: "center", render: (r) => num(r.qty_received) },
      { label: "Diterima oleh", width: "17%", render: (r) => r.received_by_name || r.reject_reason || "-" },
    ],
  },
  stock: {
    label: "Stok", fields: (r) => [r.name, r.code],
    columns: [
      { label: "Item", width: "32%", render: (r) => <ItemCell name={r.name} sub={r.unit} /> },
      { label: "Stok", width: "12%", align: "center", render: (r) => num(r.qty_current, true) },
      { label: "Dalam Pengiriman", width: "16%", align: "center", render: (r) => num(r.in_transit) },
      { label: "Tersedia", width: "12%", align: "center", render: (r) => num(r.available) },
      { label: "Harga Terakhir", width: "16%", align: "right", render: (r) => <span className="tabular-nums">{money(r.last_price)}</span> },
    ],
  },
  distributions: {
    label: "Distribusi", fields: (r) => [r.transfer_no, r.item_name, r.outlet_name],
    columns: [
      { label: "No.", width: "20%", render: (r) => <ItemCell name={r.transfer_no} sub={`${fmtDate(r.created_at)}${r.created_by_name ? ` · ${r.created_by_name}` : ""}`} /> },
      { label: "Tujuan", width: "22%", render: (r) => r.outlet_name || "-" },
      { label: "Item", width: "18%", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
      { label: "Dikirim", width: "9%", align: "center", render: (r) => num(r.qty_expected) },
      { label: "Diterima", width: "9%", align: "center", render: (r) => num(r.qty_received) },
      { label: "Status", width: "12%", align: "center", render: (r) => <div><Badge v={r.status} />{r.received_by_name && <p className="mt-0.5 text-[11px] text-slate-400">{r.received_by_name}</p>}</div> },
    ],
  },
  logs: {
    label: "Riwayat", fields: (r) => [r.item_name, r.notes],
    columns: [
      { label: "Waktu", width: "12%", render: (r) => when(r.created_at) },
      { label: "Item", width: "18%", render: (r) => <ItemCell name={r.item_name} sub={r.unit} /> },
      { label: "Jenis", width: "9%", align: "center", render: (r) => <Badge v={r.movement} /> },
      { label: "Qty", width: "9%", align: "center", render: (r) => num(r.qty, true) },
      { label: "Sebelum → Sesudah", width: "17%", align: "center", render: (r) => <span className="whitespace-nowrap tabular-nums">{qty(r.qty_before)} → {qty(r.qty_after)}</span> },
      { label: "Keterangan", width: "35%", render: (r) => <Note text={r.notes} sub={r.employee_name} /> },
    ],
  },
};

const MODALS = { receive: ReceiveModal, reject: RejectModal, receipt: ReceiptModal, count: WarehouseCountModal, distribute: DistributionModal, cancel: CancelModal };

export default function WarehouseAlora() {
  const [tab, setTab] = useState("incoming");
  const [status, setStatus] = useState("Menunggu");
  const [q, setQ] = useState("");
  const [modal, setModal] = useState(null); // { type, row }
  const [notice, setNotice] = useState("");
  const state = useData(`/finance-ho/inventory/v2/warehouse/${tab}${tab === "incoming" ? `?status=${status}` : ""}`);
  const t = TABS[tab];
  const rows = (state.res?.data || []).filter((r) => match(q, ...t.fields(r)));
  const open = (type, row) => { setNotice(""); setModal({ type, row }); };
  const actions = {
    incoming: status === "Menunggu" && ((r) => (
      <div className="flex justify-center gap-1.5"><ActionButton tone="plain" onClick={() => open("reject", r)}>Tolak</ActionButton><ActionButton onClick={() => open("receive", r)}>Terima</ActionButton></div>
    )),
    stock: (r) => <ActionButton onClick={() => open("count", r)}>SO Gudang</ActionButton>,
    distributions: (r) => (r.status === "Dikirim" ? <ActionButton tone="plain" onClick={() => open("cancel", r)}>Batalkan</ActionButton> : null),
  }[tab];
  const columns = actions ? [...t.columns, { label: "Aksi", align: "center", render: actions }] : t.columns;
  const Form = modal && MODALS[modal.type];
  return (
    <Page title="Warehouse Alora" subtitle="Barang masuk, stok, distribusi (200 data terbaru)" state={state} notice={notice}
      toolbar={<>
        <Chips value={tab} onChange={(k) => { setTab(k); setQ(""); setNotice(""); }} options={Object.entries(TABS).map(([k, v]) => [k, v.label])} />
        <Search value={q} onChange={setQ} />
        {tab === "incoming" && <Chips value={status} onChange={setStatus} options={[["Menunggu", "Menunggu"], ["Diterima", "Diterima"], ["Ditolak", "Ditolak"]]} />}
        {tab === "incoming" && <ActionButton onClick={() => open("receipt")}>+ Barang Masuk Lain</ActionButton>}
        {tab === "distributions" && <ActionButton onClick={() => open("distribute")}>+ Buat Distribusi</ActionButton>}
      </>}>
      {Form && <Form row={modal.row} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setNotice(m); state.reload(); }} />}
      <Table key={tab} loading={state.loading} rows={rows} columns={columns} />
    </Page>
  );
}
