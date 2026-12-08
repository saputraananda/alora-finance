import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";

const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");

// Pengajuan deposit dari POS yang menunggu keputusan. Menyetujui = saldo pelanggan di POS bertambah.
export default function DepositRequests({ tick, onChanged }) {
  const [rows, setRows] = useState(null);
  const [act, setAct] = useState(null); // { id, mode: approve | reject }
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      setRows((await api("/finance-ho/customers/deposit/requests")).rows);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => { load(); }, [load, tick]);

  const open = (id, mode) => { setAct({ id, mode }); setReason(""); setError(""); setNotice(""); };
  const send = async (r) => {
    setBusy(true);
    setError("");
    try {
      const body = act.mode === "approve" ? { amount: r.amount } : { reason };
      const out = await api(`/finance-ho/customers/deposit/requests/${r.id}/${act.mode}`, { method: "POST", body: JSON.stringify(body) });
      setNotice(out.message);
      onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setAct(null);
      setBusy(false);
      load();
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <p className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-xs font-bold text-slate-700">
        Menunggu persetujuan{rows ? ` (${rows.length})` : ""}
      </p>
      {notice && <p className="mx-4 mt-3 rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}</p>}
      {error && <p className="mx-4 mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}
      {!rows?.length ? (
        <p className="px-4 py-4 text-xs text-slate-400">{rows ? "Tidak ada pengajuan yang menunggu." : "Memuat..."}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className="px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-slate-800">{r.name} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{r.category}</span></p>
                  <p className="mt-0.5 text-slate-600">{r.reason || "-"}{r.notas.length ? ` · Nota ${r.notas.join(", ")}` : ""}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">{r.outlet_name} · diajukan {r.requested_by || "-"} · {dmy(r.created_date)}</p>
                </div>
                <p className="text-sm font-extrabold tabular-nums text-slate-800">Rp {rp(r.amount)}</p>
                {act?.id !== r.id && (
                  <div className="flex gap-1.5">
                    <button type="button" disabled={busy} onClick={() => open(r.id, "approve")} className="rounded-full bg-success-600 px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-success-700 disabled:opacity-50">Setujui</button>
                    <button type="button" disabled={busy} onClick={() => open(r.id, "reject")} className="rounded-full border border-rose-200 bg-white px-3.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Tolak</button>
                  </div>
                )}
              </div>
              {act?.id === r.id && (
                <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                  {act.mode === "approve"
                    ? <p className="text-slate-600">Saldo {r.name} akan bertambah <b>Rp {rp(r.amount)}</b>. Lanjutkan?</p>
                    : <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Alasan penolakan (wajib)" className="min-w-[220px] flex-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none focus:border-brand-500" />}
                  <button type="button" disabled={busy} onClick={() => setAct(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-[11px] font-bold text-slate-600 hover:bg-slate-50">Batal</button>
                  <button type="button" disabled={busy || (act.mode === "reject" && !reason.trim())} onClick={() => send(r)} className={`rounded-xl px-4 py-2 text-[11px] font-bold text-white disabled:opacity-50 ${act.mode === "approve" ? "bg-success-600 hover:bg-success-700" : "bg-rose-600 hover:bg-rose-700"}`}>
                    {busy ? "Memproses..." : act.mode === "approve" ? "Ya, setujui" : "Kirim penolakan"}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
