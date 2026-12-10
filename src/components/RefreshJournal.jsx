import { Fragment, useEffect, useState } from "react";
import { api } from "../lib/api";

const rupiah = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const cell = (n) => (n ? rupiah(n) : "-");
const th = "px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-400";

// Nota yang dihapus: penyebab selisih paling umum (hapus nota disetujui belakangan).
// Hanya yang diajukan sesudah jurnal dibuat yang ditonjolkan; sisanya bisa dibuka.
const shortDate = (v) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)} ${v.slice(11, 16)}` : "");
const firstName = (n) => (n ? n.split(" ")[0].replace(/^./, (c) => c.toUpperCase()).replace(/(?<=.)[A-Z]+/g, (w) => w.toLowerCase()) : "");

function NoteItem({ r }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="font-mono text-[11px] font-semibold text-slate-700">{r.order_no}</p>
        <p className="truncate text-[11px] text-slate-500" title={r.note ? `${r.reason} · ${r.note}` : r.reason}>{r.reason}</p>
        <p className="text-[10px] text-slate-400">
          {r.approved ? ["Disetujui", firstName(r.approved_by), shortDate(r.approved_at)].filter(Boolean).join(" ") : "Menunggu persetujuan"}
        </p>
      </div>
      <p className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-700">−Rp {rupiah(r.amount)}</p>
    </li>
  );
}

// Isi lipatan di bawah baris akun yang berubah: selisih akun itu + nota penyebabnya.
function Causes({ rows, diff }) {
  const [more, setMore] = useState(false);
  const causes = (rows || []).filter((r) => r.after_journal);
  const others = (rows || []).filter((r) => !r.after_journal);
  const total = causes.reduce((t, r) => t + r.amount, 0);
  return (
    <div className="rounded-xl bg-white px-3 py-2.5 ring-1 ring-slate-200">
      <p className="text-[11px] text-slate-500">Akun ini <b className="text-slate-700">{diff < 0 ? "berkurang" : "bertambah"} Rp {rupiah(Math.abs(diff))}</b></p>
      {causes.length ? (
        <>
          <p className="mt-1.5 text-[11px] font-semibold text-slate-700">{causes.length} nota dihapus setelah jurnal dibuat <span className="font-normal text-slate-400">· Rp {rupiah(total)}</span></p>
          <ul className="divide-y divide-slate-100">{causes.map((r) => <NoteItem key={r.order_no} r={r} />)}</ul>
        </>
      ) : (
        <p className="mt-1 text-[11px] text-slate-500">Tidak ada nota yang dihapus setelah jurnal dibuat. Kemungkinan karena nota atau pembayaran yang dikoreksi.</p>
      )}
      {others.length > 0 && (
        <>
          <button type="button" onClick={() => setMore((v) => !v)} className="mt-1 text-[11px] font-semibold text-brand-600 hover:underline">
            {more ? "Sembunyikan" : `Lihat ${others.length} nota lain yang dihapus di tanggal ini`}
          </button>
          {more && <ul className="divide-y divide-slate-100 opacity-70">{others.map((r) => <NoteItem key={r.order_no} r={r} />)}</ul>}
        </>
      )}
    </div>
  );
}

// "Perbarui jurnal": bandingkan jurnal sekarang dengan data POS sekarang, lalu balik + buat ulang.
export default function RefreshJournal({ date, outletId, autoOpen, onDone }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [openRow, setOpenRow] = useState(null);
  const changed = Boolean(data && !data.same) || autoOpen;

  const compare = async () => {
    setBusy(true);
    setError("");
    try {
      setData(await api(`/finance-ho/pos/refresh?date=${date}&outlet_id=${outletId}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (autoOpen) compare(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      const body = { date, outlet_id: outletId, revenue: data.new.revenue, payments: data.new.payments };
      const out = await api("/finance-ho/pos/refresh", { method: "POST", body: JSON.stringify(body) });
      setData(null);
      onDone(out.message);
    } catch (e) {
      setError(e.message);
      setData(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`rounded-2xl border bg-white ${changed ? "border-amber-300" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
        <p className={changed ? "font-semibold text-amber-800" : "text-slate-500"}>
          {changed ? "Jurnal ini tidak sama dengan data POS sekarang." : "Bandingkan jurnal ini dengan data POS dan pemetaan akun sekarang."}
        </p>
        {!data && (
          <button type="button" disabled={busy} onClick={compare} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700 disabled:opacity-50">
            {busy ? "Memeriksa..." : changed ? "Perbarui jurnal" : "Cek ulang"}
          </button>
        )}
      </div>
      {error && <p className="mx-4 mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}

      {data && (
        <div className="border-t border-slate-100">
          <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-3 text-xs text-slate-600">
            {[["Nota", "notes_count"], ["Penjualan", "revenue"], ["Pembayaran", "payments"]].map(([label, k]) => (
              <p key={k}>{label}: {rupiah(data.old[k])} → <b className={data.old[k] !== data.new[k] ? "text-amber-700" : "text-slate-800"}>{rupiah(data.new[k])}</b></p>
            ))}
          </div>
          {data.blocked ? (
            <p className="mx-4 mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Belum bisa diperbarui. {data.blocked}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50">
                  <tr>
                    <th className={th}>Akun</th>
                    <th className={`${th} text-right`}>Debit sekarang</th><th className={`${th} text-right`}>Debit baru</th>
                    <th className={`${th} text-right`}>Kredit sekarang</th><th className={`${th} text-right`}>Kredit baru</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.accounts.map((a) => (
                    <Fragment key={a.code}>
                    <tr onClick={a.changed ? () => setOpenRow((v) => (v === a.code ? null : a.code)) : undefined} className={a.changed ? "cursor-pointer bg-amber-50/60 hover:bg-amber-100/60" : ""} title={a.changed ? "Klik untuk melihat penyebab perbedaan" : undefined}>
                      <td className="px-3 py-1.5 font-semibold text-slate-700">
                        {a.code} {a.name}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{cell(a.old_debit)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{cell(a.new_debit)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{cell(a.old_credit)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{cell(a.new_credit)}</td>
                    </tr>
                    {openRow === a.code && (
                      <tr className="bg-amber-50/40">
                        <td colSpan={5} className="px-3 pb-3 pt-1">
                          <Causes rows={data.deleted} diff={(a.new_debit + a.new_credit) - (a.old_debit + a.old_credit)} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs">
            <p className="mr-auto text-slate-500">
              {data.blocked ? "" : data.same ? "Sudah sama, tidak perlu diperbarui." : `Jurnal ${data.journal_no} akan dibalik, lalu dibuat jurnal baru.`}
            </p>
            <button type="button" disabled={busy} onClick={() => setData(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-bold text-slate-600 hover:bg-slate-50">Tutup</button>
            {!data.blocked && !data.same && (
              <button type="button" disabled={busy} onClick={apply} className="rounded-xl bg-brand-600 px-4 py-2 font-bold text-white hover:bg-brand-700 disabled:opacity-50">
                {busy ? "Memproses..." : "Ya, perbarui jurnal"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
