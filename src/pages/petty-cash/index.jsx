import { useCallback, useEffect, useRef, useState } from "react";
import { HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlinePhoto, HiOutlineWallet } from "react-icons/hi2";
import { api } from "../../lib/api";
import DateFilter, { useDateFilter } from "../../components/DateFilter";
import PageHeader, { FieldSelect, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import FinanceOnly from "../purchasing/components/FinanceOnly";
import { cn, dmyTime, rp, thCls } from "../purchasing/utils/format";
import PettyDetailModal, { STATUS_META, typeLabel } from "./components/PettyDetailModal";

const REFRESH_MS = 15000;

// Pengajuan petty cash dari POS. Finance: Setujui (otomatis masuk jurnal) atau Tolak.
export default function PettyCash() {
  const date = useDateFilter("all"); // bawaan semua periode supaya antrean lama tidak tersembunyi
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [outlet, setOutlet] = useState("");
  const [limit, setLimit] = useState(10);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [outlets, setOutlets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState(null);
  const seq = useRef(0);

  useEffect(() => {
    document.title = "Kas Kecil | Alora Finance";
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [date.mode, date.from, date.to]);

  const load = useCallback(
    async (silent = false) => {
      if (!date.ready) return;
      const my = ++seq.current;
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
        if (search) qs.set("search", search);
        if (status) qs.set("status", status);
        if (outlet) qs.set("outlet_id", outlet);
        if (date.mode !== "all") {
          qs.set("date_from", date.from);
          qs.set("date_to", date.to);
        }
        const r = await api(`/finance-ho/petty-cash?${qs}`);
        if (my === seq.current) {
          setData(r);
          if (r.outlets?.length) setOutlets(r.outlets);
          setError("");
        }
      } catch (e) {
        if (!silent && my === seq.current) setError(e.message);
      } finally {
        if (!silent && my === seq.current) setLoading(false);
      }
    },
    [page, limit, search, status, outlet, date.mode, date.from, date.to, date.ready]
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => load(true), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const rows = data?.data || [];
  const total = data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const reset = (setter) => (v) => {
    setter(v);
    setPage(1);
  };

  return (
    <FinanceOnly>
      <div className="space-y-4 p-4 sm:p-6">
        {openId && (
          <PettyDetailModal
            id={openId}
            onClose={() => setOpenId(null)}
            onChanged={(msg) => {
              if (msg) setNotice(msg);
              load();
            }}
          />
        )}

        <PageHeader
          title="Kas Kecil"
          subtitle="Pengajuan petty cash dari POS. Yang disetujui otomatis masuk ke jurnal."
          search={<SearchBox value={searchInput} onChange={setSearchInput} placeholder="Cari keterangan atau kategori..." />}
        >
          <FieldSelect value={outlet} onChange={reset(setOutlet)} title="Outlet">
            <option value="">Semua Outlet</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </FieldSelect>
          <RefreshButton onClick={() => load()} spinning={loading} />
        </PageHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <DateFilter f={date} />
          <div className="flex flex-wrap gap-1.5">
            {[["", "Semua"], ...Object.entries(STATUS_META).map(([k, v]) => [k, v.label])].map(([k, l]) => (
              <button key={k || "all"} type="button" aria-pressed={status === k} onClick={() => reset(setStatus)(k)}
                className={cn("rounded-xl px-3.5 py-1.5 text-xs font-bold transition", status === k ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400")}>
                {l} ({data?.counts?.[k] ?? 0})
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">
            {notice}
            <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button>
          </p>
        )}
        {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-lg shadow-slate-300/40">
          {loading && !data ? (
            <div className="flex items-center justify-center py-16">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <HiOutlineWallet className="h-10 w-10 text-slate-300" />
              <p className="text-sm text-slate-400">Belum ada pengajuan petty cash.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 bg-slate-50">
                  <tr>
                    <th className={thCls}>Tanggal</th>
                    <th className={thCls}>Outlet</th>
                    <th className={thCls}>Pengaju</th>
                    <th className={thCls}>Kategori / keterangan</th>
                    <th className={thCls}>Jenis</th>
                    <th className={cn(thCls, "text-right")}>Nominal</th>
                    <th className={thCls}>Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const st = STATUS_META[r.status];
                    return (
                      <tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmyTime(r.tx_at)}</td>
                        <td className="max-w-[140px] truncate px-3 py-2.5 font-semibold text-slate-700" title={r.outlet_name}>{r.outlet_name}</td>
                        <td className="max-w-[140px] truncate px-3 py-2.5 text-slate-600">{r.requester_name || "-"}</td>
                        <td className="max-w-[280px] px-3 py-2.5">
                          <p className="truncate font-semibold text-slate-700" title={r.category}>
                            {r.category}
                            {r.has_receipt && <HiOutlinePhoto className="ml-1.5 inline h-3.5 w-3.5 text-slate-400" title="Ada bukti" />}
                          </p>
                          <p className="truncate text-[10px] text-slate-400" title={r.description}>{r.description}</p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{typeLabel(r)}</td>
                        <td className={cn("whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums", r.type === "Masuk" ? "text-success-700" : "text-slate-800")}>
                          {r.type === "Masuk" ? "+" : "-"}{rp(r.amount)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", st.cls)}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 px-5 py-3">
              <div className="flex flex-wrap items-center gap-4">
                <p className="text-xs text-slate-500">
                  Halaman <span className="font-bold text-slate-700">{page}</span> dari <span className="font-bold text-slate-700">{totalPages}</span>
                  <span className="ml-1.5 text-slate-400">({rp(total)} data)</span>
                </p>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-slate-400">Tampilkan:</span>
                  <select
                    value={limit}
                    onChange={(e) => {
                      setLimit(Number(e.target.value));
                      setPage(1);
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={100}>100</option>
                  </select>
                </div>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
                    <HiOutlineChevronLeft className="h-4 w-4" />
                  </button>
                  <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
                    <HiOutlineChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </FinanceOnly>
  );
}
