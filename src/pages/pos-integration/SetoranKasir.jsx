import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HiOutlineBookOpen,
  HiOutlineCheckCircle,
  HiOutlineArrowUpTray,
  HiOutlineClock,
  HiOutlineDocumentText,
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlinePencilSquare,
  HiOutlinePhoto,
  HiOutlinePlus,
  HiOutlineTrash,
  HiOutlineXMark,
} from "react-icons/hi2";
import { api, authHeaders } from "../../lib/api";
import { rangeOf } from "./FocFilter";
import PageSizeSelect from "../../components/ui/PageSizeSelect";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";
const inp = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-brand-500";

const apiBase = () => (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const isPdf = (u) => /\.pdf($|\?)/i.test(u || "");

// Upload / ganti bukti setor tunai (meniru POS): tulis ke closing shift di POS.
function UploadBuktiModal({ r, onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const pick = (f) => {
    if (!f) return;
    if (!/\.(jpe?g|png|webp|pdf)$/i.test(f.name)) return setErr("Bukti harus berupa PDF atau gambar JPG, PNG, WEBP.");
    if (f.size > 5 * 1024 * 1024) return setErr("Ukuran file maksimal 5 MB.");
    setErr("");
    setFile(f);
    setPreview(/^image\//.test(f.type) ? URL.createObjectURL(f) : null);
  };
  const clear = () => { setFile(null); setPreview(null); if (inputRef.current) inputRef.current.value = ""; };

  const submit = async () => {
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("proof", file);
      if (notes.trim()) fd.append("notes", notes.trim());
      const res = await fetch(`${apiBase()}/api/finance-ho/pos/setoran/shift/${r.shift_id}/bukti`, { method: "POST", headers: authHeaders(), body: fd });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.message || "Gagal mengunggah bukti setoran");
      onDone();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">{r.has_proof ? "Ganti Bukti Setoran Tunai" : "Unggah Setoran Tunai"}</h3>
            <p className="text-[11px] text-slate-500">Bukti setor uang hasil closing Final</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-5 py-4">
          <div className="rounded-2xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <p className="font-bold text-slate-800">{r.outlet_name} · {SHIFT[r.shift_number] || `Shift ${r.shift_number ?? "-"}`}</p>
            <p>Closing {dmy(r.date)} {r.time}</p>
            <p>Tunai disetor <strong className="text-slate-900">Rp {rp(r.amount)}</strong></p>
          </div>
          <div>
            <p className="mb-1.5 text-[11px] font-bold text-slate-600">Bukti Setoran (foto/PDF) <span className="text-rose-500">*</span></p>
            {file ? (
              <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-2.5">
                {preview ? <img src={preview} alt="" className="h-14 w-14 rounded-xl object-cover" /> : <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-slate-100 text-slate-500"><HiOutlineDocumentText className="h-6 w-6" /></div>}
                <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-slate-800">{file.name}</p><p className="text-[11px] text-slate-400">{(file.size / 1024).toFixed(0)} KB</p></div>
                <button type="button" onClick={clear} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600"><HiOutlineTrash className="h-4 w-4" /></button>
              </div>
            ) : (
              <button type="button" onClick={() => inputRef.current?.click()} className="flex w-full flex-col items-center gap-1 rounded-2xl border-2 border-dashed border-slate-200 px-4 py-6 text-slate-500 hover:border-brand-400 hover:bg-brand-50/40">
                <HiOutlineArrowUpTray className="h-6 w-6" />
                <span className="text-xs font-bold">Unggah foto / PDF bukti setoran</span>
                <span className="text-[11px] text-slate-400">JPG, PNG, WEBP, PDF · maks. 5 MB</span>
              </button>
            )}
            <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          </div>
          <div>
            <p className="mb-1.5 text-[11px] font-bold text-slate-600">Keterangan (Notes)</p>
            <textarea rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Contoh : Setor ke rekening BCA outlet, tanggal 31 Agustus" className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-500" />
          </div>
          {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{err}</p>}
        </div>
        <div className="flex gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={onClose} disabled={busy} className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="button" onClick={submit} disabled={busy || !file} className="flex-1 rounded-xl bg-brand-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Mengunggah…" : "Unggah Bukti"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Detail jurnal setoran + koreksi. Jurnal yang tercatat tidak diubah di tempat: simpan = jurnal balik + jurnal baru yang benar.
function SetoranModal({ id, onClose, onSaved }) {
  const [d, setD] = useState(null);
  const [edit, setEdit] = useState(false);
  const [lines, setLines] = useState([]);
  const [desc, setDesc] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/finance-ho/pos/setoran/${id}`)
      .then((r) => { setD(r); setLines(r.lines.map((l) => ({ ...l }))); setDesc(r.entry.description); })
      .catch((e) => setErr(e.message));
  }, [id]);

  const td = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const tc = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = Math.abs(td - tc) < 0.5 && td > 0;
  const setLine = (i, k, v) => setLines((ls) => ls.map((l, x) => (x === i ? { ...l, [k]: v } : l)));
  const canEdit = d?.entry.status === "POSTED";

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await api(`/finance-ho/pos/setoran/${id}`, { method: "PUT", body: JSON.stringify({ description: desc, lines: lines.map((l) => ({ account_id: l.account_id, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: l.memo })) }) });
      onSaved();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-700"><HiOutlineBookOpen className="h-5 w-5" /></div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold tracking-tight text-slate-800">{edit ? "Ubah" : "Detail"} Jurnal Setoran Kasir</h3>
                {d && <span className={cn("rounded-full border px-2.5 py-0.5 text-[10px] font-bold", canEdit ? "border-brand-200 bg-brand-50 text-brand-700" : "border-slate-200 bg-slate-100 text-slate-600")}>{canEdit ? "Posted" : "Sudah dikoreksi"}</span>}
              </div>
              <p className="mt-0.5 font-mono text-xs text-slate-400">{d?.entry.entry_no || "Memuat..."}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>

        <div className="overflow-auto p-5 text-xs">
          {!d ? (
            <p className="py-10 text-center text-slate-400">{err || "Memuat..."}</p>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div><p className="text-[10px] font-bold uppercase text-slate-400">No. jurnal</p><p className="mt-0.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono font-bold text-slate-700">{d.entry.entry_no}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Tanggal jurnal</p><p className="mt-0.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700">{dmy(d.entry.date)}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Referensi</p><p className="mt-0.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-slate-700">{d.entry.source_ref}</p></div>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Keterangan</p>
                {edit ? <input value={desc} onChange={(e) => setDesc(e.target.value)} className={cn(inp, "mt-0.5")} /> : <p className="mt-0.5 font-semibold text-slate-700">{d.entry.description}</p>}
              </div>

              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Rincian akun</p>
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50"><tr><th className={th}>#</th><th className={th}>Akun</th><th className={th}>Keterangan</th><th className={cn(th, "text-right")}>Debit</th><th className={cn(th, "text-right")}>Kredit</th>{edit && <th className={th} />}</tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((l, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                          <td className="px-3 py-2">
                            {edit ? (
                              <select value={l.account_id} onChange={(e) => { const a = d.accounts.find((x) => String(x.id) === e.target.value); setLines((ls) => ls.map((x, k) => (k === i ? { ...x, account_id: Number(e.target.value), code: a?.code, name: a?.name } : x))); }} className={cn(inp, "min-w-[240px]")}>
                                {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                              </select>
                            ) : <><span className="mr-1.5 font-mono font-bold text-slate-700">{l.code}</span><span className="text-slate-700">{l.name}</span></>}
                          </td>
                          <td className="px-3 py-2">{edit ? <input value={l.memo || ""} onChange={(e) => setLine(i, "memo", e.target.value)} className={inp} /> : <span className="text-slate-500">{l.memo || "-"}</span>}</td>
                          <td className="px-3 py-2 text-right">{edit ? <input type="number" min="0" value={l.debit || ""} onChange={(e) => setLines((ls) => ls.map((x, k) => (k === i ? { ...x, debit: e.target.value, credit: e.target.value ? 0 : x.credit } : x)))} className={cn(inp, "w-28 text-right")} /> : <span className="font-semibold tabular-nums">{l.debit ? rp(l.debit) : "-"}</span>}</td>
                          <td className="px-3 py-2 text-right">{edit ? <input type="number" min="0" value={l.credit || ""} onChange={(e) => setLines((ls) => ls.map((x, k) => (k === i ? { ...x, credit: e.target.value, debit: e.target.value ? 0 : x.debit } : x)))} className={cn(inp, "w-28 text-right")} /> : <span className="font-semibold tabular-nums">{l.credit ? rp(l.credit) : "-"}</span>}</td>
                          {edit && <td className="px-2 py-2"><button type="button" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))} disabled={lines.length <= 2} className="rounded-md p-1 text-rose-500 hover:bg-rose-50 disabled:opacity-30" aria-label="Hapus baris"><HiOutlineTrash className="h-4 w-4" /></button></td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {edit && (
                  <button type="button" onClick={() => setLines((ls) => [...ls, { account_id: d.accounts[0]?.id, code: d.accounts[0]?.code, name: d.accounts[0]?.name, debit: 0, credit: 0, memo: "" }])} className="mt-2 flex items-center gap-1 text-[11px] font-bold text-brand-700 hover:underline"><HiOutlinePlus className="h-3.5 w-3.5" /> Tambah baris</button>
                )}
              </div>
              {edit && <p className="rounded-lg bg-amber-50 p-3 text-[11px] text-amber-800">Jurnal yang sudah tercatat tidak ditimpa. Saat disimpan, sistem membuat jurnal pembalik untuk jurnal ini, lalu jurnal baru dengan isian di atas. Keduanya tetap terlihat di Buku Besar.</p>}
              {err && <p className="rounded-lg bg-rose-50 p-3 text-[11px] font-semibold text-rose-700">{err}</p>}
            </div>
          )}
        </div>

        {d && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5">
            <div className="text-xs text-slate-600">
              Total debit <strong className="tabular-nums">Rp {rp(td)}</strong> · Total kredit <strong className="tabular-nums">Rp {rp(tc)}</strong>{" "}
              <span className={cn("ml-1 font-bold", balanced ? "text-success-700" : "text-rose-600")}>{balanced ? "Balance" : `Selisih Rp ${rp(Math.abs(td - tc))}`}</span>
            </div>
            <div className="flex gap-2">
              {!edit ? (
                <>
                  <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Tutup</button>
                  {canEdit && <button type="button" onClick={() => setEdit(true)} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700"><HiOutlinePencilSquare className="h-4 w-4" /> Ubah</button>}
                </>
              ) : (
                <>
                  <button type="button" onClick={() => { setEdit(false); setLines(d.lines.map((l) => ({ ...l }))); setDesc(d.entry.description); setErr(""); }} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
                  <button type="button" onClick={save} disabled={!balanced || busy} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan koreksi"}</button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const MON = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const dayOf = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const short = (d) => `${DAYS[dayOf(d)].slice(0, 3)}, ${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
const longD = (d) => `${DAYS[dayOf(d)]}, ${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const whenUp = (t) => (t ? `${Number(t.slice(8, 10))} ${MON[Number(t.slice(5, 7)) - 1]} ${t.slice(11, 13)}.${t.slice(14, 16)}` : "");
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const SHIFT = { 1: "PAGI", 2: "SORE", 3: "MALAM" };

const FILTERS = [
  { id: "semua", label: "Semua", tone: "text-slate-800" },
  { id: "belum", label: "Belum Diunggah", tone: "text-amber-600" },
  { id: "sudah", label: "Sudah Diunggah", tone: "text-brand-600" },
  { id: "terlambat", label: "Terlambat", tone: "text-rose-600" },
];

const CARD = {
  tidak_perlu: "border-slate-200 bg-white",
  sudah: "border-slate-200 bg-white",
  belum: "border-amber-200 bg-amber-50/60",
  terlambat: "border-rose-200 bg-rose-50/70",
};
const TIME_BOX = {
  tidak_perlu: "bg-indigo-50 text-indigo-800",
  sudah: "bg-indigo-50 text-indigo-800",
  belum: "bg-amber-100 text-amber-900",
  terlambat: "bg-rose-100 text-rose-800",
};

function StatusBlock({ r, today }) {
  if (r.state === "tidak_perlu") return <div className="flex items-start gap-2"><HiOutlineCheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-success-600" /><div><p className="text-sm font-extrabold text-success-700">Tidak Perlu Setor</p><p className="text-[11px] text-slate-500">Tidak ada pembayaran tunai</p></div></div>;
  if (r.state === "sudah") return <div className="flex items-start gap-2"><HiOutlineCheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-success-600" /><div><p className="text-sm font-extrabold text-success-700">Bukti diupload{r.uploaded_at ? ` ${whenUp(r.uploaded_at)}` : ""}</p>{r.uploaded_by && <p className="text-[11px] text-slate-500">oleh {r.uploaded_by}</p>}</div></div>;
  if (r.state === "terlambat") return <div className="flex items-start gap-2"><HiOutlineClock className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" /><div><p className="text-sm font-extrabold text-rose-700">Terlambat {dayDiff(today, r.deadline)} hari</p><p className="text-[11px] text-rose-600">Batas upload {short(r.deadline)}</p></div></div>;
  return <div className="flex items-start gap-2"><HiOutlineClock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" /><div><p className="text-sm font-extrabold text-amber-800">Bukti setor belum ada</p><p className="text-[11px] text-amber-700">Batas {short(r.deadline)}</p></div></div>;
}

// Halaman "Jurnal Setoran Kasir": daftar closing shift per tanggal + status bukti setor tunai (bukti bisa diupload kasir di POS atau Finance di sini).
// Klik satu closing membuka rincian jurnal setorannya.
export default function SetoranKasir({ filter, q, tick }) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [sstatus, setSstatus] = useState("semua");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [img, setImg] = useState(null);
  const [up, setUp] = useState(null);

  const rangeKey = JSON.stringify([rangeOf(filter), filter.outlets]);
  useEffect(() => { setPage(1); }, [q, rangeKey, sstatus, limit]);

  const seenTick = useRef(tick);
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = rangeOf(filter);
      const qs = new URLSearchParams({ from: r.from, to: r.to, page: String(page), limit: String(limit), sstatus });
      if (filter.outlets.length) qs.set("outlets", filter.outlets.join(","));
      if (q) qs.set("search", q);
      if (seenTick.current !== tick) { qs.set("fresh", "1"); seenTick.current = tick; } // tombol segarkan: paksa sinkron jurnal
      setData(await api(`/finance-ho/pos/setoran?${qs}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [rangeKey, page, q, sstatus, tick, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  // Kelompokkan baris halaman ini per tanggal closing
  const groups = [];
  (data?.rows || []).forEach((r) => {
    const g = groups[groups.length - 1];
    if (g && g.date === r.date) g.rows.push(r);
    else groups.push({ date: r.date, rows: [r] });
  });
  const today = data?.today;
  const yesterday = today ? new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10) : "";

  return (
    <div className="space-y-4">
      {up && <UploadBuktiModal r={up} onClose={() => setUp(null)} onDone={() => { setUp(null); load(); }} />}
      {open && <SetoranModal id={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
      {img && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center bg-black/70 p-4" onClick={() => setImg(null)}>
          <img src={img} alt="Bukti setor" className="max-h-full max-w-full rounded-xl" />
        </div>
      )}

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" onClick={() => setSstatus(f.id)} className={cn("rounded-2xl border bg-white px-4 py-3 text-left transition", sstatus === f.id ? "border-brand-800 ring-1 ring-brand-800" : "border-slate-200 hover:border-slate-300")}>
            <p className="text-[11px] font-semibold text-slate-500">{f.label}</p>
            <p className={cn("mt-0.5 text-2xl font-extrabold", f.tone)}>{rp(data?.counts?.[f.id])}</p>
          </button>
        ))}
      </div>

      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
        {groups.length === 0 && <p className="py-10 text-center text-sm text-slate-400">{loading ? "Memuat..." : "Tidak ada closing shift pada filter ini."}</p>}
        {groups.map((g) => {
          const sum = data.days?.[g.date];
          return (
            <section key={g.date} className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-xs font-extrabold text-slate-800">{longD(g.date)}{g.date === yesterday ? <span className="font-medium text-slate-400"> · Kemarin</span> : g.date === today ? <span className="font-medium text-slate-400"> · Hari ini</span> : null}</h4>
                {sum && <p className="text-[11px] text-slate-500">{sum.closings} closing · <strong className="text-slate-800">Rp {rp(sum.amount)}</strong>{sum.unuploaded > 0 && <span className="font-bold text-amber-700"> · {sum.unuploaded} belum upload</span>}</p>}
              </div>
              {g.rows.map((r) => (
                <div key={r.shift_id} onClick={() => r.journal_id && setOpen(r.journal_id)} className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border px-3 py-3", CARD[r.state], r.journal_id && "cursor-pointer hover:shadow-sm")}>
                  <div className={cn("flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl", TIME_BOX[r.state])}>
                    <span className="text-sm font-black leading-none tabular-nums">{r.time}</span>
                    <span className="mt-1 text-[9px] font-bold uppercase tracking-wider">{SHIFT[r.shift_number] || `SHIFT ${r.shift_number ?? "-"}`}</span>
                  </div>
                  <div className="min-w-[140px] flex-1">
                    <p className="text-sm font-extrabold text-slate-900">{r.outlet_name}</p>
                    <p className="text-[11px] text-slate-500">{r.system_closed ? "Closing oleh Sistem (otomatis Ganti Hari)" : `Closing oleh ${r.closed_by || "-"}`}</p>
                  </div>
                  <div className="w-[150px] shrink-0 text-right">
                    <p className="text-[10px] font-semibold text-slate-400">Tunai disetor</p>
                    <p className="text-base font-extrabold tabular-nums text-slate-900">Rp {rp(r.amount)}</p>
                  </div>
                  <div className="w-[230px] shrink-0 border-l border-slate-200 pl-4"><StatusBlock r={r} today={today} /></div>
                  <div className="ml-auto flex w-[150px] items-center justify-end gap-1.5">
                    {r.has_proof && (r.proof
                      ? <button type="button" onClick={(e) => { e.stopPropagation(); isPdf(r.proof) ? window.open(r.proof, "_blank", "noopener") : setImg(r.proof); }} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50"><HiOutlinePhoto className="h-4 w-4" /> Lihat bukti</button>
                      : <span className="text-[10px] text-slate-400" title="Alamat server foto belum diatur (POS_ASSET_BASE_URL)">Foto tidak tersedia</span>)}
                    {(r.state === "belum" || r.state === "terlambat") && <button type="button" onClick={(e) => { e.stopPropagation(); setUp(r); }} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-brand-700"><HiOutlineArrowUpTray className="h-4 w-4" /> Unggah bukti</button>}
                    {r.state === "sudah" && <button type="button" title="Ganti bukti" aria-label="Ganti bukti" onClick={(e) => { e.stopPropagation(); setUp(r); }} className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 hover:text-brand-600"><HiOutlinePencilSquare className="h-4 w-4" /></button>}
                  </div>
                </div>
              ))}
            </section>
          );
        })}

        {data?.pagination && data.pagination.total > 0 && (
          <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-4"><span>{data.pagination.total} closing</span><PageSizeSelect total={data.pagination.total} value={limit} onChange={setLimit} /></div>
            <div className="flex items-center gap-1.5">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronLeft className="h-4 w-4" /></button>
              <span className="px-1 font-bold text-slate-700">{page} / {data.pagination.totalPages}</span>
              <button type="button" disabled={page >= data.pagination.totalPages} onClick={() => setPage(page + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>
      <p className="text-[11px] text-slate-400">Satu baris = satu closing shift POS. Batas unggah bukti setor = hari setelah closing. Klik baris untuk melihat jurnal setorannya (Dr Kas Sentral, Cr Kas cabang); bila setoran aktual berbeda, buka lalu Ubah.</p>
    </div>
  );
}
