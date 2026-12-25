import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { HiOutlineArrowDownTray, HiOutlineBuildingLibrary, HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineEye, HiOutlinePhoto, HiOutlineWallet } from "react-icons/hi2";
import { api, authHeaders } from "../../lib/api";
import DateFilter, { useDateFilter } from "../../components/DateFilter";
import PageHeader, { FieldSelect, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import FinanceOnly from "../purchasing/components/FinanceOnly";
import { cn, dmyTime, rp, thCls } from "../purchasing/utils/format";
import PettyDetailModal, { STATUS_META } from "./components/PettyDetailModal";
import AllocateModal from "./components/AllocateModal";

const REFRESH_MS = 15000;

// Kotak sumber dana: klik untuk menyaring daftar berdasarkan Petty Cash (laci outlet) atau Cash Central (kas pusat)
function SourceCard({ icon: Icon, title, box, caption, active, onClick }) {
  return (
    <button
      type="button" aria-pressed={active} onClick={onClick}
      className={cn(
        "flex min-w-0 flex-col items-start gap-1 rounded-2xl border bg-white p-4 text-left shadow-sm transition",
        active ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/30" : "border-slate-200 hover:border-brand-300"
      )}
    >
      <span className="flex items-center gap-2 text-xs font-bold text-slate-600">
        <Icon className="h-4 w-4 text-brand-600" /> {title}
      </span>
      <span className="text-xl font-extrabold tabular-nums tracking-tight text-slate-900">{rp(box?.spent ?? 0)}</span>
      <span className="text-[11px] text-slate-500">{rp(box?.count ?? 0)} transaksi · {caption}</span>
      <span className={cn("mt-1 rounded-full px-2 py-0.5 text-[10px] font-bold", active ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-500")}>
        {active ? "Filter aktif" : "Klik untuk filter"}
      </span>
    </button>
  );
}

function StatCard({ label, value, caption, tone }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className={cn("mt-1 text-xl font-extrabold tabular-nums", tone)}>{rp(value ?? 0)}</p>
      <p className="text-[11px] text-slate-400">{caption}</p>
    </div>
  );
}

const Chip = ({ cls, children }) => (
  <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", cls)}>{children}</span>
);

function AllocCell({ r }) {
  if (r.alloc) {
    return (
      <div>
        <Chip cls="border-indigo-200 bg-indigo-50 text-indigo-700">{r.alloc.pr_code || "Memproses..."}</Chip>
        <p className="mt-0.5 text-[10px] text-slate-400">Pengajuan Biaya</p>
      </div>
    );
  }
  if (r.can_allocate) return <Chip cls="border-amber-200 bg-amber-50 text-amber-700">Belum dialokasikan</Chip>;
  if (r.source === "central" && r.status === "PENDING") return <Chip cls="border-slate-200 bg-slate-50 text-slate-500">Tunggu approval</Chip>;
  return <span className="text-slate-300">-</span>;
}

// Kas kecil dari POS. Finance: Setujui (otomatis masuk jurnal) atau Tolak.
// Transaksi sumber Cash Central yang sudah disetujui bisa dicentang (akun harus sama) lalu dialokasikan ke Pengajuan Biaya.
export default function PettyCash() {
  const date = useDateFilter("all"); // bawaan semua periode supaya antrean lama tidak tersembunyi
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [alloc, setAlloc] = useState("belum");
  const [outlet, setOutlet] = useState("");
  const [limit, setLimit] = useState(10);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [outlets, setOutlets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null); // { text, link }
  const [openId, setOpenId] = useState(null);
  const [selected, setSelected] = useState(() => new Map()); // id -> baris (supaya total tetap benar antar halaman)
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    document.title = "Alora Finance | Kas Kecil";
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

  const central = source === "central";
  const load = useCallback(
    async (silent = false) => {
      if (!date.ready) return;
      const my = ++seq.current;
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
        if (search) qs.set("search", search);
        if (status) qs.set("status", status);
        if (source) qs.set("source", source);
        if (central && alloc !== "semua") qs.set("alloc", alloc);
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
    [page, limit, search, status, source, central, alloc, outlet, date.mode, date.from, date.to, date.ready]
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
  const summary = data?.summary;
  const reset = (setter) => (v) => {
    setter(v);
    setPage(1);
  };
  const pickSource = (v) => {
    setSource((cur) => (cur === v ? "" : v));
    setSelected(new Map());
    setPage(1);
  };

  // Akun transaksi yang sedang dicentang: hanya transaksi dengan akun yang sama yang boleh ikut dicentang
  const selAccountId = useMemo(() => {
    const first = selected.values().next().value;
    return first ? first.account?.id ?? null : null;
  }, [selected]);
  const whyNot = (r) => {
    if (r.alloc) return "Sudah dialokasikan";
    if (!r.can_allocate) return r.status === "DONE" ? "Tidak bisa dialokasikan" : "Hanya transaksi Disetujui yang bisa dicentang";
    if (selAccountId && r.account?.id !== selAccountId) return "Akun berbeda dengan yang sudah dicentang";
    return "";
  };
  const toggle = (r) => {
    if (whyNot(r) && !selected.has(r.id)) return;
    setSelected((cur) => {
      const next = new Map(cur);
      if (next.has(r.id)) next.delete(r.id);
      else next.set(r.id, r);
      return next;
    });
  };
  const eligibleHere = rows.filter((r) => !whyNot(r) || selected.has(r.id));
  const allHereChecked = eligibleHere.length > 0 && eligibleHere.every((r) => selected.has(r.id));
  const toggleAllHere = () => {
    setSelected((cur) => {
      const next = new Map(cur);
      if (allHereChecked) eligibleHere.forEach((r) => next.delete(r.id));
      else {
        // hanya akun pertama yang ditemukan (atau akun yang sudah dicentang) supaya akunnya tetap sama
        const acc = selAccountId ?? eligibleHere.find((r) => r.can_allocate)?.account?.id;
        rows.filter((r) => r.can_allocate && !r.alloc && r.account?.id === acc).forEach((r) => next.set(r.id, r));
      }
      return next;
    });
  };

  const picked = [...selected.values()];
  const pickedTotal = picked.reduce((s, r) => s + r.amount, 0);
  const pickedAccount = picked[0]?.account;


  // Unduh Excel (format aiAgent/petty4.png): satu sheet per outlet, mengikuti filter outlet, periode, cari, dan sumber dana
  const exportExcel = async () => {
    setExporting(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (source) qs.set("source", source);
      if (outlet) qs.set("outlet_id", outlet);
      if (date.mode !== "all") {
        qs.set("date_from", date.from);
        qs.set("date_to", date.to);
      }
      const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
      const res = await fetch(`${base}/api/finance-ho/petty-cash/export?${qs}`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "Gagal membuat file Excel.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kas-kecil-${date.mode !== "all" ? `${date.from}_${date.to}` : "semua"}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  };

  const statusTabs = [["", "Semua"], ...Object.entries(STATUS_META).map(([k, v]) => [k, v.label])];

  return (
    <FinanceOnly>
      <div className={cn("space-y-4 p-4 sm:p-6", picked.length > 0 && "pb-28")}>
        {openId && (
          <PettyDetailModal
            id={openId}
            onClose={() => setOpenId(null)}
            onChanged={(msg) => {
              if (msg) setNotice({ text: msg });
              load();
            }}
          />
        )}

        <PageHeader
          title="Petty Cash"
          subtitle="Review pengeluaran kas per outlet: pilih sumber dana, cek akun, lalu alokasikan ke Pengajuan Biaya."
          search={<SearchBox value={searchInput} onChange={setSearchInput} placeholder="Cari kategori, keterangan..." />}
        >
          <FieldSelect value={outlet} onChange={reset(setOutlet)} title="Outlet">
            <option value="">Semua Outlet</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </FieldSelect>
          <RefreshButton onClick={() => load()} spinning={loading} />
          <button type="button" onClick={exportExcel} disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-60">
            <HiOutlineArrowDownTray className="h-4 w-4" /> {exporting ? "Menyiapkan..." : "Unduh Excel"}
          </button>
        </PageHeader>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <SourceCard icon={HiOutlineWallet} title="Petty Cash" box={summary?.petty} caption="kas laci outlet" active={source === "petty"} onClick={() => pickSource("petty")} />
          <SourceCard icon={HiOutlineBuildingLibrary} title="Cash Central" box={summary?.central} caption="kas pusat" active={central} onClick={() => pickSource("central")} />
          <StatCard label="Menunggu" value={data?.counts?.PENDING} caption="Perlu review" tone="text-amber-600" />
          <StatCard label="Disetujui" value={data?.counts?.DONE} caption="Sudah jurnal" tone="text-success-700" />
          <StatCard label="Ditolak" value={data?.counts?.REJECTED} caption="Tidak disetujui" tone="text-rose-600" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <DateFilter f={date} />
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5">
              {statusTabs.map(([k, l]) => (
                <button key={k || "all"} type="button" aria-pressed={status === k} onClick={() => reset(setStatus)(k)}
                  className={cn("rounded-xl px-3.5 py-1.5 text-xs font-bold transition", status === k ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400")}>
                  {l} ({data?.counts?.[k] ?? 0})
                </button>
              ))}
            </div>
            {central && (
              <div className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white p-0.5" role="group" aria-label="Status alokasi">
                {[["belum", "Belum dialokasikan", summary?.alloc?.belum], ["sudah", "Sudah dialokasikan", summary?.alloc?.sudah], ["semua", "Semua", summary?.alloc?.semua]].map(([k, l, n]) => (
                  <button key={k} type="button" aria-pressed={alloc === k} onClick={() => reset(setAlloc)(k)}
                    className={cn("rounded-lg px-3 py-1.5 text-[11px] font-bold transition", alloc === k ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:text-slate-700")}>
                    {l} ({n ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {notice && (
          // hijau = berhasil; kuning bila ada catatan bahwa status di POS tidak ikut berubah
          <p role="status" className={cn("flex items-center justify-between gap-3 rounded-xl border p-3 text-xs font-semibold", /di POS/.test(notice.text) ? "border-amber-200 bg-amber-50 text-amber-800" : "border-success-200 bg-success-50 text-success-700")}>
            <span>
              {notice.text}
              {notice.link && (
                <>
                  {" "}
                  <Link to="/finance-ho/pembelian/pengajuan" target="_blank" rel="noreferrer" className="underline">Buka di Pembelian</Link>
                </>
              )}
            </span>
            <button type="button" onClick={() => setNotice(null)} className="shrink-0 opacity-70 hover:opacity-100">Tutup</button>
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
              <p className="text-sm text-slate-400">{central && alloc !== "semua" ? "Tidak ada transaksi pada filter alokasi ini." : "Belum ada pengajuan petty cash."}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 bg-slate-50">
                  <tr>
                    {central && (
                      <th className="w-10 px-3 py-2.5">
                        <input type="checkbox" aria-label="Centang semua yang bisa dialokasikan di halaman ini" checked={allHereChecked} disabled={!eligibleHere.length} onChange={toggleAllHere}
                          className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
                      </th>
                    )}
                    <th className={thCls}>Waktu</th>
                    <th className={thCls}>Outlet</th>
                    <th className={thCls}>Diajukan oleh</th>
                    <th className={thCls}>Jenis</th>
                    <th className={thCls}>Kategori / Akun</th>
                    <th className={thCls}>Sumber</th>
                    <th className={cn(thCls, "text-right")}>Nominal</th>
                    <th className={thCls}>Status</th>
                    <th className={thCls}>Alokasi</th>
                    <th className={cn(thCls, "text-center")}>Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const st = STATUS_META[r.status];
                    const checked = selected.has(r.id);
                    const blocked = whyNot(r);
                    return (
                      <tr key={r.id} onClick={() => setOpenId(r.id)} className={cn("cursor-pointer hover:bg-slate-50/70", checked && "bg-brand-50/50")}>
                        {central && (
                          <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" aria-label={`Pilih transaksi ${r.category}`} checked={checked} disabled={Boolean(blocked) && !checked} title={blocked || undefined} onChange={() => toggle(r)}
                              className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-40" />
                          </td>
                        )}
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmyTime(r.tx_at)}</td>
                        <td className="max-w-[150px] truncate px-3 py-2.5 font-semibold text-slate-700" title={r.outlet_name}>{r.outlet_name}</td>
                        <td className="max-w-[140px] truncate px-3 py-2.5 text-slate-600">{r.requester_name || "-"}</td>
                        <td className="px-3 py-2.5">
                          <Chip cls={r.type === "Masuk" ? "border-success-200 bg-success-50 text-success-700" : "border-rose-200 bg-rose-50 text-rose-700"}>{r.type === "Masuk" ? "Uang Masuk" : "Uang Keluar"}</Chip>
                        </td>
                        <td className="max-w-[240px] px-3 py-2.5">
                          <p className="truncate font-semibold text-slate-700" title={r.category}>
                            {r.category}
                            {r.has_receipt && <HiOutlinePhoto className="ml-1.5 inline h-3.5 w-3.5 text-slate-400" title="Ada bukti" />}
                          </p>
                          <p className="truncate text-[10px] text-slate-400" title={r.account ? `${r.account.code} ${r.account.name}` : r.description}>
                            {r.account ? `${r.account.code} · ${r.account.name}` : r.description}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <Chip cls={r.source === "central" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-brand-200 bg-brand-50 text-brand-700"}>{r.source === "central" ? "Cash Central" : "Petty Cash"}</Chip>
                        </td>
                        <td className={cn("whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums", r.type === "Masuk" ? "text-success-700" : "text-rose-600")}>
                          {r.type === "Masuk" ? "+" : "-"}{rp(r.amount)}
                        </td>
                        <td className="px-3 py-2.5"><Chip cls={st.cls}>{st.label}</Chip></td>
                        <td className="px-3 py-2.5"><AllocCell r={r} /></td>
                        <td className="px-3 py-2.5 text-center">
                          <button type="button" aria-label="Lihat detail" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }} className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-brand-600">
                            <HiOutlineEye className="h-4 w-4" />
                          </button>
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
                {total > 25 && (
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
                )}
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

        {picked.length > 0 && (
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-brand-800 bg-brand-900 px-4 py-3 text-white shadow-2xl sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-400 text-sm font-extrabold text-brand-900">{picked.length}</span>
                <div className="min-w-0">
                  <p className="text-sm font-bold">{picked.length} transaksi dipilih · {rp(pickedTotal)}</p>
                  <p className="truncate text-[11px] text-white/70">{pickedAccount ? `${pickedAccount.code} ${pickedAccount.name}` : ""} · Hanya transaksi Disetujui dan belum dialokasikan yang bisa dicentang</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setSelected(new Map())} className="rounded-xl border border-white/30 px-4 py-2 text-xs font-bold text-white transition hover:bg-white/10">Batal pilih</button>
                <button type="button" onClick={() => setConfirming(true)} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-extrabold text-brand-900 shadow-sm transition hover:bg-amber-300">
                  Alokasikan ke Pengajuan Biaya →
                </button>
              </div>
            </div>
          </div>
        )}

        {confirming && (
          <AllocateModal
            picked={picked}
            onClose={() => setConfirming(false)}
            onDone={(r) => {
              setNotice({ text: r.message, link: true });
              setSelected(new Map());
              setConfirming(false);
              load();
            }}
          />
        )}
      </div>
    </FinanceOnly>
  );
}
