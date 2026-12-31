import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineBanknotes, HiOutlineDocumentText, HiOutlineExclamationTriangle, HiOutlineMagnifyingGlass, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "-");
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");
const inputCls = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const thCls = "px-2 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500";
const TOL = 0.5;
const STATUS_TONE = { "Belum terpakai": "bg-amber-50 text-amber-700", "Sebagian terpakai": "bg-sky-50 text-sky-700", "Habis terpakai": "bg-slate-100 text-slate-500" };
const r2 = (n) => Math.round(n * 100) / 100;

// Konfirmasi Step 2: nominal terisi otomatis dari nota yang dicentang, Finance hanya memilih akun Debit dan Kredit.
function ConfirmUse({ notas, tops, accounts, debit, setDebit, credit, setCredit, totals, onConfirm, onClose, busy, error }) {
  const customers = [...new Set(notas.map((n) => (n.customer || "").trim()).filter(Boolean))];
  const memberNames = [...new Set(tops.map((t) => (t.customer || "").trim()).filter(Boolean))];
  const first = (s) => s.split(/\s+/)[0].toLowerCase();
  const different = customers.length > 0 && memberNames.length > 0 && !customers.some((c) => memberNames.some((m) => first(m) === first(c)));
  const piutangAmt = r2(notas.filter((n) => n.piutang).reduce((s, n) => s + n.amount, 0));
  const revAmt = r2(totals.nota - piutangAmt);
  const date = notas[0]?.date;
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="text-base font-bold text-slate-800">Konfirmasi Pemakaian Saldo Membership</h3>
            <p className="mt-0.5 text-[11px] text-slate-400">Pengakuan pendapatan dari saldo member. Nominal otomatis dari nota yang dicentang. Belum disimpan sebelum dikonfirmasi.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Transaksi laundry terpakai ({notas.length})</p>
              <ul className="space-y-1">{notas.map((n) => <li key={n.ref_key} className="flex justify-between gap-2"><span className="truncate font-mono text-[11px]">{n.nota}</span><span className="font-semibold tabular-nums">Rp {rp(n.amount)}</span></li>)}</ul>
              <p className="mt-2 text-[10px] text-slate-400">Tanggal pemakaian: <b className="text-slate-600">{dmy(date)}</b></p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Saldo membership ({tops.length})</p>
              <ul className="space-y-1">{tops.map((t) => <li key={t.ref_key} className="flex justify-between gap-2"><span className="truncate font-mono text-[11px]">{t.code}</span><span className="font-semibold tabular-nums">Rp {rp(t.remaining)}</span></li>)}</ul>
              <p className="mt-2 truncate text-[10px] text-slate-400">{memberNames.join(", ") || "-"}</p>
            </div>
          </div>

          {different && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 font-semibold text-amber-900"><HiOutlineExclamationTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Nama di nota ({customers.join(", ")}) berbeda dengan pemilik saldo ({memberNames.join(", ")}). Pastikan benar sebelum melanjutkan.</p>
          )}

          <div className="overflow-hidden rounded-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5"><div><p className="font-bold text-slate-700">Saldo top up tersedia</p><p className="text-[10px] text-slate-400">Mutasi saldo membership</p></div><p className="text-sm font-extrabold tabular-nums">Rp {rp(totals.dep)}</p></div>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5"><div><p className="font-bold text-slate-700">Terpakai (revenue)</p><p className="text-[10px] text-slate-400">{notas.length} nota dicentang</p></div><p className="text-sm font-extrabold tabular-nums text-brand-700">Rp {rp(totals.nota)}</p></div>
            <div className="flex items-center justify-between bg-sky-50/60 px-4 py-2.5"><div><p className="font-bold text-slate-700">Sisa saldo</p><p className="text-[10px] text-slate-400">tetap di rekonsiliasi membership</p></div><p className="text-sm font-extrabold tabular-nums text-sky-700">Rp {rp(totals.after)}</p></div>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 p-3">
            <div>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Debit</p>
              <div className="flex gap-2">
                <select value={debit} onChange={(e) => setDebit(e.target.value)} className={cn(inputCls, "min-w-0 flex-1")} aria-label="Akun debit"><option value="">Pilih akun debit *</option>{accounts.debit.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
                <input readOnly value={rp(totals.nota)} className={cn(inputCls, "w-32 bg-slate-50 text-right tabular-nums")} aria-label="Nominal debit" />
              </div>
            </div>
            <div>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Kredit</p>
              <div className="flex gap-2">
                <select value={credit} onChange={(e) => setCredit(e.target.value)} className={cn(inputCls, "min-w-0 flex-1")} aria-label="Akun kredit"><option value="">Pilih akun kredit *</option>{accounts.credit.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
                <input readOnly value={rp(revAmt)} className={cn(inputCls, "w-32 bg-slate-50 text-right tabular-nums")} aria-label="Nominal kredit" />
              </div>
            </div>
            {piutangAmt > 0 && (
              <p className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-600">Rp {rp(piutangAmt)} adalah pelunasan nota yang dibuat di hari sebelumnya. Bagian ini otomatis dikreditkan ke <b>Piutang Usaha</b> (pendapatannya sudah diakui saat nota dibuat), bukan ke akun Pendapatan.</p>
            )}
            <p className="flex items-center justify-between text-[10px] text-slate-400"><span>Nominal terisi otomatis dari nota yang dicentang (tidak bisa diketik)</span><span className="font-bold text-success-700">✓ Seimbang</span></p>
          </div>
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/50 px-6 py-4">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="button" disabled={busy || !debit || !credit} onClick={onConfirm} className="rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">{busy ? "Menyimpan..." : "Konfirmasi & Jurnalkan"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Sisi kanan = Membership (Step 2): kiri nota potong saldo member, kanan top up yang sudah Matched di Step 1 beserta sisa saldonya.
export default function MembershipMode({ from, to, outlet, onExit, onChanged }) {
  const [qL, setQL] = useState("");
  const [qR, setQR] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selL, setSelL] = useState(new Set());
  const [selR, setSelR] = useState(new Set());
  const [pane, setPane] = useState("L");
  const [dlg, setDlg] = useState(false);
  const [debit, setDebit] = useState("");
  const [credit, setCredit] = useState("");
  const [busy, setBusy] = useState(false);
  const [dlgErr, setDlgErr] = useState("");
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ from: from || "", to: to || "" });
      if (outlet) qs.set("outlet", outlet);
      const res = await api(`/finance-ho/rekon/membership?${qs}`);
      if (my !== seq.current) return;
      setData(res);
      setError("");
    } catch (e) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [from, to, outlet]);
  useEffect(() => { load(); }, [load]);

  const accounts = data?.accounts || { debit: [], credit: [] };
  const s = data?.summary;
  const L = useMemo(() => {
    const q = qL.trim().toLowerCase();
    return (data?.notas || []).filter((n) => !q || `${n.nota} ${n.customer || ""} ${n.outlet_name} ${n.amount}`.toLowerCase().includes(q));
  }, [data, qL]);
  const R = useMemo(() => {
    const q = qR.trim().toLowerCase();
    return (data?.topups || []).filter((t) => !q || `${t.code} ${t.customer || ""} ${t.phone || ""} ${t.remaining}`.toLowerCase().includes(q));
  }, [data, qR]);

  const notas = useMemo(() => (data?.notas || []).filter((n) => selL.has(n.ref_key)), [data, selL]);
  const tops = useMemo(() => (data?.topups || []).filter((t) => selR.has(t.ref_key)), [data, selR]);
  const totals = useMemo(() => {
    const nota = r2(notas.reduce((x, n) => x + n.amount, 0));
    const dep = r2(tops.reduce((x, t) => x + t.remaining, 0));
    return { nota, dep, after: r2(dep - Math.min(nota, dep)) };
  }, [notas, tops]);
  const oneDate = new Set(notas.map((n) => n.date)).size <= 1;
  const oneOutlet = new Set(notas.map((n) => n.outlet_id)).size <= 1;
  const tooMuch = totals.nota > totals.dep + TOL;
  const canMatch = notas.length > 0 && tops.length > 0 && oneDate && oneOutlet && !tooMuch;
  const hint = !notas.length && !tops.length ? "Centang nota satu tanggal di kiri dan top up di kanan, lalu klik Cocokkan." : !notas.length ? "Pilih nota di panel kiri." : !tops.length ? "Pilih top up (saldo membership) di panel kanan." : !oneDate ? "Nota yang dicentang harus satu tanggal." : !oneOutlet ? "Nota yang dicentang harus satu cabang." : tooMuch ? "Total nota melebihi sisa saldo top up yang dipilih." : "";

  const toggle = (setter, k) => setter((st) => { const n = new Set(st); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const clear = () => { setSelL(new Set()); setSelR(new Set()); };
  const openDialog = () => {
    setDlgErr("");
    setDebit(String(accounts.default_debit || ""));
    setCredit(String(accounts.default_credit || ""));
    setDlg(true);
  };
  const confirm = async () => {
    setBusy(true);
    setDlgErr("");
    try {
      const r = await api("/finance-ho/rekon/membership/match", {
        method: "POST",
        body: JSON.stringify({ topup_keys: tops.map((t) => t.ref_key), log_ids: notas.map((n) => Number(n.ref_key)), debit_account_id: Number(debit), credit_account_id: Number(credit) }),
      });
      setDlg(false);
      clear();
      onChanged(`Pemakaian saldo dicocokkan: Rp ${rp(r?.total ?? totals.nota)}. Jurnalnya ada di Hasil Rekonsiliasi › Membership.`);
      load();
    } catch (e) {
      setDlgErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cards = [
    { l: "Saldo member tersedia", v: `Rp ${rp(s?.saldo_tersedia)}`, sub: "dari top up yang sudah matched", tone: "text-sky-700" },
    { l: "Nota potong saldo", v: rp(s?.nota_count), sub: `Rp ${rp(s?.nota_total)} · belum dijurnal`, tone: "text-amber-600" },
    { l: "Sudah dijurnal", v: `Rp ${rp(s?.sudah_dijurnal)}`, sub: "pendapatan dari saldo member", tone: "text-success-600" },
    { l: "Sebagian terpakai", v: rp(s?.sebagian), sub: "top up dengan sisa saldo", tone: "text-slate-800" },
    { l: "Habis terpakai", v: rp(s?.habis), sub: "sisa saldo Rp 0", tone: "text-slate-800" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand-200 bg-brand-50/60 px-4 py-2.5">
        <p className="text-xs font-semibold text-success-900">Step 2 · Pemakaian saldo membership: centang nota satu tanggal di kiri dan top up di kanan, lalu cocokkan.</p>
        <button type="button" onClick={onExit} className="rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-xs font-bold text-brand-800 hover:bg-brand-50">‹ Kembali ke mutasi bank</button>
      </div>
      {error && <p className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"><HiOutlineExclamationTriangle className="h-4 w-4" /> {error} <button type="button" onClick={load} className="ml-auto underline">Coba lagi</button></p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {cards.map((c) => (
          <div key={c.l} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{c.l}</p>
            <p className={cn("mt-1 text-xl font-extrabold tabular-nums", c.tone)}>{loading && !data ? "…" : c.v}</p>
            <p className="mt-0.5 text-[10px] leading-snug text-slate-400">{c.sub}</p>
          </div>
        ))}
      </div>

      <div className="flex rounded-xl border border-slate-200 bg-white p-0.5 xl:hidden">
        {[["L", "Transaksi Laundry Terpakai"], ["R", "Mutasi Saldo Membership"]].map(([k, l]) => <button key={k} type="button" onClick={() => setPane(k)} className={cn("flex-1 rounded-[10px] px-3 py-2 text-xs font-semibold", pane === k ? "bg-brand-600 text-white" : "text-slate-600")}>{l}</button>)}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className={cn("flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:flex", pane === "L" ? "flex" : "hidden")}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div><h2 className="text-sm font-extrabold text-slate-900">Transaksi Laundry Terpakai</h2><p className="text-[11px] text-slate-400">Nota dari POS yang dibayar potong saldo member · satu tanggal</p></div>
            <div className="relative"><HiOutlineMagnifyingGlass className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={qL} onChange={(e) => setQL(e.target.value)} placeholder="Cari nota, pelanggan" className={cn(inputCls, "w-44 pl-7")} /></div>
          </div>
          {!(loading && !data) && L.length === 0 ? (
            <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><HiOutlineDocumentText className="h-7 w-7" /></span>
              <p className="mt-4 text-sm font-bold text-slate-800">{qL ? "Nota tidak ditemukan" : "Belum ada nota potong saldo"}</p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">{qL ? "Coba kata kunci lain." : "Nota yang dibayar potong saldo member pada periode ini akan muncul di sini. Ubah periode di filter bila perlu."}</p>
            </div>
          ) : (<>
          <div className="max-h-[440px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50"><tr><th className="w-8 px-3 py-2.5" /><th className={thCls}>Tgl</th><th className={thCls}>No. Nota / Pelanggan</th><th className={thCls}>Metode</th><th className={cn(thCls, "text-right")}>Nominal</th><th className={thCls}>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data ? Array.from({ length: 5 }).map((_, i) => <tr key={i}>{Array.from({ length: 6 }).map((__, j) => <td key={j} className="px-3 py-3"><div className="h-3 animate-pulse rounded bg-slate-100" /></td>)}</tr>) : L.map((n) => (
                  <tr key={n.ref_key} onClick={() => toggle(setSelL, n.ref_key)} className={cn("cursor-pointer hover:bg-slate-50", selL.has(n.ref_key) && "bg-brand-50")}>
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="h-4 w-4 accent-brand-600" aria-label={`Pilih ${n.nota}`} checked={selL.has(n.ref_key)} onChange={() => toggle(setSelL, n.ref_key)} /></td>
                    <td className="whitespace-nowrap px-2 py-2.5 align-top text-slate-500">{dm(n.date)}</td>
                    <td className="max-w-[240px] px-2 py-2.5">
                      <div className="font-mono text-[11px] font-semibold text-slate-700">{n.nota}</div>
                      <div className="truncate text-slate-500" title={n.customer}>{n.customer || "-"}</div>
                      <span className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{n.outlet_name}</span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 align-top text-slate-600">{n.method}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right align-top font-semibold tabular-nums">Rp {rp(n.amount)}</td>
                    <td className="px-2 py-2.5 align-top"><span className="whitespace-nowrap rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">Belum dijurnal</span>{n.piutang && <span title={`Nota dibuat ${dmy(n.nota_date)}: pelunasan piutang`} className="ml-1 whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">Pelunasan</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-400">{L.length} nota</div>
          </>)}
        </section>

        <section className={cn("flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:flex", pane === "R" ? "flex" : "hidden")}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div><h2 className="text-sm font-extrabold text-slate-900">Mutasi Saldo Membership</h2><p className="text-[11px] text-slate-400">Top up yang sudah matched di Step 1 · sisa saldo per top up</p></div>
            <div className="flex items-center gap-2">
              <div className="relative"><HiOutlineMagnifyingGlass className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={qR} onChange={(e) => setQR(e.target.value)} placeholder="Cari referensi, member" className={cn(inputCls, "w-44 pl-7")} /></div>
              <select value="member" onChange={(e) => { if (e.target.value === "bank") onExit(); }} className={inputCls} aria-label="Sisi kanan"><option value="bank">Mutasi Bank</option><option value="member">Membership</option></select>
            </div>
          </div>
          {!(loading && !data) && R.length === 0 ? (
            <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><HiOutlineBanknotes className="h-7 w-7" /></span>
              <p className="mt-4 text-sm font-bold text-slate-800">{qR ? "Top up tidak ditemukan" : "Belum ada top up yang matched"}</p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">{qR ? "Coba kata kunci lain." : "Cocokkan top up dengan mutasi bank dulu (Step 1, Jenis: Top Up Membership). Setelah matched, saldonya muncul di sini."}</p>
            </div>
          ) : (<>
          <div className="max-h-[440px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50"><tr><th className="w-8 px-3 py-2.5" /><th className={thCls}>Tgl Top Up</th><th className={thCls}>Referensi / Member</th><th className={cn(thCls, "text-right")}>Saldo</th><th className={cn(thCls, "text-right")}>Terpakai</th><th className={cn(thCls, "text-right")}>Sisa</th><th className={thCls}>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data ? Array.from({ length: 5 }).map((_, i) => <tr key={i}>{Array.from({ length: 7 }).map((__, j) => <td key={j} className="px-3 py-3"><div className="h-3 animate-pulse rounded bg-slate-100" /></td>)}</tr>) : R.map((t) => {
                  const spent = t.remaining <= TOL;
                  return (
                    <tr key={t.ref_key} onClick={() => !spent && toggle(setSelR, t.ref_key)} className={cn(spent ? "opacity-60" : "cursor-pointer hover:bg-slate-50", selR.has(t.ref_key) && "bg-brand-50")}>
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" disabled={spent} className="h-4 w-4 accent-brand-600" aria-label={`Pilih ${t.code}`} checked={selR.has(t.ref_key)} onChange={() => toggle(setSelR, t.ref_key)} /></td>
                      <td className="whitespace-nowrap px-2 py-2.5 align-top text-slate-500">{dm(t.date)}</td>
                      <td className="max-w-[220px] px-2 py-2.5">
                        <div className="font-mono text-[11px] font-semibold text-slate-700">{t.code}</div>
                        <div className="truncate text-slate-500" title={t.customer}>{t.customer || "-"}</div>
                        <span className="mt-0.5 inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">Matched Step 1</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right align-top tabular-nums">{rp(t.saldo)}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right align-top tabular-nums">{rp(t.used)}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right align-top font-semibold tabular-nums text-sky-700">{rp(t.remaining)}</td>
                      <td className="px-2 py-2.5 align-top"><span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold", STATUS_TONE[t.status] || "bg-slate-100 text-slate-600")}>{t.status}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-400">{R.length} top up</div>
          </>)}
        </section>
      </div>

      <div className="sticky bottom-3 z-20 rounded-2xl border border-brand-200 bg-white p-3 shadow-xl">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div><span className="text-slate-400">Nota dipilih</span> <b className="tabular-nums text-slate-800">{notas.length} · Rp {rp(totals.nota)}</b>{notas[0] && <span className="ml-1 text-slate-400">({dm(notas[0].date)})</span>}</div>
          <div><span className="text-slate-400">Saldo membership dipilih</span> <b className="tabular-nums text-slate-800">{tops.length} · sisa Rp {rp(totals.dep)}</b></div>
          <div><span className="text-slate-400">Sisa saldo setelah dipakai</span> <b className="tabular-nums text-sky-700">Rp {rp(totals.after)}</b><span className="ml-1.5 text-[10px] font-semibold text-slate-400">(tetap di rekonsiliasi membership)</span></div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button type="button" onClick={clear} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal pilih</button>
            <button type="button" disabled={!canMatch} onClick={openDialog} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">Cocokkan</button>
          </div>
        </div>
        <p className={cn("mt-1.5 text-[11px]", hint && (notas.length || tops.length) ? "font-bold text-rose-600" : "text-slate-400")}>{hint}</p>
      </div>

      {dlg && <ConfirmUse notas={notas} tops={tops} accounts={accounts} debit={debit} setDebit={setDebit} credit={credit} setCredit={setCredit} totals={totals} onConfirm={confirm} onClose={() => setDlg(false)} busy={busy} error={dlgErr} />}
    </div>
  );
}
