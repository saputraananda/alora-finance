import { useCallback, useEffect, useMemo, useState } from "react";
import { HiOutlineCreditCard } from "react-icons/hi2";
import { api } from "../../lib/api";
import PageHeader, { FilterButton, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import FinanceOnly from "./components/FinanceOnly";
import RequestDetailModal from "./components/RequestDetailModal";
import VendorFilterModal, { defaultVendorFilter, sortVendor, vendorActiveCount, vendorPeriodLabel, vendorRange } from "./components/VendorFilterModal";
import { cn, dmy, rp, thCls } from "./utils/format";

const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

function Sum({ label, value, tone }) {
  return (
    <div className="text-right">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={cn("text-lg font-extrabold tabular-nums text-slate-800", tone)}>Rp {rp(value)}</p>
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

  useEffect(() => {
    document.title = "Pembayaran Vendor | Alora Finance";
    api("/finance-ho/purchasing/departments").then((r) => setDepartments(r.data)).catch(() => {});
    api("/finance-ho/purchasing/companies").then((r) => setCompanies(r.data)).catch(() => {});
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
        {filterOpen && (
          <VendorFilterModal value={filter} departments={departments} companies={companies} onClose={() => setFilterOpen(false)} onApply={(f) => { setFilter(f); setFilterOpen(false); }} />
        )}

        <PageHeader
          title="Pembayaran Vendor"
          subtitle={`${deptName || "Semua Departemen"} · ${vendorPeriodLabel(filter)} · Klik baris untuk melihat detail pengajuan`}
        >
          <FilterButton count={vendorActiveCount(filter)} onClick={() => setFilterOpen(true)} />
          <RefreshButton onClick={load} spinning={loading} />
        </PageHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <SearchBox value={searchInput} onChange={setSearchInput} placeholder="Cari kode PR, barang, atau pengaju..." />
          <div className="flex gap-1.5">
            {[["unpaid", `Belum Lunas (${s?.count_unpaid ?? 0})`], ["paid", `Lunas (${s?.count_paid ?? 0})`], ["all", `Semua (${s?.count_all ?? 0})`]].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setTab(k)}
                className={cn("rounded-xl px-3.5 py-1.5 text-xs font-bold transition", tab === k ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400")}>{l}</button>
            ))}
          </div>
        </div>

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
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 bg-slate-50">
                  <tr>
                    <th className={thCls}>Kode</th>
                    <th className={thCls}>Pengaju</th>
                    <th className={thCls}>Barang / keperluan</th>
                    <th className={thCls}>Jatuh tempo</th>
                    <th className={cn(thCls, "text-right")}>Target</th>
                    <th className={cn(thCls, "text-right")}>Sudah bayar</th>
                    <th className={cn(thCls, "text-right")}>Sisa</th>
                    <th className={thCls}>Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const jt = r.jatuh_tempo ? String(r.jatuh_tempo).slice(0, 10) : "";
                    const late = !r.is_lunas && jt && jt < today;
                    const left = jt ? dayDiff(jt, today) : null;
                    return (
                      <tr key={r.pr_id} onClick={() => setOpenId(r.pr_id)} className="cursor-pointer hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-700">{r.pr_code}</td>
                        <td className="px-3 py-2.5 text-slate-600">
                          <p className="max-w-[160px] truncate">{r.pengaju_name || "-"}</p>
                          <p className="max-w-[160px] truncate text-[10px] text-slate-400">{r.department_name || ""}</p>
                        </td>
                        <td className="max-w-[240px] truncate px-3 py-2.5 text-slate-700" title={r.nama_barang}>{r.nama_barang}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <p className={cn("tabular-nums", late ? "font-semibold text-rose-600" : "text-slate-500")}>{jt ? dmy(jt) : "-"}</p>
                          <p className="text-[10px] text-slate-400">
                            {r.termin_value ? `${r.termin_value} ${r.termin_unit}` : ""}
                            {!r.is_lunas && left != null ? `${r.termin_value ? " · " : ""}${late ? `lewat ${-left} hari` : `${left} hari lagi`}` : ""}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">Rp {rp(r.amount)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-success-700">Rp {rp(r.total_paid)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-rose-600">Rp {rp(r.sisa)}</td>
                        <td className="px-3 py-2.5">
                          <span className={cn("inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", r.is_lunas ? "border-success-200 bg-success-50 text-success-700" : "border-amber-200 bg-amber-50 text-amber-700")}>
                            {r.is_lunas ? "Lunas" : "Belum Terbayar"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {s && (
          <div className="ml-auto grid w-full max-w-xl grid-cols-3 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="px-4 py-2.5"><Sum label="Total target" value={s.target} /></div>
            <div className="px-4 py-2.5"><Sum label="Sudah bayar" value={s.paid} tone="text-success-700" /></div>
            <div className="px-4 py-2.5"><Sum label="Sisa" value={s.sisa} tone="text-rose-600" /></div>
          </div>
        )}
      </div>
    </FinanceOnly>
  );
}
