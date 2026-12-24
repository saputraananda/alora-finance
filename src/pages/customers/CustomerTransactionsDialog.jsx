import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArrowLeft, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import { hasMemberDeposit, hasOutlets } from "../../lib/business";
import NotaModal from "../../components/NotaModal";
import { NotaCleanox } from "../pos-integration/TransaksiCleanox";
import DepositHistoryDialog from "./DepositHistoryDialog";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";
const PAY = {
  lunas: { label: "Lunas", cls: "bg-success-50 text-success-700 border-success-200" },
  dp: { label: "DP", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  belum: { label: "Belum lunas", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

// Daftar transaksi satu customer. Klik baris → rincian nota. Waschen: tombol "Riwayat deposit" membuka dompetnya.
export default function CustomerTransactionsDialog({ id, onClose }) {
  const full = hasOutlets(); // Waschen: punya cabang
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [nota, setNota] = useState(null);
  const [deposit, setDeposit] = useState(false);

  const load = useCallback(
    () => api(`/finance-ho/customers/${id}/transactions`).then(setD).catch((e) => setError(e.message || "Gagal memuat transaksi.")),
    [id],
  );
  useEffect(() => { load(); }, [load]);

  const rows = d?.rows || [];
  const valid = rows.filter((r) => !r.cancelled);
  const total = valid.reduce((s, r) => s + r.total, 0);
  const unpaid = valid.reduce((s, r) => s + (r.payment === "lunas" ? 0 : Math.max(0, r.total - r.paid)), 0);
  const cols = full ? 5 : 4;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[800] flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
        <div className="relative flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
            <div className="flex min-w-0 items-start gap-3">
              <button type="button" onClick={onClose} className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:border-brand-400 hover:text-brand-700">
                <HiOutlineArrowLeft className="h-3.5 w-3.5" /> Kembali
              </button>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-800">Transaksi {d?.customer?.name}</h3>
                <p className="text-xs text-slate-500">
                  {d ? <>{rp(valid.length)} nota · total Rp {rp(total)}{unpaid > 0 && <span className="font-semibold text-rose-600"> · belum dibayar Rp {rp(unpaid)}</span>}{d.customer.phone ? ` · ${d.customer.phone}` : ""}</> : "Memuat..."}
                </p>
                {d?.pos_total > valid.length && <p className="text-[11px] text-slate-400">Penghitung di POS mencatat {rp(d.pos_total)} transaksi; nota yang tersimpan {rp(valid.length)}.</p>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {hasMemberDeposit() && d?.has_deposit && (
                <button type="button" onClick={() => setDeposit(true)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-[11px] font-bold text-slate-600 hover:border-brand-400 hover:text-brand-700">Riwayat deposit</button>
              )}
              <button type="button" onClick={onClose} aria-label="Tutup" className="text-slate-400 hover:text-slate-600"><HiOutlineXMark className="h-5 w-5" /></button>
            </div>
          </div>

          <div className="m-5 overflow-auto rounded-xl border border-slate-100">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  <th className={th}>{full ? "Tanggal nota" : "Tanggal layanan"}</th><th className={th}>No. nota</th>{full && <th className={th}>Cabang</th>}
                  <th className={cn(th, "text-right")}>Tagihan</th><th className={cn(th, "text-center")}>Status bayar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {error ? (
                  <tr><td colSpan={cols} className="py-10 text-center text-rose-600">{error}</td></tr>
                ) : !d ? (
                  <tr><td colSpan={cols} className="py-10 text-center text-slate-400">Memuat...</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={cols} className="py-10 text-center text-slate-400">Belum ada transaksi.</td></tr>
                ) : rows.map((r) => (
                  <tr key={r.id} onClick={() => setNota(r.id)} onKeyDown={(e) => e.key === "Enter" && setNota(r.id)} tabIndex={0} className="cursor-pointer hover:bg-brand-50/40 focus:bg-slate-50 focus:outline-none">
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmy(r.date)}</td>
                    <td className="px-3 py-2.5 font-mono font-bold text-brand-700">{r.no}</td>
                    {full && <td className="px-3 py-2.5 text-slate-600">{r.outlet_name}</td>}
                    <td className={cn("px-3 py-2.5 text-right font-bold tabular-nums", r.cancelled ? "text-slate-300 line-through" : "text-slate-800")}>{rp(r.total)}</td>
                    <td className="px-3 py-2.5 text-center">
                      {r.cancelled
                        ? <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-500">Dibatalkan</span>
                        : <span className={cn("whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", PAY[r.payment].cls)}>{PAY[r.payment].label}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {nota && (full
        ? <NotaModal transactionId={nota} onClose={() => setNota(null)} />
        : <NotaCleanox id={nota} onClose={() => setNota(null)} onChanged={load} />)}
      {deposit && <DepositHistoryDialog id={id} onClose={() => setDeposit(false)} />}
    </>,
    document.body,
  );
}
