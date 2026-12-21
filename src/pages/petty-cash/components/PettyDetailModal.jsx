import { useEffect, useState } from "react";
import { ImageLink } from "../../../components/ui/ImageDialog";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";
import { cn, dmyTime, rp } from "../../purchasing/utils/format";
import AccountSelect from "../../purchasing/components/AccountSelect";

// Nama status disamakan di filter, kolom status, modal, dan tombol aksi (juga dipakai halaman daftar)
export const STATUS_META = {
  PENDING: { label: "Pengajuan", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  DONE: { label: "Disetujui", cls: "bg-success-50 text-success-700 border-success-200" },
  REJECTED: { label: "Ditolak", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

export const typeLabel = (r) => `${r.type === "Masuk" ? "Masuk" : "Keluar"} · ${r.is_petty_cash ? "Laci outlet" : "Central Cash"}`;

function Field({ label, children }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-0.5 text-xs font-medium text-slate-700">{children || "-"}</div>
    </div>
  );
}

const SOURCE_HINT = {
  saved: "Mengikuti pilihan sebelumnya untuk kategori ini",
  match: "Disarankan otomatis dari nama kategori",
  outlet: "Otomatis dari pengaturan outlet",
  central: "Otomatis: Cash Central",
};

export default function PettyDetailModal({ id, onClose, onChanged }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [accounts, setAccounts] = useState([]);
  const [debitId, setDebitId] = useState("");
  const [creditId, setCreditId] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [imgFailed, setImgFailed] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  useEffect(() => {
    api(`/finance-ho/petty-cash/${id}`)
      .then((r) => {
        setD(r.data);
        const dId = r.data.review?.debit?.id ?? r.data.suggestion?.debit_account_id;
        const cId = r.data.review?.credit?.id ?? r.data.suggestion?.credit_account_id;
        setDebitId(dId ? String(dId) : "");
        setCreditId(cId ? String(cId) : "");
      })
      .catch((e) => setError(e.message));
  }, [id]);

  const pending = d?.status === "PENDING" && !d?.rejected_in_pos;
  const done = d?.status === "DONE";
  const accountsChanged = done && (String(d.review?.debit?.id || "") !== debitId || String(d.review?.credit?.id || "") !== creditId);
  useEffect(() => {
    if (!pending && !done) return;
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts(r.data || [])).catch((e) => setActionError(e.message));
  }, [pending, done]);

  const act = async (path, body) => {
    setBusy(true);
    setActionError("");
    try {
      const r = await api(`/finance-ho/petty-cash/${id}/${path}`, { method: "POST", body: JSON.stringify(body) });
      onChanged?.(r.message);
      onClose();
    } catch (e) {
      setActionError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveAccounts = async () => {
    if (!debitId || !creditId) return setActionError("Pilih akun Debit dan Kredit.");
    if (debitId === creditId) return setActionError("Akun Debit dan Kredit tidak boleh sama.");
    setBusy(true);
    setActionError("");
    try {
      const r = await api(`/finance-ho/petty-cash/${id}/accounts`, { method: "POST", body: JSON.stringify({ debit_account_id: Number(debitId), credit_account_id: Number(creditId) }) });
      setSavedMsg(r.message || "Tersimpan.");
      const fresh = await api(`/finance-ho/petty-cash/${id}`);
      setD(fresh.data);
      onChanged?.();
    } catch (e) {
      setActionError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const approve = () => {
    if (!debitId) return setActionError("Pilih akun Debit.");
    if (!creditId) return setActionError("Pilih akun Kredit.");
    if (debitId === creditId) return setActionError("Akun Debit dan Kredit tidak boleh sama.");
    return act("approve", { debit_account_id: Number(debitId), credit_account_id: Number(creditId) });
  };
  const reject = () => {
    if (!reason.trim()) return setActionError("Alasan penolakan wajib diisi.");
    return act("reject", { note: reason.trim() });
  };

  const st = d ? STATUS_META[d.status] : null;
  const sg = d?.suggestion;

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div>
            <h3 className="text-base font-bold text-slate-800">Kas Kecil #{id}</h3>
            {d && <p className="text-xs text-slate-500">{d.outlet_name} · {dmyTime(d.tx_at)}</p>}
          </div>
          <div className="flex items-center gap-3">
            {st && <span className={cn("rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", st.cls)}>{st.label}</span>}
            <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
          </div>
        </div>

        <div className="space-y-4 overflow-auto p-5">
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
          {!d && !error && <p className="py-8 text-center text-xs text-slate-400">Memuat...</p>}

          {d && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Jenis">{typeLabel(d)}</Field>
                <Field label="Nominal"><span className="text-sm font-bold text-slate-800">Rp {rp(d.amount)}</span></Field>
                <Field label="Kategori">{d.category}</Field>
                <Field label="Pengaju">{d.requester_name}</Field>
                <Field label="Status di POS">{d.pos_status}{d.pos_reviewer_name ? ` · ${d.pos_reviewer_name}` : ""}</Field>
                <Field label="Outlet">{d.outlet_name}</Field>
              </div>
              <Field label="Keterangan"><p className="whitespace-pre-wrap">{d.description}</p></Field>
              {d.pos_rejected_reason && <Field label="Alasan ditolak di POS">{d.pos_rejected_reason}</Field>}

              <div>
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Bukti / nota</p>
                {d.receipt_url && imgFailed ? (
                  <p className="text-xs text-amber-600">
                    Gambar bukti tidak dapat dimuat dari server POS (file rusak atau tidak ditemukan).{" "}
                    <a href={d.receipt_url} target="_blank" rel="noreferrer" className="font-semibold underline">Coba buka alamatnya</a>
                  </p>
                ) : d.receipt_url ? (
                  <ImageLink href={d.receipt_url} image alt="Bukti petty cash">
                    <img src={d.receipt_url} alt="Bukti petty cash" className="max-h-64 cursor-zoom-in rounded-xl border border-slate-200 object-contain" onError={() => setImgFailed(true)} />
                  </ImageLink>
                ) : d.has_receipt ? (
                  <p className="text-xs text-amber-600">Ada bukti di POS, tetapi alamat server gambar belum diatur (POS_ASSET_BASE_URL).</p>
                ) : (
                  <p className="text-xs text-slate-400">Tidak ada bukti dilampirkan.</p>
                )}
              </div>

              {pending && (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                  <p className="text-xs font-bold text-slate-600">Jurnal yang akan dibuat saat disetujui</p>
                  {d.approved_in_pos && <p className="text-[11px] text-amber-600">Sudah disetujui di POS, tetapi akun belum bisa ditentukan otomatis. Pilih akun lalu Setujui.</p>}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">Akun Debit</p>
                      <div className="mt-1"><AccountSelect accounts={accounts} value={debitId} onChange={setDebitId} placeholder="— Pilih akun debit —" ariaLabel="Akun debit" invalid={!debitId} /></div>
                      <p className="mt-1 text-[10px] text-slate-400">{sg?.debit_source ? SOURCE_HINT[sg.debit_source] : "Tidak bisa ditentukan otomatis, pilih manual."}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">Akun Kredit</p>
                      <div className="mt-1"><AccountSelect accounts={accounts} value={creditId} onChange={setCreditId} placeholder="— Pilih akun kredit —" ariaLabel="Akun kredit" invalid={!creditId} /></div>
                      <p className="mt-1 text-[10px] text-slate-400">{sg?.credit_source ? SOURCE_HINT[sg.credit_source] : "Tidak bisa ditentukan otomatis, pilih manual."}</p>
                    </div>
                  </div>
                </div>
              )}

              {d.status === "DONE" && d.review && (
                <div className="rounded-2xl border border-brand-200 bg-brand-50/50 p-4 text-xs text-slate-700">
                  <p className="font-bold text-success-700">Sudah masuk jurnal {d.review.entry_no || ""}</p>
                  <p className="mt-1 text-slate-500">Disetujui {dmyTime(d.review.reviewed_at)}{d.review.note ? ` · ${d.review.note}` : ""}</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">Akun Debit</p>
                      <div className="mt-1"><AccountSelect accounts={accounts} value={debitId} onChange={(v) => { setDebitId(v); setSavedMsg(""); }} placeholder="— Pilih akun debit —" ariaLabel="Akun debit" invalid={!debitId} /></div>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold text-slate-500">Akun Kredit</p>
                      <div className="mt-1"><AccountSelect accounts={accounts} value={creditId} onChange={(v) => { setCreditId(v); setSavedMsg(""); }} placeholder="— Pilih akun kredit —" ariaLabel="Akun kredit" invalid={!creditId} /></div>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-end gap-3">
                    {savedMsg && <span className="text-[11px] font-semibold text-brand-700">{savedMsg}</span>}
                    <button type="button" onClick={saveAccounts} disabled={busy || !accountsChanged} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-40">{busy ? "Menyimpan..." : "Simpan perubahan akun"}</button>
                  </div>
                </div>
              )}
              {d.status === "REJECTED" && (
                <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4 text-xs text-slate-700">
                  <p className="font-bold text-rose-700">{d.rejected_in_pos ? "Ditolak di POS" : "Ditolak Finance"}</p>
                  {d.review?.note && <p className="mt-1">{d.review.note}</p>}
                  {d.review?.reviewed_at && <p className="mt-1 text-slate-500">{dmyTime(d.review.reviewed_at)}</p>}
                </div>
              )}

              {pending && rejecting && (
                <label className="block text-[11px] font-bold text-slate-500">Alasan penolakan
                  <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-rose-400" />
                </label>
              )}
              {actionError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{actionError}</p>}
            </>
          )}
        </div>

        {pending && (
          <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 p-4">
            {rejecting ? (
              <>
                <button type="button" onClick={() => { setRejecting(false); setActionError(""); }} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-500">Batal</button>
                <button type="button" onClick={reject} disabled={busy} className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60">{busy ? "Memproses..." : "Tolak"}</button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => { setRejecting(true); setActionError(""); }} disabled={busy} className="rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50">Tolak</button>
                <button type="button" onClick={approve} disabled={busy} className="rounded-xl bg-success-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-success-700 disabled:opacity-60">{busy ? "Memproses..." : "Setujui"}</button>
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
