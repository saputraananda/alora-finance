import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { createPortal } from "react-dom";
import { HiOutlineDocumentChartBar, HiOutlinePrinter, HiOutlineTableCells, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import { currentCutoffKey, cutoffMonthLabel } from "../../lib/cutoff";
import PeriodFilter, { periodText } from "../../components/ui/PeriodFilter";
import PageHeader, { FieldSelect, PrimaryButton, RefreshButton } from "../../components/ui/PageHeader";
import PrintReport, { PRINT_TITLE } from "./PrintReport";
import { exportReportExcel } from "./exportExcel";
import { BUSINESS_NAME, getBusiness, hasOutlets, isReportHidden, isReportReady } from "../../lib/business";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const rpMinus = (n) => (Number(n) < 0 ? `(${rp(Math.abs(n))})` : rp(n));
const pct = (n) => (n == null ? "-" : `${String(n).replace(".", ",")}%`);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");

const REPORTS = [
  { id: "profit-loss", label: "Laba rugi", sub: "Per cabang dan total" },
  { id: "balance-sheet", label: "Neraca", sub: "Posisi keuangan akhir periode" },
  { id: "trial-balance", label: "Neraca saldo", sub: "Saldo awal, mutasi, saldo akhir" },
  { id: "aging", label: "Aging piutang", sub: "Nota belum lunas" },
  { id: "cash-diff", label: "Rekap selisih kas", sub: "Dari rekonsiliasi harian" },
  { id: "mdr", label: "Rekap MDR", sub: "Dari selisih QRIS/EDC yang dijelaskan" },
  { id: "cash-flow", label: "Arus kas", sub: "Uang masuk & keluar kas/bank" },
  { id: "ap-aging", label: "Aging hutang", sub: "Sisa hutang kredit ke vendor" },
];

const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

// ═════════════════════════ LABA RUGI ═════════════════════════════════════
function ProfitLoss({ d, compare, glLink }) {
  const cols = d.columns;
  const showCols = cols.length > 1;
  const section = (type, title) => {
    const list = d.accounts.filter((a) => a.type === type);
    const tot = type === "PENDAPATAN" ? d.totals.revenue : d.totals.expense;
    return (
      <>
        <tr className="bg-slate-50"><td colSpan={cols.length + 3} className="px-3 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">{title}</td></tr>
        {list.length === 0 && <tr><td colSpan={cols.length + 3} className="px-3 py-3 text-xs text-slate-400">Tidak ada transaksi.</td></tr>}
        {list.map((a) => (
          <tr key={a.id} className="hover:bg-slate-50/60">
            <td className="px-3 py-2">
              <Link state={{ newTab: true }} to={glLink(a.id)} className="hover:text-brand-700 hover:underline" title="Telusuri di Buku Besar">
                <span className="mr-1.5 font-mono text-slate-400">{a.code}</span><span className="font-semibold text-slate-800">{a.name}</span>
              </Link>
            </td>
            {showCols && cols.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums text-slate-600">{a.byOutlet[c.key] ? rpMinus(a.byOutlet[c.key]) : "-"}</td>)}
            <td className="px-3 py-2 text-right font-semibold tabular-nums">{rpMinus(a.total)}</td>
            {compare && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{a.prev_total ? rpMinus(a.prev_total) : "-"}</td>}
          </tr>
        ))}
        <tr className="border-t border-slate-200 font-bold">
          <td className="px-3 py-2">Total {title.toLowerCase()}</td>
          {showCols && cols.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums">{rpMinus(tot[c.key])}</td>)}
          <td className="px-3 py-2 text-right tabular-nums">{rpMinus(tot.total)}</td>
          {compare && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{rpMinus(tot.prev)}</td>}
        </tr>
      </>
    );
  };
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-slate-100 bg-slate-50">
          <tr>
            <th className={th}>Rp</th>
            {showCols && cols.map((c) => <th key={c.key} className={cn(th, "text-right")}>{c.name}</th>)}
            <th className={cn(th, "text-right")}>Total</th>
            {compare && <th className={cn(th, "text-right")}>Periode lalu</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {section("PENDAPATAN", "Pendapatan")}
          {section("BEBAN", "Beban")}
          <tr className="border-t-2 border-slate-300 bg-brand-50/50 font-extrabold">
            <td className="px-3 py-3">Laba (rugi) bersih</td>
            {showCols && cols.map((c) => <td key={c.key} className={cn("px-3 py-3 text-right tabular-nums", d.totals.profit[c.key] < 0 && "text-rose-600")}>{rpMinus(d.totals.profit[c.key])}</td>)}
            <td className={cn("px-3 py-3 text-right tabular-nums", d.totals.profit.total < 0 && "text-rose-600")}>{rpMinus(d.totals.profit.total)}</td>
            {compare && <td className="px-3 py-3 text-right tabular-nums text-slate-500">{rpMinus(d.totals.profit.prev)}</td>}
          </tr>
          <tr className="text-slate-500">
            <td className="px-3 py-2">Margin</td>
            {showCols && cols.map((c) => <td key={c.key} className="px-3 py-2 text-right tabular-nums">{pct(d.totals.margin[c.key])}</td>)}
            <td className="px-3 py-2 text-right tabular-nums">{pct(d.totals.margin.total)}</td>
            {compare && <td className="px-3 py-2 text-right tabular-nums">{pct(d.totals.margin.prev)}</td>}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// ═════════════════════════ NERACA ════════════════════════════════════════
function BalanceSheet({ d }) {
  const block = (title, list, total, extra) => (
    <div>
      <p className="bg-slate-50 px-3 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">{title}</p>
      <table className="w-full text-xs">
        <tbody className="divide-y divide-slate-100">
          {list.map((r) => (
            <tr key={r.id}><td className="px-3 py-2"><span className="mr-1.5 font-mono text-slate-400">{r.code}</span><span className="font-semibold text-slate-800">{r.name}</span></td><td className="px-3 py-2 text-right tabular-nums">{rpMinus(r.amount)}</td></tr>
          ))}
          {extra}
          {list.length === 0 && !extra && <tr><td className="px-3 py-2 text-slate-400" colSpan={2}>Tidak ada saldo.</td></tr>}
          <tr className="border-t border-slate-200 font-bold"><td className="px-3 py-2">Total {title.toLowerCase()}</td><td className="px-3 py-2 text-right tabular-nums">{rpMinus(total)}</td></tr>
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">{block("Aset", d.aset, d.totals.aset)}</div>
        <div className="space-y-0 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {block("Kewajiban", d.kewajiban, d.totals.kewajiban)}
          {block(
            "Ekuitas",
            d.ekuitas,
            toNum(d.totals.ekuitas + d.current_profit),
            <tr><td className="px-3 py-2 text-slate-600">Laba (rugi) berjalan</td><td className="px-3 py-2 text-right tabular-nums">{rpMinus(d.current_profit)}</td></tr>
          )}
          <div className="flex justify-between border-t-2 border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-extrabold"><span>Total kewajiban + ekuitas</span><span className="tabular-nums">{rpMinus(d.totals.pasiva)}</span></div>
        </div>
      </div>
      <p className={cn("rounded-xl border p-3 text-xs font-semibold", d.balanced ? "border-success-200 bg-success-50 text-success-800" : "border-amber-200 bg-amber-50 text-amber-800")}>
        {d.balanced ? "Neraca seimbang: total aset sama dengan kewajiban + ekuitas." : `Neraca tidak seimbang (selisih Rp ${rp(Math.abs(d.totals.aset - d.totals.pasiva))}).`} {d.note}
      </p>
    </div>
  );
}
const toNum = (n) => Math.round(Number(n) * 100) / 100;

// ═════════════════════════ NERACA SALDO ══════════════════════════════════
function TrialBalance({ d }) {
  const t = d.totals;
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-slate-100 bg-slate-50">
          <tr>
            <th className={th} rowSpan={2}>Akun</th>
            <th className={cn(th, "text-center")} colSpan={2}>Saldo awal</th>
            <th className={cn(th, "text-center")} colSpan={2}>Mutasi</th>
            <th className={cn(th, "text-center")} colSpan={2}>Saldo akhir</th>
          </tr>
          <tr>{["Debit", "Kredit", "Debit", "Kredit", "Debit", "Kredit"].map((h, i) => <th key={i} className={cn(th, "text-right")}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {d.accounts.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">Belum ada jurnal sampai akhir periode.</td></tr>}
          {d.accounts.map((a) => (
            <tr key={a.id} className="hover:bg-slate-50/60">
              <td className="px-3 py-2"><span className="mr-1.5 font-mono text-slate-400">{a.code}</span><span className="font-semibold text-slate-800">{a.name}</span></td>
              {[a.opening.d, a.opening.k, a.debit, a.credit, a.closing.d, a.closing.k].map((v, i) => <td key={i} className="px-3 py-2 text-right tabular-nums text-slate-600">{v ? rp(v) : "-"}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-extrabold">
          <tr>
            <td className="px-3 py-2.5">Total</td>
            {[t.opening_d, t.opening_k, t.debit, t.credit, t.closing_d, t.closing_k].map((v, i) => <td key={i} className="px-3 py-2.5 text-right tabular-nums">{rp(v)}</td>)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ═════════════════════════ AGING PIUTANG ═════════════════════════════════
// Kartu bisa diklik: kartu umur → tabel hanya pelanggan yang punya piutang di umur itu (urut terbesar); Total → semua.
function Aging({ d }) {
  const [sel, setSel] = useState("");
  const card = (on) => cn("rounded-2xl border bg-white p-4 text-left transition hover:border-brand-300", on ? "border-brand-500 ring-2 ring-brand-500/15" : "border-slate-200");
  const selIdx = d.buckets.findIndex((b) => b.key === sel);
  const rows = sel ? d.top_by_bucket?.[sel] || [] : d.top_customers;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <button type="button" onClick={() => setSel("")} className={card(!sel)}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total piutang</p><p className="mt-1 text-lg font-extrabold">Rp {rp(d.total)}</p><p className="text-[11px] text-slate-400">{rp(d.count)} nota</p></button>
        {d.buckets.map((b) => (
          <button type="button" key={b.key} onClick={() => setSel(sel === b.key ? "" : b.key)} className={card(sel === b.key)}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{b.label}</p><p className="mt-1 text-lg font-extrabold">{rp(b.amount)}</p><p className="text-[11px] text-slate-400">{rp(b.count)} nota</p></button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={th}>Pelanggan</th>{d.buckets.map((b) => <th key={b.key} className={cn(th, "text-right", sel === b.key && "text-brand-700")}>{b.label}</th>)}<th className={cn(th, "text-right")}>Total</th><th className={cn(th, "text-right")}>Tertua</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">Tidak ada piutang di kelompok umur ini.</td></tr>}
            {rows.map((c, i) => (
              <tr key={i} className="hover:bg-slate-50/60">
                <td className="px-3 py-2 font-semibold text-slate-800">{c.customer} <span className="font-normal text-slate-400">· {c.count} nota</span></td>
                {c.buckets.map((v, k) => <td key={k} className={cn("px-3 py-2 text-right tabular-nums", k === selIdx ? "bg-brand-50/50 font-semibold text-slate-800" : "text-slate-600")}>{v ? rp(v) : "-"}</td>)}
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{rp(c.amount)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-500">{rp(c.oldest)} hari</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-500">{sel ? `Menampilkan 50 pelanggan dengan piutang umur ${d.buckets[selIdx]?.label} terbesar. Klik kartu lagi untuk kembali ke semua.` : "Menampilkan 50 pelanggan dengan sisa terbesar."} Umur dihitung sejak nota dibuat (belum ada kebijakan jatuh tempo). Dibaca dari POS per {dmy(d.as_of)}.</p>
      </div>
    </div>
  );
}

// ═════════════════════════ AGING HUTANG ══════════════════════════════════
// Sama seperti Aging piutang: kartu bisa diklik untuk menyaring tabel vendor per kelompok umur.
// Rincian hutang satu vendor: semua pengajuan kredit yang belum lunas, yang paling lewat jatuh tempo di atas.
function VendorHutangModal({ v, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const thp = th.replace("px-3", "px-4");
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-5">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">{v.vendor}</h3>
            <p className="text-[11px] text-slate-500">{v.count} pengajuan belum lunas · total <strong className="text-slate-800">Rp {rp(v.amount)}</strong>{v.max_overdue ? <> · terlama lewat {rp(v.max_overdue)} hari</> : null}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="overflow-auto px-3 pb-3 pt-2">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-100 bg-slate-50"><tr><th className={thp}>Pengajuan</th><th className={thp}>Item</th><th className={thp}>Jatuh tempo</th><th className={cn(thp, "text-right")}>Tagihan</th><th className={cn(thp, "text-right")}>Dibayar</th><th className={cn(thp, "text-right")}>Sisa</th><th className={cn(thp, "text-center")}>Umur</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {v.items.map((it, i) => (
                <tr key={`${it.pr_code}-${i}`}>
                  <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-brand-700">{it.pr_code}</td>
                  <td className="px-4 py-3 text-slate-700">{it.item || "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-500">{it.due_date ? dmy(it.due_date) : "-"}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{rp(it.total)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-500">{rp(it.paid)}</td>
                  <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">{rp(it.sisa)}</td>
                  <td className="px-4 py-3 text-center">
                    {it.overdue == null ? <span className="text-slate-400">Tanpa jatuh tempo</span>
                      : it.overdue > 0 ? <span className="whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">Lewat {rp(it.overdue)} hari</span>
                      : <span className="whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-600">Belum jatuh tempo</span>}
                  </td>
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

function ApAging({ d }) {
  const [sel, setSel] = useState("");
  const [vendorOpen, setVendorOpen] = useState(null);
  const card = (on) => cn("rounded-2xl border bg-white p-4 text-left transition hover:border-brand-300", on ? "border-brand-500 ring-2 ring-brand-500/15" : "border-slate-200");
  const selIdx = d.buckets.findIndex((b) => b.key === sel);
  const rows = sel ? d.top_by_bucket?.[sel] || [] : d.top_vendors;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <button type="button" onClick={() => setSel("")} className={card(!sel)}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total hutang</p><p className="mt-1 text-lg font-extrabold">Rp {rp(d.total)}</p><p className="text-[11px] text-slate-400">{rp(d.count)} pengajuan</p></button>
        {d.buckets.map((b, i) => (
          <button type="button" key={b.key} onClick={() => setSel(sel === b.key ? "" : b.key)} className={card(sel === b.key)}>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{b.label}</p>
            <p className={cn("mt-1 text-lg font-extrabold", i > 0 && b.amount > 0 && "text-rose-600")}>{rp(b.amount)}</p>
            <p className="text-[11px] text-slate-400">{rp(b.count)} pengajuan</p>
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={th}>Vendor</th>{d.buckets.map((b) => <th key={b.key} className={cn(th, "text-right", sel === b.key && "text-brand-700")}>{b.label}</th>)}<th className={cn(th, "text-right")}>Total</th><th className={cn(th, "text-right")}>Terlama lewat</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">{sel ? "Tidak ada hutang di kelompok ini." : "Tidak ada hutang kredit yang belum lunas."}</td></tr>}
            {rows.map((v) => (
              <tr key={v.vendor} onClick={() => setVendorOpen(v)} className="cursor-pointer hover:bg-slate-50/60">
                <td className="px-3 py-2 font-semibold text-slate-800" title="Klik untuk melihat rincian pengajuan">{v.vendor} <span className="font-normal text-slate-400">· {v.count} pengajuan</span></td>
                {v.buckets.map((x, k) => <td key={k} className={cn("px-3 py-2 text-right tabular-nums", k === selIdx ? "bg-brand-50/50 font-semibold text-slate-800" : "text-slate-600")}>{x ? rp(x) : "-"}</td>)}
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{rp(v.amount)}</td>
                <td className={cn("px-3 py-2 text-right tabular-nums", v.max_overdue ? "font-semibold text-rose-600" : "text-slate-400")}>{v.max_overdue ? `${rp(v.max_overdue)} hari` : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-500">Sisa hutang pengajuan kredit ke vendor (dari SuperApp), dihitung dari tanggal jatuh tempo; tanpa jatuh tempo dianggap belum jatuh tempo. Tidak dibagi per cabang, jadi filter Cabang dan Periode tidak berpengaruh. Klik baris vendor untuk melihat rincian pengajuannya. Per {dmy(d.as_of)}.</p>
      </div>
      {vendorOpen && <VendorHutangModal v={vendorOpen} onClose={() => setVendorOpen(null)} />}
    </div>
  );
}

// ═════════════════════════ SELISIH KAS & MDR ═════════════════════════════
function CashDiff({ d }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Kejadian", rp(d.totals.events)], ["Kas kurang", rpMinus(d.totals.shortage)], ["Kas lebih", rpMinus(d.totals.surplus)], ["Selisih bersih", rpMinus(d.totals.net)]].map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k}</p><p className="mt-1 text-lg font-extrabold">{v}</p></div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={th}>Tanggal</th><th className={th}>Cabang</th><th className={cn(th, "text-right")}>Seharusnya</th><th className={cn(th, "text-right")}>Disetor</th><th className={cn(th, "text-right")}>Selisih</th><th className={th}>Penjelasan</th><th className={th}>Perlakuan</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {d.rows.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">Tidak ada selisih kas pada hari yang sudah dikunci.</td></tr>}
            {d.rows.map((r, i) => (
              <tr key={i}><td className="px-3 py-2 tabular-nums">{dmy(r.date)}</td><td className="px-3 py-2 font-semibold">{r.outlet_name}</td><td className="px-3 py-2 text-right tabular-nums">{rp(r.pos)}</td><td className="px-3 py-2 text-right tabular-nums">{rp(r.deposited)}</td><td className={cn("px-3 py-2 text-right font-semibold tabular-nums", r.diff < 0 && "text-rose-600")}>{rpMinus(r.diff)}</td><td className="px-3 py-2 text-slate-600">{r.explanation || "-"}</td><td className="px-3 py-2 text-slate-500">{r.diff < 0 ? (r.treatment === "PIUTANG_KARYAWAN" ? "Piutang Karyawan" : "Selisih Kas") : "Pendapatan Lain"}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Mdr({ d }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={th}>Cabang</th><th className={th}>Penyedia</th><th className={cn(th, "text-right")}>Baris</th><th className={cn(th, "text-right")}>Bruto</th><th className={cn(th, "text-right")}>MDR</th><th className={cn(th, "text-right")}>Neto</th><th className={cn(th, "text-right")}>Tarif efektif</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {d.rows.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">Belum ada selisih QRIS/EDC yang dijelaskan sebagai MDR pada periode ini.</td></tr>}
          {d.rows.map((r, i) => (
            <tr key={i}><td className="px-3 py-2 font-semibold">{r.outlet_name}</td><td className="px-3 py-2">{r.provider}</td><td className="px-3 py-2 text-right tabular-nums">{r.count}</td><td className="px-3 py-2 text-right tabular-nums">{rp(r.gross)}</td><td className="px-3 py-2 text-right tabular-nums">{rp(r.mdr)}</td><td className="px-3 py-2 text-right tabular-nums">{rp(r.net)}</td><td className="px-3 py-2 text-right tabular-nums">{pct(r.rate)}</td></tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-extrabold"><tr><td className="px-3 py-2.5" colSpan={3}>Total</td><td className="px-3 py-2.5 text-right tabular-nums">{rp(d.totals.gross)}</td><td className="px-3 py-2.5 text-right tabular-nums">{rp(d.totals.mdr)}</td><td className="px-3 py-2.5 text-right tabular-nums">{rp(d.totals.net)}</td><td className="px-3 py-2.5 text-right tabular-nums">{pct(d.totals.rate)}</td></tr></tfoot>
      </table>
    </div>
  );
}

// ═════════════════════════ ARUS KAS ══════════════════════════════════════
function CashFlow({ d, compare, glLink }) {
  if (!d.mapped) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
        Belum ada akun kas atau bank. Atur akun kas cabang dan rekening bank di{" "}
        <Link to="/finance-ho/pengaturan/rekening-bank" state={{ newTab: true }} className="font-bold underline">Pengaturan</Link>, atau pilih kelompok "Kas &amp; bank" pada akun di{" "}
        <Link to="/finance-ho/coa" state={{ newTab: true }} className="font-bold underline">Master COA</Link>.
      </div>
    );
  }
  const totalIn = toNum(d.sections.reduce((s, x) => s + x.total.in, 0) + d.transfer.in);
  const totalOut = toNum(d.sections.reduce((s, x) => s + x.total.out, 0) + d.transfer.out);
  const cols = compare ? 5 : 4;
  const money = (v) => (v ? rp(v) : "-");
  const strong = (label, v, prev, cls = "") => (
    <tr className={cn("font-extrabold", cls)}>
      <td className="px-3 py-2.5" colSpan={3}>{label}</td>
      <td className={cn("px-3 py-2.5 text-right tabular-nums", v < 0 && "text-rose-600")}>{rpMinus(v)}</td>
      {compare && <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">{rpMinus(prev)}</td>}
    </tr>
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Saldo awal", d.opening], ["Kas masuk", totalIn], ["Kas keluar", totalOut], ["Saldo akhir", d.closing]].map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k}</p>
            <p className="mt-1 text-lg font-extrabold">{rpMinus(v)}</p>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-100 bg-slate-50">
            <tr>
              <th className={th}>Rp</th>
              <th className={cn(th, "text-right")}>Masuk</th>
              <th className={cn(th, "text-right")}>Keluar</th>
              <th className={cn(th, "text-right")}>Bersih</th>
              {compare && <th className={cn(th, "text-right")}>Periode lalu</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {strong("Saldo kas & bank awal periode", d.opening, d.prev.opening, "bg-slate-50/60")}
            {d.sections.map((s) => (
              <FragmentRows key={s.key}>
                <tr className="bg-slate-50"><td colSpan={cols} className="px-3 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">{s.label}</td></tr>
                {s.rows.length === 0 && <tr><td colSpan={cols} className="px-3 py-2.5 text-slate-400">Tidak ada.</td></tr>}
                {s.rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2">
                      <Link state={{ newTab: true }} to={glLink(r.id)} className="hover:text-brand-700 hover:underline" title="Telusuri di Buku Besar">
                        <span className="mr-1.5 font-mono text-slate-400">{r.code}</span><span className="font-semibold text-slate-800">{r.name}</span>
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">{money(r.in)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">{money(r.out)}</td>
                    <td className={cn("px-3 py-2 text-right font-semibold tabular-nums", r.net < 0 && "text-rose-600")}>{rpMinus(r.net)}</td>
                    {compare && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{r.prev_net ? rpMinus(r.prev_net) : "-"}</td>}
                  </tr>
                ))}
                <tr className="border-t border-slate-200 font-bold">
                  <td className="px-3 py-2">Kas bersih dari {s.short.toLowerCase()}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(s.total.in)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(s.total.out)}</td>
                  <td className={cn("px-3 py-2 text-right tabular-nums", s.total.net < 0 && "text-rose-600")}>{rpMinus(s.total.net)}</td>
                  {compare && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{rpMinus(s.total.prev)}</td>}
                </tr>
              </FragmentRows>
            ))}
            {(d.transfer.in || d.transfer.out || d.transfer.prev) ? (
              <>
                <tr className="bg-slate-50"><td colSpan={cols} className="px-3 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Pindahan antar kas/bank</td></tr>
                <tr>
                  <td className="px-3 py-2 text-slate-700">Dari / ke cabang lain atau Pusat <span className="text-slate-400">(di filter Semua cabang saling meniadakan)</span></td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{money(d.transfer.in)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{money(d.transfer.out)}</td>
                  <td className={cn("px-3 py-2 text-right font-semibold tabular-nums", d.transfer.net < 0 && "text-rose-600")}>{rpMinus(d.transfer.net)}</td>
                  {compare && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{rpMinus(d.transfer.prev)}</td>}
                </tr>
              </>
            ) : null}
            {strong("Kenaikan (penurunan) kas bersih", d.net, d.prev.net, "border-t-2 border-slate-300")}
            {strong("Saldo kas & bank akhir periode", d.closing, d.prev.closing, "bg-brand-50/50")}
          </tbody>
        </table>
      </div>

      <p className={cn("rounded-xl border p-3 text-xs font-semibold", Math.abs(d.check_diff) < 1 ? "border-brand-200 bg-brand-50 text-brand-800" : "border-amber-200 bg-amber-50 text-amber-800")}>
        {Math.abs(d.check_diff) < 1
          ? `Saldo akhir sama dengan saldo Kas + Bank di Neraca per ${dmy(d.period.to)}.`
          : `Saldo akhir berbeda Rp ${rp(Math.abs(d.check_diff))} dari saldo awal + arus kas. Laporkan ke tim IT.`}
      </p>
      <details className="text-[11px] leading-relaxed text-slate-500">
        <summary className="cursor-pointer">Dihitung sebagai kas &amp; bank: {d.cash_accounts.length} akun. <span className="font-bold text-brand-700">Lihat daftar</span></summary>
        <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
          {d.cash_accounts.map((a) => <li key={a.id}><span className="font-semibold text-slate-700">{a.code}</span> {a.name}</li>)}
        </ul>
        <p className="mt-2">Piutang QRIS/EDC baru dihitung saat uangnya masuk ke rekening. Ubah kelompok akun di <Link state={{ newTab: true }} to="/finance-ho/coa" className="font-bold text-brand-700 hover:underline">Master COA</Link>.</p>
      </details>
    </div>
  );
}
const FragmentRows = ({ children }) => <>{children}</>;

// ═════════════════════════ HALAMAN ═══════════════════════════════════════
export default function LaporanKeuangan() {
  const [type, setType] = useState("profit-loss");
  const [period, setPeriod] = useState({ custom: false, month: currentCutoffKey(), from: "", to: "" });
  const month = period.month;
  const [outlet, setOutlet] = useState("");
  const [outlets, setOutlets] = useState([]);
  const [compare, setCompare] = useState(true);
  const [data, setData] = useState(null);
  // Jenis laporan milik `data`. Tanpa ini, saat jenis diganti data lama (bentuk laporan lain) sempat
  // dirender oleh komponen laporan baru dan membuat halaman putih.
  const [dataType, setDataType] = useState(null);
  const seq = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    document.title = "Alora Finance | Laporan Keuangan";
    api("/finance-ho/journals/meta").then((r) => setOutlets(r.outlets || [])).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    const reqType = type;
    const my = ++seq.current;
    setLoading(true);
    setError("");
    try {
      const [y, m] = month.split("-");
      const qs = new URLSearchParams({ year: String(Number(y)), month: String(Number(m)) });
      if (period.custom && period.from && period.to) {
        qs.set("from", period.from);
        qs.set("to", period.to);
      }
      if (outlet) qs.set("outlet", outlet);
      const res = await api(`/finance-ho/reports/${reqType}?${qs}`);
      if (my !== seq.current) return; // jawaban lama, sudah ada permintaan yang lebih baru
      setData(res);
      setDataType(reqType);
    } catch (e) {
      if (my !== seq.current) return;
      setError(e.message);
      setData(null);
      setDataType(null);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [type, period, outlet]);

  useEffect(() => {
    load();
  }, [load]);

  const ready = !!data && dataType === type;

  const range = useMemo(() => (data?.period ? { from: data.period.from, to: data.period.to } : null), [data]);
  const glLink = (accountId) => {
    const qs = new URLSearchParams({ account_id: String(accountId), from: range?.from || "", to: range?.to || "" });
    if (outlet) qs.set("outlet", outlet);
    return `/finance-ho/general-ledger?tab=ledger&${qs}`;
  };

  const active = REPORTS.find((r) => r.id === type);
  const reports = useMemo(() => REPORTS.filter((r) => !isReportHidden(r.id)).map((r) => (isReportReady(r.id) ? r : { ...r, disabled: true, sub: "Segera hadir" })), []);
  const [exporting, setExporting] = useState(false);
  const periodLabelText = type === "balance-sheet" || type === "aging" || type === "ap-aging" ? `per ${dmy(ready ? data.as_of : null)}` : period.custom ? periodText(period) : cutoffMonthLabel(month);
  const outletName = !hasOutlets() ? BUSINESS_NAME[getBusiness()] || "Semua cabang" : outlet === "PUSAT" ? "Pusat" : outlets.find((o) => String(o.id) === outlet)?.name || "Semua cabang";

  // PDF: dokumen cetak terpisah (PrintReport), lalu dialog cetak browser
  const [printing, setPrinting] = useState(false);
  const printFrom = data?.period?.from || range?.from;
  const printTo = type === "balance-sheet" || type === "aging" || type === "ap-aging" ? data?.as_of : data?.period?.to;
  useEffect(() => {
    if (!printing) return undefined;
    const prevTitle = document.title;
    // judul dokumen = nama file PDF bawaan
    document.title = `${PRINT_TITLE[type]} - ${outletName} - ${printTo || ""}`;
    const done = () => {
      document.title = prevTitle;
      setPrinting(false);
    };
    window.addEventListener("afterprint", done);
    const t = setTimeout(() => window.print(), 80);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printing]);

  return (
    <div className="space-y-5 p-4 sm:p-6">
      {printing && ready && (
        <PrintReport type={type} data={data} compare={compare} outletName={outletName} from={printFrom} to={printTo} prevFrom={data?.period?.prev_from} prevTo={data?.period?.prev_to} />
      )}

      <div className="no-print">
        <PageHeader crumb="Laporan" icon={HiOutlineDocumentChartBar} tone="bg-cyan-50 text-cyan-700" title="Laporan keuangan" subtitle="Semua laporan dibaca dari jurnal yang sama. Klik akun di Laba rugi untuk menelusuri ke Buku Besar.">
          {hasOutlets() && (
          <FieldSelect label="Cabang" value={outlet} onChange={setOutlet}>
            <option value="">Semua</option>
            <option value="PUSAT">Pusat</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </FieldSelect>
          )}
          <PeriodFilter value={period} onChange={setPeriod} />
          <button
            type="button"
            disabled={!ready || exporting}
            onClick={async () => {
              setExporting(true);
              try {
                await exportReportExcel({ type, data, compare, title: active.label, outletName, periodText: periodLabelText, fileName: `${PRINT_TITLE[type] || active.label} - ${outletName} - ${(printTo || month).toString().slice(0, 10)}.xlsx` });
              } catch (e) {
                setError(`Gagal membuat file Excel: ${e.message}`);
              } finally {
                setExporting(false);
              }
            }}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700 disabled:opacity-40">
            <HiOutlineTableCells className="h-4 w-4" /> {exporting ? "Menyusun…" : "Excel"}
          </button>
          <PrimaryButton icon={HiOutlinePrinter} disabled={!ready || printing} onClick={() => setPrinting(true)}>PDF</PrimaryButton>
          <RefreshButton onClick={load} spinning={loading} />
        </PageHeader>
      </div>

      <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
        <nav className="no-print space-y-1">
          {reports.map((r) => (
            <button
              key={r.id}
              type="button"
              disabled={r.disabled}
              onClick={() => setType(r.id)}
              className={cn(
                "w-full rounded-xl border px-3 py-2.5 text-left transition",
                type === r.id ? "border-brand-500 bg-brand-50/60" : "border-slate-200 bg-white hover:border-brand-300",
                r.disabled && "cursor-not-allowed opacity-50 hover:border-slate-200"
              )}
            >
              <p className="text-xs font-bold text-slate-800">{r.label}</p>
              <p className="text-[10px] text-slate-400">{r.sub}</p>
            </button>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800">{active.label}</h2>
              <p className="text-[11px] text-slate-400">
                {outletName} · {type === "balance-sheet" || type === "aging" || type === "ap-aging" ? `per ${dmy(ready ? data.as_of : null)}` : period.custom ? periodText(period) : cutoffMonthLabel(month)}
              </p>
            </div>
            <div className="no-print flex items-center gap-2">
              {(type === "profit-loss" || type === "cash-flow") && (
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Bandingkan periode lalu
                </label>
              )}
            </div>
          </div>

          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
          {loading && !ready && <div className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-xs text-slate-400">Menyusun laporan...</div>}
          {ready && (
            <div className={cn(loading && "opacity-60 transition")}>
              {type === "profit-loss" && <ProfitLoss d={data} compare={compare} glLink={glLink} />}
              {type === "balance-sheet" && <BalanceSheet d={data} />}
              {type === "trial-balance" && <TrialBalance d={data} />}
              {type === "aging" && <Aging d={data} />}
              {type === "ap-aging" && <ApAging d={data} />}
              {type === "cash-diff" && <CashDiff d={data} />}
              {type === "mdr" && <Mdr d={data} />}
              {type === "cash-flow" && <CashFlow d={data} compare={compare} glLink={glLink} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
