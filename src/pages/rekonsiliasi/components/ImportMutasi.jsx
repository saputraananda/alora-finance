import { useCallback, useEffect, useState } from "react";
import { HiOutlineArrowUpTray, HiOutlineDocumentText, HiOutlineExclamationTriangle } from "react-icons/hi2";
import { api, authHeaders } from "../../../lib/api";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0);
const dm = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");
const selectCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const th = "px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500";
const MAPPABLE = ["date", "desc", "kode", "amount", "sub", "debit", "credit", "balance", "rekon", "kategori"];
const FIELD_NAME = { date: "Tanggal", desc: "Keterangan", kode: "Kode transaksi", amount: "Nominal", sub: "Arah (CR/DR)", debit: "Debit", credit: "Kredit", balance: "Saldo", rekon: "Rekon Code sumber", kategori: "Kategori Payment sumber" };
const colLetter = (i) => String.fromCharCode(65 + (i % 26));

async function postForm(path, fd) {
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const res = await fetch(`${base}/api${path}`, { method: "POST", headers: authHeaders(), body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || "Gagal memproses file."), { data });
  return data;
}

function Stat({ label, value, tone }) {
  const t = { green: "border-brand-200 bg-brand-50/60 text-brand-700", amber: "border-amber-200 bg-amber-50/60 text-amber-700", rose: "border-rose-200 bg-rose-50/60 text-rose-700" }[tone] || "border-slate-100 bg-slate-50/70 text-slate-800";
  return (
    <div className={cn("rounded-xl border px-3 py-2", t)}>
      <p className="text-[10px] font-bold opacity-70">{label}</p>
      <p className="text-base font-extrabold tabular-nums">{value}</p>
    </div>
  );
}

// Pemetaan kolom manual (dipakai bila header tidak dikenali, atau user ingin mengubah)
function MappingEditor({ headers, mapping, onApply, onCancel, headerRowOptions }) {
  const [fields, setFields] = useState(mapping || {});
  const [headerRow, setHeaderRow] = useState(headerRowOptions?.[0]?.row ?? "");
  const cols = headers;
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      <p className="mb-3 text-xs font-bold text-slate-700">Pemetaan kolom manual</p>
      {headerRowOptions && (
        <label className="mb-3 block text-xs font-semibold text-slate-500">Baris header
          <select value={headerRow} onChange={(e) => setHeaderRow(e.target.value)} className={cn(selectCls, "mt-1 max-w-xs")}>
            {headerRowOptions.map((o) => <option key={o.row} value={o.row}>Baris {o.row}: {o.cells.filter(Boolean).slice(0, 5).join(" | ")}</option>)}
          </select>
        </label>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {MAPPABLE.map((f) => (
          <label key={f} className="text-[11px] font-semibold text-slate-500">
            {FIELD_NAME[f]}{f === "date" || f === "desc" ? " *" : ""}
            <select value={fields[f] ?? ""} onChange={(e) => setFields((m) => ({ ...m, [f]: e.target.value }))} className={cn(selectCls, "mt-1")}>
              <option value="">(tidak dipakai)</option>
              {cols.map((h, i) => <option key={i} value={i}>{colLetter(i)}{h ? ` · ${h}` : ""}</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600">Batal</button>
        <button type="button" onClick={() => onApply({ headerRow: headerRow === "" ? undefined : Number(headerRow), fields })} className="rounded-lg bg-brand-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-brand-700">Terapkan & pratinjau ulang</button>
      </div>
    </div>
  );
}

export default function ImportMutasi({ onDone, onClose, initialFile = null }) {
  const adapter = "FINANCE"; // satu mesin baca untuk semua bank; pilihan "Format bank" disembunyikan (belum ada aturan khusus per bank)
  const [file, setFile] = useState(null);
  const [bankId, setBankId] = useState("");
  const [mapping, setMapping] = useState(null);
  const [preview, setPreview] = useState(null);
  const [needMap, setNeedMap] = useState(null); // {message, sample}
  const [editMap, setEditMap] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [showMap, setShowMap] = useState(false); // daftar kolom disembunyikan; kebanyakan file terbaca otomatis


  const runPreview = useCallback(async (f, ad, bank, map) => {
    setLoading(true);
    setError("");
    setNeedMap(null);
    try {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("adapter", ad);
      if (bank) fd.append("bank_account_id", bank);
      if (map) fd.append("mapping", JSON.stringify(map));
      const p = await postForm("/finance-ho/rekon/bank/import/preview", fd);
      setPreview(p);
      setSkipInvalid(false);
      if (!bank && p.account_match.bank_account_id) setBankId(String(p.account_match.bank_account_id));
    } catch (e) {
      setPreview(null);
      if (e.data?.needs_mapping) setNeedMap({ message: e.message, sample: e.data.sample || [] });
      else setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const pickFile = (f) => {
    if (!f) return;
    setFile(f);
    setMapping(null);
    setEditMap(false);
    runPreview(f, adapter, bankId, null);
  };

  // File sudah dipilih lebih dulu (tombol Import langsung membuka pemilih file): langsung dibaca
  useEffect(() => { if (initialFile) pickFile(initialFile); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => {
    setFile(null);
    setPreview(null);
    setNeedMap(null);
    setError("");
    setMapping(null);
    setBankId("");
  };

  const s = preview?.summary;
  const blocking = s && s.invalid > 0 && !skipInvalid;
  const canConfirm = preview && bankId && s.new > 0 && !blocking && !confirming;
  // Alasan tombol konfirmasi mati (kosong = bisa diimpor)
  const whyBlocked = !s ? ""
    : !bankId ? "Pilih rekening tujuan dulu."
    : s.new === 0 ? (s.duplicate ? "Semua baris duplikat, sudah pernah diimpor." : s.invalid ? "Semua baris invalid." : "File tidak berisi transaksi.")
    : blocking ? `${s.invalid} baris invalid, centang "Lewati" untuk lanjut.`
    : "";

  const confirm = async () => {
    setConfirming(true);
    setError("");
    try {
      const r = await api("/finance-ho/rekon/bank/import/confirm", {
        method: "POST",
        body: JSON.stringify({ token: preview.token, bank_account_id: Number(bankId), adapter: preview.adapter, mapping, skip_invalid: skipInvalid }),
      });
      setPreview(null);
      onDone?.(r); // jendela ditutup oleh pemanggil, hasilnya tampil sebagai pesan singkat
    } catch (e) {
      setError(e.message);
    } finally {
      setConfirming(false);
    }
  };

  const bankLabel = (b) => `${b.bank_name} ${b.account_no}${b.holder ? ` · ${b.holder}` : ""}`;
  const matchState = preview?.account_match.status;

  const recognized = preview ? preview.columns.filter((c) => c.field).length : 0;
  const matchNote = { AMBIGUOUS: "Nomor rekening cocok dengan lebih dari satu rekening. Pilih yang benar.", NOT_FOUND: "Nomor rekening di file tidak ada di Master Rekening Bank. Pilih rekening secara manual.", NO_INFO: "File tidak memuat nomor rekening. Pilih rekening secara manual." }[matchState];

  return (
    // tanpa pratinjau butuh jarak bawah; dengan pratinjau, bilah konfirmasi menempel rata di dasar modal
    <div className={cn("space-y-4", !preview && "pb-6")}>
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
          <HiOutlineExclamationTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
        </div>
      )}

      {/* File */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><HiOutlineDocumentText className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          {file ? (
            <>
              <p className="truncate text-sm font-bold text-slate-800">{file.name}</p>
              <p className="flex items-center gap-2 text-[11px] text-slate-400">
                {(file.size / 1024).toFixed(0)} KB
                {loading && <span className="inline-flex items-center gap-1.5 text-slate-500"><span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" /> membaca file…</span>}
              </p>
            </>
          ) : (
            <p className="text-sm font-semibold text-slate-500">Belum ada file. Excel atau CSV berisi data teks.</p>
          )}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700">
          <HiOutlineArrowUpTray className="h-4 w-4" /> {file ? "Ganti file" : "Pilih file"}
          <input type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; pickFile(f); }} />
        </label>
      </div>

      {preview?.duplicate_file && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <HiOutlineExclamationTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>File yang sama pernah diimpor ({preview.duplicate_file.original_name}, {preview.duplicate_file.at}). Baris yang sudah ada akan dilewati.</span>
        </div>
      )}

      {needMap && (
        <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
          <p className="text-xs font-semibold text-amber-900">{needMap.message}</p>
          <MappingEditor
            headers={Array.from({ length: Math.max(0, ...needMap.sample.map((r) => r.cells.length)) }, (_, i) => "")}
            headerRowOptions={needMap.sample.map((r) => ({ row: r.row, cells: r.cells }))}
            mapping={null}
            onCancel={onClose || reset}
            onApply={(m) => { setMapping(m); runPreview(file, adapter, bankId, m); }}
          />
        </div>
      )}

      {preview && (
        <>
          {/* Rekening */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-extrabold text-slate-900">Rekening</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-700">{preview.account.number || "-"}</span>
                  {preview.account.name ? ` · ${preview.account.name}` : ""}
                  {preview.account.period.raw ? ` · ${preview.account.period.raw}` : ""}
                </p>
              </div>
              {matchState === "MATCHED" && <span className="rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-700">✓ Cocok dengan Master Rekening</span>}
            </div>
            <label className="mt-3 block max-w-md text-xs font-semibold text-slate-500">Rekening tujuan import
              <select value={bankId} onChange={(e) => { setBankId(e.target.value); runPreview(file, adapter, e.target.value, mapping); }} className={cn(selectCls, "mt-1")}>
                <option value="">Pilih rekening...</option>
                {preview.account_match.candidates.map((b) => <option key={b.id} value={b.id}>{bankLabel(b)}</option>)}
              </select>
            </label>
            {matchNote && <p className="mt-2 text-[11px] text-amber-700">{matchNote}</p>}
          </div>

          {/* Pemetaan kolom (ringkas) */}
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600"><b className="text-slate-800">{recognized}</b> dari {preview.columns.length} kolom dikenali otomatis <span className="text-slate-400">· judul kolom di baris {preview.header_row}</span></p>
              <button type="button" onClick={() => { setShowMap((v) => !v); setEditMap(false); }} className="text-[11px] font-bold text-brand-700 hover:underline">{showMap ? "Sembunyikan" : "Lihat kolom"}</button>
            </div>
            {showMap && (
              <div className="mt-3">
                <div className="flex flex-wrap gap-1.5">
                  {preview.columns.map((c) => (
                    <span key={c.index} className={cn("rounded-lg border px-2 py-1 text-[11px]", c.field ? "border-brand-200 bg-brand-50 text-brand-800" : "border-slate-200 bg-slate-50 text-slate-500")}>
                      <b>{c.header || "(tanpa judul)"}</b> → {c.field ? FIELD_NAME[c.field] : "info tambahan"}
                    </span>
                  ))}
                </div>
                {!editMap && <button type="button" onClick={() => setEditMap(true)} className="mt-2 text-[11px] font-bold text-slate-500 hover:text-brand-700 hover:underline">Atur kolom manual</button>}
                {editMap && (
                  <div className="mt-3">
                    <MappingEditor
                      headers={preview.columns.map((c) => c.header)}
                      mapping={preview.mapping}
                      onCancel={() => setEditMap(false)}
                      onApply={(m) => { const mm = { ...m, headerRow: m.headerRow ?? preview.header_row }; setMapping(mm); setEditMap(false); runPreview(file, adapter, bankId, mm); }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Pratinjau */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-extrabold text-slate-900">Pratinjau</h2>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Akan diimpor" value={s.new} tone="green" />
              <Stat label="Duplikat (dilewati)" value={s.duplicate} tone={s.duplicate ? "amber" : undefined} />
              <Stat label="Invalid" value={s.invalid} tone={s.invalid ? "rose" : undefined} />
              <Stat label="Total baris" value={s.total} />
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Kredit Rp {rp(s.total_credit)} · Debit Rp {rp(s.total_debit)}{s.excel_rows ? ` · baris Excel ${s.excel_rows[0]}–${s.excel_rows[1]}` : ""}{s.needs_mapping ? ` · ${s.needs_mapping} baris perlu cek pemetaan kolom` : ""}
            </p>

            {s.invalid > 0 && (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                <p className="text-[11px] font-bold text-rose-700">{s.invalid} baris invalid menghalangi import</p>
                <ul className="mt-1 list-disc pl-4 text-[11px] text-rose-800">
                  {preview.rows.filter((r) => !r.valid).slice(0, 5).map((r) => <li key={r.excel_row}>Baris {r.excel_row}: {r.errors.join(", ")}</li>)}
                  {s.invalid > 5 && <li>dan {s.invalid - 5} lainnya</li>}
                </ul>
                <label className="mt-2 flex items-center gap-2 text-[11px] font-semibold text-rose-900">
                  <input type="checkbox" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} className="accent-rose-600" /> Lewati baris invalid ini
                </label>
              </div>
            )}
            {preview.code_guessed && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-[11px] text-amber-900">Kolom tanpa judul dikenali sebagai <b>Kode transaksi bank</b> dari isinya (kode pendek seperti 0 atau 998). Periksa lewat "Lihat kolom"; ubah manual bila keliru.</p>
            )}

            <div className="mt-3 max-h-[340px] overflow-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 z-10 bg-slate-50"><tr><th className={th}>Baris</th><th className={th}>Tanggal</th><th className={th}>Keterangan</th><th className={th}>Kode</th><th className={cn(th, "text-right")}>Debit</th><th className={cn(th, "text-right")}>Kredit</th><th className={th}>Rekon Code</th><th className={th}>Kategori sumber</th><th className={th}>Status</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.slice(0, 300).map((r) => (
                    <tr key={r.excel_row} className={cn(!r.valid ? "bg-rose-50/50" : r.duplicate ? "bg-amber-50/50" : "")}>
                      <td className="px-2 py-2 text-slate-400">{r.excel_row}</td>
                      <td className="px-2 py-2 whitespace-nowrap">{r.date ? dm(r.date) : "-"}</td>
                      <td className="max-w-[280px] px-2 py-2"><div className="whitespace-pre-line break-words" title={r.description_full}>{r.description_full || r.description}</div>{Object.keys(r.extra || {}).length > 0 && <div className="mt-0.5 text-[10px] text-slate-400">{Object.entries(r.extra).map(([k, v]) => `${k}: ${v}`).join(" · ")}</div>}</td>
                      <td className="px-2 py-2 text-slate-500">{r.bank_code || "-"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.debit ? rp(r.debit) : ""}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.credit ? rp(r.credit) : ""}</td>
                      <td className="px-2 py-2 font-mono text-[10px]">{r.recon_code || (r.duplicate ? "tetap" : "-")}{r.source_recon_code && <div className="font-sans text-[10px] text-slate-400" title="Rekon Code di Excel (metadata sumber)">Excel: {r.source_recon_code}</div>}</td>
                      <td className="px-2 py-2 text-slate-500">{r.source_payment_category || "-"}</td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        {!r.valid ? <span className="rounded bg-rose-100 px-1.5 py-0.5 font-bold text-rose-700">Invalid</span> : r.duplicate ? <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-700">Duplikat</span> : <span className="rounded bg-success-50 px-1.5 py-0.5 font-bold text-success-700">Baru</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.rows.length > 300 && <p className="mt-1 text-[11px] text-slate-400">Menampilkan 300 baris pertama dari {preview.rows.length}. Seluruh baris tetap diproses saat konfirmasi.</p>}
          </div>

          {/* Konfirmasi: menempel di bawah supaya selalu terlihat */}
          <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-6 py-3 backdrop-blur">
            <p role="status" className={cn("min-w-0 flex-1 text-[11px]", whyBlocked ? "font-semibold text-amber-700" : "text-slate-500")}>
              {whyBlocked || `${s.new} transaksi akan dibuat. File asli diarsipkan.`}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={onClose || reset} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
              <button type="button" disabled={!canConfirm} onClick={confirm} className="rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">
                {confirming ? "Mengimpor..." : `Konfirmasi import (${s.new} baris)`}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
