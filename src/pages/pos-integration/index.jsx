import { useCallback, useEffect, useState } from "react";
import { ImageLink } from "../../components/ui/ImageDialog";
import {
  HiOutlineArrowDownTray,
  HiOutlineBanknotes,
  HiOutlineBookOpen,
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineComputerDesktop,
  HiOutlineXMark,
  HiOutlineReceiptRefund,
  HiOutlineTrash,
  HiOutlineArrowsRightLeft,
  HiOutlineBuildingStorefront,
  HiOutlineCheckCircle,
  HiOutlineClock,
  HiOutlinePaperClip,
  HiOutlineUser,
  HiOutlineXCircle,
} from "react-icons/hi2";
import { api, authHeaders } from "../../lib/api";
import NotaModal from "../../components/NotaModal";
import PageHeader, { FilterButton, PrimaryButton, RefreshButton, SearchBox, SegmentedTabs } from "../../components/ui/PageHeader";
import FocFilterModal, { METHODS, PAYSTATUS, SORTS, STATUSES, activeCount, defaultFilter, filterQuery, periodLabel, piutangFilter, rangeOf } from "./FocFilter";
import SetoranKasir from "./SetoranKasir";
import RefundPendapatan from "./RefundPendapatan";
import HapusPelunasan from "./HapusPelunasan";
import Piutang from "./Piutang";
import VoidNotaDetail, { approvalLabel } from "./VoidNotaDetail";
import ConfirmModal from "../../components/ui/ConfirmModal";
import PageSizeSelect from "../../components/ui/PageSizeSelect";
import TransaksiCleanox from "./TransaksiCleanox";
import { getBusiness } from "../../lib/business";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dt = (d) => {
  if (!d) return "-";
  const s = typeof d === "string" ? d : new Date(d).toISOString();
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const dtLong = (d) => {
  if (!d) return "-";
  const s = typeof d === "string" ? d : new Date(d).toISOString();
  return `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1] || ""} ${s.slice(0, 4)}, ${s.slice(11, 16).replace(":", ".")}`;
};
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

const VIEWS = [
  { id: "transaksi", label: "Transaksi Pendapatan", icon: HiOutlineArrowsRightLeft, desc: "Riwayat nota dari POS" },
  { id: "piutang", label: "Piutang", icon: HiOutlineClock, desc: "Nota belum lunas & umur piutang" },
  { id: "refund", label: "Refund Pendapatan", icon: HiOutlineReceiptRefund, desc: "Pengajuan refund nota" },
  { id: "void", label: "Void Nota", icon: HiOutlineTrash, desc: "Nota yang diajukan hapus" },
  { id: "pelunasan", label: "Request Hapus Pelunasan", icon: HiOutlineBanknotes, desc: "Pengajuan batal pembayaran nota" },
  { id: "setoran", label: "Jurnal Setoran Kasir", icon: HiOutlineBookOpen, desc: "Jurnal setoran dari closing shift" },
];

function workTone(p) {
  if (p >= 100) return "bg-brand-50 text-brand-700 border-brand-200";
  if (p >= 90) return "bg-sky-50 text-sky-700 border-sky-200";
  if (p > 10) return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-slate-100 text-slate-600 border-slate-200";
}
const PAY_TONE = { Lunas: "bg-success-50 text-success-700 border-success-200", DP: "bg-amber-50 text-amber-800 border-amber-200", Outstanding: "bg-rose-50 text-rose-700 border-rose-200" };

function Pager({ p, onPage, limit, onLimit }) {
  if (!p) return null;
  return (
    <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs text-slate-500">
      <div className="flex flex-wrap items-center gap-4"><span>{rp(p.total)} data</span><PageSizeSelect total={p.total} value={limit} onChange={onLimit} /></div>
      <div className="flex items-center gap-1.5">
        <button type="button" disabled={p.page <= 1} onClick={() => onPage(p.page - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronLeft className="h-4 w-4" /></button>
        <span className="px-1 font-bold text-slate-700">{p.page} / {p.totalPages}</span>
        <button type="button" disabled={p.page >= p.totalPages} onClick={() => onPage(p.page + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-800">{value}</p>
      {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

// Satu hook memuat daftar sesuai tampilan (transaksi / refund / void)
function useList(path, filter, search, page, enabled = true, approval = "", limit = 25) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!enabled) { setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      setData(await api(`${path}?${filterQuery(filter, { search, page, approval, limit })}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [path, filter, search, page, enabled, approval, limit]);
  useEffect(() => { load(); }, [load]);
  return { data, loading, error, reload: load };
}

// Status pengajuan hapus nota: ikon + warna (Menunggu / Disetujui / Ditolak)
const VOID_META = {
  0: { Icon: HiOutlineClock, cls: "border-amber-200 bg-amber-50 text-amber-700" },
  1: { Icon: HiOutlineCheckCircle, cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  2: { Icon: HiOutlineXCircle, cls: "border-slate-300 bg-slate-100 text-slate-600" },
};
function VoidStatus({ v }) {
  const m = VOID_META[Number(v)] || VOID_META[0];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", m.cls)}>
      <m.Icon className="h-3 w-3" />{approvalLabel(v)}
    </span>
  );
}
const VOID_PAY_TONE = { Lunas: "border-emerald-200 bg-emerald-50 text-emerald-700", DP: "border-sky-200 bg-sky-50 text-sky-700", Outstanding: "border-rose-200 bg-rose-50 text-rose-700" };
const PAY_LABEL = { Outstanding: "Belum Bayar" };

// Lampiran pengajuan: thumbnail gambar (klik untuk buka), atau ikon klip bila bukan gambar / gagal dimuat
function VoidAttachment({ url }) {
  const [bad, setBad] = useState(false);
  if (!url) return <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-200 text-slate-300"><HiOutlinePaperClip className="h-4 w-4" /></span>;
  return (
    <ImageLink href={url} image onClick={(e) => e.stopPropagation()} title="Lihat lampiran" className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-400 hover:border-brand-300">
      {bad ? <HiOutlinePaperClip className="h-4 w-4" /> : <img src={url} alt="Lampiran" onError={() => setBad(true)} className="h-full w-full object-cover" />}
    </ImageLink>
  );
}

function Empty({ cols, loading, text }) {
  return <tr><td colSpan={cols} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : text}</td></tr>;
}

// Cleanox: satu halaman Transaksi Pendapatan dari POS Cleanox (tanpa Refund/Void/Setoran Kasir)
export default function PosIntegration() {
  return getBusiness() === "cleanox" ? <TransaksiCleanox /> : <FrontOfficeCashier />;
}

function FrontOfficeCashier() {
  const [view, setView] = useState("transaksi");
  const [filter, setFilter] = useState(defaultFilter);
  const sisaDp = filter.paystatus.includes("SisaDP"); // kolom Sisa DP = sisa tagihan nota DP
  const [filterOpen, setFilterOpen] = useState(false);
  const [meta, setMeta] = useState(null);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [nota, setNota] = useState(null);
  const [voidSel, setVoidSel] = useState(null); // baris void yang dibuka sebagai halaman detail
  const [approval, setApproval] = useState(""); // filter persetujuan di Void Nota: "" | pending | approved
  const [exporting, setExporting] = useState(false);
  const [pmode, setPmode] = useState("all"); // card aktif di tab Piutang: all | outstanding | dp | taken | aging
  const [msg, setMsg] = useState("");
  const [decision, setDecision] = useState(null); // { row, mode: "approve" | "reject" }
  const [deciding, setDeciding] = useState(false);

  useEffect(() => { document.title = "Alora Finance | Frontliner Kasir"; }, []);
  useEffect(() => {
    const t = setTimeout(() => { setQ(search); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    const r = rangeOf(filter);
    api(`/finance-ho/pos/foc/meta?from=${r.from}&to=${r.to}`).then(setMeta).catch(() => { });
  }, [filter.mode, filter.cutoff, filter.year, filter.month, filter.from, filter.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const path = view === "void" ? "/finance-ho/pos/voids" : "/finance-ho/pos/transactions";
  const listed = view === "transaksi" || view === "void";
  const [tick, setTick] = useState(0);
  const { data, loading, error, reload } = useList(path, filter, q, page, listed, view === "void" ? approval : "", limit);
  const withTools = !(view === "void" && voidSel) && (listed || view === "setoran" || view === "refund" || view === "pelunasan" || view === "piutang"); // tampilan yang memakai Cari + Filter
  const cur = VIEWS.find((v) => v.id === view);
  const effFilter = view === "piutang" ? piutangFilter(filter) : filter; // tab Piutang tidak memakai tanggal bayar, Lunas, dan jenis pembayaran
  const n = activeCount(effFilter);


  const exportExcel = async () => {
    setExporting(true);
    setMsg("");
    try {
      const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
      const piutang = view === "piutang";
      const res = await fetch(`${base}/api/finance-ho/pos/${piutang ? "piutang" : "transactions"}/export?${filterQuery(piutang ? effFilter : filter, { search: q, ...(piutang ? (pmode === "outstanding" ? { paystatus: "Outstanding" } : pmode === "dp" ? { paystatus: "DP" } : pmode === "taken" ? { pickup: "taken" } : {}) : {}) })}`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "Gagal membuat file Excel");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      const r = rangeOf(filter);
      a.href = url;
      a.download = `${piutang ? "piutang" : "transaksi-pos"}-${r.from}_${r.to}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMsg(e.message);
    } finally {
      setExporting(false);
    }
  };

  const goView = (id) => { setView(id); setPage(1); setVoidSel(null); };
  const detail = view === "void" && voidSel;
  // Kolom Aksi hanya muncul bila ada pengajuan yang masih menunggu keputusan di halaman ini
  const voidHasAction = Boolean(data?.rows?.some((r) => Number(r.approval) !== 1 && Number(r.approval) !== 2));
  const decideVoid = async () => {
    setDeciding(true);
    try {
      await api(`/finance-ho/pos/voids/${decision.row.id}/${decision.mode}`, { method: "POST", body: JSON.stringify({ notes: "" }) });
      setMsg("");
      reload();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setDeciding(false);
      setDecision(null);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <ConfirmModal
        open={Boolean(decision)}
        tone={decision?.mode === "approve" ? "success" : "warning"}
        title={decision?.mode === "approve" ? "Setujui hapus nota?" : "Tolak pengajuan hapus?"}
        desc={decision?.mode === "approve" ? `Nota ${decision?.row.order_no} dibatalkan di POS. Keputusan ini tidak bisa diubah dari sini.` : `Nota ${decision?.row.order_no} aktif kembali dan dihitung lagi sebagai pendapatan.`}
        confirmLabel={decision?.mode === "approve" ? "Setujui" : "Tolak"}
        loading={deciding}
        onClose={() => !deciding && setDecision(null)}
        onConfirm={decideVoid}
      />
      {nota && <NotaModal transactionId={nota} onClose={() => setNota(null)} />}
      {filterOpen && <FocFilterModal value={effFilter} piutang={view === "piutang"} meta={meta} onClose={() => setFilterOpen(false)} onApply={(f) => { setFilter(f); setPage(1); setFilterOpen(false); }} />}

      <PageHeader
        stacked
        toolbar={
          <>
            {withTools && <FilterButton count={n} onClick={() => setFilterOpen(true)} />}
            {(view === "transaksi" || view === "piutang") && <PrimaryButton onClick={exportExcel} disabled={exporting} icon={HiOutlineArrowDownTray}>{exporting ? "Menyiapkan..." : "Export Excel"}</PrimaryButton>}
            <RefreshButton onClick={() => (listed ? reload() : setTick((t) => t + 1))} spinning={loading && listed} />
          </>
        }
        title={cur.label}
        subtitle={`${cur.desc}${withTools ? ` · ${periodLabel(filter)}` : ""}`}
        subnav={<SegmentedTabs tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, icon: v.icon, title: v.desc }))} value={view} onChange={goView} label="Frontliner Kasir" />}
        search={withTools ? <SearchBox value={search} onChange={setSearch} placeholder={view === "setoran" ? "Cari no. jurnal / keterangan" : view === "refund" || view === "pelunasan" ? "Cari no. nota, pelanggan, alasan..." : "Cari nota / nama customer"} /> : null}
      >
        {view === "transaksi" && (
          <div role="group" aria-label="Urutkan transaksi" className="flex flex-wrap items-center gap-1.5">
            {SORTS.map(([v, l]) => (
              <button key={v} type="button" aria-pressed={filter.sort === v} onClick={() => { setFilter((x) => ({ ...x, sort: v })); setPage(1); }}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${filter.sort === v ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400"}`}>{l}</button>
            ))}
          </div>
        )}
      </PageHeader>

      {(msg || error) && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{msg || error}</p>}

      {view === "setoran" && <SetoranKasir filter={filter} q={q} tick={tick} />}
      {view === "refund" && <RefundPendapatan filter={filter} q={q} tick={tick} />}
      {view === "pelunasan" && <HapusPelunasan filter={filter} q={q} tick={tick} />}
      {view === "piutang" && <Piutang filter={effFilter} q={q} tick={tick} mode={pmode} onMode={setPmode} onToggleOutlet={(id) => { setFilter((f) => ({ ...f, outlets: f.outlets.includes(id) ? f.outlets.filter((x) => x !== id) : [...f.outlets, id] })); setPage(1); }} />}

      {detail && <VoidNotaDetail id={voidSel.id} row={voidSel} onBack={() => setVoidSel(null)} onDecided={() => { setVoidSel(null); reload(); }} />}

      {view === "transaksi" && data && (
        <div className={cn("grid gap-3", view === "transaksi" ? "grid-cols-2 lg:grid-cols-4" : "grid-cols-2 lg:grid-cols-3")}>
          <Stat label={view === "transaksi" ? "Jumlah nota" : "Jumlah void"} value={rp(data.summary?.count)} />
          <Stat label={view === "transaksi" ? "Total tagihan" : "Total nilai nota"} value={`Rp ${rp(data.summary?.total)}`} />
          {view === "transaksi" && <Stat label="Total dibayar" value={`Rp ${rp(data.summary?.paid)}`} />}
          {view === "transaksi" && <Stat label="Total outstanding" value={`Rp ${rp(Math.max(0, (data.summary?.total || 0) - (data.summary?.paid || 0)))}`} />}
        </div>
      )}

      {view === "void" && !detail && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["", "Total Pengajuan", "all", "Pengajuan hapus nota", HiOutlineTrash, "bg-rose-50 text-rose-500", "border-rose-400"],
            ["pending", "Menunggu", "pending", "Perlu keputusan", HiOutlineClock, "bg-amber-50 text-amber-500", "border-amber-400"],
            ["approved", "Disetujui", "approved", "Nota dibatalkan", HiOutlineCheckCircle, "bg-emerald-50 text-emerald-500", "border-emerald-400"],
            ["rejected", "Ditolak", "rejected", "Nota kembali aktif", HiOutlineXCircle, "bg-slate-100 text-slate-500", "border-slate-400"],
          ].map(([id, label, key, note, Icon, tint, ring]) => (
            <button key={key} type="button" onClick={() => { setApproval(id); setPage(1); }} aria-pressed={approval === id}
              className={cn("flex items-center gap-3 rounded-2xl border bg-white px-4 py-3.5 text-left transition hover:shadow-sm", approval === id ? ring : "border-slate-200")}>
              <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", tint)}><Icon className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block truncate text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
                <span className="block text-xl font-extrabold text-slate-800">{data?.counts ? rp(data.counts[key]) : "-"}</span>
                <span className="block truncate text-[11px] text-slate-400">{note}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {view === "transaksi" && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr><th className={th}>Tanggal</th><th className={th}>No. nota</th><th className={th}>Customer</th><th className={th}>Cabang</th><th className={th}>Pembuat nota</th><th className={cn(th, "text-center")}>Pengerjaan</th><th className={cn(th, "text-right")}>Tagihan</th>{sisaDp && <th className={cn(th, "text-right")}>Sisa DP</th>}<th className={cn(th, "text-center")}>Status bayar</th><th className={th}>Metode</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!data || data.rows.length === 0 ? <Empty cols={sisaDp ? 10 : 9} loading={loading} text="Tidak ada transaksi pada filter ini." /> : data.rows.map((r) => (
                  <tr key={r.id} onClick={() => setNota(r.id)} className="cursor-pointer hover:bg-brand-50/40">
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dt(r.order_date)}</td>
                    <td className="px-3 py-2.5 font-mono font-bold text-brand-700">{r.order_no}</td>
                    <td className="px-3 py-2.5"><p className="font-bold text-slate-800">{r.customer_name}</p>{r.customer_phone && <p className="font-mono text-[10px] text-slate-400">{r.customer_phone}</p>}</td>
                    <td className="px-3 py-2.5 text-slate-600">{r.outlet_name}</td>
                    <td className="px-3 py-2.5 text-slate-600">{r.cashier || "-"}</td>
                    <td className="px-3 py-2.5 text-center"><span className={cn("rounded-full border px-2.5 py-0.5 text-[10px] font-bold", workTone(r.work_status))}>{Math.round(r.work_status)}%</span></td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-800">{rp(r.grand_total)}</td>
                    {sisaDp && <td className="px-3 py-2.5 text-right font-bold tabular-nums text-sky-700">{r.payment_status === "DP" ? rp(Math.max(0, r.grand_total - r.paid_amount)) : "-"}{r.payment_status === "DP" && <p className="text-[10px] font-normal text-slate-400">DP {rp(r.paid_amount)}</p>}</td>}
                    <td className="px-3 py-2.5 text-center"><span className={cn("rounded-full border px-2.5 py-0.5 text-[10px] font-bold", PAY_TONE[r.payment_status] || "bg-slate-100 text-slate-600 border-slate-200")}>{r.payment_status}</span>{r.refund_nota && <span className="mt-1 block text-[10px] font-bold text-amber-600">Refund Nota</span>}</td>
                    <td className="max-w-[180px] truncate px-3 py-2.5 text-slate-500" title={r.methods || ""}>{r.methods || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager p={data?.pagination} onPage={setPage} limit={limit} onLimit={(n) => { setLimit(n); setPage(1); }} />
        </div>
      )}

      {view === "void" && !detail && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] table-fixed text-left text-xs">
              <colgroup>
                {/* Empat kolom pertama selalu sama lebar di semua filter; tanpa kolom Aksi, jatahnya (10%) diberikan ke kolom Status */}
                {(voidHasAction ? [15, 22, 27, 15, 11, 10] : [15, 22, 27, 15, 21]).map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
              </colgroup>
              <thead className="border-b border-slate-100 bg-slate-50/80">
                <tr><th className={th}>Nota & Pengajuan</th><th className={th}>Pelanggan & Outlet</th><th className={th}>Alasan & Lampiran</th><th className={th}>Tagihan & Status Bayar</th><th className={th}>Status Pengajuan</th>{voidHasAction && <th className={cn(th, "text-center")}>Aksi</th>}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!data || data.rows.length === 0 ? <Empty cols={voidHasAction ? 6 : 5} loading={loading} text="Tidak ada nota void pada filter ini." /> : data.rows.map((r) => {
                  const pending = Number(r.approval) !== 1 && Number(r.approval) !== 2;
                  return (
                    <tr key={r.id} onClick={() => setVoidSel(r)} className="cursor-pointer align-top transition hover:bg-slate-50/80">
                      <td className="whitespace-nowrap px-3 py-3.5">
                        <p className={cn("font-mono font-bold", Number(r.approval) === 1 ? "text-slate-400 line-through" : "text-brand-800")}>{r.order_no}</p>
                        <p className="mt-0.5 text-[10px] text-slate-400">Diajukan {dtLong(r.requested_at)}</p>
                        <p className="text-[10px] text-slate-400">Nota {dtLong(r.order_date)}</p>
                      </td>
                      <td className="min-w-[11rem] px-3 py-3.5">
                        <p className="break-words font-semibold text-slate-800">{r.customer_name || "—"}</p>
                        {r.customer_phone && <p className="text-[10px] text-slate-500">{r.customer_phone}</p>}
                        <p className="mt-1 flex items-center gap-1 text-[10px] text-slate-500"><HiOutlineBuildingStorefront className="h-3 w-3 shrink-0" /><span className="truncate">{r.outlet_name}</span></p>
                        <p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500"><HiOutlineUser className="h-3 w-3 shrink-0" /><span className="truncate">Diajukan oleh <span className="font-semibold text-slate-700">{r.requested_by || "—"}</span></span></p>
                      </td>
                      <td className="min-w-[14rem] px-3 py-3.5">
                        <div className="flex items-start gap-2.5">
                          <VoidAttachment url={r.attachment} />
                          <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-line break-words text-slate-700" title={r.reason || ""}>{r.reason || "—"}</p>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5">
                        <p className="font-bold text-slate-800">Rp {rp(r.grand_total)}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", VOID_PAY_TONE[r.payment_status] || "border-slate-200 bg-slate-50 text-slate-600")}>{PAY_LABEL[r.payment_status] || r.payment_status}</span>
                          {r.refund_pending > 0 && <span className="whitespace-nowrap rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">Refund diajukan</span>}
                        </div>
                        {Number(r.paid_amount) > 0 && r.payment_status !== "Lunas" && <p className="mt-1 text-[10px] text-slate-500">dibayar Rp {rp(r.paid_amount)}</p>}
                      </td>
                      <td className="min-w-[9rem] px-3 py-3.5">
                        <VoidStatus v={r.approval} />
                        {r.decided_by && <p className="mt-1.5 text-[10px] text-slate-500">oleh <span className="font-semibold text-slate-700">{r.decided_by}</span></p>}
                      </td>
                      {voidHasAction && <td className="px-3 py-3.5 text-center">
                        {pending ? (
                          <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                            <button type="button" onClick={() => setDecision({ row: r, mode: "reject" })} className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Tolak</button>
                            <button type="button" onClick={() => setDecision({ row: r, mode: "approve" })} className="rounded-xl bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700">Setujui</button>
                          </div>
                        ) : null}
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager p={data?.pagination} onPage={setPage} limit={limit} onLimit={(n) => { setLimit(n); setPage(1); }} />
        </div>
      )}
    </div>
  );
}
