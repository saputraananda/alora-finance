import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { cn, dmyTime } from "../purchasing/utils/format";
import { MOVE_CLS, fmtQty, todayStr } from "./utils";

export const CENTRAL = "central";
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wide text-slate-500";
const thPad = th.replace("px-3", "px-4") + " text-center"; // tabel Riwayat Stok: sejajar dengan sel (px-4)

// Riwayat pergerakan stok satu item (cabang: log POS; Gudang Sentral: log alfi)
export function LogModal({ outletId, row, onClose }) {
  const [logs, setLogs] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api(outletId === CENTRAL ? `/finance-ho/inventory/central/${row.central_id || row.item_id}/logs` : `/finance-ho/inventory/stock/${row.item_id}/logs?outlet_id=${outletId}`).then((r) => setLogs(r.data || [])).catch((e) => setErr(e.message));
  }, [outletId, row.item_id, row.central_id]);
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div><h3 className="text-base font-bold text-slate-800">Riwayat Stok</h3><p className="text-xs text-slate-500">{row.item_name} · {row.item_unit || row.unit}</p></div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="overflow-auto px-3 pb-3 pt-2">
          {err ? <p className="p-5 text-xs text-rose-600">{err}</p> : !logs ? <p className="p-10 text-center text-xs text-slate-400">Memuat...</p> : logs.length === 0 ? <p className="p-10 text-center text-xs text-slate-400">Belum ada riwayat.</p> : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={cn(thPad, "!text-left")}>Waktu</th><th className={thPad}>Tipe</th><th className={thPad}>Qty</th><th className={thPad}>Sebelum</th><th className={thPad}>Sesudah</th><th className={thPad}>Petugas</th><th className={cn(thPad, "!text-left")}>Catatan</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-left align-middle text-slate-500">{dmyTime(l.created_at)}</td>
                    <td className="px-4 py-3 text-center align-middle"><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", MOVE_CLS[l.movement_type] || "border-slate-200 bg-slate-50 text-slate-600")}>{l.movement_type}</span></td>
                    <td className="px-4 py-3 text-center align-middle tabular-nums">{fmtQty(l.qty)}</td>
                    <td className="px-4 py-3 text-center align-middle tabular-nums text-slate-500">{fmtQty(l.qty_before)}</td>
                    <td className="px-4 py-3 text-center align-middle font-semibold tabular-nums">{fmtQty(l.qty_after)}</td>
                    <td className="px-4 py-3 text-center align-middle text-slate-600">{l.employee_name || "-"}</td>
                    <td className="max-w-[260px] px-4 py-3 text-left align-middle text-slate-500"><span className="line-clamp-2" title={l.notes}>{l.notes || "-"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// Input Pemakaian Harian (sama seperti SuperApp). MENULIS ke POS: tr_stock_opname, tr_inventory_stock, tr_inventory_log.
export function DailyUsageModal({ outletId, outletName, onClose, onSaved }) {
  const { user } = useAuth();
  const petugas = user?.fullName || user?.name || user?.username || "-";
  const [date, setDate] = useState(todayStr());
  const [lines, setLines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setLoading(true);
    api(`/finance-ho/inventory/daily?outlet_id=${outletId}&date=${date}`)
      .then((r) => setLines((r.data || []).map((x) => ({ ...x, qty: x.filled ? String(x.qty_used) : "" }))))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [outletId, date]);

  const save = async (e) => {
    e.preventDefault();
    const out = lines.filter((l) => l.qty !== "" && Number(l.qty) >= 0).map((l) => ({ item_id: l.item_id, qty_used: Number(l.qty), notes: l.notes || null }));
    if (!out.length) { setError("Isi minimal 1 item dengan qty pemakaian"); return; }
    setBusy(true);
    setError("");
    try {
      const r = await api("/finance-ho/inventory/daily", { method: "POST", body: JSON.stringify({ outlet_id: Number(outletId), date, lines: out }) });
      onSaved(r.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <form onSubmit={save} className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">Input Pemakaian Harian</h3><p className="text-xs text-slate-500">{outletName}</p></div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-3">
          <label className="text-[10px] font-bold uppercase text-slate-400">Tanggal
            <input type="date" value={date} max={todayStr()} onChange={(e) => e.target.value && setDate(e.target.value)} className="mt-1 block h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-brand-500" />
          </label>
          <div className="min-w-[180px] flex-1 text-[10px] font-bold uppercase text-slate-400">Petugas
            <p className="mt-1 flex h-9 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold normal-case text-slate-700">{petugas}</p>
          </div>
        </div>
        {error && <p className="px-5 pt-3 text-xs text-rose-600">{error}</p>}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          <table className="min-w-full text-xs">
            <thead className="text-[10px] uppercase text-slate-400"><tr><th className="py-2 text-left font-semibold">Item</th><th className="w-28 py-2 text-right font-semibold">Qty pakai</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {lines.length === 0 ? (
                <tr><td colSpan={2} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada item di outlet ini."}</td></tr>
              ) : lines.map((l, i) => (
                <tr key={l.item_id}>
                  <td className="py-2 pr-3"><p className="font-semibold text-slate-800">{l.item_name}</p><p className="text-[10px] text-slate-400">{l.unit}</p></td>
                  <td className="py-2"><input type="number" min="0" step="0.01" placeholder="0" value={l.qty} onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right text-sm font-semibold text-slate-800 outline-none focus:border-brand-500" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 p-4">
          <button type="submit" disabled={busy || loading} className="w-full rounded-xl bg-gradient-to-r from-gold-300 via-gold-400 to-gold-600 py-2.5 text-xs font-bold text-gold-ink hover:brightness-105 disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan Pemakaian Harian"}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}
