import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckList, CheckOne, FilterSection } from "../../../components/ui/FilterSections";
import { methodLabel } from "../../../lib/methodLabel";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { HiOutlineArrowUpTray, HiOutlineBanknotes, HiOutlineCheckCircle, HiOutlineChevronDown, HiOutlineChevronRight, HiOutlineClock, HiOutlineDocumentText, HiOutlineExclamationTriangle, HiOutlineMagnifyingGlass, HiOutlinePhoto, HiOutlineScale, HiOutlineSparkles, HiOutlineXMark, HiOutlineDocumentArrowUp } from "react-icons/hi2";
import { api, apiFileUrl } from "../../../lib/api";
import ImageDialog from "../../../components/ui/ImageDialog";
import useReloadOnReturn from "../../../lib/useReloadOnReturn";
import { hasMemberDeposit, hasOutlets } from "../../../lib/business";
import PeriodPicker from "../../../components/ui/PeriodPicker";
import { defaultPeriod, periodChanged, periodLabel, periodRange, yesterdayWib } from "../../../lib/period";
import { todayWib } from "../../../lib/cutoff";
import NotaModal from "../../../components/NotaModal";
import { FieldMultiSelect, FieldSelect, HeaderActions, MoreFilters, PrimaryButton, RefreshButton } from "../../../components/ui/PageHeader";
import ImportMutasi from "./ImportMutasi";
import DepositMode from "./DepositMode";
import MembershipMode from "./MembershipMode";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "-");
const TOL = 1;
const inputCls = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const thCls = "px-2 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500";

// Istilah status dipertahankan (pengguna Finance); ikon agar tidak hanya warna
const STATUS = {
  Matched: ["✓ Matched", "border-success-200 bg-success-50 text-success-700"],
  Unmatched: ["○ Unmatched", "border-slate-300 bg-slate-50 text-slate-600"],
  Partial: ["◐ Partially Matched", "border-sky-200 bg-sky-50 text-sky-700"],
  PendingBank: ["⏳ Pending Bank", "border-amber-200 bg-amber-50 text-amber-700"],
  Difference: ["⚠ Difference", "border-rose-200 bg-rose-50 text-rose-700"],
  Explained: ["✎ Explained", "border-orange-200 bg-orange-50 text-orange-700"],
  Reviewed: ["✔✔ Reviewed", "border-indigo-200 bg-indigo-50 text-indigo-700"],
};
const ALLOC_LABEL = { BANK_CHARGE: "Bank Charge (MDR)", PIUTANG: "Piutang", DEPOSIT: "Deposit", PELUNASAN: "Pelunasan" };
const Badge = ({ s, resolved, alloc }) => (
  <span className="inline-flex flex-col items-start gap-0.5">
    <span className={cn("whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-bold", STATUS[s]?.[1])}>{STATUS[s]?.[0] || s}</span>
    {s === "Difference" && <span className={cn("text-[10px] font-semibold", alloc || resolved ? "text-slate-500" : "text-rose-500")}>{alloc ? ALLOC_LABEL[alloc] : resolved ? "sudah dijelaskan" : "belum dialokasikan"}</span>}
  </span>
);
const DONE = ["Matched", "Reviewed", "Explained"];
const keyOf = (it) => `${it.ref_type}:${it.ref_key}`;

// Kotak "Dipilih": baris yang dicentang selalu tampil di atas daftar (di luar area gulir), lengkap dengan tombol lepas
function SelectedBox({ rows, onRemove, total }) {
  if (!rows.length) return null;
  return (
    <div className="border-b border-brand-200 bg-brand-50/70 px-4 py-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-brand-800">
        <span>Dipilih ({rows.length})</span>
        <span className="tabular-nums">Total Rp {rp(total)}</span>
      </div>
      <ul className="max-h-28 space-y-1 overflow-y-auto pr-1">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2 rounded-lg border border-brand-200 bg-white px-2.5 py-1.5 text-[11px]">
            <span className="shrink-0 tabular-nums text-slate-400">{dm(r.date)}</span>
            <span className="min-w-0 flex-1 truncate font-semibold text-slate-700" title={r.title}>{r.title}</span>
            {r.sub && <span className="hidden shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 sm:inline">{r.sub}</span>}
            <span className="shrink-0 font-bold tabular-nums text-slate-800">Rp {rp(r.amount)}</span>
            <button type="button" onClick={() => onRemove(r.key)} aria-label={`Lepas ${r.title}`} className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><HiOutlineXMark className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Ikon di pojok kanan atas card ringkasan
const CardIcon = ({ icon: Icon, cls }) => (
  <span aria-hidden="true" className={cn("pointer-events-none absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-xl", cls)}><Icon className="h-5 w-5" /></span>
);

function Skeleton({ cols }) {
  return Array.from({ length: 5 }).map((_, i) => (
    <tr key={i}>{Array.from({ length: cols }).map((__, j) => <td key={j} className="px-3 py-3"><div className="h-3 animate-pulse rounded bg-slate-100" /></td>)}</tr>
  ));
}

// Dialog Konfirmasi Matching & Alokasi (dua sisi): kiri transaksi internal, kanan mutasi bank.
//   Uang bank KURANG (selisih bertanda minus): alokasikan ke Bank Charge atau Piutang.
//   Uang bank LEBIH (selisih bertanda plus)   : alokasikan ke Deposit atau Pelunasan kekurangan sebelumnya.
function ConfirmMatch({ internal, bank, mode, onMode, categories, catsLoading, picks, setPicks, expl, setExpl, totals, alloc, setAlloc, openPiutang, kasir, moveInfo, moves, setMoves, onConfirm, onClose, busy, error }) {
  // Pindah bank: tiap cabang yang dicentang harus punya akun debit & kredit yang berbeda
  const moveOk = !(moveInfo?.needed || []).length || moveInfo.needed.every((n) => { const v = moves[n.outlet_id]; return !v?.on || (v.debit && v.credit && v.debit !== v.credit); });
  const dir = bank[0] && bank[0].amount < 0 ? "DR" : "CR";
  const ready = bank.every((b) => picks[b.id]);
  const equal = Math.abs(totals.diff) <= TOL;
  const short = totals.diff > TOL; // internal lebih besar → uang masuk kurang
  const gap = Math.abs(totals.diff);
  const canAlloc = dir === "CR" && !equal;
  const onlineOnly = internal.length > 0 && internal.every((i) => i.ref_type === "POS_ONLINE");
  const mdrText = `Potongan MDR ${[...new Set(internal.map((i) => methodLabel(i.method)))].join("/")}`;
  const picked = openPiutang.find((p) => p.match_id === Number(alloc.ref));
  const allocOk = !canAlloc || (alloc.type && (alloc.type !== "PIUTANG" || alloc.party.trim()) && (alloc.type !== "PELUNASAN" || (picked && gap <= picked.remaining + TOL)));
  const piutangLabel = onlineOnly ? "pelanggan / pihak terkait" : "kasir / pelanggan";
  const topupOnly = internal.length > 0 && internal.every((i) => i.ref_type === "POS_TOPUP"); // kategori rekonsiliasi: Top Up Membership
  const topBonus = internal.reduce((s, i) => s + (Number(i.topup?.bonus) || 0), 0);
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-800">
              Konfirmasi Matching & Alokasi
              {!equal && <span className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold", short ? "bg-rose-50 text-rose-600" : "bg-brand-50 text-brand-700")}>{short ? "Selisih −" : "Selisih +"}</span>}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">Metode pembayaran dan penyelesaian selisih ditentukan di sini. Belum disimpan sebelum dikonfirmasi.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Transaksi internal ({internal.length})</p>
              <ul className="space-y-1">{internal.map((i) => <li key={keyOf(i)} className="flex justify-between gap-2"><span className="truncate font-mono text-[11px]">{i.ref}</span><span className="tabular-nums font-semibold">Rp {rp(i.remaining)}</span></li>)}</ul>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Mutasi bank ({bank.length})</p>
              <ul className="space-y-2">
                {bank.map((b) => (
                  <li key={b.id}>
                    <div className="flex justify-between gap-2"><span className="truncate font-mono text-[11px]">{b.recon_code || `#${b.id}`}</span><span className="tabular-nums font-semibold">Rp {rp(b.remaining)}</span></div>
                    <select value={picks[b.id] || ""} onChange={(e) => setPicks((p) => ({ ...p, [b.id]: e.target.value }))} className={cn(inputCls, "mt-1 w-full")} aria-label={`Metode Pembayaran ${b.recon_code || b.id}`}>
                      <option value="">{catsLoading ? "Memuat metode..." : "Pilih Metode Pembayaran *"}</option>
                      {categories.map((c) => <option key={c.code} value={c.code}>{topupOnly && /potong saldo/i.test(c.label) ? "Membership" : c.label}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {topupOnly && (
            <div className="space-y-2">
              <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-brand-800">Kategori rekonsiliasi</p>
                <p className="mt-0.5 text-sm font-extrabold text-slate-800">Top Up Membership</p>
                <p className="mt-0.5 text-[10px] text-slate-500">Setelah dikonfirmasi, top up ini masuk ke daftar Mutasi Saldo Membership untuk pemakaian saldo.</p>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <p className="bg-slate-50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Jurnal yang akan dibuat (saat Transfer to GL)</p>
                <table className="w-full text-left text-[11px]">
                  <thead><tr className="border-b border-slate-100"><th className={thCls}>Akun</th><th className={cn(thCls, "text-right")}>Debit</th><th className={cn(thCls, "text-right")}>Kredit</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr><td className="px-2 py-1.5 font-semibold text-slate-700">Bank (rekening mutasi)</td><td className="px-2 py-1.5 text-right tabular-nums">Rp {rp(totals.bank)}</td><td className="px-2 py-1.5 text-right text-slate-300">—</td></tr>
                    {topBonus > 0 && <tr><td className="px-2 py-1.5 font-semibold text-slate-700">6-2410 Beban Bonus Deposit</td><td className="px-2 py-1.5 text-right tabular-nums">Rp {rp(topBonus)}</td><td className="px-2 py-1.5 text-right text-slate-300">—</td></tr>}
                    <tr><td className="px-2 py-1.5 pl-5 font-semibold text-slate-700">2-1200 Deposit Member (saldo member)</td><td className="px-2 py-1.5 text-right text-slate-300">—</td><td className="px-2 py-1.5 text-right tabular-nums">Rp {rp(totals.internal + topBonus)}</td></tr>
                  </tbody>
                </table>
              </div>
              {topBonus > 0 && <p className="rounded-xl border border-success-200 bg-success-50 p-3 text-[11px] font-semibold text-success-800">Top up ini mendapat bonus Rp {rp(topBonus)}. Pencocokan tetap sebesar uang masuk Rp {rp(totals.internal)}; bonus dicatat sebagai Beban Bonus Deposit, dan saldo member menjadi Rp {rp(totals.internal + topBonus)}.</p>}
            </div>
          )}

          {/* Ringkasan: total nota, total uang masuk, selisih (minus bila uang masuk kurang) */}
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5"><div><p className="font-bold text-slate-700">Total Nota</p><p className="text-[10px] text-slate-400">Transaksi internal / POS</p></div><p className="text-sm font-extrabold tabular-nums text-slate-800">Rp {rp(totals.internal)}</p></div>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5"><div><p className="font-bold text-slate-700">Total Uang Masuk</p><p className="text-[10px] text-slate-400">Mutasi bank</p></div><p className="text-sm font-extrabold tabular-nums text-slate-800">Rp {rp(totals.bank)}</p></div>
            <div className={cn("flex items-center justify-between px-4 py-2.5", equal ? "bg-brand-50/60" : short ? "bg-rose-50/60" : "bg-brand-50/60")}>
              <p className="flex items-center gap-2 font-bold text-slate-700">Selisih {!equal && <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", short ? "bg-rose-100 text-rose-700" : "bg-brand-100 text-brand-700")}>{short ? "Kurang" : "Lebih"}</span>}</p>
              <p className={cn("text-base font-extrabold tabular-nums", equal ? "text-success-700" : short ? "text-rose-600" : "text-brand-700")}>{equal ? "Rp 0" : short ? `−Rp ${rp(gap)}` : `+Rp ${rp(gap)}`}</p>
            </div>
          </div>

          {!catsLoading && categories.length === 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] font-semibold text-amber-900">
              Belum ada Metode Pembayaran untuk {dir === "CR" ? "uang masuk" : "uang keluar"}. Tambahkan dulu di{" "}
              <Link to="/finance-ho/pengaturan/metode-pembayaran" state={{ newTab: true }} className="underline">Pengaturan › Metode Pembayaran</Link>, lalu kembali ke sini.
            </p>
          )}

          {(moveInfo?.needed || []).length > 0 && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
              <p className="font-bold text-sky-900">Uang masuk ke rekening cabang lain</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-sky-800">Pendapatan tetap milik cabang nota. Yang dipindah hanya catatan banknya, supaya saldo bank di jurnal sama dengan rekening koran{moveInfo.bank_label ? ` (${moveInfo.bank_label})` : ""}.</p>
              {moveInfo.needed.map((n) => {
                const v = moves[n.outlet_id] || {};
                const amt = internal.filter((i) => i.ref_type === "POS_TRF" && Number(i.outlet_id) === n.outlet_id).reduce((s, i) => s + i.remaining, 0);
                const set = (patch) => setMoves((m) => ({ ...m, [n.outlet_id]: { ...m[n.outlet_id], ...patch } }));
                const opts = (moveInfo.accounts || []).map((a) => <option key={a.id} value={String(a.id)}>{a.code} · {a.name}</option>);
                return (
                  <div key={n.outlet_id} className="mt-3 rounded-lg border border-sky-100 bg-white p-3">
                    <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
                      <input type="checkbox" checked={Boolean(v.on)} onChange={(e) => set({ on: e.target.checked })} className="h-3.5 w-3.5 accent-brand-600" />
                      Catat jurnal pindah bank · nota {n.outlet_name} · Rp {rp(amt)}
                    </label>
                    {v.on && (
                      <div className="mt-2 grid gap-2 md:grid-cols-2">
                        <label className="text-[11px] font-semibold text-slate-600">Debit (bank tempat uang masuk)
                          <select value={v.debit || ""} onChange={(e) => set({ debit: e.target.value })} className={cn(inputCls, "mt-1 w-full")}>{opts}</select>
                        </label>
                        <label className="text-[11px] font-semibold text-slate-600">Kredit (bank yang didebit jurnal POS)
                          <select value={v.credit || ""} onChange={(e) => set({ credit: e.target.value })} className={cn(inputCls, "mt-1 w-full")}>{opts}</select>
                        </label>
                      </div>
                    )}
                    {v.on && v.debit && v.debit === v.credit && <p className="mt-1.5 text-[11px] font-semibold text-rose-600">Akun debit dan kredit tidak boleh sama.</p>}
                    <p className="mt-1.5 text-[10px] text-slate-400">Jurnalnya dibuat di Hasil Rekonsiliasi saat Transfer to GL. Nominal mengikuti nota yang dicocokkan.</p>
                  </div>
                );
              })}
            </div>
          )}

          {equal ? (
            <p className="rounded-xl border border-success-200 bg-success-50/60 p-3 font-semibold text-success-800">✓ Total sama. Pencocokan penuh.</p>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <p className="font-semibold text-amber-900">Ada selisih Rp {rp(gap)} ({short ? "uang masuk kurang dari nota" : "uang masuk lebih besar dari nota"}). Alokasikan selisih ini ke akun di bawah.</p>
              {canAlloc && (
                <div className="mt-3 space-y-3 border-t border-amber-200/70 pt-3">
                  <p className="font-bold text-amber-900">{short ? "Penyelesaian selisih kurang" : "Alokasi kelebihan dana"}</p>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="text-[11px] font-semibold text-slate-600">{short ? "Dibebankan ke *" : "Dialokasikan ke *"}
                      <select value={alloc.type} onChange={(e) => setAlloc({ type: e.target.value, party: "", ref: "" })} className={cn(inputCls, "mt-1 w-full")}>
                        <option value="" disabled hidden>Pilih...</option>
                        {short ? (
                          <>
                            <option value="BANK_CHARGE">Bank Charge — biaya admin / MDR</option>
                            <option value="PIUTANG">Piutang — ditagih ke {piutangLabel}</option>
                          </>
                        ) : (
                          <>
                            {hasMemberDeposit() && <option value="DEPOSIT">Deposit / uang lebih — disimpan sebagai saldo</option>}
                            <option value="PELUNASAN">Pelunasan kekurangan sebelumnya — tutup piutang lama</option>
                          </>
                        )}
                      </select>
                    </label>
                    {alloc.type === "PIUTANG" && (
                      <label className="text-[11px] font-semibold text-slate-600">Pihak piutang *
                        <input list="rekon-kasir" value={alloc.party} onChange={(e) => setAlloc({ ...alloc, party: e.target.value })} placeholder={onlineOnly ? "Nama pelanggan / pihak" : "Pilih kasir atau ketik nama"} className={cn(inputCls, "mt-1 w-full")} />
                        <datalist id="rekon-kasir">{(kasir || []).map((k) => <option key={k} value={k} />)}</datalist>
                        <span className="mt-1 block text-[10px] font-normal text-slate-400">Pakai nama yang sama setiap kali agar utang orang ini bisa ditelusuri dan dilunasi nanti.</span>
                      </label>
                    )}
                    {alloc.type === "PELUNASAN" && (
                      <label className="text-[11px] font-semibold text-slate-600">Kekurangan yang dilunasi *
                        <select value={alloc.ref} onChange={(e) => setAlloc({ ...alloc, ref: e.target.value })} className={cn(inputCls, "mt-1 w-full")}>
                          <option value="">{openPiutang.length ? "Pilih kekurangan..." : "Belum ada kekurangan terbuka"}</option>
                          {[["Cabang ini", openPiutang.filter((p) => p.same_outlet)], ["Cabang lain", openPiutang.filter((p) => !p.same_outlet)]].filter(([, l]) => l.length).map(([g, l]) => (
                            <optgroup key={g} label={g}>
                              {l.map((p) => <option key={p.match_id} value={p.match_id}>{p.code} · {dm(p.created)} · {p.party || p.outlet_name || "-"} · sisa Rp {rp(p.remaining)}{p.party_total > p.remaining ? ` (total utang ${p.party || "pihak ini"} Rp ${rp(p.party_total)})` : ""}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {alloc.type === "PIUTANG" && <p className="rounded-lg bg-amber-100/70 p-2.5 text-[11px] font-semibold text-amber-900">Terdapat selisih sebesar Rp {rp(gap)}. Akan otomatis masuk ke akun piutang.</p>}
                  {alloc.type === "BANK_CHARGE" && <p className="rounded-lg bg-amber-100/70 p-2.5 text-[11px] font-semibold text-amber-900">Selisih Rp {rp(gap)} dicatat sebagai biaya bank (Beban Administrasi / MDR).</p>}
                  {alloc.type === "DEPOSIT" && <p className="rounded-lg bg-brand-100/70 p-2.5 text-[11px] font-semibold text-brand-900">Kelebihan Rp {rp(gap)} dicatat sebagai deposit (kewajiban), bukan pendapatan.</p>}
                  {alloc.type === "PELUNASAN" && picked && gap > picked.remaining + TOL && <p className="rounded-lg bg-rose-100/70 p-2.5 text-[11px] font-semibold text-rose-800">Kelebihan lebih besar dari sisa kekurangan (Rp {rp(picked.remaining)}). Pilih kekurangan lain atau alokasikan ke Deposit.</p>}
                  <label className="block text-[11px] font-semibold text-slate-600">Remark selisih <span className="font-normal text-slate-400">(opsional)</span>
                    <textarea rows={2} value={expl} onChange={(e) => setExpl(e.target.value)} placeholder={short ? "Mis. Setoran tunai kurang, sisa Rp 496.260 belum disetor kasir. Akan disetor susulan." : "Mis. Setoran susulan kekurangan shift sore 12 Nov (Kasir Rizky)."} className={cn(inputCls, "mt-1 w-full resize-none")} />
                  </label>
                  {onlineOnly && short && alloc.type === "BANK_CHARGE" && (
                    <button type="button" onClick={() => setExpl(mdrText)} className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100">Isi remark: {mdrText}</button>
                  )}
                </div>
              )}
              {!canAlloc && dir === "DR" && (
                <div className="mt-3 border-t border-amber-200/70 pt-3">
                  <p className="font-semibold text-amber-900">Penjelasan selisih <span className="font-normal text-amber-700">(boleh diisi nanti)</span></p>
                  <input value={expl} onChange={(e) => setExpl(e.target.value)} placeholder="Jelaskan selisih" className={cn(inputCls, "mt-1.5 w-full")} />
                </div>
              )}
            </div>
          )}
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/50 px-6 py-4">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="button" disabled={!ready || busy || !allocOk || !moveOk} onClick={onConfirm} className="rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">
            {busy ? "Menyimpan..." : "Konfirmasi Pencocokan"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function Detail({ target, onClose, onChanged }) {
  const [matches, setMatches] = useState([]);
  const [explain, setExplain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirmUndo, setConfirmUndo] = useState(null);
  const [pays, setPays] = useState(null); // nota di balik baris internal (+ foto bukti)
  const [nota, setNota] = useState(null);
  const [photo, setPhoto] = useState(null);
  const proofSrc = (u) => (u && u.startsWith("/api/") ? apiFileUrl(u) : u);
  const x = target.row;
  useEffect(() => {
    if (target.side !== "L" || !["POS_CASH", "POS_TRF", "POS_ONLINE", "POS_TOPUP"].includes(x.ref_type)) return undefined;
    let alive = true;
    setPays(null);
    api(`/finance-ho/rekon/workspace/internal-detail?ref_type=${encodeURIComponent(x.ref_type)}&ref_key=${encodeURIComponent(x.ref_key)}`).then((r) => alive && setPays(r)).catch(() => alive && setPays({ payments: [] }));
    return () => { alive = false; };
  }, [target.side, x.ref_type, x.ref_key]);
  useEffect(() => {
    let alive = true;
    Promise.all((x.match_ids || []).map((id) => api(`/finance-ho/rekon/workspace/match/${id}`).catch(() => null))).then((r) => alive && setMatches(r.filter(Boolean)));
    return () => { alive = false; };
  }, [x]);
  const act = async (fn) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const kv = (k, v) => <div className="flex justify-between gap-4 border-b border-slate-100 py-2"><span className="shrink-0 text-slate-400">{k}</span><span className="text-right font-semibold text-slate-700">{v}</span></div>;
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 className="text-base font-bold text-slate-800">{target.side === "L" ? "Detail transaksi internal" : "Detail mutasi bank"}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-y-auto p-6 text-xs">
          <div className="flex items-center justify-between"><span className="font-mono text-sm font-bold text-slate-800">{target.side === "L" ? x.ref : x.recon_code || `#${x.id}`}</span><Badge s={x.status} resolved={x.resolved} alloc={x.alloc_type} /></div>
          {target.side === "L" ? (
            <div>
              {kv("Tanggal", dm(x.date) + "/" + (x.date || "").slice(0, 4))}{x.cx_notes > 0 && kv("Cleanox / Karpet", `${x.cx_notes} nota · Rp ${rp(x.cx_amount)} (total pembayaran nota yang memuat item tersebut)`)}{kv("Cabang", x.outlet_name)}{kv("Keterangan", x.desc)}{kv("Metode", methodLabel(x.method))}
              {kv("Nominal", `Rp ${rp(x.amount)}`)}{x.used > 0 && kv("Sudah dicocokkan", `Rp ${rp(x.used)} (sisa Rp ${rp(x.remaining)})`)}{kv("Sumber data", x.source)}
              {x.children?.length > 0 && kv("Tahap sebelumnya", x.children.map((c, i) => <span key={i} className="block">{c}</span>))}
              {x.pos_diff ? kv("Selisih dengan POS", `Rp ${rp(x.pos_diff)}`) : null}
              {x.category && kv("Metode Pembayaran", x.category)}
              {(x.pairs || []).length > 0 && kv("Pasangan di bank", x.pairs.map((p, i) => <span key={i} className="block">{p.bank_label} · {p.recon_code || `#${p.statement_id}`} · {dm(p.date)} · Rp {rp(p.amount)}</span>))}
            </div>
          ) : (
            <div>
              {kv("Tanggal", dm(x.date) + "/" + (x.date || "").slice(0, 4))}{kv("Rekon Code (sistem)", <span className="font-mono">{x.recon_code || "-"}</span>)}
              {kv("Keterangan", <span className="whitespace-pre-line">{x.description_full || x.description}</span>)}{kv("Kode transaksi bank", x.bank_code || "-")}
              {kv("Debit", x.debit ? `Rp ${rp(x.debit)}` : "-")}{kv("Kredit", x.credit ? `Rp ${rp(x.credit)}` : "-")}{x.balance != null && kv("Saldo", `Rp ${rp(x.balance)}`)}
              {kv("Metode Pembayaran", x.payment_category || <span className="font-normal text-slate-400">belum dialokasikan</span>)}
              {x.source_payment_category && kv("Kategori Payment (Excel, metadata sumber)", x.source_payment_category)}
              {x.source_recon_code && kv("Rekon Code (Excel, metadata sumber)", x.source_recon_code)}
              {x.excel_row && kv("Sumber", `Baris Excel ${x.excel_row}${x.import_file_id ? ` · file #${x.import_file_id}` : ""}`)}
              {x.used > 0 && kv("Sudah dicocokkan", `Rp ${rp(x.used)} (sisa Rp ${rp(x.remaining)})`)}
            </div>
          )}
          {target.side === "L" && !pays && ["POS_CASH", "POS_TRF", "POS_ONLINE", "POS_TOPUP"].includes(x.ref_type) && (
            <div role="status" aria-live="polite">
              <p className="mb-1.5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
                Memuat nota di balik transaksi ini…
              </p>
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                {[0, 1, 2].map((i) => (
                  <li key={i} className="flex animate-pulse items-center gap-2 px-3 py-2">
                    <span className="h-10 w-10 shrink-0 rounded-lg bg-slate-100" />
                    <span className="min-w-0 flex-1 space-y-1.5"><span className="block h-2.5 w-2/3 rounded bg-slate-100" /><span className="block h-2 w-1/2 rounded bg-slate-100" /></span>
                    <span className="h-3 w-16 rounded bg-slate-100" />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {target.side === "L" && pays && pays.payments.length > 0 && (
            <div>
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Nota di balik transaksi ini ({pays.payments.length}{pays.truncated ? "+" : ""})</p>
              <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                {pays.payments.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 px-3 py-2">
                    {p.has_proof && p.proof ? (
                      <button type="button" onClick={() => setPhoto(proofSrc(p.proof))} className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-slate-200" title="Lihat bukti pembayaran"><img src={proofSrc(p.proof)} alt="" className="h-full w-full object-cover" loading="lazy" /></button>
                    ) : (
                      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-dashed", p.has_proof ? "border-brand-300 text-brand-600" : "border-slate-200 text-slate-300")} title={p.has_proof ? "Ada foto bukti (alamat server foto belum diatur)" : "Tidak ada foto bukti"}><HiOutlinePhoto className="h-4 w-4" /></span>
                    )}
                    <button type="button" onClick={() => setNota(p.transaction_id)} className="min-w-0 flex-1 text-left">
                      <p className="truncate font-mono text-[11px] font-bold text-brand-700 hover:underline">{p.order_no}</p>
                      <p className="truncate text-[11px] text-slate-500">{p.time} · {methodLabel(p.method)}{p.customer ? ` · ${p.customer}` : ""}{p.label && <span className="ml-1.5 rounded bg-fuchsia-100 px-1.5 py-0.5 text-[10px] font-bold text-fuchsia-700">{p.label}</span>}</p>
                    </button>
                    <span className="shrink-0 font-semibold tabular-nums text-slate-700">Rp {rp(p.amount)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-[11px] text-slate-400">Klik nota untuk melihat rincian dan foto bukti pembayaran.</p>
            </div>
          )}
          {matches.map((m) => (
            <div key={m.match.id} className="rounded-xl border border-slate-200 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Pencocokan #{m.match.id} · {m.match.status === "MATCHED" ? "penuh" : m.match.status === "PARTIAL" ? "sebagian" : `dengan selisih Rp ${rp(Math.abs(m.match.difference))}`}</p>
              <ul className="mt-1 space-y-0.5">{m.items.map((i, k) => <li key={k} className="flex justify-between gap-2 text-[11px]"><span>{i.side === "BANK" ? "Bank" : "Internal"} · {i.ref_type} {i.ref_key}{i.category_label ? ` · ${i.category_label}` : ""}</span><span className="tabular-nums">Rp {rp(i.amount)}</span></li>)}</ul>
              {m.match.alloc_type && <p className="mt-1.5 rounded bg-slate-50 p-2 text-[11px] font-semibold text-slate-700">Alokasi selisih: {{ BANK_CHARGE: "Bank Charge", PIUTANG: `Piutang${m.match.alloc_party ? ` (${m.match.alloc_party})` : ""}`, DEPOSIT: "Deposit / uang lebih", PELUNASAN: `Pelunasan kekurangan #${m.match.alloc_ref_match_id || ""}` }[m.match.alloc_type]}</p>}
              {m.match.explanation && <p className="mt-1.5 rounded bg-orange-50 p-2 text-[11px] text-orange-800">Remark: {m.match.explanation}</p>}
              {m.match.status === "DIFF" && !m.match.explanation && (
                <div className="mt-2 flex gap-2">
                  <input value={explain} onChange={(e) => setExplain(e.target.value)} placeholder="Jelaskan selisih" className={cn(inputCls, "flex-1")} />
                  <button type="button" disabled={busy || !explain.trim()} onClick={() => act(() => api("/finance-ho/rekon/workspace/explain", { method: "POST", body: JSON.stringify({ match_id: m.match.id, text: explain }) }))} className="rounded-lg bg-orange-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-orange-700 disabled:opacity-40">Simpan</button>
                </div>
              )}
              {!m.match.undone_at && (
                <button type="button" disabled={busy} onClick={() => setConfirmUndo(m.match.id)} className="mt-2 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-bold text-rose-600 hover:bg-rose-50">Batalkan matching</button>
              )}
            </div>
          ))}
          {err && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{err}</p>}
          {x.legacy_matched && <p className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-500">Mutasi ini dicocokkan lewat pencocokan jurnal (tab Jurnal bank).</p>}
          <p className="rounded-xl bg-slate-50 p-3 text-[11px] text-slate-500">Mencocokkan belum membuat jurnal. Jurnal dibuat saat Transfer to GL di Hasil Rekonsiliasi. Kalau dibatalkan, data tidak hilang.</p>
        </div>
        <div className="flex justify-end border-t border-slate-100 bg-slate-50/50 px-6 py-4">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Tutup</button>
        </div>
        {nota && <NotaModal transactionId={nota} onClose={() => setNota(null)} />}
        {photo && <ImageDialog src={photo} alt="Bukti pembayaran" onClose={() => setPhoto(null)} />}
        {confirmUndo && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/90 p-6">
            <div className="max-w-sm text-center">
              <p className="text-sm font-bold text-slate-800">Batalkan pencocokan #{confirmUndo}?</p>
              <p className="mt-1 text-[11px] text-slate-500">Status kembali ke Pending Bank / Unmatched. Data sumber tidak berubah.</p>
              <div className="mt-4 flex justify-center gap-2">
                <button type="button" onClick={() => setConfirmUndo(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600">Tidak</button>
                <button type="button" onClick={() => { const id = confirmUndo; setConfirmUndo(null); act(() => api("/finance-ho/rekon/workspace/unmatch", { method: "POST", body: JSON.stringify({ match_id: id }) })); }} className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700">Ya, batalkan</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export default function Workspace({ focus }) {
  const [period, setPeriod] = useState(() => defaultPeriod({ mode: "date", from: yesterdayWib(), to: yesterdayWib() }));
  const range = periodRange(period);
  const [bankId, setBankId] = useState("ALL"); // ALL = Semua rekening
  const [outlet, setOutlet] = useState("");
  const [methods, setMethods] = useState([]); // Metode: boleh lebih dari satu
  const [alloc, setAlloc] = useState({ type: "", party: "", ref: "" });
  const [openPiutang, setOpenPiutang] = useState([]);
  const [kasir, setKasir] = useState([]);
  const [showImport, setShowImport] = useState(false);
  const [importFile, setImportFile] = useState(null); // file yang baru dipilih; modal import terbuka setelah file dipilih
  const importInput = useRef(null);
  const leftRef = useRef(null);
  const [statusF, setStatusF] = useState("PendingBank");
  const [allocF, setAllocF] = useState(""); // khusus Difference: BANK_CHARGE | PIUTANG | OTHER
  const [qL, setQL] = useState("");
  const [qR, setQR] = useState("");
  const [sortL, setSortL] = useState("old");
  const [sortR, setSortR] = useState("old");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selL, setSelL] = useState(new Set());
  const [selR, setSelR] = useState(new Set());
  const [open, setOpen] = useState(new Set());
  const [limitL, setLimitL] = useState(200);
  const [limitR, setLimitR] = useState(200);
  const [pane, setPane] = useState("L");
  const [depMode, setDepMode] = useState(false); // mode Deposit: nota ↔ deposit (bukan mutasi bank)
  const [memMode, setMemMode] = useState(false); // sisi kanan = Membership: pemakaian saldo top up (Step 2)
  const [jenis, setJenis] = useState(""); // Jenis: "" semua | SALES penjualan | TOPUP top up membership
  const [detail, setDetail] = useState(null);
  const [dlg, setDlg] = useState(null); // {mode}
  const [categories, setCategories] = useState([]);
  const [catsLoading, setCatsLoading] = useState(false);
  const [picks, setPicks] = useState({});
  const [moveInfo, setMoveInfo] = useState(null); // usulan pindah bank (nota transfer masuk rekening cabang lain)
  const [moves, setMoves] = useState({});
  const [expl, setExpl] = useState("");
  const [busy, setBusy] = useState(false);
  const [dlgErr, setDlgErr] = useState("");
  const [toast, setToast] = useState(null); // {msg, matchId}
  const toastTimer = useRef(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ from: range.from || "", to: range.to || "", status: statusF });
      if (bankId) qs.set("bank_account_id", bankId);
      if (outlet) qs.set("outlet", outlet);
      if (methods.length) qs.set("method", methods.join(","));
      if (jenis) qs.set("jenis", jenis);
      if (statusF === "Difference" && allocF) qs.set("alloc", allocF);
      const res = await api(`/finance-ho/rekon/workspace?${qs}`);
      if (my !== seq.current) return;
      setData(res);
      setError("");
    } catch (e) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [range.from, range.to, bankId, outlet, methods, statusF, allocF, jenis]);
  useEffect(() => { load(); }, [load]);
  useReloadOnReturn(load);

  // Datang dari Riwayat: atur filter supaya mutasinya tampil, lalu centang setelah datanya termuat
  const pending = useRef(null);
  useEffect(() => {
    if (!focus) return;
    const before = new Date(`${focus.date}T00:00:00Z`);
    before.setUTCDate(before.getUTCDate() - 1); // pemasukan biasanya sehari sebelum uangnya masuk bank
    pending.current = focus.id;
    setSelL(new Set()); setSelR(new Set());
    setDepMode(false); setStatusF("PendingBank"); setAllocF(""); setOutlet(""); setMethods([]); setQL(""); setQR("");
    setBankId(String(focus.bankId));
    setPeriod(defaultPeriod({ mode: "date", from: before.toISOString().slice(0, 10), to: focus.date }));
  }, [focus]);
  useEffect(() => {
    const id = pending.current;
    if (!id || loading) return;
    const row = (data?.bank_rows || []).find((b) => b.id === id);
    if (!row) return;
    pending.current = null;
    setSelR(new Set([id]));
    setPane("R");
    setLimitR((n) => Math.max(n, data.bank_rows.length));
    const best = (data.suggestions?.[id] || [])[0];
    if (best && best.score >= 60) setSelL(new Set(best.items.map((i) => `${i.ref_type}:${i.ref_key}`)));
    setTimeout(() => document.getElementById(`R-${id}`)?.scrollIntoView({ block: "center" }), 80);
  }, [data, loading]);

  const internal = data?.internal || [];
  const bankRows = data?.bank_rows || [];
  const sg = data?.suggestions || {};
  const sortFn = (mode, amt) => (a, b) => (mode === "big" ? amt(b) - amt(a) : a.date.localeCompare(b.date) || amt(b) - amt(a));
  const match = (s, q) => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase());
  // Kandidat pasangan untuk mutasi bank yang dicentang (kunci → skor), dihitung dulu agar bisa dipin di atas panel kiri
  const candScore = useMemo(() => {
    const m = new Map();
    [...selR].forEach((id) => (sg[id] || []).forEach((c) => c.items.forEach((it) => { const k = `${it.ref_type}:${it.ref_key}`; m.set(k, Math.max(m.get(k) || 0, c.score)); })));
    return m;
  }, [selR, sg]);
  const L = useMemo(() => {
    const list = internal.filter((x) => match(`${x.ref} ${x.desc} ${x.outlet_name} ${x.amount}${x.cx_notes ? " cleanox karpet" : ""}`, qL)).sort(sortFn(sortL, (x) => x.amount));
    if (!candScore.size) return list;
    // Pasangan langsung tampil di paling atas (skor tertinggi dulu), tanpa perlu menggulir
    const top = list.filter((x) => candScore.has(keyOf(x))).sort((a, b) => candScore.get(keyOf(b)) - candScore.get(keyOf(a)));
    return [...top, ...list.filter((x) => !candScore.has(keyOf(x)))];
  }, [internal, qL, sortL, candScore]);
  const R = useMemo(() => bankRows.filter((x) => match(`${x.description} ${x.recon_code || ""} ${x.amount}`, qR)).sort(sortFn(sortR, (x) => Math.abs(x.amount))), [bankRows, qR, sortR]);

  const cand = candScore;

  const selLRows = useMemo(() => internal.filter((x) => selL.has(keyOf(x))), [internal, selL]);
  const selRRows = useMemo(() => bankRows.filter((x) => selR.has(x.id)), [bankRows, selR]);
  const totals = useMemo(() => {
    const i = selLRows.reduce((s, x) => s + x.remaining, 0);
    const b = selRRows.reduce((s, x) => s + x.remaining, 0);
    return { internal: Math.round(i * 100) / 100, bank: Math.round(b * 100) / 100, diff: Math.round((i - b) * 100) / 100 };
  }, [selLRows, selRRows]);
  const ready = selLRows.length > 0 && selRRows.length > 0;
  const sameDir = selRRows.every((x) => x.amount > 0) || selRRows.every((x) => x.amount < 0);
  const equal = Math.abs(totals.diff) <= TOL;

  const toggleL = (it) => { if (it.matchable && it.remaining > TOL) setSelL((s) => { const n = new Set(s); n.has(keyOf(it)) ? n.delete(keyOf(it)) : n.add(keyOf(it)); return n; }); };
  const toggleR = (b) => {
    if (b.remaining <= TOL) return;
    setSelR((s) => { const n = new Set(s); n.has(b.id) ? n.delete(b.id) : n.add(b.id); return n; });
    // Pasangan terbaik di kiri langsung tampil di atas dan ikut dicentang bila yakin (skor ≥ 60)
    const best = (sg[b.id] || [])[0];
    if (best && best.score >= 60 && !selR.has(b.id) && selR.size === 0 && selL.size === 0) {
      setSelL(new Set(best.items.map((i) => `${i.ref_type}:${i.ref_key}`)));
    }
    setTimeout(() => { if (leftRef.current) leftRef.current.scrollTop = 0; }, 30);
  };
  const clear = useCallback(() => { setSelL(new Set()); setSelR(new Set()); }, []);

  const pickBest = () => {
    const last = selRRows[selRRows.length - 1];
    const best = (sg[last?.id] || [])[0];
    if (best) setSelL((s) => { const n = new Set(s); best.items.forEach((i) => n.add(`${i.ref_type}:${i.ref_key}`)); return n; });
  };
  // Auto match: menyiapkan pasangan kuat berikutnya (satu kandidat, skor ≥ 85). Kategori tetap dipilih user di dialog.
  const autoMatch = () => {
    const strong = bankRows.find((b) => b.remaining > TOL && (sg[b.id] || []).length === 1 && sg[b.id][0].score >= 85 && !selR.has(b.id));
    if (!strong) { setToast({ msg: "Tidak ada pasangan kuat lagi. Sisanya perlu dipilih manual." }); return; }
    setSelR(new Set([strong.id]));
    setSelL(new Set(sg[strong.id][0].items.map((i) => `${i.ref_type}:${i.ref_key}`)));
    document.getElementById(`R-${strong.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const openDialog = async (mode) => {
    setDlgErr("");
    setPicks({});
    setExpl("");
    setAlloc({ type: "", party: "", ref: "" });
    setDlg({ mode });
    setMoveInfo(null);
    setMoves({});
    const trfOutlets = [...new Set(selLRows.filter((i) => i.ref_type === "POS_TRF").map((i) => i.outlet_id).filter(Boolean))];
    const moveBank = selRRows[0]?.bank_account_id || Number(bankId);
    if (trfOutlets.length && moveBank && selRRows[0]?.amount > 0) {
      api(`/finance-ho/rekon/workspace/move-suggestion?bank_account_id=${moveBank}&outlets=${trfOutlets.join(",")}`)
        .then((r) => { setMoveInfo(r); setMoves(Object.fromEntries((r.needed || []).map((n) => [n.outlet_id, { on: true, debit: String(n.debit.account_id), credit: String(n.credit.account_id) }]))); })
        .catch(() => setMoveInfo(null));
    }
    const oid = selLRows[0]?.outlet_id || "";
    api(`/finance-ho/rekon/workspace/open-piutang?outlet=${oid}`).then((r) => setOpenPiutang(r.items || [])).catch(() => setOpenPiutang([]));
    api(`/finance-ho/rekon/workspace/parties?outlet=${oid}`).then((r) => setKasir(r.kasir || [])).catch(() => setKasir([]));
    setCatsLoading(true);
    try {
      const dir = selRRows[0]?.amount < 0 ? "DR" : "CR";
      const r = await api(`/finance-ho/rekon/workspace/categories?direction=${dir}`);
      setCategories(r.items);
    } catch (e) {
      setDlgErr(e.message);
    } finally {
      setCatsLoading(false);
    }
  };
  const showToast = (t) => { setToast(t); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(null), 9000); };
  const confirmMatch = async () => {
    setBusy(true);
    setDlgErr("");
    try {
      const bankIds = [...new Set(selRRows.map((b) => b.bank_account_id || Number(bankId)))];
      if (bankIds.length !== 1 || !bankIds[0]) throw new Error("Mutasi dari rekening yang berbeda tidak bisa dicocokkan sekaligus. Pilih mutasi dari satu rekening.");
      const r = await api("/finance-ho/rekon/workspace/match", {
        method: "POST",
        body: JSON.stringify({
          bank_account_id: bankIds[0], mode: equal ? "FULL" : dlg.mode, explanation: !equal && dlg.mode === "DIFF" ? expl : undefined,
          allocation: !equal && dlg.mode === "DIFF" && alloc.type ? { type: alloc.type, party: alloc.party, settles_match_id: alloc.ref ? Number(alloc.ref) : undefined } : undefined,
          bank: selRRows.map((b) => ({ id: b.id, category_code: picks[b.id] })),
          internal: selLRows.map((i) => ({ ref_type: i.ref_type, ref_key: i.ref_key, date: i.date })),
          move: (moveInfo?.needed || []).filter((n) => moves[n.outlet_id]?.on).map((n) => ({ outlet_id: n.outlet_id, debit_account_id: Number(moves[n.outlet_id].debit), credit_account_id: Number(moves[n.outlet_id].credit) })),
        }),
      });
      setDlg(null);
      clear();
      showToast({ msg: r.message, matchId: r.match_id });
      load();
    } catch (e) {
      setDlgErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    const id = toast?.matchId;
    if (!id) return;
    try {
      await api("/finance-ho/rekon/workspace/unmatch", { method: "POST", body: JSON.stringify({ match_id: id }) });
      setToast({ msg: "Pencocokan diurungkan." });
      load();
    } catch (e) {
      setToast({ msg: e.message });
    }
  };
  const next = () => {
    setToast(null);
    const n = bankRows.filter((b) => b.remaining > TOL).sort(sortFn(sortR, (x) => Math.abs(x.amount)))[0];
    if (n) { setSelL(new Set()); setSelR(new Set([n.id])); document.getElementById(`R-${n.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }
  };

  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === "Escape" && !dlg && !detail) clear();
      if (e.key === "Enter" && !dlg && !detail && !["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(tag) && ready && equal && sameDir) openDialog("FULL");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const s = data?.summary;
  const da = s?.diff_alloc;
  const noBanks = data && !data.banks.length;

  return (
    <div className="space-y-4">
      <HeaderActions>
        <MoreFilters
          accordion
          count={(outlet ? 1 : 0) + (jenis ? 1 : 0) + (bankId !== "ALL" ? 1 : 0) + (methods.length ? 1 : 0) + (statusF !== "PendingBank" ? 1 : 0) + (periodChanged(period, defaultPeriod({ mode: "date", from: yesterdayWib(), to: yesterdayWib() })) ? 1 : 0)}
          summary={periodLabel(period)}
          onReset={() => { setOutlet(""); setJenis(""); setBankId("ALL"); clear(); setMethods([]); setStatusF("PendingBank"); setAllocF(""); setPeriod(defaultPeriod({ mode: "date", from: yesterdayWib(), to: yesterdayWib() })); }}
        >
          <FilterSection title="Periode" defaultOpen badge={periodChanged(period, defaultPeriod({ mode: "date", from: yesterdayWib(), to: yesterdayWib() })) ? "Diterapkan" : null}>
            <PeriodPicker value={period} onChange={setPeriod} maxDate={todayWib()} label="Jenis periode" />
          </FilterSection>
          {hasOutlets() && (
            <FilterSection title="Cabang" badge={outlet ? 1 : null}>
              <CheckOne value={outlet} onChange={setOutlet} options={(data?.outlets || []).map((o) => [o.id, o.name])} />
            </FilterSection>
          )}
          {hasMemberDeposit() && (
            <FilterSection title="Jenis" badge={jenis ? 1 : null}>
              <CheckOne value={jenis} onChange={(v) => { setJenis(v); clear(); }} options={[["SALES", "Penjualan"], ["TOPUP", "Top Up Membership"]]} />
            </FilterSection>
          )}
          <FilterSection title="Rekening" badge={bankId !== "ALL" ? 1 : null}>
            <CheckOne value={bankId} emptyValue="ALL" onChange={(v) => { setBankId(v); clear(); }} options={[...(data?.banks || []).map((b) => [b.id, `${b.bank_name} ${b.account_no}${b.holder ? ` · ${b.holder}` : ""}`])]} />
          </FilterSection>
          <FilterSection title="Metode" badge={methods.length || null}>
            <CheckList options={hasOutlets() ? [["Tunai", "Tunai"], ["Transfer", "Transfer bank"], ["EDC BCA", "EDC BCA"], ["EDC BSI", "EDC BSI"], ["EDC BRI", "EDC BRI"], ["QRIS Statis BCA", "QRIS Statis BCA"], ["QRIS Statis BSI", "QRIS Statis BSI"]] : [["Tunai", "Tunai"], ["Transfer", "Transfer bank"], ["QRIS", "QRIS Statis"], ["EDC", "EDC"]]} value={methods} onChange={setMethods} />
          </FilterSection>
          <FilterSection title="Status" badge={statusF !== "PendingBank" ? 1 : null}>
            <CheckOne value={statusF} emptyValue="PendingBank" onChange={setStatusF} options={[["belum", "Belum selesai"], ["all", "Semua"], ["Matched", "Matched"], ...Object.entries(STATUS).filter(([k]) => !["Matched"].includes(k)).map(([k, v]) => [k, v[0].replace(/^\S+ /, "")])]} />
          </FilterSection>
        </MoreFilters>
        <button type="button" onClick={() => importInput.current?.click()} className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700"><HiOutlineArrowUpTray className="h-4 w-4" /> Import Excel/CSV</button>
        <PrimaryButton onClick={autoMatch}>✦ Auto match</PrimaryButton>
        <RefreshButton onClick={load} spinning={loading} />
      </HeaderActions>
      <input ref={importInput} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setImportFile(f); setShowImport(true); } }} />
      {showImport && (
        <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setShowImport(false)} />
          <div className="relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-100 bg-slate-50 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4">
              <div><h3 className="text-base font-bold text-slate-800">Import Excel/CSV</h3><p className="mt-0.5 text-[11px] text-slate-400">Periksa isi rekening koran, lalu konfirmasi.</p></div>
              <button type="button" onClick={() => setShowImport(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
            </div>
            <div className="overflow-y-auto px-6 pt-6"><ImportMutasi key={importFile?.name + importFile?.size + importFile?.lastModified} initialFile={importFile} onClose={() => setShowImport(false)} onDone={(r) => { setShowImport(false); showToast({ msg: r?.message || "Mutasi diimpor." }); load(); }} /></div>
          </div>
        </div>
      )}

      {error && <p className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"><HiOutlineExclamationTriangle className="h-4 w-4" /> {error} <button type="button" onClick={load} className="ml-auto underline">Coba lagi</button></p>}
      {noBanks && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          Belum ada rekening bank aktif. Tambahkan di <Link to="/finance-ho/pengaturan/rekening-bank" state={{ newTab: true }} className="font-bold underline">Pengaturan › Rekening bank</Link>, lalu impor rekening koran.
        </p>
      )}

      <div className={cn("grid grid-cols-2 gap-3", hasMemberDeposit() ? "md:grid-cols-5" : "md:grid-cols-4", memMode && "hidden")}>
        {[
          { k: "belum", icon: HiOutlineDocumentText, iconCls: "bg-slate-100 text-slate-600", label: "Total Transaksi / Nota", v: s?.internal_count, tone: "text-slate-800", sub: s ? `${rp(s.reconciliated)} reconciliated · ${rp(s.belum)} belum selesai` : "" },
          { k: "PendingBank", icon: HiOutlineClock, iconCls: "bg-amber-50 text-amber-600", label: "Pending Bank", v: s?.pending_bank, tone: "text-amber-600", sub: "menunggu uang masuk di bank" },
          { k: "Matched", icon: HiOutlineCheckCircle, iconCls: "bg-success-50 text-success-600", label: "Matched", v: s?.matched, tone: "text-success-600", sub: "sudah cocok dengan bank" },
          { k: "Difference", icon: HiOutlineScale, iconCls: "bg-rose-50 text-rose-600", label: "Difference", v: s?.difference, tone: "text-rose-600", sub: "pasang dengan selisih", split: true },
          { k: "deposit", icon: HiOutlineBanknotes, iconCls: "bg-sky-50 text-sky-700", label: "Deposit", v: da ? `Rp ${rp(da.deposit)}` : "-", tone: "text-sky-700", sub: "kelebihan bayar disimpan sebagai deposit", dep: true },
        ].filter((c) => !c.dep || hasMemberDeposit()).map((c) => c.dep ? (
          <button key={c.k} type="button" onClick={() => { setDepMode((v) => !v); clear(); }} className={cn("relative rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-brand-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400", depMode ? "border-brand-500 bg-brand-50/40 ring-2 ring-brand-200" : "border-slate-200")}>
            <CardIcon icon={c.icon} cls={c.iconCls} />
            <p className="pr-10 text-[10px] font-bold uppercase tracking-wider text-slate-400">{c.label}</p>
            <p className={cn("mt-1 text-xl font-extrabold tabular-nums", c.tone)}>{loading && !data ? "…" : c.v}</p>
            {da?.deposit_remaining != null && <p className="mt-0.5 text-[11px] font-bold tabular-nums text-sky-700">sisa Rp {rp(da.deposit_remaining)}</p>}
            <p className="mt-0.5 text-[10px] leading-snug text-slate-400">{depMode ? "mode deposit aktif · klik untuk kembali" : c.sub}</p>
          </button>
        ) : c.split ? (
          <div key={c.k} className={cn("relative rounded-2xl border bg-white p-4 text-left shadow-sm transition", statusF === "Difference" ? "border-brand-500 ring-2 ring-brand-200" : "border-slate-200 hover:border-brand-300")}>
            <button type="button" onClick={() => { setAllocF(""); setStatusF(statusF === "Difference" && !allocF ? "all" : "Difference"); }} className="block w-full text-left">
              <CardIcon icon={c.icon} cls={c.iconCls} />
            <p className="pr-10 text-[10px] font-bold uppercase tracking-wider text-slate-400">{c.label}</p>
              <p className={cn("mt-1 text-xl font-extrabold tabular-nums", c.tone)}>{loading && !data ? "…" : rp(c.v)}</p>
            </button>
            {/* Dua jenis selisih berjejer menyamping; klik untuk memfilter, nominal ada di tooltip */}
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-snug">
              {[["BANK_CHARGE", "Bank Charge", s?.diff_pairs?.bank_charge, da?.bank_charge, "Alasan MDR / biaya bank"], ["PIUTANG", "Piutang", s?.diff_pairs?.piutang, da?.piutang, "Ditagih ke kasir / pelanggan"], ["OTHER", "Lainnya", s?.diff_pairs?.lainnya, (da?.belum_dialokasi || 0) + (da?.deposit || 0) + (da?.pelunasan || 0), "Deposit, pelunasan, atau belum dialokasi"]].filter(([k, , n]) => k !== "OTHER" || n > 0).map(([k, l, n, amt, tip], i) => (
                <span key={k} className="flex items-center gap-2">
                  {i > 0 && <span className="text-slate-300">·</span>}
                  <button type="button" title={`${tip} — Rp ${rp(amt || 0)}`} onClick={() => { setStatusF("Difference"); setAllocF(allocF === k && statusF === "Difference" ? "" : k); }} className={cn("rounded font-semibold hover:text-brand-700", statusF === "Difference" && allocF === k ? "font-bold text-brand-700 underline" : "text-slate-400")}>
                    {l} {rp(n || 0)}
                  </button>
                </span>
              ))}
            </div>
          </div>
        ) : (
          <button key={c.k} type="button" onClick={() => { setDepMode(false); setStatusF(statusF === c.k ? "all" : c.k); }} className={cn("relative rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:border-brand-300", statusF === c.k && !depMode ? "border-brand-500 ring-2 ring-brand-200" : "border-slate-200")}>
            <CardIcon icon={c.icon} cls={c.iconCls} />
            <p className="pr-10 text-[10px] font-bold uppercase tracking-wider text-slate-400">{c.label}</p>
            <p className={cn("mt-1 text-xl font-extrabold tabular-nums", c.tone)}>{loading && !data ? "…" : rp(c.v)}</p>
            <p className="mt-0.5 text-[10px] leading-snug text-slate-400">{statusF === c.k && !depMode ? "filter aktif · klik untuk semua" : c.sub}</p>
          </button>
        ))}
      </div>

      {depMode && <DepositMode from={range.from} to={range.to} outlet={outlet} onExit={() => setDepMode(false)} onMatched={(msg) => { showToast({ msg }); load(); }} />}

      {memMode && <MembershipMode from={range.from} to={range.to} outlet={outlet} onExit={() => setMemMode(false)} onChanged={(msg) => { if (msg) showToast({ msg }); load(); }} />}

      {!depMode && !memMode && <>
      <div className="flex rounded-xl border border-slate-200 bg-white p-0.5 xl:hidden">
        {[["L", "Transaksi Internal"], ["R", "Mutasi Bank"]].map(([k, l]) => <button key={k} type="button" onClick={() => setPane(k)} className={cn("flex-1 rounded-[10px] px-3 py-2 text-xs font-semibold", pane === k ? "bg-brand-600 text-white" : "text-slate-600")}>{l}</button>)}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Panel kiri */}
        <section className={cn("flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:flex xl:h-[680px]", pane !== "L" && "hidden")}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div><h2 className="text-sm font-extrabold text-slate-900">Transaksi Internal</h2><p className="text-[11px] text-slate-400">Satu baris per transaksi · tahap sebelumnya di dalam baris ▸</p></div>
            <div className="flex items-center gap-2">
              <div className="relative"><HiOutlineMagnifyingGlass className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={qL} onChange={(e) => setQL(e.target.value)} placeholder="Cari referensi, nominal" className={cn(inputCls, "w-44 pl-7")} /></div>
              <select value={sortL} onChange={(e) => setSortL(e.target.value)} className={inputCls}><option value="old">Terlama dulu</option><option value="big">Nominal terbesar</option></select>
            </div>
          </div>
          {cand.size > 0 && (
            <p className="border-b border-brand-100 bg-brand-50 px-4 py-2 text-[11px] font-semibold text-brand-800">✦ {cand.size} pasangan untuk mutasi bank yang dicentang ditampilkan di paling atas{selL.size ? " (pasangan terbaik sudah dicentang)" : ""}.</p>
          )}
          <SelectedBox
            rows={selLRows.map((x) => ({ key: keyOf(x), date: x.date, title: x.ref, sub: x.outlet_name, amount: x.remaining }))}
            total={totals.internal}
            onRemove={(k) => setSelL((st) => { const n = new Set(st); n.delete(k); return n; })}
          />
          <div ref={leftRef} className="max-h-[440px] min-h-0 flex-1 overflow-auto xl:max-h-none">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50"><tr><th className="w-8 px-3 py-2.5" /><th className={thCls}>Tanggal</th><th className={thCls}>Referensi / Keterangan</th><th className={thCls}>Metode</th><th className={cn(thCls, "text-right")}>Debit</th><th className={cn(thCls, "text-right")}>Kredit</th><th className={thCls}>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? <Skeleton cols={7} /> : L.length === 0 ? (
                  <tr><td colSpan={7} className="p-0">
                    <div className="flex min-h-[280px] flex-col items-center justify-center px-6 py-10 text-center">
                      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><HiOutlineDocumentText className="h-7 w-7" /></span>
                      <p className="mt-4 text-sm font-bold text-slate-800">{noBanks ? "Belum ada data" : "Tidak ada transaksi pada filter ini"}</p>
                      <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">{noBanks ? "Tambahkan rekening bank terlebih dahulu." : statusF === "all" ? "Ubah tanggal, cabang, atau pencarian." : "Filter status sedang aktif. Ubah tanggal atau cabang, atau tampilkan semua status."}</p>
                      {!noBanks && statusF !== "all" && <button type="button" onClick={() => setStatusF("all")} className="mt-3 text-xs font-medium text-brand-700 underline decoration-brand-300 underline-offset-4 transition hover:decoration-brand-600">Lihat semua status</button>}
                    </div>
                  </td></tr>
                ) : (() => { const anyKids = L.some((r) => r.children?.length > 0); return L.slice(0, limitL).map((x) => {
                  const k = keyOf(x);
                  const c = cand.get(k);
                  const exp = open.has(k);
                  return (
                    <Fragment key={k}>
                      <tr id={`L-${x.ref_type}-${x.ref_key}`} onClick={() => setDetail({ side: "L", row: x })} className={cn("cursor-pointer hover:bg-slate-50", selL.has(k) && "bg-brand-50", c && "bg-brand-50/40 shadow-[inset_3px_0_0_rgb(var(--gold-400))]")}>
                        <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="h-4 w-4 accent-brand-600" aria-label={`Pilih ${x.ref}`} checked={selL.has(k)} disabled={!x.matchable || x.remaining <= TOL} onChange={() => toggleL(x)} /></td>
                        <td className="whitespace-nowrap px-2 py-2.5 align-top text-slate-500">{dm(x.date)}</td>
                        <td className="min-w-[190px] max-w-[260px] px-2 py-2.5">
                          <div className="whitespace-nowrap font-mono text-[11px] font-semibold leading-4 text-slate-700">
                            {x.children?.length > 0 ? <button type="button" className="mr-1 text-slate-400" aria-label="Buka tahap sebelumnya" onClick={(e) => { e.stopPropagation(); setOpen((o) => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; }); }}>{exp ? <HiOutlineChevronDown className="inline h-3 w-3" /> : <HiOutlineChevronRight className="inline h-3 w-3" />}</button> : anyKids ? <span className="mr-1 inline-block w-3" /> : null}
                            {x.ref}
                            {x.cx_notes > 0 && <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-fuchsia-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-fuchsia-700" title={x.ref_type === "POS_TRF" ? "Nota ini mengandung item Cleanox / Karpet. Klik baris untuk melihat." : `${x.cx_notes} nota mengandung item Cleanox / Karpet. Klik baris untuk melihat nota mana.`}><HiOutlineSparkles className="h-3 w-3" />{x.ref_type === "POS_TRF" ? "" : x.cx_notes}</span>}
                          </div>
                          <div className="truncate text-slate-500" title={x.desc}>{x.desc}</div>
                          <span className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">{x.outlet_name}</span>
                          {(x.pairs || []).map((p) => (
                            <button key={p.statement_id} type="button" onClick={(e) => { e.stopPropagation(); if (p.other_bank) { setBankId(String(p.bank_account_id)); clear(); } }} title={p.other_bank ? "Pasangan ada di rekening lain. Klik untuk membuka rekening itu." : "Pasangan di mutasi bank (panel kanan)"} className={cn("mt-1 flex max-w-full items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[10px] font-semibold", p.other_bank ? "bg-amber-100 text-amber-800 hover:bg-amber-200" : "bg-sky-50 text-sky-700 cursor-default")}>
                              ↔ {p.bank_label} · {p.recon_code || `#${p.statement_id}`} · Rp {rp(p.amount)}{p.other_bank ? " · buka rekening ›" : ""}
                            </button>
                          ))}
                          {c && <span className="ml-1 mt-0.5 inline-block rounded bg-success-100 px-1.5 py-0.5 text-[10px] font-bold text-success-800">✦ {c}% cocok</span>}
                        </td>
                        <td className="px-2 py-2.5 align-top">{methodLabel(x.method)}</td>
                        <td className="px-2 py-2.5 text-right align-top font-semibold tabular-nums">{x.dir === "IN" ? rp(x.amount) : ""}{x.topup?.bonus > 0 && <div className="mt-0.5 text-[10px] font-bold text-success-700">bonus +{rp(x.topup.bonus)}</div>}</td>
                        <td className="px-2 py-2.5 text-right align-top font-semibold tabular-nums">{x.dir === "OUT" ? rp(x.amount) : ""}</td>
                        <td className="px-2 py-2.5 align-top"><Badge s={x.status} resolved={x.resolved} alloc={x.alloc_type} />{x.used > 0 && x.remaining > TOL && <div className="mt-1 text-[10px] font-semibold text-sky-700">sisa Rp {rp(x.remaining)}</div>}</td>
                      </tr>
                      {exp && <tr className="bg-slate-50/70"><td /><td colSpan={6} className="px-2 py-2 text-[11px] text-slate-500">{x.children.map((ch, i) => <div key={i}>↳ {ch}</div>)}</td></tr>}
                    </Fragment>
                  );
                }); })()}
              </tbody>
            </table>
          </div>
          <div className="mt-auto flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-400">
            <span>Menampilkan {Math.min(L.length, limitL)} dari {L.length} transaksi</span>
            {L.length > limitL && <button type="button" onClick={() => setLimitL((n) => n + 200)} className="font-bold text-brand-700">Tampilkan lebih banyak</button>}
          </div>
        </section>

        {/* Panel kanan */}
        <section className={cn("flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:flex xl:h-[680px]", pane === "R" ? "flex" : "hidden")}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div><h2 className="text-sm font-extrabold text-slate-900">Mutasi Bank</h2><p className="text-[11px] text-slate-400">{data?.bank ? `${data.bank.bank_name} ${data.bank.account_no}` : data?.all_banks ? "Semua rekening" : "Dari impor rekening koran"} · {s ? `${rp(s.bank_unmatched)} tersisa` : ""}</p></div>
            <div className="flex items-center gap-2">
              <div className="relative"><HiOutlineMagnifyingGlass className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={qR} onChange={(e) => setQR(e.target.value)} placeholder="Cari keterangan, nominal" className={cn(inputCls, "w-44 pl-7")} /></div>
              <select value={sortR} onChange={(e) => setSortR(e.target.value)} className={inputCls}><option value="old">Terlama dulu</option><option value="big">Nominal terbesar</option></select>
              {hasMemberDeposit() && <select value="bank" onChange={(e) => { if (e.target.value === "member") { setMemMode(true); clear(); } }} className={inputCls} aria-label="Sisi kanan"><option value="bank">Mutasi Bank</option><option value="member">Membership</option></select>}
            </div>
          </div>
          <SelectedBox
            rows={selRRows.map((x) => ({ key: x.id, date: x.date, title: x.recon_code || x.description, sub: x.amount < 0 ? "Debit" : "Kredit", amount: x.remaining }))}
            total={totals.bank}
            onRemove={(k) => setSelR((st) => { const n = new Set(st); n.delete(k); return n; })}
          />
          {!loading && R.length === 0 ? (
            // Kosong: tanpa kepala tabel; ajakan import mengisi tinggi panel di tengah
            <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><HiOutlineDocumentArrowUp className="h-7 w-7" /></span>
              {bankRows.length === 0 && !s?.bank_unmatched && statusF !== "all" ? (
                <>
                  <p className="mt-4 text-sm font-bold text-slate-800">Belum ada mutasi bank</p>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">Unggah rekening koran (Excel atau CSV) untuk mulai mencocokkan dengan transaksi internal.</p>
                </>
              ) : (
                <>
                  <p className="mt-4 text-sm font-bold text-slate-800">Tidak ada mutasi pada filter ini</p>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">Ubah tanggal, rekening, atau pencarian, atau unggah rekening koran lain.</p>
                </>
              )}
              <button type="button" onClick={() => importInput.current?.click()} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700"><HiOutlineArrowUpTray className="h-4 w-4" /> Import rekening koran</button>
            </div>
          ) : (<>
          <div className="max-h-[440px] min-h-0 flex-1 overflow-auto xl:max-h-none">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50"><tr><th className="w-8 px-3 py-2.5" /><th className={thCls}>Tanggal</th><th className={thCls}>Keterangan</th><th className={cn(thCls, "text-right")}>Debit</th><th className={cn(thCls, "text-right")}>Kredit</th><th className={cn(thCls, "text-right")}>Saldo</th><th className={thCls}>Metode Pembayaran</th><th className={thCls}>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? <Skeleton cols={8} /> : R.slice(0, limitR).map((x) => {
                  const best = (sg[x.id] || [])[0];
                  return (
                    <tr key={x.id} id={`R-${x.id}`} onClick={() => setDetail({ side: "R", row: x })} className={cn("cursor-pointer hover:bg-slate-50", selR.has(x.id) && "bg-brand-50")}>
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="h-4 w-4 accent-brand-600" aria-label={`Pilih ${x.recon_code || x.id}`} checked={selR.has(x.id)} disabled={x.remaining <= TOL} onChange={() => toggleR(x)} /></td>
                      <td className="whitespace-nowrap px-2 py-2.5 align-top text-slate-500">{dm(x.date)}</td>
                      <td className="max-w-[230px] px-2 py-2.5">
                        <div className="truncate font-medium text-slate-700" title={x.description_full || x.description}>{x.description}</div>
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {bankId === "ALL" && x.bank_label && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">{x.bank_label}</span>}
                          {x.recon_code && <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600" title="Rekon Code (dibuat sistem)">{x.recon_code}</span>}
                          {x.bank_code && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500" title="Kode transaksi bank">kode {x.bank_code}</span>}
                          {x.excel_row && <span className="text-[10px] text-slate-400" title="Baris Excel asal">baris {x.excel_row}</span>}
                          {best && x.remaining > TOL && <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">✦ {sg[x.id].length > 1 ? `${sg[x.id].length} kandidat` : "ada pasangan"}</span>}
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right align-top font-semibold tabular-nums">{x.debit ? rp(x.debit) : ""}</td>
                      <td className="px-2 py-2.5 text-right align-top font-semibold tabular-nums">{x.credit ? rp(x.credit) : ""}</td>
                      <td className="px-2 py-2.5 text-right align-top tabular-nums text-slate-500">{x.balance != null ? rp(x.balance) : "-"}</td>
                      <td className="px-2 py-2.5 align-top text-[11px]">{x.payment_category || <span className="text-slate-300">belum dialokasikan</span>}</td>
                      <td className="px-2 py-2.5 align-top"><Badge s={x.status} resolved={x.resolved} alloc={x.alloc_type} />{x.used > 0 && x.remaining > TOL && <div className="mt-1 text-[10px] font-semibold text-sky-700">sisa Rp {rp(x.remaining)}</div>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-auto flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-400">
            <span>Menampilkan {Math.min(R.length, limitR)} dari {R.length} mutasi</span>
            {R.length > limitR && <button type="button" onClick={() => setLimitR((n) => n + 200)} className="font-bold text-brand-700">Tampilkan lebih banyak</button>}
          </div>
          </>)}
        </section>
      </div>

      {/* Baki pilihan */}
      <div className="sticky bottom-3 z-20 rounded-2xl border border-brand-200 bg-white p-3 shadow-xl">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div><span className="text-slate-400">Internal dipilih</span> <b className="tabular-nums text-slate-800">{selLRows.length} baris · Rp {rp(totals.internal)}</b></div>
          <div><span className="text-slate-400">Bank dipilih</span> <b className="tabular-nums text-slate-800">{selRRows.length} baris · Rp {rp(totals.bank)}</b></div>
          <div>
            <span className="text-slate-400">Selisih</span>{" "}
            <b className={cn("tabular-nums", !ready ? "text-slate-800" : equal ? "text-success-600" : totals.diff > 0 ? "text-rose-600" : "text-brand-600")}>
              {!ready || equal ? "Rp 0" : totals.diff > 0 ? `−Rp ${rp(totals.diff)}` : `+Rp ${rp(Math.abs(totals.diff))}`}
            </b>
            {ready && !equal && <span className="ml-1.5 text-[10px] font-semibold text-slate-400">{totals.diff > 0 ? "uang masuk kurang" : "uang masuk lebih"}</span>}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {selRRows.length > 0 && cand.size > 0 && [...cand.keys()].some((k) => !selL.has(k)) && <button type="button" onClick={pickBest} className="rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-xs font-bold text-brand-800 hover:bg-brand-100">✦ Pilih pasangan</button>}
            <button type="button" onClick={clear} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal pilih (Esc)</button>
            {ready && !equal ? (
              <>
                <button type="button" disabled={!sameDir} onClick={() => openDialog("DIFF")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">Cocokkan dengan selisih…</button>
              </>
            ) : (
              <button type="button" disabled={!ready || !sameDir} onClick={() => openDialog("FULL")} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">Cocokkan (Enter)</button>
            )}
          </div>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-400">
          {!selR.size && !selL.size ? "Pilih satu baris bank: kandidat pasangannya di kiri langsung tersorot beserta persentase kecocokan. Penerimaan: Debit internal ↔ Kredit bank." : !sameDir ? "Mutasi masuk (kredit) dan keluar (debit) tidak boleh dicocokkan sekaligus." : !ready ? "Pilih pasangan di panel seberang." : equal ? "Total sama. Metode Pembayaran dipilih di dialog konfirmasi." : "Total berbeda. Pilih cara menyelesaikan selisih."}
        </p>
      </div>
      </>}

      {dlg && (
        <ConfirmMatch
          internal={selLRows} bank={selRRows} mode={dlg.mode} onMode={(m) => setDlg({ mode: m })} categories={categories} catsLoading={catsLoading}
          picks={picks} setPicks={setPicks} expl={expl} setExpl={setExpl} totals={totals} alloc={alloc} setAlloc={setAlloc} openPiutang={openPiutang} kasir={kasir} moveInfo={moveInfo} moves={moves} setMoves={setMoves} onConfirm={confirmMatch} onClose={() => setDlg(null)} busy={busy} error={dlgErr}
        />
      )}
      {detail && <Detail target={detail} onClose={() => setDetail(null)} onChanged={() => { setDetail(null); load(); }} />}
      {toast && (
        <div className="fixed bottom-28 right-6 z-[10050] flex max-w-sm items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-xs text-white shadow-2xl">
          <span className="flex-1">{toast.msg}</span>
          {toast.matchId && <button type="button" onClick={undo} className="rounded-lg bg-white/10 px-2.5 py-1 font-bold hover:bg-white/20">Urungkan</button>}
          {toast.matchId && <button type="button" onClick={next} className="rounded-lg bg-brand-500 px-2.5 py-1 font-bold hover:bg-brand-400">Lanjut ›</button>}
        </div>
      )}
    </div>
  );
}
