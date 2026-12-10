import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import AccountSelect from "../purchasing/components/AccountSelect";

const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.abs(Number(n) || 0));
const num = (v) => (typeof v === "number" ? Math.round(v) : Number(String(v ?? "").replace(/[^0-9]/g, "")) || 0);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");

// Form jurnal manual untuk deposit non-member yang masuk (mis. kelebihan bayar jadi deposit).
// Isi awal = saran alfi (Debit akun metode bayar, Kredit akun saldo); Finance bisa mengubah lalu klik Buat jurnal.
export default function DepositJournalModal({ row, onClose, onDone }) {
  const [sug, setSug] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [debit, setDebit] = useState("");
  const [credit, setCredit] = useState("");
  const [amount, setAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api(`/finance-ho/customers/deposit/entry/${row.deposit_id}/journal`).then((r) => {
      setSug(r);
      if (r.status === "SARAN") {
        setDebit(r.debit_account_id ? String(r.debit_account_id) : "");
        setCredit(r.credit_account_id ? String(r.credit_account_id) : "");
        setAmount(num(r.amount));
      }
    }).catch((e) => setErr(e.message));
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts(r.data || [])).catch(() => {});
  }, [row.deposit_id]);

  const make = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api(`/finance-ho/customers/deposit/entry/${row.deposit_id}/journal`, { method: "POST", body: JSON.stringify({ debit_account_id: Number(debit), credit_account_id: Number(credit), amount }) });
      onDone?.(r.entry_no);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const ready = debit && credit && debit !== credit && amount > 0;

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-3xl bg-white p-5 text-xs shadow-2xl">
        <div className="mb-3 flex items-start justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-800">Buat jurnal deposit</h3>
            <p className="text-slate-500">{row.keterangan}</p>
            {sug?.status === "SARAN" && <p className="mt-0.5 text-[11px] text-slate-400">Tanggal jurnal {dmy(sug.date)} · via {sug.payment_method}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="text-slate-400 hover:text-slate-600"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        {!sug && !err && <p className="text-slate-400">Memuat...</p>}
        {sug && sug.status !== "SARAN" && <p className="text-slate-600">{sug.message}</p>}
        {sug?.status === "SARAN" && (
          <div className="space-y-2.5">
            <div>
              <p className="mb-1 font-semibold text-slate-600">Debit</p>
              <AccountSelect accounts={accounts} value={debit} onChange={setDebit} placeholder="— Pilih akun debit —" ariaLabel="Akun debit" />
            </div>
            <div>
              <p className="mb-1 font-semibold text-slate-600">Kredit</p>
              <AccountSelect accounts={accounts} value={credit} onChange={setCredit} placeholder="— Pilih akun kredit —" ariaLabel="Akun kredit" />
            </div>
            <label className="block font-semibold text-slate-600">Nominal
              <input inputMode="numeric" value={amount ? rp(amount) : ""} onChange={(e) => setAmount(num(e.target.value))} placeholder="0" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-right font-semibold tabular-nums outline-none focus:border-brand-500" />
            </label>
            {debit && debit === credit && <p className="text-[11px] font-semibold text-rose-600">Akun debit dan kredit tidak boleh sama.</p>}
            <div className="flex justify-end">
              <button type="button" disabled={busy || !ready} onClick={make} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Memproses..." : "Buat jurnal"}</button>
            </div>
          </div>
        )}
        {err && <p className="mt-2 text-[11px] font-semibold text-rose-600">{err}</p>}
      </div>
    </div>,
    document.body
  );
}
