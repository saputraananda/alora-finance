import { useCallback, useEffect, useRef, useState } from "react";
import { ImageLink } from "../../components/ui/ImageDialog";
import { createPortal } from "react-dom";
import { HiOutlineArrowUpTray, HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineClipboardDocument, HiOutlineDocumentArrowDown, HiOutlineDocumentText, HiOutlinePhoto, HiOutlineXMark } from "react-icons/hi2";
import { api, apiFileUrl, authHeaders } from "../../lib/api";
import { filterQuery } from "./FocFilter";
import PageSizeSelect from "../../components/ui/PageSizeSelect";
import AccountSelect from "../purchasing/components/AccountSelect";

// Frontliner Kasir › Refund Pendapatan.
// Pengajuan refund dari POS. Finance: Approve / Tolak → isi kronologi + rekening → unduh surat PDF → unggah bukti refund.
// Keputusan diteruskan ke POS/SuperApp. Jenis Deposit: Approve menambah saldo pelanggan, tanpa surat/bukti.

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const when = (d) => {
  const s = typeof d === "string" ? d : d ? new Date(d).toISOString() : "";
  if (s.length < 16) return "-";
  return `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}, ${s.slice(11, 13)}.${s.slice(14, 16)}`;
};
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

const STATE_META = {
  PENDING: { label: "Pending", cls: "border-amber-200 bg-amber-50 text-amber-700" },
  APPROVED: { label: "Disetujui", cls: "border-success-200 bg-success-50 text-success-700" },
  DONE: { label: "Selesai", cls: "border-success-200 bg-success-50 text-success-700" },
  REJECTED: { label: "Ditolak", cls: "border-rose-200 bg-rose-50 text-rose-700" },
};
const PILLS = [["pending", "Pending"], ["approved", "Disetujui"], ["rejected", "Ditolak"], ["all", "Semua"]];

const Badge = ({ state }) => <span className={cn("inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", STATE_META[state]?.cls)}>{STATE_META[state]?.label || state}</span>;
const Label = ({ children }) => <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{children}</p>;
const SumCard = ({ label, value, count, tone }) => (
  <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3">
    <Label>{label}</Label>
    <p className={cn("mt-0.5 text-lg font-extrabold tracking-tight", tone || "text-slate-800")}>Rp {rp(value)}</p>
    <p className="text-[11px] text-slate-400">{rp(count)} nota</p>
  </div>
);
const Card = ({ children }) => <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3.5">{children}</div>;
const inputCls = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";

const apiBase = () => (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

function Shell({ d, title, onClose, children, footer }) {
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[94vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-mono text-sm font-bold text-brand-800">{d?.order_no || title}</h3>
              {d && <Badge state={d.state} />}
            </div>
            {d && <p className="mt-0.5 text-[11px] text-slate-500">{when(d.order_date)} · {d.outlet_name}{d.cashier ? ` · oleh ${d.cashier}` : ""}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/50 px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

function Summary({ d }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><Label>Pelanggan</Label><p className="mt-1 font-bold text-slate-800">{d.customer_name}</p>{d.customer_phone && <p className="text-slate-500">{d.customer_phone}</p>}</Card>
        <Card>
          <Label>Pengajuan</Label>
          <span className="mt-1 inline-block rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">{d.refund_type}</span>
          <p className="mt-1 text-lg font-extrabold text-sky-800">Rp {rp(d.amount)}</p>
        </Card>
        <Card><Label>Dibayar</Label><p className="mt-1 font-bold text-slate-800">Rp {rp(d.paid_amount)}</p><p className="text-slate-500">{d.methods || "-"}</p></Card>
      </div>
      <div><Label>Alasan</Label><p className="mt-1 text-sm text-slate-700">{d.reason || "-"}</p></div>
    </>
  );
}

function PdfLink({ href, caption, name }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 hover:bg-slate-100">
      <span className="rounded-md bg-rose-50 px-2 py-1 text-[10px] font-extrabold text-rose-600">PDF</span>
      <span className="min-w-0"><span className="block truncate text-xs font-bold text-slate-700">{name || "Buka bukti refund (PDF)"}</span>{caption && <span className="block text-[11px] text-slate-400">{caption}</span>}</span>
    </a>
  );
}

function Proof({ src, caption }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return <p className="text-slate-400">Tidak ada file bukti.</p>;
  if (/\.pdf($|\?)/i.test(src)) return <PdfLink href={src} caption={caption} />;
  return (
    <figure>
      <ImageLink href={src} image alt={caption}><img src={src} alt={caption} onError={() => setBad(true)} className="max-h-56 cursor-zoom-in rounded-xl border border-slate-200 object-cover" /></ImageLink>
      <figcaption className="mt-1 text-[11px] font-semibold text-slate-500">{caption}</figcaption>
    </figure>
  );
}

// Jurnal refund: form Debit (akun) · Kredit (akun) · Nominal berisi SARAN; jurnal dibuat saat Finance klik Buat jurnal.
const num = (v) => (typeof v === "number" ? Math.round(v) : Number(String(v ?? "").replace(/[^0-9]/g, "")) || 0);
function JournalInfo({ d, onDone }) {
  const [sug, setSug] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [debit, setDebit] = useState("");
  const [credit, setCredit] = useState("");
  const [amount, setAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const open = d.state === "DONE" && !d.journal;

  useEffect(() => {
    if (!open) return;
    api(`/finance-ho/pos/refunds/${d.id}/journal`).then((r) => {
      setSug(r);
      if (r.status === "SARAN") {
        setDebit(r.debit_account_id ? String(r.debit_account_id) : "");
        setCredit(r.credit_account_id ? String(r.credit_account_id) : "");
        setAmount(num(r.amount));
      }
    }).catch((e) => setErr(e.message));
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts(r.data || [])).catch(() => { });
  }, [open, d.id]);

  if (d.state !== "DONE") return null;
  if (d.journal) return <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><Label>Jurnal</Label><p className="mt-1 text-slate-700">Sudah dijurnal: <b className="font-mono">{d.journal.entry_no}</b>.</p></div>;

  const make = async () => {
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await api(`/finance-ho/pos/refunds/${d.id}/journal`, { method: "POST", body: JSON.stringify({ debit_account_id: Number(debit), credit_account_id: Number(credit), amount }) });
      setMsg(r.message); await onDone?.();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const ready = debit && credit && debit !== credit && amount > 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <Label>Jurnal</Label>
      {!sug && !err && <p className="mt-1 text-slate-400">Memuat...</p>}
      {sug && sug.status !== "SARAN" && <p className="mt-1 text-slate-600">{sug.message}</p>}
      {sug?.status === "SARAN" && (
        <div className="mt-2 space-y-2.5">
          {sug.note && <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">{sug.note}</p>}
          <div>
            <p className="mb-1 font-semibold text-slate-600">Debit</p>
            <AccountSelect accounts={accounts} value={debit} onChange={setDebit} placeholder="— Pilih akun debit —" ariaLabel="Akun debit" />
          </div>
          <div>
            <p className="mb-1 font-semibold text-slate-600">Kredit</p>
            <AccountSelect accounts={accounts} value={credit} onChange={setCredit} placeholder="— Pilih akun kredit —" ariaLabel="Akun kredit" />
          </div>
          <label className="block font-semibold text-slate-600">Nominal
            <input inputMode="numeric" value={amount ? rp(amount) : ""} onChange={(e) => setAmount(num(e.target.value))} placeholder="0" className={cn(inputCls, "text-right font-semibold tabular-nums")} />
          </label>
          {debit && debit === credit && <p className="text-[11px] font-semibold text-rose-600">Akun debit dan kredit tidak boleh sama.</p>}
          <div className="flex justify-end">
            <button type="button" disabled={busy || !ready} onClick={make} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Memproses..." : "Buat jurnal"}</button>
          </div>
        </div>
      )}
      {msg && <p className="mt-1.5 text-[11px] font-semibold text-success-700">{msg}</p>}
      {err && <p className="mt-1.5 text-[11px] font-semibold text-rose-600">{err}</p>}
    </div>
  );
}

function useDetail(id) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setD(await api(`/finance-ho/pos/refunds/${id}`)); setError(""); } catch (e) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  return { d, error, reload: load };
}

// ── Modal Approve / Tolak ───────────────────────────────────────────────────
function ReviewModal({ id, onClose, onChanged }) {
  const { d, error, reload } = useDetail(id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const decide = async (what, body) => {
    setBusy(true);
    setErr("");
    try {
      const r = await api(`/finance-ho/pos/refunds/${id}/${what}`, { method: "POST", body: JSON.stringify(body || {}) });
      onChanged(r.message, what);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const posDone = d && d.pos_status && d.pos_status !== "Pending";
  const isDeposit = d?.refund_type === "Deposit";
  return (
    <Shell d={d} title="Refund" onClose={onClose} footer={d?.state === "PENDING" && (
      rejecting ? (
        <>
          <button type="button" disabled={busy} onClick={() => { setRejecting(false); setNote(""); }} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="button" disabled={busy || !note.trim()} onClick={() => decide("reject", { note })} className="rounded-xl bg-rose-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Memproses..." : "Kirim penolakan"}</button>
        </>
      ) : (
        <>
          <button type="button" disabled={busy || posDone} onClick={() => setRejecting(true)} className="rounded-xl border border-rose-200 bg-white px-5 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50">Tolak</button>
          <button type="button" disabled={busy || posDone} onClick={() => decide("approve")} className="rounded-xl bg-success-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm shadow-success-600/20 hover:bg-success-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Memproses..." : isDeposit ? "Setujui, tambah saldo" : "Setujui"}</button>
        </>
      )
    )}>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{error}</p>}
      {!d && !error && <p className="py-8 text-center text-slate-400">Memuat...</p>}
      {d && (
        <>
          <Summary d={d} />
          <div><Label>Bukti</Label><div className="mt-1"><Proof src={d.proof_image} caption="Bukti bayar nota" /></div></div>
          {rejecting && (
            <label className="block font-semibold text-slate-600">Alasan penolakan <span className="text-rose-500">*</span>
              <textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputCls} placeholder="Wajib diisi. Alasan ini juga tampil di POS/SuperApp." />
            </label>
          )}
          {d.review && !d.pos_decision && (
            <p className="rounded-xl bg-slate-50 p-3 text-slate-500">
              {d.review.status === "APPROVED" ? "Disetujui" : "Ditolak"} oleh <b>{d.review.reviewed_by_name || "-"}</b> pada {when(d.review.reviewed_at)}.
              {d.review.status === "REJECTED" && d.review.reject_reason ? ` Alasan: ${d.review.reject_reason}` : ""}
            </p>
          )}
          {d.pos_decision && (
            <p className="rounded-xl bg-slate-50 p-3 text-slate-500">
              {d.pos_status === "Approved" ? "Disetujui" : "Ditolak"} di POS/SuperApp{d.pos_decision.by_name ? <> oleh <b>{d.pos_decision.by_name}</b></> : null}{d.pos_decision.at ? ` pada ${when(d.pos_decision.at)}` : ""}.
              {d.pos_status === "Rejected" && d.pos_decision.note ? ` Alasan: ${d.pos_decision.note}` : ""}
            </p>
          )}
          <JournalInfo d={d} onDone={reload} />
          {isDeposit && d.state === "PENDING" && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800">Refund jenis <b>Deposit</b>: saat disetujui, saldo {d.customer_name} bertambah <b>Rp {rp(d.amount)}</b>. Tidak ada uang yang ditransfer.</p>}
          {err && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{err}</p>}
        </>
      )}
    </Shell>
  );
}

// ── Modal Surat refund (kronologi + rekening → PDF + teks chat) ─────────────
function SuratModal({ id, onClose, onChanged }) {
  const { d, error, reload } = useDetail(id);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [report, setReport] = useState(""); // TEXT REPORT boleh diedit sebelum disalin (tidak disimpan; kembali ke bawaan setelah Simpan)

  useEffect(() => {
    if (d && !f) setF({ kronologi: d.review?.kronologi || d.default_kronologi, recipient_name: d.review?.recipient_name || "", recipient_bank: d.review?.recipient_bank || "", recipient_account: d.review?.recipient_account || "" });
  }, [d, f]);

  useEffect(() => { setReport(d?.chat_text || ""); }, [d?.chat_text]);

  const saved = Boolean(d?.review?.letter_saved);
  const dirty = Boolean(f && d?.review && (f.kronologi !== (d.review.kronologi || "") || f.recipient_name !== (d.review.recipient_name || "") || f.recipient_bank !== (d.review.recipient_bank || "") || f.recipient_account !== (d.review.recipient_account || "")));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = async () => {
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await api(`/finance-ho/pos/refunds/${id}/surat`, { method: "PUT", body: JSON.stringify(f) });
      await reload();
      setMsg(`${r.message} Sekarang bisa diunduh.`);
      onChanged();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const download = async () => {
    setErr("");
    try {
      const res = await fetch(`${apiBase()}/api/finance-ho/pos/refunds/${id}/surat.pdf`, { headers: authHeaders() });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "Gagal mengunduh PDF");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `Surat Refund ${d.review.letter_no.replace(/\//g, "-")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setErr(e.message); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(report); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { setErr("Tidak bisa menyalin otomatis. Blok teksnya lalu salin manual."); }
  };

  return (
    <Shell d={d} title="Surat refund" onClose={onClose} footer={d && f && (
      <>
        <button type="button" disabled={busy} onClick={save} className="rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan"}</button>
        <button type="button" disabled={!saved || dirty} onClick={download} title={dirty ? "Simpan perubahan dulu" : "Unduh surat PDF"} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><HiOutlineDocumentArrowDown className="h-4 w-4" /> Unduh PDF</button>
      </>
    )}>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{error}</p>}
      {!d && !error && <p className="py-8 text-center text-slate-400">Memuat...</p>}
      {d && f && (
        <>
          <Summary d={d} />
          <div className="rounded-xl bg-slate-50 px-3 py-2.5">
            <Label>Nomor surat</Label>
            <p className="mt-0.5 font-mono text-sm font-bold text-slate-800">{d.review?.letter_no || "Dibuat otomatis saat disimpan"}</p>
            <p className="mt-1 text-[10px] text-slate-400">{d.review?.pos_synced || d.pos_status === "Approved" ? "Status di POS/SuperApp: sudah Disetujui." : "Status di POS/SuperApp ikut berubah menjadi Disetujui setelah surat tersimpan dan bukti refund diunggah."}</p>
          </div>
          <label className="block font-semibold text-slate-600">Kronologi
            <textarea rows={4} value={f.kronologi} onChange={set("kronologi")} className={inputCls} />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block font-semibold text-slate-600">Nama pemilik rekening
              <input value={f.recipient_name} onChange={set("recipient_name")} className={inputCls} placeholder="Mis. LIDIA" />
            </label>
            <label className="block font-semibold text-slate-600">Bank
              <input value={f.recipient_bank} onChange={set("recipient_bank")} className={inputCls} placeholder="Mis. BCA" />
            </label>
            <label className="block font-semibold text-slate-600">No rekening
              <input value={f.recipient_account} onChange={set("recipient_account")} className={inputCls} placeholder="Mis. 3000294411" inputMode="numeric" />
            </label>
          </div>
          {msg && <p className="rounded-xl border border-brand-200 bg-brand-50 p-3 font-semibold text-brand-700">{msg}</p>}
          {err && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{err}</p>}
          {saved && d.chat_text && (
            <div>
              <div className="flex items-center justify-between">
                <Label>TEXT REPORT</Label>
                <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50"><HiOutlineClipboardDocument className="h-3.5 w-3.5" /> {copied ? "Tersalin" : "Salin"}</button>
              </div>
              <textarea rows={14} value={report} onChange={(e) => setReport(e.target.value)} spellCheck={false} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
              <p className="mt-1 text-[10px] text-slate-400">{dirty ? "Form di atas diubah. Simpan dulu supaya teks ini ikut diperbarui." : "Teks bisa diedit sebelum disalin (mis. mengganti nama penerima). Perubahan di sini tidak disimpan."}</p>
            </div>
          )}
        </>
      )}
    </Shell>
  );
}

// ── Modal Upload bukti refund ───────────────────────────────────────────────
function BuktiModal({ id, onClose, onChanged }) {
  const { d, error, reload } = useDetail(id);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const pick = (e) => {
    const x = e.target.files?.[0];
    if (!x) return;
    setFile(x);
    setPreview(URL.createObjectURL(x));
  };
  const upload = async () => {
    setBusy(true); setErr("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${apiBase()}/api/finance-ho/pos/refunds/${id}/bukti`, { method: "POST", headers: authHeaders(), body: fd });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.message || "Gagal mengunggah bukti");
      setFile(null); setPreview(null);
      await reload();
      onChanged(out.message || "Bukti refund tersimpan.");
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const current = apiFileUrl(d?.review?.proof_url);

  return (
    <Shell d={d} title="Bukti refund" onClose={onClose} footer={d && (
      <>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={pick} className="hidden" />
        <button type="button" onClick={() => input.current?.click()} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"><HiOutlineDocumentText className="h-4 w-4" /> {current || file ? "Pilih file lain" : "Pilih file"}</button>
        <button type="button" disabled={!file || busy} onClick={upload} className="rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">{busy ? "Mengunggah..." : "Unggah"}</button>
      </>
    )}>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{error}</p>}
      {!d && !error && <p className="py-8 text-center text-slate-400">Memuat...</p>}
      {d && (
        <>
          <Summary d={d} />
          <div>
            <Label>{preview ? "File yang akan diunggah" : "Bukti refund"}</Label>
            <div className="mt-1.5">
              {preview ? (file?.type === "application/pdf" || /\.pdf$/i.test(file?.name || "") ? <PdfLink href={preview} name={file.name} /> : <img src={preview} alt="Pratinjau bukti" className="max-h-72 rounded-xl border border-slate-200 object-contain" />)
                : current ? <Proof src={current} caption={`Diunggah ${when(d.review.proof_uploaded_at)}`} />
                  : <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-400">Belum ada bukti refund. Unggah bukti transfer ke pelanggan (PDF, JPG, PNG, atau WEBP, maks. 5 MB).</p>}
            </div>
          </div>
          <JournalInfo d={d} onDone={reload} />
          {err && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">{err}</p>}
        </>
      )}
    </Shell>
  );
}

function IconAction({ done, icon: Icon, label, onClick }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cn("relative flex h-8 w-8 items-center justify-center rounded-lg border transition", done ? "border-brand-300 bg-brand-50 text-brand-700 hover:bg-brand-100" : "border-slate-200 bg-white text-slate-500 hover:border-brand-300 hover:text-brand-700")}>
      <Icon className="h-4 w-4" />
      {done && <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-success-600 text-[8px] font-bold text-white">✓</span>}
    </button>
  );
}

export default function RefundPendapatan({ filter, q, tick }) {
  const [rstatus, setRstatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState(null); // { id, mode: review | surat | bukti }
  const seq = useRef(0);

  useEffect(() => { setPage(1); }, [q, rstatus, limit]);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const r = await api(`/finance-ho/pos/refunds?${filterQuery(filter, { search: q, page, rstatus, limit })}`);
      if (my === seq.current) { setData(r); setError(""); }
    } catch (e) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [filter, q, page, rstatus, limit]);
  useEffect(() => { load(); }, [load, tick]);

  const rows = data?.rows || [];
  const p = data?.pagination;
  const changed = (msg) => { if (msg) setNotice(msg); setModal(null); load(); };

  return (
    <div className="space-y-3">
      {modal?.mode === "review" && <ReviewModal id={modal.id} onClose={() => setModal(null)} onChanged={(m, what) => { changed(m); if (what === "approve") setRstatus("approved"); }} />}
      {modal?.mode === "surat" && <SuratModal id={modal.id} onClose={() => setModal(null)} onChanged={() => load()} />}
      {modal?.mode === "bukti" && <BuktiModal id={modal.id} onClose={() => setModal(null)} onChanged={(m) => { setNotice(m); load(); }} />}

      {data && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SumCard label="Total Nota Refund" value={data.totals?.all} count={data.counts?.all} />
          <SumCard label="Total Refund Selesai" value={data.totals?.approved} count={data.counts?.approved} tone="text-emerald-700" />
          <SumCard label="Total Pending Refund" value={data.totals?.pending} count={data.counts?.pending} tone="text-amber-700" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {PILLS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setRstatus(k)} className={cn("rounded-full border px-3.5 py-1.5 text-[11px] font-bold transition", rstatus === k ? "border-sky-600 bg-sky-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>
            {label} ({rp(data?.counts?.[k] ?? 0)})
          </button>
        ))}
      </div>

      {notice && (
        <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">
          {notice}
          <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button>
        </p>
      )}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr><th className={th}>Nota</th><th className={th}>Pelanggan</th><th className={th}>Jenis</th><th className={cn(th, "text-right")}>Nominal</th><th className={th}>{rstatus === "rejected" ? "Alasan ditolak" : "Alasan"}</th><th className={th}>Dibayar</th><th className={th}>Status</th><th className={cn(th, "text-center")}>Aksi</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada pengajuan refund pada filter ini."}</td></tr>
              ) : rows.map((r) => (
                <tr key={r.id} onClick={() => setModal({ id: r.id, mode: r.state === "PENDING" || r.state === "REJECTED" || r.refund_type === "Deposit" ? "review" : "surat" })} className="cursor-pointer hover:bg-slate-50/70">
                  <td className="px-3 py-3"><p className="font-mono font-bold text-brand-800">{r.order_no}</p><p className="text-[10px] text-slate-400">{when(r.order_date)}</p></td>
                  <td className="px-3 py-3"><p className="font-bold text-slate-800">{r.customer_name}</p>{r.customer_phone && <p className="text-[10px] text-sky-700">{r.customer_phone}</p>}</td>
                  <td className="px-3 py-3"><span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">{r.refund_type}</span></td>
                  <td className="whitespace-nowrap px-3 py-3 text-right text-sm font-extrabold tabular-nums text-sky-800">Rp {rp(r.amount)}</td>
                  <td className="max-w-[240px] px-3 py-3 text-slate-600"><p className="line-clamp-2" title={(rstatus === "rejected" ? r.reject_reason : r.reason) || ""}>{(rstatus === "rejected" ? r.reject_reason : r.reason) || "-"}</p></td>
                  <td className="px-3 py-3"><p className="font-bold tabular-nums text-slate-800">Rp {rp(r.paid_amount)}</p><p className="max-w-[160px] truncate text-[10px] text-sky-700" title={r.methods || ""}>{r.methods || "-"}</p></td>
                  <td className="px-3 py-3"><Badge state={r.state} /></td>
                  <td className="px-3 py-3">
                    <div className="flex items-center justify-center gap-1.5">
                      {r.state === "PENDING" && (
                        <>
                          <button type="button" onClick={(e) => { e.stopPropagation(); setModal({ id: r.id, mode: "review" }); }} className="rounded-full bg-success-600 px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-success-700">Setujui</button>
                          <button type="button" onClick={(e) => { e.stopPropagation(); setModal({ id: r.id, mode: "review" }); }} className="rounded-full border border-rose-200 bg-white px-3.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50">Tolak</button>
                        </>
                      )}
                      {(r.state === "APPROVED" || r.state === "DONE") && r.refund_type !== "Deposit" && (
                        <>
                          <IconAction done={r.letter_saved} icon={HiOutlineDocumentText} label="Surat refund (PDF)" onClick={() => setModal({ id: r.id, mode: "surat" })} />
                          <IconAction done={r.has_proof} icon={HiOutlineArrowUpTray} label="Unggah bukti refund" onClick={() => setModal({ id: r.id, mode: "bukti" })} />
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {p && (
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-4"><span>{rp(p.total)} data</span><PageSizeSelect total={p.total} value={limit} onChange={setLimit} /></div>
            <div className="flex items-center gap-1.5">
              <button type="button" disabled={p.page <= 1} onClick={() => setPage(p.page - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronLeft className="h-4 w-4" /></button>
              <span className="px-1 font-bold text-slate-700">{p.page} / {p.totalPages}</span>
              <button type="button" disabled={p.page >= p.totalPages} onClick={() => setPage(p.page + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
