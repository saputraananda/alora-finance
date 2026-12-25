import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  HiOutlineArrowPath,
  HiOutlineCheckCircle,
  HiOutlineExclamationTriangle,
  HiOutlineLink,
  HiOutlineSparkles,
  HiOutlineTrash,
  HiOutlineXMark,
} from "react-icons/hi2";
import { api } from "../../../lib/api";
import useReloadOnReturn from "../../../lib/useReloadOnReturn";
import { cutoffMonthLabel, cutoffRangeLabel, recentCutoffKeys } from "../../../lib/cutoff";
import { defaultPeriod } from "../../../lib/period";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import { FieldSelect, HeaderActions, RefreshButton } from "../../../components/ui/PageHeader";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const signed = (n) => (Number(n) < 0 ? `-${rp(Math.abs(n))}` : rp(n));
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "-");
const inputCls =
  "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

// Pilih baris jurnal untuk dicocokkan manual ke satu mutasi (boleh lebih dari satu baris)
function MatchModal({ stmt, candidates, onClose, onSaved }) {
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const sameSign = candidates.filter((c) => Math.sign(c.amount) === Math.sign(stmt.amount));
  const sum = picked.reduce((s, id) => s + (sameSign.find((c) => c.id === id)?.amount || 0), 0);
  const ok = Math.abs(sum - stmt.amount) <= 1;

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      const res = await api("/finance-ho/rekon/bank/match", { method: "POST", body: JSON.stringify({ statement_id: stmt.id, line_ids: picked }) });
      onSaved(res.message);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-2xl animate-[fadeIn_0.2s_ease-out]" style={{ maxHeight: "92vh" }}>
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800">Cocokkan ke jurnal</h3>
            <p className="mt-0.5 text-[11px] text-slate-400">{dm(stmt.date)} · {stmt.description} · Rp {signed(stmt.amount)}</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-50"><HiOutlineXMark className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {sameSign.length === 0 ? (
            <div className="space-y-2 py-6 text-center text-xs leading-relaxed text-slate-500">
              <p className="font-bold text-slate-600">Belum ada jurnal yang bisa dipasangkan.</p>
              <p>Yang dicari: baris jurnal di akun bank ini ({stmt.amount < 0 ? "kredit / uang keluar" : "debit / uang masuk"}) yang belum dipasangkan, tanggalnya dekat dengan mutasi ini.</p>
              <p>{stmt.amount < 0 ? "Untuk uang keluar, jurnalnya biasanya dibuat dari pembayaran pengajuan atau jurnal biaya admin." : "Untuk uang masuk dari penjualan, jurnalnya baru ada setelah mutasi dicocokkan ke nota di tab Rekonsiliasi transaksi, lalu diproses di tab Hasil Rekonsiliasi (Transfer ke GL)."}</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead><tr><th className={th} /><th className={th}>Tgl</th><th className={th}>No. jurnal</th><th className={th}>Keterangan</th><th className={cn(th, "text-right")}>Jumlah</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {sameSign.map((c) => (
                  <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setPicked((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))}>
                    <td className="px-3 py-2"><input type="checkbox" readOnly checked={picked.includes(c.id)} /></td>
                    <td className="px-3 py-2 tabular-nums text-slate-500">{dm(c.entry_date)}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{c.entry_no}</td>
                    <td className="px-3 py-2 text-slate-600">{c.memo || c.description}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{signed(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {err && <p className="mt-3 text-xs font-semibold text-rose-600">{err}</p>}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-6 py-4">
          <span className={cn("text-xs font-bold", ok ? "text-brand-700" : "text-slate-500")}>
            Terpilih Rp {signed(sum)} / mutasi Rp {signed(stmt.amount)}
          </span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
            <button type="button" disabled={!ok || busy} onClick={save} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300">
              {busy ? "Menyimpan..." : "Cocokkan"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function BankRekon() {
  const [period, setPeriod] = useState(() => defaultPeriod());
  const month = period.cutoff;
  const [bankId, setBankId] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [matchFor, setMatchFor] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [sel, setSel] = useState(() => new Set()); // mutasi yang dicentang untuk dihapus sekaligus
  const [recF, setRecF] = useState("all"); // all | belum | sudah (sudah = cocok jurnal atau direkon penuh di transaksi)
  const [bulkAsk, setBulkAsk] = useState(false);
  const [balanceInput, setBalanceInput] = useState("");

  const ym = useMemo(() => month.split("-").map(Number), [month]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ year: String(ym[0]), month: String(ym[1]) });
      if (bankId) qs.set("bank_account_id", bankId);
      const res = await api(`/finance-ho/rekon/bank?${qs}`);
      setData(res);
      if (!bankId && res.bank) setBankId(String(res.bank.id));
      setBalanceInput(res.summary?.statement_balance_source === "MANUAL" ? String(res.summary.statement_balance) : "");
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setLoading(false);
    }
  }, [ym, bankId]);

  useEffect(() => {
    load();
  }, [load]);
  useReloadOnReturn(load);

  const run = async (key, fn) => {
    setBusy(key);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ type: res?.errors?.length ? "error" : "ok", text: res.message, details: res.errors });
      await load();
    } catch (e) {
      setMsg({ type: "error", text: e.message, details: e.data?.errors });
    } finally {
      setBusy(null);
    }
  };

  // Hanya mutasi yang belum dicocokkan (tombol hapus per baris) yang bisa dicentang
  const [sort, setSort] = useState("new"); // new | old | big
  const viewRows = useMemo(() => {
    const list = (data?.rows || []).filter((r) => recF === "all" || (recF === "sudah") === (r.matched || r.recon === "FULL"));
    // server mengirim urut terlama dulu
    if (sort === "new") return [...list].reverse();
    if (sort === "big") return [...list].sort((a, b) => Math.abs(Number(b.amount)) - Math.abs(Number(a.amount)));
    return list;
  }, [data, recF, sort]);
  const recCount = useMemo(() => {
    const all = data?.rows || [];
    const sudah = all.filter((r) => r.matched || r.recon === "FULL").length;
    return { all: all.length, belum: all.length - sudah, sudah };
  }, [data]);
  const selectable = useMemo(() => viewRows.filter((r) => !r.matched && r.recon !== "FULL"), [viewRows]);
  useEffect(() => {
    setSel((cur) => {
      const ids = new Set(selectable.map((r) => r.id));
      const next = new Set([...cur].filter((id) => ids.has(id)));
      return next.size === cur.size ? cur : next;
    });
  }, [selectable]);
  const pickedRows = selectable.filter((r) => sel.has(r.id));
  const allPicked = selectable.length > 0 && pickedRows.length === selectable.length;
  const toggleRow = (id) => setSel((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSel(allPicked ? new Set() : new Set(selectable.map((r) => r.id)));

  const s = data?.summary;
  const body = { bank_account_id: Number(bankId), year: ym[0], month: ym[1] };

  return (
    <div className="space-y-4">
      {msg && (
        <div className={cn("flex items-start gap-2 rounded-xl border p-3 text-xs font-medium", msg.type === "ok" ? "border-success-200 bg-success-50 text-success-700" : "border-rose-200 bg-rose-50 text-rose-700")}>
          {msg.type === "ok" ? <HiOutlineCheckCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <HiOutlineExclamationTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
          <div className="flex-1">
            <p>{msg.text}</p>
            {msg.details?.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px]">{msg.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
          </div>
          <button type="button" onClick={() => setMsg(null)} className="opacity-60 hover:opacity-100"><HiOutlineXMark className="h-4 w-4" /></button>
        </div>
      )}

      <HeaderActions>
        {/* API Aktivitas Bank hanya menerima bulan cutoff (year/month) */}
        <FieldSelect label="Periode" value={month} onChange={(v) => setPeriod({ ...period, mode: "cutoff", cutoff: v })}>
          {recentCutoffKeys(24).map((k) => <option key={k} value={k}>{cutoffMonthLabel(k)}</option>)}
        </FieldSelect>
        <FieldSelect label="Rekening" value={bankId} onChange={setBankId} selectClassName="max-w-[280px]">
          {(data?.banks || []).map((b) => <option key={b.id} value={String(b.id)}>{`${b.outlet_name} · ${b.bank_name} ${b.account_no}`}</option>)}
        </FieldSelect>
        <RefreshButton onClick={load} spinning={loading} />
      </HeaderActions>

      {data && !data.banks.length && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          Belum ada rekening bank aktif. Tambahkan di <Link to="/finance-ho/pengaturan/rekening-bank" state={{ newTab: true }} className="font-bold underline">Pengaturan › Rekening bank</Link>.
        </p>
      )}

      {data?.bank && (
        <>
          {!data.bank.account && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              Rekening ini belum punya akun COA, jadi saldo sistem dan pencocokan tidak bisa dihitung. Atur di <Link to="/finance-ho/pengaturan/rekening-bank" state={{ newTab: true }} className="font-bold underline">Pengaturan › Rekening bank</Link>.
            </p>
          )}
          {data.bank.shared_coa && (
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-500">
              Akun {data.bank.account} dipakai beberapa rekening, jadi saldo sistem dan jurnal disaring per cabang ({data.bank.outlet_name}). Sebaiknya tiap rekening punya akun COA sendiri.
            </p>
          )}

          {/* Ringkasan saldo */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Saldo akhir bulan sebelumnya</p>
              <p className="mt-1 text-xl font-extrabold text-slate-800">{s.statement_balance == null ? "-" : rp(s.statement_balance)}</p>
              <div className="mt-2 flex items-center gap-1.5">
                <input type="number" value={balanceInput} onChange={(e) => setBalanceInput(e.target.value)} placeholder={s.statement_balance_source === "FILE" ? "dari file (isi untuk menimpa)" : "isi saldo akhir periode"} className={cn(inputCls, "w-full")} />
                <button type="button" disabled={busy === "bal"} onClick={() => run("bal", () => api("/finance-ho/rekon/bank/balance", { method: "PUT", body: JSON.stringify({ ...body, closing_balance: balanceInput }) }))} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:border-brand-400">Simpan</button>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Saldo di sistem</p>
              <p className="mt-1 text-xl font-extrabold text-slate-800">{s.system_balance == null ? "-" : rp(s.system_balance)}</p>
              <p className="mt-1 text-[11px] text-slate-400">{data.bank.account || "Akun belum diatur"} per {cutoffRangeLabel(month).split("–")[1]?.trim()}</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Selisih</p>
              <p className={cn("mt-1 text-xl font-extrabold", s.diff == null ? "text-slate-400" : Math.abs(s.diff) < 1 ? "text-brand-700" : "text-rose-600")}>{s.diff == null ? "-" : signed(s.diff)}</p>
              <p className="mt-1 text-[11px] text-slate-400">{s.matched} dari {s.total} mutasi cocok dengan jurnal{s.recon_only ? ` · ${s.recon_only} sudah dicocokkan ke nota` : ""}</p>
            </div>
          </div>

          {/* Penjelasan beda dua jenis pencocokan, supaya tidak tertukar dengan Rekonsiliasi transaksi */}
          {/* Filter status rekonsiliasi (kiri) + aksi impor/cocokkan (kanan) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status pencocokan">
              {[["all", "Semua"], ["belum", "Belum dicocokkan"], ["sudah", "Sudah dicocokkan"]].map(([k, l]) => (
                <button key={k} type="button" aria-pressed={recF === k} onClick={() => { setRecF(k); setSel(new Set()); }}
                  className={cn("rounded-xl px-3.5 py-1.5 text-xs font-bold transition", recF === k ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400")}>
                  {l} ({recCount[k]})
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Urutkan mutasi" value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 outline-none hover:border-brand-400 focus:border-brand-500">
                <option value="new">Terbaru dulu</option>
                <option value="old">Terlama dulu</option>
                <option value="big">Nominal terbesar</option>
              </select>
              <button type="button" disabled={busy !== null || !data.bank.account} onClick={() => run("auto", () => api("/finance-ho/rekon/bank/auto-match", { method: "POST", body: JSON.stringify(body) }))} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:border-brand-400 hover:text-brand-700 disabled:opacity-40">
                <HiOutlineSparkles className="h-4 w-4" /> {busy === "auto" ? "Mencocokkan..." : "Cocokkan otomatis"}
              </button>
            </div>
          </div>
          {/* Daftar mutasi */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {pickedRows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 bg-rose-50/70 px-4 py-2.5 text-xs">
                <p className="font-semibold text-rose-900">{pickedRows.length} mutasi dipilih · Rp {signed(pickedRows.reduce((a, r) => a + Number(r.amount || 0), 0))}</p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setSel(new Set())} className="rounded-lg px-3 py-1.5 text-[11px] font-bold text-slate-500 hover:text-slate-800">Batal pilih</button>
                  <button type="button" disabled={busy !== null} onClick={() => setBulkAsk(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-60">
                    <HiOutlineTrash className="h-3.5 w-3.5" /> Hapus terpilih ({pickedRows.length})
                  </button>
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 bg-slate-50">
                  <tr><th className="w-9 px-3 py-3"><input type="checkbox" aria-label="Pilih semua mutasi yang bisa dihapus" checked={allPicked} disabled={!selectable.length} onChange={toggleAll} className="h-3.5 w-3.5 accent-rose-600" /></th><th className={th}>Tanggal</th><th className={th}>Mutasi di rekening koran</th><th className={cn(th, "text-right")}>Jumlah</th><th className={th}>Dicocokkan dengan jurnal</th><th className={th}>Status</th><th className={th} /></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && !data.rows.length ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">Memuat...</td></tr>
                  ) : data.rows.length > 0 && viewRows.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">Tidak ada mutasi {recF === "sudah" ? "yang sudah" : "yang belum"} dicocokkan.</td></tr>
                  ) : data.rows.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">Belum ada mutasi diimpor untuk periode ini.</td></tr>
                  ) : (
                    viewRows.map((r) => (
                      <tr key={r.id} className={cn("hover:bg-slate-50/60", sel.has(r.id) && "bg-rose-50/40")}>
                        <td className="px-3 py-2.5">{!r.matched && r.recon !== "FULL" && <input type="checkbox" aria-label={`Pilih mutasi ${r.recon_code || r.id}`} checked={sel.has(r.id)} onChange={() => toggleRow(r.id)} className="h-3.5 w-3.5 accent-rose-600" />}</td>
                        <td className="px-3 py-2.5 tabular-nums text-slate-500">{dm(r.date)}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-800">
                          {r.description}
                          {(r.recon_code || r.bank_code || r.excel_row) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1 font-normal">
                              {r.bank_code && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500" title="Kode transaksi bank">{r.bank_code}</span>}
                              {r.recon_code && <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600" title="Rekon Code (dibuat sistem)">{r.recon_code}</span>}
                              {r.excel_row && <span className="text-[10px] text-slate-400" title="Nomor baris di file Excel asal">baris {r.excel_row}</span>}
                            </div>
                          )}
                        </td>
                        <td className={cn("px-3 py-2.5 text-right font-semibold tabular-nums", r.amount < 0 && "text-rose-600")}>{signed(r.amount)}</td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-600">{r.matches.length ? r.matches.map((m) => m.entry_no).join(", ") : "-"}</td>
                        <td className="px-3 py-2.5">
                          {r.matched || !r.recon ? (
                            <span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", r.matched ? "border-brand-200 bg-brand-50 text-brand-700" : "border-amber-200 bg-amber-50 text-amber-700")}>
                              {r.matched ? (r.match_mode === "AUTO" ? "Cocok (otomatis)" : r.match_mode === "JURNAL" ? "Cocok (jurnal baru)" : "Cocok") : "Belum dicocokkan ke jurnal"}
                            </span>
                          ) : (
                            <span title="Status dari tab Rekonsiliasi transaksi" className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", r.recon === "FULL" ? "border-success-200 bg-success-50 text-success-700" : r.recon === "DIFF" ? "border-rose-200 bg-rose-50 text-rose-700" : "border-sky-200 bg-sky-50 text-sky-700")}>
                              {r.recon === "FULL" ? "Sudah dicocokkan ke nota" : r.recon === "DIFF" ? "Dicocokkan ke nota, selisih belum dijelaskan" : "Sebagian dicocokkan ke nota"}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          {r.matched ? (
                            <button type="button" onClick={() => run("un" + r.id, () => api("/finance-ho/rekon/bank/unmatch", { method: "POST", body: JSON.stringify({ statement_id: r.id }) }))} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:border-amber-300 hover:text-amber-700">
                              Batalkan
                            </button>
                          ) : r.recon === "FULL" || r.recon === "DIFF" ? (
                            <span className="text-[11px] text-slate-400">-</span>
                          ) : (
                            <>
                              <button type="button" disabled={!data.bank.account} onClick={() => setMatchFor(r)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700 disabled:opacity-40">
                                <HiOutlineLink className="h-3.5 w-3.5" /> Cocokkan ke jurnal
                              </button>
                              {r.amount < 0 && (
                                <button type="button" disabled={busy !== null || !data.bank.account} onClick={() => run("fee" + r.id, () => api("/finance-ho/rekon/bank/admin-fee", { method: "POST", body: JSON.stringify({ statement_id: r.id }) }))} className="ml-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-700 hover:bg-amber-50 disabled:opacity-40">
                                  Buat jurnal biaya admin
                                </button>
                              )}
                              <button type="button" onClick={() => setToDelete(r)} title="Hapus mutasi" className="ml-1.5 rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-500">
                                <HiOutlineTrash className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-[11px] text-slate-500">
              Otomatis: nominal dan arah sama, tanggal jurnal H-3 s/d H+1. Satu mutasi bisa dicocokkan ke beberapa baris jurnal (mis. transfer QRIS untuk dua cabang) lewat "Cocokkan ke jurnal".
            </p>
          </div>
        </>
      )}

      {matchFor && (
        <MatchModal
          stmt={matchFor}
          candidates={data?.candidates || []}
          onClose={() => setMatchFor(null)}
          onSaved={async (m) => {
            setMatchFor(null);
            setMsg({ type: "ok", text: m });
            await load();
          }}
        />
      )}
      <ConfirmModal
        open={bulkAsk}
        onClose={() => setBulkAsk(false)}
        title={`Hapus ${pickedRows.length} mutasi?`}
        desc="Mutasi yang dipilih dihapus dari aplikasi. Pencocokan di Rekonsiliasi transaksi yang memakainya ikut dibatalkan. Bila sudah masuk Buku Besar, penghapusan ditolak."
        onConfirm={() => {
          const ids = pickedRows.map((r) => r.id);
          setBulkAsk(false);
          setSel(new Set());
          run("delbulk", () => api("/finance-ho/rekon/bank/statements/delete", { method: "POST", body: JSON.stringify({ ids }) }));
        }}
      />
      <ConfirmModal
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        title="Hapus mutasi? Pencocokannya ikut dibatalkan"
        desc={toDelete ? `${dm(toDelete.date)} · ${toDelete.description} · Rp ${signed(toDelete.amount)}` : ""}
        onConfirm={() => {
          const r = toDelete;
          setToDelete(null);
          run("del", () => api(`/finance-ho/rekon/bank/statements/${r.id}`, { method: "DELETE" }));
        }}
      />
    </div>
  );
}
