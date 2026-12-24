import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineClock,
  HiOutlineDocumentText,
  HiOutlineBanknotes,
  HiOutlineShoppingBag,
  HiOutlineWallet,
  HiOutlineXMark,
} from "react-icons/hi2";
import { api } from "../../lib/api";
import NotaModal from "../../components/NotaModal";
import { filterQuery } from "./FocFilter";

// Frontliner Kasir › Piutang: nota POS yang masih ada sisa tagihan (DP dan belum bayar), BACA SAJA.
// Card Total Piutang / Belum Bayar / Sisa DP / Sudah Diambil → daftar nota seperti Transaksi Pendapatan, disaring sesuai card.
// Card Aging → umur piutang per pelanggan; klik baris menampilkan semua nota yang tertunggak.
// Umur = hari sejak tanggal nota (belum ada kebijakan jatuh tempo; sama dengan Aging piutang di Laporan).

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";
const thPad = th.replace("px-3", "px-4"); // modal rincian piutang: sejajar dengan sel (px-4)
const dmy = (d) => (d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : "-");
// Nominal ringkas agar tujuh kolom umur muat tanpa menggeser layar ke samping
const short = (n) => {
  const v = Number(n) || 0;
  if (v <= 0) return "·";
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(".", ",")} jt`;
  if (v >= 1e3) return `${Math.round(v / 1e3)} rb`;
  return String(Math.round(v));
};
const BUCKETS = ["0–3", "4–7", "8–14", "15–30", "31–60", "61–90", "> 90"];
// Makin tua makin merah
const BUCKET_TONE = ["", "", "bg-amber-50/70 text-amber-800", "bg-amber-100/70 text-amber-900", "bg-orange-100/70 text-orange-900", "bg-rose-100/70 text-rose-800", "bg-rose-200/70 text-rose-900"];
const ageTone = (a) => (a > 60 ? "bg-rose-100 text-rose-700 border-rose-200" : a > 30 ? "bg-orange-100 text-orange-800 border-orange-200" : a > 7 ? "bg-amber-50 text-amber-800 border-amber-200" : "bg-slate-100 text-slate-600 border-slate-200");
// Warna persentase pengerjaan (sama dengan tab Transaksi Pendapatan)
const workTone = (p) => (p >= 100 ? "bg-brand-50 text-brand-700 border-brand-200" : p >= 90 ? "bg-sky-50 text-sky-700 border-sky-200" : p > 10 ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-slate-100 text-slate-600 border-slate-200");
const PAY_TONE = { DP: "border-sky-200 bg-sky-50 text-sky-700", Outstanding: "border-rose-200 bg-rose-50 text-rose-700" };
const PAY_LABEL = { Outstanding: "Belum Bayar" };

function Pager({ p, onPage, limit, onLimit }) {
  if (!p) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs text-slate-500">
      <div className="flex flex-wrap items-center gap-4">
        <span>{rp(p.total)} data</span>
        {onLimit && p.total > 25 && (
          <label className="flex items-center gap-1.5">
            <span className="text-slate-400">Tampilkan:</span>
            <select value={limit} onChange={(e) => onLimit(Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30">
              {[10, 25, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <button type="button" disabled={p.page <= 1} onClick={() => onPage(p.page - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronLeft className="h-4 w-4" /></button>
        <span className="px-1 font-bold text-slate-700">{p.page} / {p.totalPages}</span>
        <button type="button" disabled={p.page >= p.totalPages} onClick={() => onPage(p.page + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

// Semua nota tertunggak milik satu pelanggan, yang tertua di atas
function DetailModal({ c, onClose, onNota }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-5">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">{c.customer}</h3>
            <p className="text-[11px] text-slate-500">{c.phone ? `${c.phone} · ` : ""}{c.count} nota tertunggak · total <strong className="text-slate-800">Rp {rp(c.amount)}</strong> · tertua {c.oldest} hari</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="overflow-y-auto overflow-x-hidden px-3 pb-3 pt-2">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-100 bg-slate-50"><tr><th className={thPad}>Tanggal</th><th className={thPad}>No. nota</th><th className={thPad}>Cabang</th><th className={cn(thPad, "text-right")}>Tagihan</th><th className={cn(thPad, "text-right")}>Dibayar</th><th className={cn(thPad, "text-right")}>Sisa</th><th className={cn(thPad, "text-center")}>Umur</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {c.notes.map((n) => (
                <tr key={n.id} onClick={() => onNota(n.id)} className="cursor-pointer hover:bg-brand-50/40">
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-500">{dmy(n.order_date)}</td>
                  <td className="px-4 py-3 font-mono font-bold text-brand-700">{n.order_no}</td>
                  <td className="px-4 py-3 text-slate-600">{n.outlet_name}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{rp(n.grand_total)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-500">{rp(n.paid_amount)}</td>
                  <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">{rp(n.sisa)}</td>
                  <td className="px-4 py-3 text-center"><span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", ageTone(n.age))}>{n.age} hari</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function Piutang({ filter, q, tick, onToggleOutlet, mode, onMode }) {
  const [page, setPage] = useState(1);
  const [apage, setApage] = useState(1);
  const [limit, setLimit] = useState(10); // jumlah data per halaman (daftar nota dan tabel aging)
  const [list, setList] = useState(null);
  const [aging, setAging] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nota, setNota] = useState(null);
  const [detail, setDetail] = useState(null);
  const seq = useRef(0);
  // Nota belum lunas belum punya tanggal bayar: periode selalu menurut tanggal nota
  const fq = { ...filter, basis: "order" };

  useEffect(() => { setPage(1); setApage(1); }, [q, filter, mode, limit]);

  // Aging selalu dimuat: angka card Aging dan tabel umur berasal dari sini
  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const [a, l] = await Promise.all([
        api(`/finance-ho/pos/piutang/aging?${filterQuery(fq, { search: q })}`),
        mode === "aging" ? Promise.resolve(null) : api(`/finance-ho/pos/transactions?${filterQuery(fq, { search: q, page, limit, outstanding: 1, ...(mode === "outstanding" ? { paystatus: "Outstanding" } : mode === "dp" ? { paystatus: "DP" } : mode === "taken" ? { pickup: "taken" } : {}) })}`),
      ]);
      if (my === seq.current) { setAging(a); if (l) setList(l); setError(""); }
    } catch (e) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [filter, q, page, mode, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load, tick]);

  const s = aging?.summary;
  const rows = list?.rows || [];
  const custs = aging?.customers || [];
  const outlets = aging?.by_outlet || [];
  const PER = limit;
  const apager = { page: apage, total: custs.length, totalPages: Math.max(1, Math.ceil(custs.length / PER)) };
  const arows = custs.slice((apage - 1) * PER, apage * PER);

  const k = aging?.kinds;
  const nm = (x) => (x ? `${rp(x.count)} nota` : "-");
  const CARDS = [
    ["all", "Total Piutang", s ? `Rp ${rp(s.piutang)}` : "-", s ? `${rp(s.count)} nota` : "-", HiOutlineBanknotes, "bg-rose-50 text-rose-500", "border-rose-400"],
    ["outstanding", "Belum Bayar", k ? `Rp ${rp(k.outstanding.sisa)}` : "-", nm(k?.outstanding), HiOutlineDocumentText, "bg-amber-50 text-amber-500", "border-amber-400"],
    ["dp", "Sisa DP", k ? `Rp ${rp(k.dp.sisa)}` : "-", nm(k?.dp), HiOutlineWallet, "bg-sky-50 text-sky-500", "border-sky-400"],
    ["taken", "Sudah Diambil", k ? `Rp ${rp(k.taken.sisa)}` : "-", k ? `${rp(k.taken.count)} nota belum lunas` : "-", HiOutlineShoppingBag, "bg-violet-50 text-violet-500", "border-violet-400"],
    ["aging", "Aging", s ? `${s.oldest} hari` : "-", s ? `Tertua · Rp ${rp(s.over30)} lewat 30 hari` : "Umur piutang", HiOutlineClock, "bg-orange-50 text-orange-500", "border-orange-400"],
  ];

  return (
    <div className="space-y-3">
      {nota && <NotaModal transactionId={nota} onClose={() => setNota(null)} />}
      {detail && <DetailModal c={detail} onClose={() => setDetail(null)} onNota={setNota} />}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {CARDS.map(([id, label, value, note, Icon, tint, ring]) => (
          <button key={id} type="button" onClick={() => onMode(id)} aria-pressed={mode === id}
            className={cn("flex items-center gap-3 rounded-2xl border bg-white px-4 py-3.5 text-left transition hover:shadow-sm", mode === id ? ring : "border-slate-200")}>
            <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", tint)}><Icon className="h-5 w-5" /></span>
            <span className="min-w-0">
              <span className="block truncate text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
              <span className="block text-xl font-extrabold text-slate-800">{value}</span>
              <span className="block truncate text-[11px] text-slate-400">{note}</span>
            </span>
          </button>
        ))}
      </div>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      {mode === "all" && outlets.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="px-4 pt-3.5">
            <h3 className="text-sm font-extrabold text-slate-900">Piutang per Outlet</h3>
            <p className="text-[11px] text-slate-400">Klik baris untuk memilih / melepas outlet</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-100"><th className={th}>Outlet</th><th className={cn(th, "text-right")}>Nota</th><th className={cn(th, "text-right")}>Sisa Piutang</th><th className={cn(th, "text-right")}>&gt; 30 Hari</th><th className={cn(th, "text-right")}>Sudah Diambil</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {outlets.map((o) => {
                  const on = filter.outlets.includes(o.outlet_id);
                  return (
                    <tr key={o.outlet_id} onClick={() => onToggleOutlet?.(o.outlet_id)} aria-selected={on} className={cn("cursor-pointer transition", on ? "bg-brand-50/60" : "hover:bg-slate-50")}>
                      <td className={cn("px-3 py-2.5 font-bold", on ? "text-brand-800" : "text-slate-800")}>{o.outlet_name}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">{rp(o.count)}</td>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums text-rose-600">Rp {rp(o.sisa)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">Rp {rp(o.over30)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">Rp {rp(o.taken)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-extrabold text-slate-900">
                  <td className="px-3 py-2.5">Total</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{rp(outlets.reduce((a, o) => a + o.count, 0))}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-rose-600">Rp {rp(outlets.reduce((a, o) => a + o.sisa, 0))}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">Rp {rp(outlets.reduce((a, o) => a + o.over30, 0))}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">Rp {rp(outlets.reduce((a, o) => a + o.taken, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {mode !== "aging" ? (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr><th className={th}>Tanggal</th><th className={th}>No. nota</th><th className={th}>Customer</th><th className={th}>Cabang</th><th className={cn(th, "text-center")}>Pengerjaan</th><th className={cn(th, "text-right")}>Tagihan</th><th className={cn(th, "text-right")}>Dibayar</th><th className={cn(th, "text-right")}>Sisa</th><th className={cn(th, "text-center")}>Umur</th><th className={cn(th, "text-center")}>Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 ? (
                  <tr><td colSpan={10} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada piutang pada filter ini."}</td></tr>
                ) : rows.map((r) => (
                  <tr key={r.id} onClick={() => setNota(r.id)} className="cursor-pointer hover:bg-brand-50/40">
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmy(r.order_date)}</td>
                    <td className="px-3 py-2.5 font-mono font-bold text-brand-700">{r.order_no}</td>
                    <td className="px-3 py-2.5"><p className="font-bold text-slate-800">{r.customer_name}</p>{r.customer_phone && <p className="font-mono text-[10px] text-slate-400">{r.customer_phone}</p>}</td>
                    <td className="px-3 py-2.5 text-slate-600">{r.outlet_name}</td>
                    <td className="px-3 py-2.5 text-center"><span className={cn("rounded-full border px-2.5 py-0.5 text-[10px] font-bold", workTone(r.work_status))}>{Math.round(r.work_status)}%</span></td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{rp(r.grand_total)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">{rp(r.paid_amount)}</td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-900">{rp(Math.max(0, r.grand_total - r.paid_amount))}</td>
                    <td className="px-3 py-2.5 text-center"><span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", ageTone(r.age))}>{r.age} hari</span></td>
                    <td className="px-3 py-2.5 text-center"><span className={cn("whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", PAY_TONE[r.payment_status] || "border-slate-200 bg-slate-100 text-slate-600")}>{PAY_LABEL[r.payment_status] || r.payment_status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager p={list?.pagination} onPage={setPage} limit={limit} onLimit={setLimit} />
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <p className="border-b border-slate-100 px-4 py-2.5 text-[11px] text-slate-400">Umur dalam hari sejak tanggal nota. Nominal dalam rupiah (rb = ribu, jt = juta). Klik baris untuk melihat semua nota yang tertunggak.</p>
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left text-xs">
              <colgroup><col style={{ width: "22%" }} />{BUCKETS.map((b) => <col key={b} style={{ width: "8%" }} />)}<col style={{ width: "12%" }} /><col style={{ width: "10%" }} /></colgroup>
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr>
                  <th className={th}>Pelanggan</th>
                  {BUCKETS.map((b) => <th key={b} className={cn(th, "px-1.5 text-right")}>{b} hr</th>)}
                  <th className={cn(th, "text-right")}>Total</th>
                  <th className={cn(th, "text-center")}>Tertua</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {arows.length === 0 ? (
                  <tr><td colSpan={10} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada piutang pada filter ini."}</td></tr>
                ) : arows.map((c) => (
                  <tr key={c.key} onClick={() => setDetail(c)} className="cursor-pointer hover:bg-brand-50/40">
                    <td className="px-3 py-2.5"><p className="truncate font-bold text-slate-800" title={c.customer}>{c.customer}</p><p className="text-[10px] text-slate-400">{c.count} nota</p></td>
                    {c.buckets.map((v, i) => <td key={i} title={v > 0 ? `Rp ${rp(v)}` : undefined} className={cn("px-1.5 py-2.5 text-right tabular-nums", v > 0 ? BUCKET_TONE[i] : "text-slate-300")}>{short(v)}</td>)}
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-900" title={`Rp ${rp(c.amount)}`}>{short(c.amount)}</td>
                    <td className="px-2 py-2.5 text-center"><span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", ageTone(c.oldest))}>{c.oldest} hr</span></td>
                  </tr>
                ))}
              </tbody>
              {arows.length > 0 && (
                <tfoot className="border-t border-slate-200 bg-slate-50/80">
                  <tr>
                    <td className="px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">Seluruh pelanggan</td>
                    {(aging?.buckets || []).map((v, i) => <td key={i} title={`Rp ${rp(v)}`} className="px-1.5 py-2.5 text-right font-bold tabular-nums text-slate-700">{short(v)}</td>)}
                    <td className="px-3 py-2.5 text-right font-extrabold tabular-nums text-slate-900" title={`Rp ${rp(s?.piutang)}`}>{short(s?.piutang)}</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <Pager p={apager} onPage={setApage} limit={limit} onLimit={setLimit} />
        </div>
      )}
    </div>
  );
}
