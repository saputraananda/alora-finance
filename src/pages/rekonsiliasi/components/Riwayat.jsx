import { useEffect, useMemo, useState } from "react";
import { CheckList, CheckOne, FilterSection } from "../../../components/ui/FilterSections";
import { methodLabel } from "../../../lib/methodLabel";
import { api } from "../../../lib/api";
import PeriodPicker from "../../../components/ui/PeriodPicker";
import { defaultPeriod, periodChanged, periodLabel, periodRange } from "../../../lib/period";
import { FieldSelect, HeaderActions, HeaderSearch, MoreFilters, SearchBox } from "../../../components/ui/PageHeader";

const cn = (...c) => c.filter(Boolean).join(" ");
const LABEL = { IMPORT: "Import file", MATCH: "Matching", UNMATCH: "Unmatching", STATUS: "Perubahan status", APPROVE: "Approval", EDIT: "Perubahan transaksi" };
const TONE = { IMPORT: "bg-sky-50 text-sky-700", MATCH: "bg-brand-50 text-brand-700", UNMATCH: "bg-rose-50 text-rose-700", STATUS: "bg-orange-50 text-orange-700", APPROVE: "bg-indigo-50 text-indigo-700", EDIT: "bg-slate-100 text-slate-600" };
const CAT_TONE = { Tunai: "bg-brand-50 text-brand-700", Transfer: "bg-sky-50 text-sky-700", QRIS: "bg-violet-50 text-violet-700", EDC: "bg-amber-50 text-amber-700" };
const rupiah = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const tgl = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "-");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };

// Riwayat tindakan rekonsiliasi: import, matching, unmatching, penjelasan selisih, perubahan status, approval.
// Kolom: Recon Code (mutasi bank) dan Payment Category (metode bayar dari nota: Tunai / Transfer / QRIS / EDC).
export default function Riwayat() {
  const [action, setAction] = useState("");
  const [outlet, setOutlet] = useState("");
  const basePeriod = useMemo(() => defaultPeriod({ mode: "date", from: daysAgo(30), to: iso(new Date()) }), []);
  const [period, setPeriod] = useState(basePeriod);
  const { from, to } = periodRange(period);
  const [q, setQ] = useState("");
  const [qs, setQs] = useState("");
  const [outlets, setOutlets] = useState([]);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [detailId, setDetailId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setQs(q), 350);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => { api("/finance-ho/journals/meta").then((r) => setOutlets(r.outlets || [])).catch(() => {}); }, []);

  useEffect(() => {
    let alive = true;
    setRows(null);
    const p = new URLSearchParams({ limit: "300", from, to });
    if (action) p.set("action", action);
    if (outlet) p.set("outlet", outlet);
    if (qs) p.set("q", qs);
    api(`/finance-ho/rekon/workspace/history?${p}`)
      .then((r) => alive && (setRows(r.data), setError("")))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [action, outlet, from, to, qs]);

  return (
    <div className="space-y-4">
      <HeaderSearch><SearchBox value={q} onChange={setQ} placeholder="Cari referensi, nama file, atau keterangan" className="!w-full sm:!w-full" /></HeaderSearch>
      <HeaderActions>
        <MoreFilters
          accordion
          count={(outlet ? 1 : 0) + (action ? 1 : 0) + (periodChanged(period, basePeriod) ? 1 : 0)}
          summary={periodLabel(period)}
          onReset={() => { setOutlet(""); setAction(""); setPeriod(basePeriod); }}
        >
          <FilterSection title="Periode" defaultOpen badge={periodChanged(period, basePeriod) ? "Diterapkan" : null}>
            <PeriodPicker value={period} onChange={setPeriod} maxDate={iso(new Date())} label="Jenis periode" />
          </FilterSection>
          <FilterSection title="Cabang" badge={outlet ? 1 : null}>
            <CheckOne value={outlet} onChange={setOutlet} options={outlets.map((o) => [o.id, o.name])} />
          </FilterSection>
          <FilterSection title="Aktivitas" badge={action ? 1 : null}>
            <CheckOne value={action} onChange={setAction} options={Object.entries(LABEL)} />
          </FilterSection>
        </MoreFilters>
      </HeaderActions>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr><th className="px-4 py-2.5">Waktu</th><th className="px-3 py-2.5">Aktivitas</th><th className="px-3 py-2.5">Recon Code</th><th className="px-3 py-2.5">Payment Category</th><th className="px-3 py-2.5">Cabang</th><th className="px-3 py-2.5">Pengguna</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {error ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-xs font-semibold text-rose-600">{error}</td></tr>
              ) : !rows ? (
                Array.from({ length: 5 }).map((_, i) => <tr key={i}>{[0, 1, 2, 3, 4, 5].map((j) => <td key={j} className="px-4 py-3"><div className="h-3 animate-pulse rounded bg-slate-100" /></td>)}</tr>)
              ) : rows.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-xs text-slate-400">Belum ada riwayat pada filter ini. Import file atau pencocokan akan tercatat di sini.</td></tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.id}
                    title={r.ref_type === "BANK_FILE" ? "Klik untuk melihat detail file" : r.detail}
                    onClick={r.ref_type === "BANK_FILE" ? () => setDetailId(r.ref_key) : undefined}
                    className={r.ref_type === "BANK_FILE" ? "cursor-pointer hover:bg-slate-50" : undefined}
                  >
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-500">{r.created_at}</td>
                    <td className="px-3 py-3"><span className={cn("rounded-md px-2 py-0.5 text-[10px] font-bold", TONE[r.action] || "bg-slate-100 text-slate-600")}>{LABEL[r.action] || r.action}</span></td>
                    <td className="max-w-[260px] px-3 py-3">
                      {r.recon_code ? <span className="font-mono text-[11px] font-semibold text-slate-700">{r.recon_code}</span> : <span className="block truncate text-slate-400" title={r.detail}>{r.detail}</span>}
                    </td>
                    <td className="px-3 py-3">
                      {r.payment_category ? r.payment_category.split(", ").map((c) => <span key={c} className={cn("mr-1 rounded-md px-2 py-0.5 text-[10px] font-bold", CAT_TONE[c] || "bg-slate-100 text-slate-600")}>{methodLabel(c)}</span>) : <span className="text-slate-300">-</span>}
                    </td>
                    <td className="px-3 py-3 text-slate-600">{r.outlet_name || <span className="text-slate-300">-</span>}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-slate-500">{r.user_name || (r.user_id ? `User #${r.user_id}` : "-")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {detailId && <ImportDetail id={detailId} onClose={() => setDetailId(null)} />}
    </div>
  );
}

// Detail satu file import: rentang tanggal mutasi, hitungan baris, total, dan daftar mutasi yang masih tersimpan.
function ImportDetail({ id, onClose }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api(`/finance-ho/rekon/bank/import/files/${id}`).then(setD).catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const f = d?.file;
  const Stat = ({ label, value, tone }) => (
    <div className="rounded-xl border border-slate-200 px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cn("mt-0.5 text-sm font-extrabold tabular-nums", tone || "text-slate-800")}>{value}</p>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Detail import file</p>
            <h3 className="truncate text-base font-extrabold text-slate-800">{f?.original_name || "Memuat…"}</h3>
            {f && <p className="mt-0.5 text-xs text-slate-500">{[f.bank_name, f.bank_account_no].filter(Boolean).join(" · ")} · diimpor {f.created_at}{f.user_name ? ` oleh ${f.user_name}` : ""}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Tutup">✕</button>
        </div>
        {err ? (
          <p className="px-5 py-10 text-center text-xs font-semibold text-rose-600">{err}</p>
        ) : !d ? (
          <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <div key={i} className="h-4 animate-pulse rounded bg-slate-100" />)}</div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Tanggal mutasi" value={d.date_from ? `${tgl(d.date_from)} – ${tgl(d.date_to)}` : "-"} />
              <Stat label="Baris di file" value={f.total_rows} />
              <Stat label="Baru masuk" value={f.imported_rows} tone="text-brand-700" />
              <Stat label="Sudah ada (dilewati)" value={f.duplicate_rows} tone="text-slate-500" />
              <Stat label="Tidak valid" value={f.invalid_rows} tone={f.invalid_rows ? "text-rose-600" : undefined} />
              <Stat label="Masih tersimpan" value={`${d.stored_rows} dari ${f.imported_rows}`} />
              <Stat label="Total masuk (kredit)" value={`Rp ${rupiah(d.total_credit)}`} />
              <Stat label="Total keluar (debit)" value={`Rp ${rupiah(d.total_debit)}`} />
            </div>
            {f.imported_rows > d.stored_rows && <p className="mt-3 text-[11px] text-slate-400">{f.imported_rows - d.stored_rows} mutasi dari file ini sudah dihapus setelah diimpor.</p>}
            <p className="mb-2 mt-5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Mutasi dari file ini</p>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr><th className="px-3 py-2">Baris</th><th className="px-3 py-2">Tanggal</th><th className="px-3 py-2">Keterangan</th><th className="px-3 py-2 text-right">Nominal</th><th className="px-3 py-2">Recon Code</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.rows.length === 0 ? (
                    <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Tidak ada mutasi tersisa dari file ini.</td></tr>
                  ) : d.rows.map((r) => (
                    <tr key={r.excel_row}>
                      <td className="px-3 py-2 tabular-nums text-slate-400">{r.excel_row}</td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-600">{tgl(r.trx_date)}</td>
                      <td className="max-w-[260px] truncate px-3 py-2 text-slate-700" title={r.description}>{r.description}</td>
                      <td className={cn("whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums", Number(r.amount) < 0 ? "text-rose-600" : "text-slate-800")}>{rupiah(r.amount)}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500">{r.recon_code || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
