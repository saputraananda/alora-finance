import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";
import { cn, rp } from "../../purchasing/utils/format";

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const day = (s) => {
  const d = String(s || "").slice(0, 10);
  return d ? `${Number(d.slice(8, 10))} ${BULAN[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : "-";
};
// "15–16 Des 2026", "30 Nov – 2 Des 2026", "16 Des 2026"
function rangeLabel(dates) {
  const s = [...dates].sort();
  const a = s[0];
  const b = s[s.length - 1];
  if (!a) return "";
  if (a === b) return day(a);
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8, 10))}–${day(b)}`;
  if (a.slice(0, 4) === b.slice(0, 4)) return `${Number(a.slice(8, 10))} ${BULAN[Number(a.slice(5, 7)) - 1]} – ${day(b)}`;
  return `${day(a)} – ${day(b)}`;
}
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const label = "text-[10px] font-bold uppercase tracking-wider text-slate-400";
const inputCls = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30";

const STATUS_PR = { 1: "Diajukan", 2: "Proses approval", 3: "Proses approval", 4: "Menunggu Finance", 5: "Menunggu bayar" };

// Modal "Alokasikan ke Pengajuan Biaya" (aiAgent/petty3.png).
//   Buat baru  : langsung jadi pengajuan di menu Pembelian (SuperApp).
//   Gabungkan  : ditautkan ke pengajuan yang sudah ada dan belum dibayar (mis. rekap yang diajukan tim lain), dibayar sekali.
export default function AllocateModal({ picked, onClose, onDone }) {
  const account = picked[0]?.account;
  const total = picked.reduce((s, r) => s + r.amount, 0);
  const [mode, setMode] = useState("new");
  const [prs, setPrs] = useState([]);
  const [prId, setPrId] = useState("");
  const [q, setQ] = useState("");
  const [loadingPr, setLoadingPr] = useState(false);
  const [title, setTitle] = useState(() => `Penggantian Cash Central ${rangeLabel(picked.map((r) => String(r.tx_at).slice(0, 10)))}`);
  const [reqDate, setReqDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (mode !== "merge") return undefined;
    const tm = setTimeout(() => {
      setLoadingPr(true);
      api(`/finance-ho/petty-cash/pr-options?account_id=${account?.id || ""}&search=${encodeURIComponent(q.trim())}`)
        .then((r) => setPrs(r.data || []))
        .catch((e) => setError(e.message))
        .finally(() => setLoadingPr(false));
    }, 300);
    return () => clearTimeout(tm);
  }, [mode, q, account?.id]);

  const target = useMemo(() => prs.find((p) => String(p.pr_id) === prId), [prs, prId]);
  const inPrN = mode === "merge" && target?.allocated ? target.allocated.n : 0;
  const inPrTotal = mode === "merge" && target?.allocated ? target.allocated.total : 0;
  const diff = mode === "merge" && target ? Math.round(target.amount - (total + inPrTotal)) : 0;

  const submit = async () => {
    setError("");
    if (mode === "new" && !title.trim()) return setError("Judul pengajuan wajib diisi.");
    if (mode === "merge" && !target) return setError("Pilih pengajuan yang akan digabung.");
    setBusy(true);
    try {
      const body = mode === "merge" ? { ids: picked.map((r) => r.id), mode, pr_id: Number(prId) } : { ids: picked.map((r) => r.id), mode, title: title.trim(), req_date: reqDate };
      const r = await api("/finance-ho/petty-cash/allocate", { method: "POST", body: JSON.stringify(body) });
      onDone(r);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const Choice = ({ value, title: t, hint, disabled }) => (
    <button
      type="button" disabled={disabled} onClick={() => setMode(value)} aria-pressed={mode === value}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50",
        mode === value ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20" : "border-slate-200 hover:border-brand-300"
      )}
    >
      <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2", mode === value ? "border-brand-600" : "border-slate-300")}>
        {mode === value && <span className="h-2 w-2 rounded-full bg-brand-600" />}
      </span>
      <span>
        <span className="block text-xs font-bold text-slate-800">{t}</span>
        <span className="block text-[10px] text-slate-500">{hint}</span>
      </span>
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Alokasikan ke Pengajuan Biaya">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-brand-800 to-brand-600 px-5 py-4 text-white">
          <div>
            <h2 className="text-base font-extrabold">Alokasikan ke Pengajuan Biaya</h2>
            <p className="text-[11px] text-white/80">{picked.length} transaksi Cash Central akan diteruskan ke menu Pembelian</p>
          </div>
          <button type="button" aria-label="Tutup" onClick={onClose} className="rounded-lg p-1 text-white/80 hover:bg-white/10 hover:text-white">
            <HiOutlineXMark className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <section className="space-y-1.5">
            <p className={label}>Transaksi dipilih</p>
            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <tr><th className="px-3 py-2">Tanggal</th><th className="px-3 py-2">Outlet</th><th className="px-3 py-2">Akun</th><th className="px-3 py-2 text-right">Nominal</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {picked.map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{day(r.tx_at)}</td>
                      <td className="px-3 py-2 text-slate-700">{r.outlet_name}</td>
                      <td className="px-3 py-2"><span className="font-semibold text-brand-700">{r.account?.code}</span> <span className="text-slate-700">{r.account?.name}</span></td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-slate-800">{rp(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-1.5">
            <p className={label}>Tujuan</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Choice value="new" title="Buat Pengajuan Biaya baru" hint="Langsung masuk menu Pembelian · nomor otomatis" />
              <Choice value="merge" title="Gabungkan ke pengajuan yang ada" hint="Pengajuan yang sudah diajukan dan belum dibayar" />
            </div>
          </section>

          {mode === "new" ? (
            <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
              <label className="space-y-1">
                <span className={label}>Judul pengajuan</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} className={inputCls} />
              </label>
              <label className="space-y-1">
                <span className={label}>Tanggal pengajuan</span>
                <input type="date" value={reqDate} onChange={(e) => setReqDate(e.target.value)} className={inputCls} />
              </label>
            </div>
          ) : (
            <div className="space-y-1.5">
              <span className={label}>Pengajuan yang ada</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nomor, nama pengajuan, atau pengaju (mis. rekap gas)" className={inputCls} />
              <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                {loadingPr && !prs.length ? (
                  <p className="px-3 py-3 text-[11px] text-slate-400">Memuat...</p>
                ) : !prs.length ? (
                  <p className="px-3 py-3 text-[11px] text-slate-400">Tidak ada pengajuan yang belum dibayar.</p>
                ) : (
                  prs.map((p) => (
                    <button
                      key={p.pr_id} type="button" disabled={p.other_account} onClick={() => setPrId(String(p.pr_id))}
                      title={p.other_account ? "Sudah berisi transaksi Kas Kecil dengan akun lain" : undefined}
                      className={cn("flex w-full items-start gap-2.5 px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-40", String(p.pr_id) === prId ? "bg-brand-50" : "hover:bg-slate-50")}
                    >
                      <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2", String(p.pr_id) === prId ? "border-brand-600" : "border-slate-300")}>
                        {String(p.pr_id) === prId && <span className="h-2 w-2 rounded-full bg-brand-600" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-800">{p.pr_code} · {p.title}</span>
                        <span className="block text-[10px] text-slate-500">
                          {p.requester || "-"} · {day(p.tanggal)} · {STATUS_PR[p.status] || `Status ${p.status}`}
                          {p.allocated ? ` · sudah berisi ${p.allocated.n} transaksi Kas Kecil` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-slate-800">{rp(p.amount)}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          <section className="space-y-1.5">
            <p className={label}>Ringkasan per akun (jadi baris di Pengajuan Biaya)</p>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs">
              {inPrN > 0 && (
                <div className="grid grid-cols-[1fr_8rem_8rem] gap-2 px-3 py-2 text-slate-500">
                  <span>Sudah ditautkan ke {target.pr_code}</span><span>{inPrN} transaksi</span><span className="text-right tabular-nums">{rp(inPrTotal)}</span>
                </div>
              )}
              <div className="grid grid-cols-[1fr_8rem_8rem] gap-2 px-3 py-2">
                <span><span className="font-semibold text-brand-700">{account?.code}</span> {account?.name}</span>
                <span className="text-slate-600">{picked.length} transaksi</span>
                <span className="text-right font-semibold tabular-nums text-slate-800">{rp(total)}</span>
              </div>
              <div className="grid grid-cols-[1fr_8rem_8rem] gap-2 bg-slate-50 px-3 py-2 font-bold text-slate-800">
                <span>Total pengajuan</span><span>{picked.length + inPrN} transaksi</span><span className="text-right tabular-nums">{rp(total + inPrTotal)}</span>
              </div>
            </div>
          </section>

          {mode === "merge" && target && diff !== 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
              <b>Nominal tidak sama.</b> Pengajuan {target.pr_code} senilai {rp(target.amount)}, sedangkan total transaksi Kas Kecil {rp(total + inPrTotal)} (selisih {rp(Math.abs(diff))}).
              Tetap bisa digabung; periksa lagi sebelum dibayar.
            </p>
          )}
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-5 py-3">
          <p className="max-w-sm text-[10px] text-slate-500">Setelah dialokasikan, transaksi terkunci dan diberi nomor pengajuan. Lepas alokasi dari detail pengajuan di menu Pembelian jika perlu.</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60">Batal</button>
            <button type="button" disabled={busy} onClick={submit} className="rounded-xl bg-brand-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-800 disabled:opacity-60">{busy ? "Memproses..." : "Alokasikan"}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
