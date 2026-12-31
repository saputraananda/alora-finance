import { Fragment, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { CheckList, CheckOne, FilterSection } from "../../../components/ui/FilterSections";
import { methodLabel } from "../../../lib/methodLabel";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { HiOutlineArrowUpTray, HiOutlineCheckCircle, HiOutlineChevronDown, HiOutlineExclamationTriangle, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";
import { hasMemberDeposit, hasOutlets } from "../../../lib/business";
import { DetailJurnalModal } from "../../../components/DetailJurnalModal";
import PeriodPicker from "../../../components/ui/PeriodPicker";
import DepositHistoryDialog from "../../customers/DepositHistoryDialog";
import { defaultPeriod, periodChanged, periodLabel, periodRange } from "../../../lib/period";
import { FieldMultiSelect, FieldSelect, HeaderActions, MoreFilters, PrimaryButton, RefreshButton, TabActiveContext } from "../../../components/ui/PageHeader";

const cn = (...c) => c.filter(Boolean).join(" ");
const rupiah = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const signed = (n) => (Number(n) > 0 ? `+${rupiah(n)}` : rupiah(n));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");
// Waschen: EDC dan QRIS dipisah per bank (sama dengan Pengaturan › Metode Pembayaran); Cleanox belum punya pemisahan bank
const METHODS_WASCHEN = [["Tunai", "Tunai"], ["Transfer", "Transfer bank"], ["EDC BCA", "EDC BCA"], ["EDC BSI", "EDC BSI"], ["EDC BRI", "EDC BRI"], ["QRIS Statis BCA", "QRIS Statis BCA"], ["QRIS Statis BSI", "QRIS Statis BSI"], ["Deposit", "Potong saldo member"], ["Jurnal", "Jurnal"]];
const METHODS_CLEANOX = [["Tunai", "Tunai"], ["Transfer", "Transfer bank"], ["QRIS", "QRIS Statis"], ["EDC", "EDC"], ["Deposit", "Potong saldo member"], ["Jurnal", "Jurnal"]];
const METHOD_TONE = { Tunai: "bg-brand-50 text-brand-700", QRIS: "bg-violet-50 text-violet-700", EDC: "bg-amber-50 text-amber-700", Transfer: "bg-sky-50 text-sky-700", Jurnal: "bg-slate-100 text-slate-600", Deposit: "bg-sky-50 text-sky-700", DEPOSIT: "bg-sky-50 text-sky-700" };
const STATUS_TONE = { Matched: "border-success-200 bg-success-50 text-success-700", Difference: "border-rose-200 bg-rose-50 text-rose-700" };
const th = "px-3 py-2.5";

const jBtn = "font-mono text-[10px] font-semibold text-sky-700 underline decoration-dotted underline-offset-2 hover:text-sky-900";
function GlCell({ r, onOpen }) {
  if (r.state === "DONE") return <span className="inline-flex flex-col items-end"><span className="flex items-center gap-1 text-[11px] font-bold text-success-700"><HiOutlineCheckCircle className="h-3.5 w-3.5" /> Sudah di GL</span><button type="button" onClick={() => onOpen(r.journal_id)} title="Lihat jurnal di Buku Besar" className={jBtn}>{r.journal_no}</button></span>;
  if (r.state === "VIA_SOURCE") return <span className="inline-flex flex-col items-end" title="Uangnya sudah dicatat masuk Bank oleh jurnal asalnya; pencocokan ini hanya membuktikan uangnya masuk."><span className="text-[11px] font-bold text-brand-700">Sudah di GL lewat jurnal {r.methods.includes("Jurnal") ? "asal" : "POS"}</span>{r.source_journals.length > 0 && <span className="flex flex-wrap justify-end gap-x-2">{r.source_journals.map((j) => <button key={j.id} type="button" onClick={() => onOpen(j.id)} title="Lihat jurnal di Buku Besar" className={jBtn}>{j.no}</button>)}</span>}</span>;
  if (r.state === "BLOCKED") return <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700" title={r.blockers.join("\n")}><HiOutlineExclamationTriangle className="h-3.5 w-3.5" /> Belum bisa</span>;
  return <span className="text-[11px] font-bold text-sky-700">Siap transfer</span>;
}

const MEM_STATUS_TONE = { "Belum terpakai": "bg-amber-50 text-amber-700", "Sebagian terpakai": "bg-sky-50 text-sky-700", "Habis terpakai": "bg-slate-100 text-slate-500" };

// Hasil Step 2 (pemakaian saldo membership): jurnal Dr Deposit · Cr Pendapatan per tanggal pemakaian dan cabang, plus ringkasan saldo per top up
function MemberResults({ rows, topups, summary, loaded, ready, sel, setSel, toggle, open, toggleOpen, onJournal, onUnmatch, onGoto }) {
  const [hist, setHist] = useState(null); // id pelanggan POS yang riwayat depositnya dibuka
  const allChecked = ready.length > 0 && ready.every((r) => sel.has(r.match_id));
  const cards = [
    ["Pendapatan dari saldo member", `Rp ${rupiah(summary.revenue)}`, "text-success-700", "pemakaian saldo pada filter ini"],
    ["Sisa saldo member", `Rp ${rupiah(summary.saldo_remaining)}`, "text-sky-700", "tetap di Deposit Member"],
    ["Sebagian terpakai", rupiah(summary.partial), "text-slate-800", "top up dengan sisa saldo"],
    ["Siap transfer ke buku besar", rupiah(summary.ready), "text-amber-700", "belum ditransfer"],
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(([l, v, c, sub]) => (
          <div key={l} className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{l}</p>
            <p className={cn("mt-1 text-lg font-extrabold tabular-nums", c)}>{loaded ? v : "-"}</p>
            <p className="mt-0.5 text-[10px] text-slate-400">{sub}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_540px]">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-extrabold text-slate-900">Hasil Rekonsiliasi · Membership</h2><p className="text-[11px] text-slate-400">Pemakaian saldo member yang sudah jadi pendapatan</p></div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="w-10 px-4 py-2.5"><input type="checkbox" aria-label="Pilih semua yang siap" checked={allChecked} disabled={!ready.length} onChange={() => setSel(allChecked ? new Set() : new Set(ready.map((r) => r.match_id)))} className="h-3.5 w-3.5 accent-brand-600" /></th>
                  <th className={th}>Tgl pemakaian</th><th className={th}>Cabang</th><th className={th}>Nota terpakai</th><th className={th}>Top up sumber</th>
                  <th className={cn(th, "text-right")}>Nominal</th><th className={cn(th, "text-right")}>Sisa saldo</th><th className={th}>Status</th><th className={cn(th, "text-right")}>Buku Besar</th><th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!loaded ? (
                  Array.from({ length: 3 }).map((_, i) => <tr key={i}>{Array.from({ length: 10 }).map((__, j) => <td key={j} className="px-3 py-3"><div className="h-3 animate-pulse rounded bg-slate-100" /></td>)}</tr>)
                ) : rows.length === 0 ? (
                  <tr><td colSpan={10} className="px-4 py-12 text-center text-slate-400">Belum ada pemakaian saldo membership pada filter ini. Cocokkan di <button type="button" onClick={() => onGoto("transaksi")} className="font-bold text-brand-700 underline">Rekonsiliasi transaksi</button> (sisi kanan: Membership).</td></tr>
                ) : rows.map((r) => (
                  <Fragment key={r.match_id}>
                    <tr className={cn(sel.has(r.match_id) && "bg-brand-50/40")}>
                      <td className="px-4 py-3">{r.state === "READY" && <input type="checkbox" aria-label={`Pilih pencocokan ${r.match_id}`} checked={sel.has(r.match_id)} onChange={() => toggle(r.match_id)} className="h-3.5 w-3.5 accent-success-600" />}</td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums text-slate-600">{dmy(r.date)}</td>
                      <td className="px-3 py-3 font-bold text-slate-800">{r.outlet_name}</td>
                      <td className="max-w-[200px] px-3 py-3 text-slate-700"><span className="block truncate" title={r.customers.join(", ")}>{r.nota_count} nota · {r.customers.join(", ") || "-"}</span></td>
                      <td className="px-3 py-3 font-mono text-[11px] text-slate-600">{r.topups.map((t) => t.code).join(", ")}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">{rupiah(r.internal_total)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-sky-700">{rupiah(r.saldo_remaining)}</td>
                      <td className="px-3 py-3"><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", STATUS_TONE.Matched)}>Matched</span></td>
                      <td className="px-3 py-3 text-right"><GlCell r={r} onOpen={onJournal} /></td>
                      <td className="px-2 py-3"><button type="button" onClick={() => toggleOpen(r.match_id)} aria-label="Lihat jurnal" aria-expanded={open.has(r.match_id)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><HiOutlineChevronDown className={cn("h-4 w-4 transition-transform", open.has(r.match_id) && "rotate-180")} /></button></td>
                    </tr>
                    {open.has(r.match_id) && (
                      <tr className="bg-slate-50/70">
                        <td />
                        <td colSpan={9} className="px-3 py-3">
                          {r.blockers.length > 0 && (
                            <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900"><p className="font-bold">Belum bisa ditransfer:</p><ul className="list-disc pl-4">{r.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul></div>
                          )}
                          <div className="grid gap-4 lg:grid-cols-2">
                            <table className="w-full text-[11px]">
                              <thead className="text-[10px] font-bold uppercase tracking-wider text-slate-400"><tr><td className="py-1">{r.state === "DONE" ? <>Jurnal <button type="button" onClick={() => onJournal(r.journal_id)} className={jBtn}>{r.journal_no}</button></> : "Jurnal yang akan dibuat"}</td><td className="py-1 text-right">Debit</td><td className="py-1 text-right">Kredit</td></tr></thead>
                              <tbody>
                                {r.lines.map((l, i) => (
                                  <tr key={i} className="border-t border-slate-200/70">
                                    <td className={cn("py-1.5", l.credit > 0 && "pl-6")}><span className="font-semibold text-slate-700">{l.account_code} {l.account_name}</span><span className="block text-[10px] text-slate-400">{l.memo}</span></td>
                                    <td className="py-1.5 text-right tabular-nums">{l.debit > 0 ? rupiah(l.debit) : ""}</td>
                                    <td className="py-1.5 text-right tabular-nums">{l.credit > 0 ? rupiah(l.credit) : ""}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <table className="w-full text-[11px]">
                              <thead className="text-[10px] font-bold uppercase tracking-wider text-slate-400"><tr><td className="py-1">Nota terpakai</td><td className="py-1 text-right">Nominal</td></tr></thead>
                              <tbody>
                                {r.internal.map((i, n) => (
                                  <tr key={n} className="border-t border-slate-200/70"><td className="py-1.5"><span className="font-mono font-semibold text-slate-700">{i.nota}</span><span className="block text-[10px] text-slate-400">{i.customer || "-"}{i.piutang ? " · pelunasan piutang" : ""}</span></td><td className="py-1.5 text-right tabular-nums">{rupiah(i.amount)}</td></tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {r.state !== "DONE" && (
                            <div className="mt-3 flex justify-end border-t border-slate-200/60 pt-2">
                              <button type="button" onClick={() => onUnmatch(r)} className="text-[11px] font-semibold text-slate-400 transition hover:text-rose-600 hover:underline">Batalkan pencocokan</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="self-start overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-extrabold text-slate-900">Ringkasan saldo per top up</h2><p className="text-[11px] text-slate-400">Sisa saldo tidak dijurnal, tetap di rekonsiliasi membership</p></div>
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500"><tr><th className={th}>Top up</th><th className={cn(th, "text-right")}>Saldo</th><th className={cn(th, "text-right")}>Terpakai</th><th className={cn(th, "text-right")}>Sisa</th><th className={th}>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {!loaded ? <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Memuat...</td></tr> : topups.length === 0 ? (
                  <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">Belum ada top up yang matched dengan mutasi bank.</td></tr>
                ) : topups.map((t) => (
                  <tr key={t.ref_key}>
                    <td className="px-3 py-2.5"><span className="block whitespace-nowrap font-mono text-[11px] font-semibold text-slate-700">{t.code}</span><span className="block truncate text-[10px] text-slate-400">{t.customer_id ? <button type="button" onClick={() => setHist(t.customer_id)} title="Lihat riwayat membership pelanggan ini" className="font-semibold text-brand-700 underline decoration-brand-300 underline-offset-2 hover:text-brand-900">{t.customer || "-"}</button> : (t.customer || "-")} · {dmy(t.date)}</span></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{rupiah(t.saldo)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{rupiah(t.used)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-sky-700">{rupiah(t.remaining)}</td>
                    <td className="px-3 py-2.5"><span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold", MEM_STATUS_TONE[t.status] || "bg-slate-100 text-slate-600")}>{t.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {topups.length > 0 && <p className="border-t border-slate-100 bg-slate-50/60 px-3 py-2 text-[10px] text-slate-400">{topups.length} top up · total sisa Rp {rupiah(topups.reduce((s, t) => s + t.remaining, 0))} · klik nama pelanggan untuk riwayat membership</p>}
        </section>
        {hist && <DepositHistoryDialog id={hist} label="membership" onClose={() => setHist(null)} />}
      </div>
    </div>
  );
}

// Account Receivable › Hasil Rekonsiliasi: semua pencocokan (Rekonsiliasi transaksi). Pilih baris → Transfer to GL, satu jurnal per baris.
export default function HasilRekon({ onGoto, initialDate, initialOutlet }) {
  const basePeriod = useMemo(() => defaultPeriod({ mode: "date", from: initialDate || daysAgo(30), to: initialDate || iso(new Date()) }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [period, setPeriod] = useState(basePeriod);
  const { from, to } = periodRange(period);
  const [outlet, setOutlet] = useState(initialOutlet ? String(initialOutlet) : "");
  const [methods, setMethods] = useState([]);
  const [status, setStatus] = useState("");
  const [gl, setGl] = useState("");
  const [outlets, setOutlets] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [open, setOpen] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [journalId, setJournalId] = useState(null);
  const [ask, setAsk] = useState(false);
  const [pickDate, setPickDate] = useState("");
  const [unmatch, setUnmatch] = useState(null); // baris yang akan dibatalkan pencocokannya
  const [view, setView] = useState("bank"); // bank = pencocokan dengan mutasi bank (penjualan + top up Step 1) | member = pemakaian saldo (Step 2)
  const [cat, setCat] = useState(""); // kategori pada tampilan bank: "" semua | SALES | TOPUP
  const active = useContext(TabActiveContext);

  useEffect(() => { api("/finance-ho/journals/meta").then((r) => setOutlets(r.outlets || [])).catch(() => {}); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ from, to });
      if (outlet) p.set("outlet", outlet);
      if (methods.length) p.set("method", methods.join(","));
      if (status) p.set("status", status);
      if (gl) p.set("gl", gl);
      setData(await api(`/finance-ho/rekon/results?${p}`));
    } catch (e) {
      setMsg({ type: "error", text: e.message });
      setData((d) => d || { data: [], summary: {} });
    } finally {
      setLoading(false);
    }
  }, [from, to, outlet, methods, status, gl]);
  useEffect(() => { load(); }, [load]);
  // Tab tetap hidup di belakang layar: muat ulang saat dibuka lagi supaya pencocokan terbaru muncul (filter tidak berubah)
  useEffect(() => { if (active) load(); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const allRows = data?.data || [];
  const bankRows = useMemo(() => allRows.filter((r) => r.kind !== "MEMBERSHIP"), [allRows]);
  const memberRows = useMemo(() => allRows.filter((r) => r.kind === "MEMBERSHIP"), [allRows]);
  const rows = view === "member" ? memberRows : bankRows.filter((r) => !cat || (cat === "TOPUP" ? r.kind === "TOPUP" : r.kind !== "TOPUP"));
  const ready = useMemo(() => rows.filter((r) => r.state === "READY"), [rows]);
  const picked = ready.filter((r) => sel.has(r.match_id));
  const allChecked = ready.length > 0 && picked.length === ready.length;
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleOpen = (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  // Tanggal jurnal bawaan = tanggal revenue (tanggal nota dibayar). Bila yang dipilih berbeda-beda, pakai yang terbaru.
  const revDates = picked.map((r) => r.revenue_date_to || r.revenue_date || r.date).filter(Boolean).sort();
  const revDefault = revDates.length ? revDates[revDates.length - 1] : iso(new Date());
  const revMixed = new Set(picked.map((r) => r.revenue_date || r.date)).size > 1;
  const openTransfer = () => { setPickDate(revDefault > iso(new Date()) ? iso(new Date()) : revDefault); setAsk(true); };
  useEffect(() => {
    if (!ask) return undefined;
    const esc = (e) => { if (e.key === "Escape" && !busy) setAsk(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [ask, busy]);

  const transfer = async () => {
    if (!picked.length) return;
    if (!pickDate) return;
    setBusy(true);
    setMsg(null);
    try {
      const body = { match_ids: picked.map((r) => r.match_id), entry_date: pickDate };
      const res = await api("/finance-ho/rekon/results/transfer", { method: "POST", body: JSON.stringify(body) });
      setMsg({ type: "ok", text: res.message, details: (res.results || []).filter((x) => !x.ok).map((x) => `#${x.match_id}: ${x.message}`) });
      setSel(new Set());
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setBusy(false);
      setAsk(false);
      load();
    }
  };

  const doUnmatch = async () => {
    if (!unmatch) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api("/finance-ho/rekon/workspace/unmatch", { method: "POST", body: JSON.stringify({ match_id: unmatch.match_id }) });
      setMsg({ type: "ok", text: res.message || "Pencocokan dibatalkan." });
      setSel((st) => { const n = new Set(st); n.delete(unmatch.match_id); return n; });
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setBusy(false);
      setUnmatch(null);
      load();
    }
  };

  const s = data?.summary || {};
  return (
    <div className="space-y-4">
      {journalId && <DetailJurnalModal open journalId={journalId} onClose={() => setJournalId(null)} onReversed={() => { setJournalId(null); load(); }} />}
      {unmatch && createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && setUnmatch(null)}>
          <div role="dialog" aria-label="Batalkan pencocokan" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="border-b border-slate-100 px-4 py-3"><p className="text-sm font-extrabold text-slate-800">Batalkan pencocokan?</p></div>
            <div className="space-y-2 p-4 text-xs text-slate-700">
              <p className="rounded-lg bg-slate-50 p-2.5 font-semibold">{unmatch.internal.map((i) => i.label).join(", ")} <span className="text-slate-400">↔</span> {unmatch.bank.map((b) => b.recon_code || b.description).join(", ")} · Rp {rupiah(unmatch.bank_total)}</p>
              {unmatch.kind === "MEMBERSHIP"
                ? <p>Nota potong saldo kembali berstatus belum direkon dan sisa saldo top up dikembalikan sebesar nominal nota. Pembatalan tercatat di Riwayat.</p>
                : <p>Transaksi internal dan mutasi bank kembali berstatus belum dicocokkan, dan bisa dicocokkan ulang di Rekonsiliasi transaksi.</p>}
              <p className="text-slate-500">Belum ada jurnal yang dibuat, jadi buku besar tidak berubah.</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
              <button type="button" onClick={() => setUnmatch(null)} disabled={busy} className="h-9 rounded-lg px-3 text-xs font-bold text-slate-500 hover:text-slate-800 disabled:opacity-40">Kembali</button>
              <button type="button" onClick={doUnmatch} disabled={busy} className="h-9 rounded-lg bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50">{busy ? "Membatalkan..." : "Batalkan pencocokan"}</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {ask && createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && setAsk(false)}>
          <div role="dialog" aria-label="Transfer ke Buku Besar" className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <p className="text-sm font-extrabold text-slate-800">Transfer ke Buku Besar</p>
              <button type="button" onClick={() => setAsk(false)} disabled={busy} className="rounded-lg px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40">Tutup</button>
            </div>
            <div className="space-y-3 p-4 text-xs text-slate-700">
              <p className="font-semibold">{picked.length} pencocokan dipilih · total Rp {rupiah(picked.reduce((a, r) => a + (Number(r.bank_total) || 0), 0))}</p>
              <label className="flex items-center justify-between gap-3 font-semibold">
                Tanggal jurnal
                <input type="date" aria-label="Tanggal jurnal" value={pickDate} max={iso(new Date())} onChange={(e) => e.target.value && setPickDate(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
              </label>
              {revMixed && <p className="-mt-1 text-[11px] text-slate-500">Tanggal revenue yang dipilih berbeda-beda, jadi dipakai yang terbaru. Silakan ubah bila perlu.</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
              <button type="button" onClick={() => setAsk(false)} disabled={busy} className="h-9 rounded-lg px-3 text-xs font-bold text-slate-500 hover:text-slate-800 disabled:opacity-40">Batal</button>
              <PrimaryButton onClick={transfer} disabled={busy || !picked.length || !pickDate}>{busy ? "Memproses..." : "Transfer"}</PrimaryButton>
            </div>
          </div>
        </div>,
        document.body
      )}
      <HeaderActions>
        <MoreFilters
          accordion
          count={(outlet ? 1 : 0) + (methods.length ? 1 : 0) + (status ? 1 : 0) + (gl ? 1 : 0) + (periodChanged(period, basePeriod) ? 1 : 0)}
          summary={periodLabel(period)}
          onReset={() => { setOutlet(""); setMethods([]); setStatus(""); setGl(""); setCat(""); setPeriod(basePeriod); setSel(new Set()); }}
        >
          <FilterSection title="Periode" defaultOpen badge={periodChanged(period, basePeriod) ? "Diterapkan" : null}>
            <PeriodPicker value={period} onChange={setPeriod} maxDate={iso(new Date())} label="Jenis periode" />
          </FilterSection>
          {hasOutlets() && (
            <FilterSection title="Cabang" badge={outlet ? 1 : null}>
              <CheckOne value={outlet} onChange={setOutlet} options={outlets.map((o) => [o.id, o.name])} />
            </FilterSection>
          )}
          <FilterSection title="Metode" badge={methods.length || null}>
            <CheckList options={hasOutlets() ? METHODS_WASCHEN : METHODS_CLEANOX} value={methods} onChange={setMethods} />
          </FilterSection>
          <FilterSection title="Status" badge={status ? 1 : null}>
            <CheckOne value={status} onChange={setStatus} options={[["Matched", "Matched"], ["Difference", "Difference"]]} />
          </FilterSection>
          <FilterSection title="Buku Besar" badge={gl ? 1 : null}>
            <CheckOne value={gl} onChange={(v) => { setGl(v); setSel(new Set()); }} options={[["BELUM", "Belum di GL"], ["SUDAH", "Sudah di GL"]]} />
          </FilterSection>
        </MoreFilters>
        {hasMemberDeposit() && <select value={view} onChange={(e) => { setView(e.target.value); setSel(new Set()); }} aria-label="Tampilan hasil" className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700 outline-none focus:border-brand-500"><option value="bank">Mutasi Bank</option><option value="member">Membership</option></select>}
        <PrimaryButton onClick={openTransfer} disabled={busy || !picked.length} icon={HiOutlineArrowUpTray}>
          {busy ? "Memproses..." : picked.length ? `Transfer to GL (${picked.length})` : "Transfer to GL"}
        </PrimaryButton>
        <RefreshButton onClick={load} spinning={loading} />
      </HeaderActions>

      {msg && (
        <div className={cn("flex items-start gap-2 rounded-xl border p-3 text-xs font-medium", msg.type === "ok" ? "border-success-200 bg-success-50 text-success-700" : "border-rose-200 bg-rose-50 text-rose-700")}>
          {msg.type === "ok" ? <HiOutlineCheckCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <HiOutlineExclamationTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
          <div className="flex-1">
            <p>{msg.text}</p>
            {msg.details?.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px]">{msg.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
          </div>
          <button type="button" onClick={() => setMsg(null)} aria-label="Tutup" className="opacity-60 hover:opacity-100"><HiOutlineXMark className="h-4 w-4" /></button>
        </div>
      )}

      {view === "member" && <MemberResults rows={rows} topups={data?.member_topups || []} summary={data?.membership_summary || {}} loaded={Boolean(data)} ready={ready} sel={sel} setSel={setSel} toggle={toggle} open={open} toggleOpen={toggleOpen} onJournal={setJournalId} onUnmatch={setUnmatch} onGoto={onGoto} />}
      <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", view === "member" && "hidden")}>
        {[["Hasil rekonsiliasi", s.total, "text-slate-800"], ["Siap transfer", s.ready, "text-sky-700"], ["Belum bisa", s.blocked, "text-amber-700"], ["Sudah di GL", s.done, "text-success-700"]].map(([l, v, c]) => (
          <div key={l} className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{l}</p>
            <p className={cn("mt-1 text-lg font-extrabold tabular-nums", c)}>{data ? rupiah(v || 0) : "-"}</p>
          </div>
        ))}
      </div>

      {view === "bank" && hasMemberDeposit() && (
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-semibold sm:w-fit">
          {[["", "Semua", (data?.kind_summary?.sales || 0) + (data?.kind_summary?.topup || 0)], ["SALES", "Penjualan", data?.kind_summary?.sales], ["TOPUP", "Top Up Membership", data?.kind_summary?.topup]].map(([k, l, n]) => (
            <button key={k || "all"} type="button" onClick={() => setCat(k)} className={cn("rounded-[10px] px-3 py-1.5 transition", cat === k ? "bg-brand-600 text-white" : "text-slate-500 hover:bg-slate-50")}>
              {l} <span className={cn("ml-1 tabular-nums", cat === k ? "text-white/80" : "text-slate-400")}>{data ? rupiah(n || 0) : "-"}</span>
            </button>
          ))}
        </div>
      )}

      <div className={cn("overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm", view === "member" && "hidden")}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-10 px-4 py-2.5"><input type="checkbox" aria-label="Pilih semua yang siap" checked={allChecked} disabled={!ready.length} onChange={() => setSel(allChecked ? new Set() : new Set(ready.map((r) => r.match_id)))} className="h-3.5 w-3.5 accent-brand-600" /></th>
                <th className={th}>Tanggal revenue</th><th className={th}>Cabang</th><th className={th}>Kategori</th><th className={th}>Metode</th><th className={th}>Transaksi internal</th><th className={th}>Mutasi bank</th>
                <th className={cn(th, "text-right")}>Internal</th><th className={cn(th, "text-right")}>Bank</th><th className={cn(th, "text-right")}>Selisih</th><th className={th}>Status</th><th className={cn(th, "text-right")}>Buku Besar</th><th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data ? (
                Array.from({ length: 4 }).map((_, i) => <tr key={i}>{Array.from({ length: 13 }).map((__, j) => <td key={j} className="px-3 py-3"><div className="h-3 animate-pulse rounded bg-slate-100" /></td>)}</tr>)
              ) : rows.length === 0 ? (
                <tr><td colSpan={13} className="px-4 py-12 text-center text-slate-400">Tidak ada hasil rekonsiliasi pada filter ini. Pencocokan dibuat di <button type="button" onClick={() => onGoto("transaksi")} className="font-bold text-brand-700 underline">Rekonsiliasi transaksi</button>.</td></tr>
              ) : rows.map((r) => (
                <Fragment key={r.match_id}>
                  <tr className={cn(sel.has(r.match_id) && "bg-brand-50/40")}>
                    <td className="px-4 py-3">{r.state === "READY" && <input type="checkbox" aria-label={`Pilih pencocokan ${r.match_id}`} checked={sel.has(r.match_id)} onChange={() => toggle(r.match_id)} className="h-3.5 w-3.5 accent-success-600" />}</td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums text-slate-600">{dmy(r.revenue_date || r.date)}{r.revenue_date_to && r.revenue_date_to !== r.revenue_date ? ` – ${dmy(r.revenue_date_to)}` : ""}</td>
                    <td className="px-3 py-3 font-bold text-slate-800">{r.outlet_name}</td>
                    <td className="px-3 py-3"><span className={cn("whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-bold", r.kind === "TOPUP" ? "bg-sky-50 text-sky-700" : "bg-rose-50 text-rose-700")}>{r.category || "Penjualan"}</span></td>
                    <td className="px-3 py-3">{r.methods.map((m) => <span key={m} className={cn("mr-1 rounded-md px-2 py-0.5 text-[10px] font-bold", METHOD_TONE[m] || METHOD_TONE[/^QRIS/i.test(m) ? "QRIS" : /^EDC/i.test(m) ? "EDC" : m] || "bg-slate-100 text-slate-600")}>{methodLabel(m)}</span>)}</td>
                    <td className="max-w-[220px] px-3 py-3 text-slate-700"><span className="block truncate" title={r.internal.map((i) => i.label).join(", ")}>{r.internal.map((i) => i.label).join(", ")}</span></td>
                    <td className="max-w-[220px] px-3 py-3 text-slate-500"><span className="block truncate" title={r.bank.map((b) => b.description).join(" | ")}>{r.bank.map((b) => b.recon_code || b.description).join(", ")}</span>{r.bank_label && <span className="block text-[10px] text-slate-400">{r.bank_label}</span>}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{rupiah(r.internal_total)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{rupiah(r.bank_total)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {Math.abs(r.diff) < 0.5 ? <span className="text-slate-400">0</span> : <span className="font-semibold text-rose-600">{signed(r.diff)}</span>}
                      {r.alloc && <span className="block text-[10px] font-semibold text-slate-400">→ {r.alloc.label}{r.alloc.party ? ` (${r.alloc.party})` : ""}</span>}
                    </td>
                    <td className="px-3 py-3"><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", STATUS_TONE[r.status])}>{r.status}</span></td>
                    <td className="px-3 py-3 text-right"><GlCell r={r} onOpen={setJournalId} /></td>
                    <td className="px-2 py-3"><button type="button" onClick={() => toggleOpen(r.match_id)} aria-label="Lihat jurnal" aria-expanded={open.has(r.match_id)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><HiOutlineChevronDown className={cn("h-4 w-4 transition", open.has(r.match_id) && "rotate-180")} /></button></td>
                  </tr>
                  {open.has(r.match_id) && (
                    <tr className="bg-slate-50/70">
                      <td />
                      <td colSpan={12} className="px-3 py-3">
                        {r.blockers.length > 0 && (
                          <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                            <p className="font-bold">Belum bisa ditransfer:</p>
                            <ul className="list-disc pl-4">{r.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
                            {r.blockers.some((b) => b.includes("Sinkron POS")) && <Link to="/finance-ho/integrasi-pos" state={{ newTab: true }} className="mt-1 inline-block font-bold underline">Buka Status Sinkron POS</Link>}
                            {r.blockers.some((b) => b.includes("dialokasikan")) && <button type="button" onClick={() => onGoto("transaksi")} className="ml-3 mt-1 font-bold underline">Buka Rekonsiliasi transaksi</button>}
                          </div>
                        )}
                        {r.lines.length === 0 ? (
                          <p className="text-[11px] text-slate-500">{r.state === "VIA_SOURCE" ? "Tidak ada jurnal baru: uangnya sudah dicatat masuk Bank oleh jurnal asalnya." : "Jurnal tampil setelah syarat di atas terpenuhi."}</p>
                        ) : (
                          <table className="w-full max-w-2xl text-[11px]">
                            <thead className="text-[10px] font-bold uppercase tracking-wider text-slate-400"><tr><td className="py-1">{r.state === "DONE" ? <>Jurnal <button type="button" onClick={() => setJournalId(r.journal_id)} className={jBtn}>{r.journal_no}</button></> : "Jurnal yang akan dibuat"}</td><td className="py-1 text-right">Debit</td><td className="py-1 text-right">Kredit</td></tr></thead>
                            <tbody>
                              {r.lines.map((l, i) => (
                                <tr key={i} className="border-t border-slate-200/70">
                                  <td className={cn("py-1.5", l.credit > 0 && "pl-6")}><span className="font-semibold text-slate-700">{l.account_code} {l.account_name}</span><span className="block text-[10px] text-slate-400">{l.memo}</span></td>
                                  <td className="py-1.5 text-right tabular-nums">{l.debit > 0 ? rupiah(l.debit) : ""}</td>
                                  <td className="py-1.5 text-right tabular-nums">{l.credit > 0 ? rupiah(l.credit) : ""}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        {r.state !== "DONE" && (
                          <div className="mt-3 flex justify-end border-t border-slate-200/60 pt-2">
                            <button type="button" onClick={() => setUnmatch(r)} className="text-[11px] font-semibold text-slate-400 transition hover:text-rose-600 hover:underline">Batalkan pencocokan</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
