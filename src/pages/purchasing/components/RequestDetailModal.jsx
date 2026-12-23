import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { settingsPath } from "../../settings/sections";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import PayModal from "./PayModal";
import AttachmentPreview from "./AttachmentPreview";
import AccountSelect from "./AccountSelect";
import DocumentModal from "./DocumentModal";
import { DOCUMENTS, documentsFor } from "../utils/dokumen";
import { HiOutlineDocumentText, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";
import { TYPE_LABEL, getStatusDisplay, cn, dmy, dmyTime, rp, logActionLabel, logDateTime } from "../utils/format";

function Field({ label, children }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-0.5 text-xs font-medium text-slate-700">{children || "-"}</div>
    </div>
  );
}

// direct: dibuka dari ikon Setujui / Bayar di daftar — langsung konfirmasi Setujui (bila menunggu keputusan)
// atau modal Bayar (bila menunggu bayar); detail tampil setelah selesai.
export default function RequestDetailModal({ id, onClose, onChanged, direct = false }) {
  const [autoMode, setAutoMode] = useState(false);
  const [finished, setFinished] = useState(false);
  const autoDone = useRef(false);
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [paying, setPaying] = useState(false);
  const [docKind, setDocKind] = useState(null);
  const [notice, setNotice] = useState("");
  const [accounts, setAccounts] = useState([]);
  const [afAccount, setAfAccount] = useState("");

  const reload = () => api(`/finance-ho/purchasing/requests/${id}`).then(setD).catch(() => {});

  const journalNow = async (body = {}) => {
    setBusy(true);
    setActionError("");
    try {
      const r = await api(`/finance-ho/purchasing/requests/${id}/journal`, { method: "POST", body: JSON.stringify(body) });
      setNotice(r.message || "Jurnal dibuat.");
      await reload();
      onChanged?.();
    } catch (e) {
      setActionError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Lepas transaksi Kas Kecil (Cash Central) dari pengajuan ini; hanya di alfi, sebelum dibayar
  const [confirmRelease, setConfirmRelease] = useState(false);
  const releasePetty = async () => {
    setBusy(true);
    setActionError("");
    try {
      const r = await api(`/finance-ho/petty-cash/pr/${id}/release`, { method: "POST" });
      setNotice(r.message);
      setConfirmRelease(false);
      await reload();
      onChanged?.();
    } catch (e) {
      setActionError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const act = async (path, body) => {
    setBusy(true);
    setActionError("");
    try {
      await api(`/finance-ho/purchasing/requests/${id}/${path}`, { method: "POST", body: JSON.stringify(body || {}) });
      onChanged?.();
      onClose();
    } catch (e) {
      setActionError(e.message);
      setConfirmApprove(false);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    api(`/finance-ho/purchasing/requests/${id}`)
      .then((r) => alive && setD(r))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id]);

  const pr = d?.data;
  // Menunggu keputusan Finance: pengajuan biasa status 4, reimburse status 2 (sama dengan SuperApp)
  const canDecide = !!pr && Number(pr.status) === (pr.type === "reimburse" ? 2 : 4);
  const canPay = !!pr && Number(pr.status) === 5;
  // Porsi afiliasi: pengajuan campuran yang dibayar lewat buku bisnis lain — dijurnal dari sini (Dr beban / Cr Utang Afiliasi)
  const affiliate = d?.affiliate || null;
  const paidNoJournal = !!pr && !affiliate && [6, 7].includes(Number(pr.status)) && (d?.journals || []).filter((j) => !j.other_book).length === 0;
  useEffect(() => {
    if (affiliate && !accounts.length) api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts(r.data || [])).catch(() => {});
  }, [affiliate, accounts.length]);
  useEffect(() => {
    if (!direct || !pr || autoDone.current) return;
    autoDone.current = true;
    if (canPay) { setAutoMode(true); setPaying(true); }
    else if (canDecide) { setAutoMode(true); setConfirmApprove(true); }
  }, [direct, pr, canPay, canDecide]);
  const hideMain = direct && autoMode && !finished;

  const approveThenPay = async () => {
    setBusy(true);
    setActionError("");
    try {
      await api(`/finance-ho/purchasing/requests/${id}/approve`, { method: "POST", body: JSON.stringify({}) });
      onChanged?.();
      setConfirmApprove(false);
      await reload();
      setPaying(true);
    } catch (e) {
      setActionError(e.message);
      setConfirmApprove(false);
      setFinished(true);
    } finally {
      setBusy(false);
    }
  };
  const st = pr ? getStatusDisplay({ ...pr, total_paid: d?.total_paid }) : null;

  return createPortal(
    <div className={`fixed inset-0 z-[9999] flex items-center justify-center p-4${hideMain ? " hidden" : ""}`}>
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div>
            <h3 className="text-base font-bold text-slate-800">{pr ? `${pr.pr_code} · ${pr.nama_barang}` : "Detail pengajuan"}</h3>
            {pr && (
              <p className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", st.cls)}>{st.label}</span>
                {TYPE_LABEL[pr.type] || pr.type} · diajukan {dmy(pr.tanggal_pengajuan)}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup">
            <HiOutlineXMark className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 overflow-auto p-5">
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
          {!d && !error && <p className="py-10 text-center text-xs text-slate-400">Memuat...</p>}
          {d && !(canDecide || canPay || paidNoJournal) && notice && <p className="rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs text-brand-700">{notice}</p>}
          {d && !(canDecide || canPay || paidNoJournal) && actionError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{actionError}</p>}

          {pr && (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Field label="Pengaju">{pr.pengaju_name}</Field>
                <Field label="Departemen">{pr.department_name}</Field>
                <Field label="Outlet">{pr.outlet_name}</Field>
                <Field label="Jumlah">{pr.qty ? `${Number(pr.qty)} ${pr.satuan_name || ""}` : "-"}</Field>
                <Field label="Nominal">Rp {rp(pr.amount)}</Field>
                <Field label="Metode bayar">{pr.payment_method === "kredit" ? "Kredit" : pr.payment_method === "cash" ? "Tunai" : "-"}</Field>
                <Field label="Vendor">{pr.vendor}</Field>
                <Field label="Rekening tujuan">{pr.bank_name ? `${pr.bank_name} ${pr.nomor_rekening || ""} a.n. ${pr.atas_nama || "-"}` : null}</Field>
                <Field label="Jatuh tempo">{pr.jatuh_tempo ? dmy(pr.jatuh_tempo) : null}</Field>
              </div>

              {(pr.alasan_pembelian || pr.deskripsi) && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Alasan pembelian">{pr.alasan_pembelian}</Field>
                  <Field label="Deskripsi">{pr.deskripsi}</Field>
                </div>
              )}

              {pr.rejection_reason && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">Alasan ditolak: {pr.rejection_reason}</p>
              )}

              {d.classifications.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Klasifikasi</p>
                  <div className="flex flex-wrap gap-1.5">
                    {d.classifications.map((c) => (
                      <span key={c.id} className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                        {c.classification_name}{Number(c.nominal) ? ` · Rp ${rp(c.nominal)}` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {d.allocations.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Alokasi per outlet</p>
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-slate-100">
                      {d.allocations.map((a, i) => (
                        <tr key={i}>
                          <td className="py-1.5 pr-3 text-slate-600">{a.classification_name}</td>
                          <td className="py-1.5 pr-3 text-slate-500">{a.outlet_name || "Semua outlet"}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">Rp {rp(a.nominal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {d.petty_alloc && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-700">
                  <span>
                    <b>Kas Kecil Cash Central:</b> {d.petty_alloc.count} transaksi · Rp {rp(d.petty_alloc.total)}
                    {Math.round(Number(pr.amount) || 0) !== Math.round(d.petty_alloc.total) && (
                      <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                        selisih Rp {rp(Math.abs(Math.round(Number(pr.amount) || 0) - Math.round(d.petty_alloc.total)))} dari nominal pengajuan
                      </span>
                    )}
                  </span>
                  {![6, 7].includes(Number(pr.status)) && (confirmRelease ? (
                    <span className="flex items-center gap-1.5">
                      <span className="text-[11px]">Lepas semua transaksi?</span>
                      <button type="button" disabled={busy} onClick={() => setConfirmRelease(false)} className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 disabled:opacity-60">Tidak</button>
                      <button type="button" disabled={busy} onClick={releasePetty} className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-60">{busy ? "Memproses..." : "Ya, lepas"}</button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setConfirmRelease(true)} className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:border-rose-300 hover:text-rose-700">Lepas alokasi</button>
                  ))}
                </div>
              )}

              {(d.journals || []).length > 0 && (
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Jurnal di alfi{d.campuran ? " · pengajuan campuran" : ""}</p>
                  <ul className="space-y-1 text-xs">
                    {d.journals.map((j, i) => (
                      <li key={i} className="text-slate-600">
                        <span className="font-semibold text-brand-700">{j.entry_no}</span> · Rp {rp(j.amount)}
                        {d.campuran && <span className={cn("ml-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold", j.other_book ? "bg-slate-100 text-slate-500" : "bg-brand-50 text-brand-700")}>buku {j.business_name}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {d.payments.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Riwayat pembayaran · total Rp {rp(d.total_paid)}</p>
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-slate-100">
                      {d.payments.map((p, i) => (
                        <tr key={i}>
                          <td className="py-1.5 pr-3 tabular-nums text-slate-500">{dmyTime(p.paid_at)}</td>
                          <td className="py-1.5 pr-3 text-slate-600">{p.paid_by_name || "-"}</td>
                          <td className="py-1.5 pr-3 text-slate-500">{p.note || ""}</td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">Rp {rp(p.nominal_bayar)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {documentsFor(pr).length > 0 && (
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Dokumen</p>
                  <div className="flex flex-wrap gap-2">
                    {documentsFor(pr).map((k) => (
                      <button key={k} type="button" onClick={() => setDocKind(k)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-600 transition hover:border-brand-400 hover:text-brand-700">
                        <HiOutlineDocumentText className="h-4 w-4" /> {DOCUMENTS[k].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Lampiran ({d.attachments.length})</p>
                {d.attachments.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada lampiran.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {d.attachments.map((a) => <AttachmentPreview key={a.attachment_id} prId={id} file={a} />)}
                  </div>
                )}
              </div>

              <div>
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Riwayat</p>
                <div className="space-y-2.5">
                  {d.logs.map((l, i) => (
                    <div key={l.log_id ?? i} className="flex items-start gap-2.5 text-xs">
                      <div className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                      <div className="min-w-0 flex-1">
                        <p className="text-slate-700">
                          <span className="font-bold text-slate-800">{logActionLabel(l.action, pr?.type === "reimburse")}</span>
                          <span className="ml-1.5 text-slate-400">oleh {l.by_name || "Sistem"}</span>
                        </p>
                        {l.note && <p className="mt-0.5 text-slate-500">{l.note}</p>}
                        <p className="mt-0.5 text-[10px] text-slate-400">{logDateTime(l.logged_at)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {(canDecide || canPay || paidNoJournal || affiliate || notice) && (
          <div className="border-t border-slate-100 bg-slate-50 p-4">
            {notice && <p className="mb-3 rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs text-brand-700">{notice}</p>}
            {actionError && <p className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{actionError}</p>}
            {(paidNoJournal || /belum dipetakan/i.test(`${notice} ${actionError}`)) && (
              <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                Jurnal belum bisa dibuat bila ada klasifikasi yang belum punya akun. Atur di{" "}
                <Link to={settingsPath("klasifikasi")} state={{ newTab: true }} className="font-bold underline">Pengaturan › Klasifikasi Pengajuan</Link>, lalu kembali ke sini dan klik Buat jurnal.
              </p>
            )}
            {affiliate && !rejecting && (
              <div className="mb-3 space-y-2.5 rounded-xl border border-brand-200 bg-white p-3 text-xs">
                <p className="text-slate-600">
                  <b className="text-slate-800">Pengajuan campuran</b> ini dibayar lewat buku <b>{affiliate.payer_name}</b>
                  {affiliate.payer_entry_no ? <> ({affiliate.payer_entry_no})</> : null}. Jurnalkan porsi {affiliate.business_name}: Debit akun beban yang dipilih, Kredit <b>Utang Afiliasi – {affiliate.payer_name}</b>.
                </p>
                {affiliate.payer_entry_no ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1 [&_button]:h-9 [&_button]:rounded-lg">
                      <AccountSelect accounts={accounts} value={afAccount} onChange={setAfAccount} placeholder="Pilih akun beban…" ariaLabel="Akun beban porsi" />
                    </div>
                    <button type="button" disabled={busy || !afAccount} onClick={() => journalNow({ debit_account_id: Number(afAccount) })} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50">
                      {busy ? "Memproses..." : "Jurnalkan porsi"}
                    </button>
                  </div>
                ) : (
                  <p className="text-amber-700">Jurnal pembayaran di buku {affiliate.payer_name} belum dibuat. Buat jurnal di sana dulu.</p>
                )}
              </div>
            )}
            {rejecting ? (
              <div className="space-y-2">
                <label className="text-[11px] font-bold text-slate-500">Alasan penolakan (wajib)</label>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-500/10"
                  placeholder="Tuliskan alasan agar pengaju tahu"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => { setRejecting(false); setReason(""); }} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-500">Batal</button>
                  <button type="button" disabled={busy || !reason.trim()} onClick={() => act("reject", { reason })} className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                    {busy ? "Memproses..." : "Tolak pengajuan"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500">{canPay ? "Sudah disetujui — siap dibayar." : paidNoJournal ? "Sudah dibayar, belum ada jurnal." : canDecide ? "Menunggu keputusan Finance." : ""}</p>
                <div className="flex gap-2">
                  {canDecide && (
                    <>
                      <button type="button" onClick={() => setRejecting(true)} className="rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50">Tolak</button>
                      <button type="button" onClick={() => setConfirmApprove(true)} className="rounded-xl bg-success-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-success-700">Setujui</button>
                    </>
                  )}
                  {canPay && (
                    <button type="button" onClick={() => setPaying(true)} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700">Bayar</button>
                  )}
                  {paidNoJournal && (
                    <button type="button" disabled={busy} onClick={() => journalNow()} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60">{busy ? "Memproses..." : "Buat jurnal"}</button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {docKind && <DocumentModal prId={id} kind={docKind} onClose={() => setDocKind(null)} />}

      {paying && pr && (
        <PayModal
          pr={pr}
          scope={d.scope || []}
          classifications={d.classifications}
          allocations={d.allocations}
          attachments={d.attachments}
          campuran={!!d.campuran}
          pettyAlloc={d.petty_alloc || null}
          onClose={() => { setPaying(false); if (hideMain) onClose(); }}
          onDone={(res) => {
            setPaying(false);
            setFinished(true);
            const j = res.journal;
            const ok = j && ["DIJURNAL", "SUDAH", "DILEWATI"].includes(j.status);
            const fk = res.faktur ? (res.faktur.error ? ` Faktur: ${res.faktur.error}` : ` Faktur ${res.faktur.voucher_no} tersimpan${res.faktur.stock_note ? `.${res.faktur.stock_note}` : ", stok bertambah."}`) : "";
            setNotice(`${res.message}${j ? ` Jurnal: ${j.message}` : ""}${fk}`);
            if (!ok && j) setActionError("");
            reload();
            onChanged?.();
          }}
        />
      )}

      <ConfirmModal
        open={confirmApprove}
        onClose={() => { setConfirmApprove(false); if (hideMain) onClose(); }}
        onConfirm={() => (direct && autoMode ? approveThenPay() : act("approve"))}
        loading={busy}
        tone="success"
        title="Setujui pengajuan ini?"
        desc={`${pr?.pr_code || ""} akan masuk ke daftar menunggu pembayaran dan statusnya berubah di SuperApp juga.`}
        confirmLabel="Ya, setujui"
      />
    </div>,
    document.body
  );
}
