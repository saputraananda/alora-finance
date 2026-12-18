import { useCallback, useEffect, useMemo, useState } from "react";
import { HiOutlineCheckCircle, HiOutlineClock, HiOutlineCreditCard, HiOutlineDocumentText } from "react-icons/hi2";
import { api } from "../../lib/api";
import PageHeader, { FilterButton, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import TabWidthSearch from "../../components/ui/TabWidthSearch";
import FinanceOnly from "./components/FinanceOnly";
import RequestDetailModal from "./components/RequestDetailModal";
import PelunasanModal from "./components/PelunasanModal";
import VendorFilterModal, { defaultVendorFilter, sortVendor, vendorActiveCount, vendorPeriodLabel, vendorRange } from "./components/VendorFilterModal";
import { cn, dmy, rp } from "./utils/format";

const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

// Card ringkasan, gayanya sama dengan card di Rekonsiliasi transaksi
function Sum({ label, value, tone, icon: Icon, iconCls }) {
  return (
    <div className="relative rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <span aria-hidden="true" className={cn("absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-xl", iconCls)}><Icon className="h-5 w-5" /></span>
      <p className="pr-10 text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cn("mt-1 text-xl font-extrabold tabular-nums", tone)}>Rp {rp(value)}</p>
    </div>
  );
}

// Pembayaran Vendor: pengajuan yang dibayar kredit — target, sudah dibayar, sisa hutang.
export default function Pembayaran() {
  const [tab, setTab] = useState("unpaid");
  const [filter, setFilter] = useState(defaultVendorFilter());
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [departments, setDepartments] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);
  const [payId, setPayId] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    document.title = "Pembayaran Vendor | Alora Finance";
    api("/finance-ho/purchasing/departments").then((r) => setDepartments(r.data)).catch(() => { });
    api("/finance-ho/purchasing/companies").then((r) => setCompanies(r.data)).catch(() => { });
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      const r = vendorRange(filter);
      if (r) { qs.set("date_from", r.from); qs.set("date_to", r.to); }
      if (filter.dept) qs.set("department_id", filter.dept);
      if (filter.company) qs.set("company_id", filter.company);
      if (search) qs.set("search", search);
      setData(await api(`/finance-ho/purchasing/credit?${qs}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filter, search]);
  useEffect(() => { load(); }, [load]);

  const all = data?.data || [];
  const s = data?.summary;
  const today = todayStr();
  const rows = useMemo(
    () => sortVendor(all.filter((r) => (tab === "unpaid" ? !r.is_lunas : tab === "paid" ? r.is_lunas : true)), filter.sort),
    [all, tab, filter.sort]
  );
  const deptName = departments.find((d) => String(d.department_id) === String(filter.dept))?.department_name;

  return (
    <FinanceOnly>
      <div className="space-y-4 p-4 sm:p-6">
        {openId && <RequestDetailModal id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
        {payId && (
          <PelunasanModal prId={payId} onClose={() => { setPayId(null); load(); }}
            onDone={(r) => {
              setPayId(null);
              setNotice(`${r.message} ${r.journal?.message || ""}`.trim());
              load();
            }} />
        )}
        {filterOpen && (
          <VendorFilterModal value={filter} departments={departments} companies={companies} onClose={() => setFilterOpen(false)} onApply={(f) => { setFilter(f); setFilterOpen(false); }} />
        )}

        <PageHeader
          title="Pembayaran Vendor"
          subtitle={`${deptName || "Semua Departemen"} · ${vendorPeriodLabel(filter)} · Klik pengajuan untuk melihat detail`}
        >
          <FilterButton count={vendorActiveCount(filter)} onClick={() => setFilterOpen(true)} />
          <RefreshButton onClick={load} spinning={loading} />
        </PageHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabWidthSearch value={searchInput} onChange={setSearchInput} placeholder="Cari kode PR, barang, atau pengaju..." />
          <div className="flex gap-1.5">
            {[["unpaid", `Belum Lunas (${s?.count_unpaid ?? 0})`], ["paid", `Lunas (${s?.count_paid ?? 0})`], ["all", `Semua (${s?.count_all ?? 0})`]].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setTab(k)}
                className={cn("rounded-xl px-3.5 py-1.5 text-xs font-bold transition", tab === k ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400")}>{l}</button>
            ))}
          </div>
        </div>
        {s && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Sum label="Total target" value={s.target} tone="text-slate-800" icon={HiOutlineDocumentText} iconCls="bg-slate-100 text-slate-600" />
            <Sum label="Sudah bayar" value={s.paid} tone="text-success-600" icon={HiOutlineCheckCircle} iconCls="bg-success-50 text-success-600" />
            <Sum label="Sisa" value={s.sisa} tone="text-rose-600" icon={HiOutlineClock} iconCls="bg-rose-50 text-rose-600" />
          </div>
        )}



        {notice && (
          <p className="flex items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
            <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
        )}
        {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-lg shadow-slate-300/40">
          {loading && !data ? (
            <div className="flex items-center justify-center py-16">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <HiOutlineCreditCard className="h-10 w-10 text-slate-300" />
              <p className="text-sm text-slate-400">Tidak ada pengajuan kredit pada filter ini.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {rows.map((r) => {
                const pct = r.amount > 0 ? Math.min(100, Math.round((r.total_paid / r.amount) * 100)) : 0;
                const jt = r.jatuh_tempo ? String(r.jatuh_tempo).slice(0, 10) : "";
                const late = !r.is_lunas && jt && jt < today;
                const left = jt ? dayDiff(jt, today) : null;
                return (
                  <div key={r.pr_id} onClick={() => setOpenId(r.pr_id)} className="cursor-pointer px-5 py-4 hover:bg-slate-50/60">
                    <div className="flex items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><HiOutlineCreditCard className="h-5 w-5" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="text-sm font-extrabold text-slate-900">{r.nama_barang}</p>
                          <span className={cn("rounded-full border px-3 py-0.5 text-[11px] font-bold", r.is_lunas ? "border-success-200 bg-success-50 text-success-700" : "border-amber-200 bg-amber-50 text-amber-700")}>
                            {r.is_lunas ? "Lunas" : "Belum Terbayar"}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500"><b className="text-slate-700">{r.pr_code}</b> · {r.pengaju_name || "-"}{r.department_name ? ` · ${r.department_name}` : ""}</p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          Jatuh tempo: <b className={cn(late ? "text-rose-600" : "text-slate-500")}>{jt ? dmy(jt) : "-"}</b>
                          {r.termin_value ? ` (${r.termin_value} ${r.termin_unit})` : ""}
                          {!r.is_lunas && left != null ? (late ? ` · lewat ${-left} hari` : ` · ${left} hari lagi`) : ""}
                        </p>
                        <div className="mt-3 grid grid-cols-3 gap-4 text-xs">
                          <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Target</p><p className="font-bold tabular-nums text-slate-800">Rp {rp(r.amount)}</p></div>
                          <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Sudah bayar</p><p className="font-bold tabular-nums text-success-700">Rp {rp(r.total_paid)}</p></div>
                          <div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Sisa</p><p className="font-bold tabular-nums text-rose-600">Rp {rp(r.sisa)}</p></div>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} /></div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {!r.is_lunas && Number(r.status) === 6 && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); setPayId(r.pr_id); }} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-brand-700">Proses Pelunasan</button>
                          )}
                          <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(r.pr_id); }} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:border-brand-400 hover:text-brand-700">Detail PR</button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </FinanceOnly>
  );
}
