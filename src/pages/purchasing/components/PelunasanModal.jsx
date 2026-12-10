import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArrowUpTray, HiOutlineXMark } from "react-icons/hi2";
import { api, getToken } from "../../../lib/api";
import { cn, dmy, rp } from "../utils/format";
import AccountSelect from "./AccountSelect";
import PickedFilePreview from "./PickedFilePreview";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const lbl = "block text-[11px] font-semibold text-slate-500";
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

// Proses Pelunasan: catat cicilan / pelunasan pengajuan kredit (tersimpan di SuperApp, dijurnal di alfi).
export default function PelunasanModal({ prId, onClose, onDone }) {
  const [d, setD] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [bank, setBank] = useState("");
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState(today());
  const [note, setNote] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    () => api(`/finance-ho/purchasing/requests/${prId}/installments`).then(setD).catch((e) => setError(e.message)),
    [prId]
  );
  useEffect(() => {
    load();
    api("/finance-ho/accounts/select?headers=1")
      .then((r) => {
        const banks = (r.data || []).filter((a) => /^1-13\d\d$/.test(a.code) && !Number(a.is_header));
        setAccounts(banks);
        setBank(String(banks.find((a) => a.code === "1-1301")?.id || ""));
      })
      .catch((e) => setError(e.message));
  }, [load]);

  const pr = d?.pr;
  const sisa = d?.summary.sisa || 0;
  const payable = !!pr && Number(pr.status) === 6 && sisa > 0;

  const submit = async () => {
    setError("");
    const nominal = Number(amount) || 0;
    if (nominal <= 0) return setError("Nominal bayar wajib diisi.");
    if (nominal > sisa) return setError(`Nominal bayar melebihi sisa hutang (Rp ${rp(sisa)}).`);
    if (!bank) return setError("Bank wajib dipilih.");
    if (!file) return setError("Bukti pembayaran wajib diunggah.");
    const fd = new FormData();
    fd.append("nominal_bayar", String(nominal));
    fd.append("bank_account_id", bank);
    fd.append("paid_at", paidAt);
    if (note.trim()) fd.append("note", note.trim());
    fd.append("attachments", file);
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/finance-ho/purchasing/requests/${prId}/installments`, {
        method: "POST",
        headers: { Authorization: `Bearer ${getToken()}` },
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Gagal mencatat pembayaran");
      onDone(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const journalNow = async (paymentId) => {
    setError("");
    if (!bank) return setError("Pilih Bank dulu untuk membuat jurnal.");
    setBusy(true);
    try {
      await api(`/finance-ho/purchasing/requests/${prId}/installments/${paymentId}/journal`, {
        method: "POST",
        body: JSON.stringify({ bank_account_id: Number(bank) }),
      });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-800">Proses Pelunasan</h3>
            <p className="truncate text-xs text-slate-400">{pr ? `${pr.pr_code} · ${pr.nama_barang}` : "Memuat..."}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>

        <div className="space-y-4 overflow-y-auto px-6 py-5">
          {d && (
            <div className="grid grid-cols-3 gap-3 rounded-2xl bg-slate-50 p-4 text-xs">
              {[["Target", d.summary.target, "text-slate-800"], ["Sudah bayar", d.summary.paid, "text-success-700"], ["Sisa", sisa, "text-rose-600"]].map(([k, v, tone]) => (
                <div key={k}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k}</p><p className={cn("font-bold tabular-nums", tone)}>Rp {rp(v)}</p></div>
              ))}
            </div>
          )}

          {d && d.payments.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 text-xs">
              {d.payments.map((p) => (
                <li key={p.payment_id} className="flex items-center justify-between gap-3 px-4 py-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-700">{dmy(p.paid_date)} · {p.paid_by_name || "-"}</p>
                    <p className="truncate text-[10px] text-slate-400">
                      {p.entry_no || (
                        <>Belum dijurnal di alfi · <button type="button" disabled={busy} onClick={() => journalNow(p.payment_id)} className="font-bold text-brand-700 hover:underline">Jurnalkan</button></>
                      )}
                      {p.note ? ` · ${p.note}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 font-bold tabular-nums text-slate-800">Rp {rp(p.nominal_bayar)}</span>
                </li>
              ))}
            </ul>
          )}

          {pr && !payable && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
              {sisa <= 0 ? "Pengajuan ini sudah lunas." : "Pengajuan ini tidak dalam tahap pembayaran."}
            </p>
          )}

          <label className={lbl}>Bank
            <div className="mt-1"><AccountSelect accounts={accounts} value={bank} onChange={setBank} placeholder="— Pilih akun bank —" ariaLabel="Bank" /></div>
          </label>

          {payable && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={lbl}>Nominal bayar *
                    <input type="text" inputMode="numeric" placeholder="0" value={amount ? rp(amount) : ""}
                      onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, "").replace(/^0+/, ""))}
                      className={cn(inputCls, "mt-1 text-right font-semibold tabular-nums")} />
                  </label>
                  <button type="button" onClick={() => setAmount(String(Math.floor(sisa)))} className="mt-1 text-[11px] font-bold text-brand-700 hover:underline">Lunasi semua sisa</button>
                </div>
                <label className={lbl}>Tanggal bayar *
                  <input type="date" max={today()} value={paidAt} onChange={(e) => e.target.value && setPaidAt(e.target.value)} className={cn(inputCls, "mt-1")} />
                </label>
              </div>
              <div className="flex items-stretch gap-3">
              {file && <PickedFilePreview file={file} onRemove={() => setFile(null)} className="h-24 w-32" />}
              <label className={cn("flex h-24 min-w-0 cursor-pointer flex-col", file ? "w-32 shrink-0" : "flex-1", "items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 px-3 text-center hover:border-brand-400 hover:bg-brand-50/40 focus-within:border-brand-500")}>
                <HiOutlineArrowUpTray className="h-5 w-5 text-slate-400" />
                <span className="max-w-full truncate text-[11px] font-semibold text-slate-700">{file ? "Ganti bukti" : <>Unggah bukti pembayaran <span className="text-rose-500">*</span></>}</span>
                <span className="text-[10px] text-slate-400">Foto / PDF · maks 10 MB</span>
                <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => { setFile(e.target.files?.[0] || null); e.target.value = ""; }} className="sr-only" />
              </label>
              </div>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Catatan (opsional)" aria-label="Catatan" className={cn(inputCls, "h-auto py-2")} />
            </>
          )}
        </div>

        {error && <p className="border-t border-rose-200 bg-rose-50 px-6 py-2.5 text-xs text-rose-700">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100">Batal</button>
          {payable && (
            <button type="button" onClick={submit} disabled={busy} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50">
              {busy ? "Memproses..." : "Catat pembayaran"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
