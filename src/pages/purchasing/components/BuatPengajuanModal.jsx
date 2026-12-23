import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";
import { api, authHeaders } from "../../../lib/api";
import { cn, rp, selectCls } from "../utils/format";
import MultiSelect from "./MultiSelect";
import PickedFilePreview from "./PickedFilePreview";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

const inputCls =
  "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const lbl = "text-[11px] font-bold text-slate-500";

const todayWib = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const digits = (s) => String(s || "").replace(/\D/g, "");

const EMPTY = {
  type: "pengajuan",
  bank_id: "",
  bank_account_number: "",
  atas_nama: "",
  tanggal_pengajuan: todayWib(),
  company_ids: [],
  outlet_ids: [],
  requires_ga: "1",
  nama_barang: "",
  deskripsi: "",
  merk: "",
  harga: "",
  qty: "1",
  satuan_id: "",
  alasan_pembelian: "",
  link_title: "",
  link_url: "",
  vendor_mode: "",
  vendor_id: "",
  vendor_source: "",
  vendor: "",
  offline_desc: "",
};

// Form Buat Pengajuan untuk tim Finance — meniru form pengajuan SuperApp (jalur pengaju Finance), termasuk Reimburse.
export default function BuatPengajuanModal({ onClose, onDone }) {
  const [opt, setOpt] = useState(null);
  const [f, setF] = useState(EMPTY);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/finance-ho/purchasing/form-options")
      .then((r) => {
        setOpt(r);
        // Rekening reimburse diisi dari data karyawan, boleh diganti
        const me = r.my_bank;
        if (me) setF((p) => ({ ...p, bank_id: me.bank_id ? String(me.bank_id) : "", bank_account_number: me.bank_account_number || "", atas_nama: me.full_name || "" }));
      })
      .catch((e) => setError(e.message));
  }, []);

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const needsOutlet = opt && f.company_ids.includes(String(opt.waschen_company_id));
  const reimburse = f.type === "reimburse";
  const skipGa = !reimburse && f.requires_ga === "0";
  const harga = Number(digits(f.harga)) || 0;
  const qty = Number(f.qty) || 0;

  const submit = async () => {
    setError("");
    if (!f.company_ids.length) return setError("Kategori wajib dipilih.");
    if (!f.nama_barang.trim()) return setError(reimburse ? "Nama pengeluaran wajib diisi." : "Nama barang wajib diisi.");
    if (!f.alasan_pembelian.trim()) return setError("Alasan pembelian wajib diisi.");
    if (reimburse && !f.atas_nama.trim()) return setError("Atas nama wajib diisi.");
    if (!(harga > 0)) return setError(reimburse ? "Harga satuan wajib diisi dan harus lebih dari 0." : "Estimasi harga satuan wajib diisi dan harus lebih dari 0.");
    if (!(qty > 0)) return setError("Jumlah harus lebih dari 0.");
    if (skipGa && f.vendor_mode === "offline" && !f.offline_desc.trim()) return setError("Keterangan tempat (offline) wajib diisi.");
    if (skipGa && f.vendor_mode === "link" && (!f.link_url.trim() || !f.link_title.trim())) return setError("Judul dan URL link wajib diisi untuk sumber Link.");

    const fd = new FormData();
    fd.append("type", f.type);
    if (reimburse) {
      if (f.bank_id) fd.append("bank_id", f.bank_id);
      fd.append("bank_account_number", f.bank_account_number.trim());
      fd.append("atas_nama", f.atas_nama.trim());
    }
    fd.append("tanggal_pengajuan", f.tanggal_pengajuan);
    fd.append("company_ids", JSON.stringify(f.company_ids));
    fd.append("outlet_ids", JSON.stringify(needsOutlet ? f.outlet_ids : []));
    fd.append("requires_ga", f.requires_ga);
    fd.append("nama_barang", f.nama_barang.trim());
    fd.append("deskripsi", f.deskripsi.trim());
    fd.append("merk", f.merk.trim());
    fd.append("qty", String(qty));
    if (f.satuan_id) fd.append("satuan_id", f.satuan_id);
    if (harga) fd.append("estimasi_harga", String(harga));
    fd.append("alasan_pembelian", f.alasan_pembelian.trim());
    if (f.link_url.trim()) fd.append("link_url", f.link_url.trim());
    if (f.link_title.trim()) fd.append("link_title", f.link_title.trim());
    if (skipGa && f.vendor_mode) {
      fd.append("vendor_mode", f.vendor_mode);
      if (f.vendor_mode === "vendor") {
        if (f.vendor_id) {
          fd.append("vendor_id", f.vendor_id);
          fd.append("vendor_source", f.vendor_source);
        }
        if (f.vendor.trim()) fd.append("vendor", f.vendor.trim());
      }
      if (f.vendor_mode === "offline") fd.append("offline_desc", f.offline_desc.trim());
    }
    files.forEach((x) => fd.append("attachments", x));

    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/finance-ho/purchasing/requests`, {
        method: "POST",
        headers: authHeaders(),
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Gagal membuat pengajuan");
      onDone(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div>
            <h3 className="text-base font-bold text-slate-800">{reimburse ? "Buat Reimburse" : "Buat Pengajuan"}</h3>
            <p className="text-xs text-slate-500">Dibuat atas nama Anda dan langsung masuk ke SuperApp.</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>

        <div className="space-y-4 overflow-auto p-5">
          {!opt && !error && <p className="py-8 text-center text-xs text-slate-400">Memuat...</p>}
          {opt && (
            <>
              <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1">
                {[["pengajuan", "Pengajuan Barang"], ["reimburse", "Reimburse"]].map(([v, text]) => (
                  <button key={v} type="button" aria-pressed={f.type === v} onClick={() => setF((p) => ({ ...p, type: v }))} className={cn("rounded-xl py-2 text-xs font-bold transition", f.type === v ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}>{text}</button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className={lbl}>Kategori <span className="text-rose-500">*</span></p>
                  <div className="mt-1">
                    <MultiSelect
                      ariaLabel="Kategori pengajuan"
                      options={opt.companies.map((c) => ({ value: String(c.company_id), label: c.company_name }))}
                      value={f.company_ids}
                      onChange={(v) => setF((p) => ({ ...p, company_ids: v, outlet_ids: v.includes(String(opt.waschen_company_id)) ? p.outlet_ids : [] }))}
                      placeholder="— Pilih kategori (bisa lebih dari satu) —"
                      searchPlaceholder="Cari kategori..."
                    />
                  </div>
                </div>
                {needsOutlet && (
                  <div>
                    <p className={lbl}>Outlet</p>
                    <div className="mt-1">
                      <MultiSelect
                        ariaLabel="Outlet"
                        options={opt.outlets.map((o) => ({ value: String(o.outlet_id), label: o.full_name || o.name }))}
                        value={f.outlet_ids}
                        onChange={(v) => setF((p) => ({ ...p, outlet_ids: v }))}
                        placeholder="— Seluruh Outlet (Pencatatan Bersama) —"
                        searchPlaceholder="Cari outlet..."
                      />
                    </div>
                  </div>
                )}
                <label className={lbl}>Tanggal Pengajuan
                  <input type="date" value={f.tanggal_pengajuan} onChange={set("tanggal_pengajuan")} className={cn(inputCls, "mt-1")} />
                </label>
              </div>

              {!reimburse && (
              <div className="rounded-2xl border border-cyan-200/80 bg-cyan-50/40 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-700">Approval General Affair</p>
                <div className="mt-2 flex flex-wrap gap-4">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="radio" name="requires_ga" checked={f.requires_ga === "1"} onChange={() => setF((p) => ({ ...p, requires_ga: "1", vendor_mode: "", vendor: "", vendor_id: "", offline_desc: "" }))} className="mt-0.5 accent-cyan-600" />
                    <span><span className="text-xs font-semibold text-slate-700">Butuh Approval GA</span><span className="block text-[10px] text-slate-400">Alur biasa — melewati review GA sebelum Finance</span></span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="radio" name="requires_ga" checked={f.requires_ga === "0"} onChange={() => setF((p) => ({ ...p, requires_ga: "0" }))} className="mt-0.5 accent-cyan-600" />
                    <span><span className="text-xs font-semibold text-slate-700">Tidak Butuh GA</span><span className="block text-[10px] text-slate-400">Setelah SPV Finance approve langsung antrean pembayaran</span></span>
                  </label>
                </div>
              </div>
              )}

              <div className="space-y-3">
                <label className={cn("block", lbl)}>{reimburse ? "Nama Pengeluaran" : "Nama Barang"} <span className="text-rose-500">*</span>
                  <input value={f.nama_barang} onChange={set("nama_barang")} className={cn(inputCls, "mt-1")} placeholder="Contoh: Printer Epson L3150" />
                </label>
                <label className={cn("block", lbl)}>Deskripsi Lengkap
                  <textarea rows={2} value={f.deskripsi} onChange={set("deskripsi")} className={cn(inputCls, "mt-1")} placeholder="Spesifikasi, ukuran, warna, dsb." />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={lbl}>Merk / Brand
                    <input value={f.merk} onChange={set("merk")} className={cn(inputCls, "mt-1")} placeholder="Contoh: Canon, Epson" />
                  </label>
                  <label className={lbl}>{reimburse ? "Harga Satuan (Rp)" : "Estimasi Harga Satuan (Rp)"} <span className="text-rose-500">*</span>
                    <input inputMode="numeric" value={f.harga ? rp(Number(digits(f.harga))) : ""} onChange={(e) => setF((p) => ({ ...p, harga: digits(e.target.value) }))} className={cn(inputCls, "mt-1 tabular-nums")} placeholder="0" />
                    {harga > 0 && qty > 1 && <span className="mt-1 block text-[11px] font-semibold text-brand-700">Estimasi Total: Rp {rp(harga * qty)} ({qty} × {rp(harga)})</span>}
                  </label>
                  <label className={lbl}>Jumlah / Qty <span className="text-rose-500">*</span>
                    <input type="number" min="0.01" step="0.01" value={f.qty} onChange={set("qty")} className={cn(inputCls, "mt-1")} />
                  </label>
                  <label className={lbl}>Satuan
                    <select value={f.satuan_id} onChange={set("satuan_id")} className={cn(selectCls, "mt-1 w-full")}>
                      <option value="">— Pilih satuan —</option>
                      {opt.satuan.map((s) => <option key={s.satuan_id} value={s.satuan_id}>{s.satuan_name}</option>)}
                    </select>
                  </label>
                </div>
                <label className={cn("block", lbl)}>Alasan Pembelian <span className="text-rose-500">*</span>
                  <textarea rows={3} value={f.alasan_pembelian} onChange={set("alasan_pembelian")} className={cn(inputCls, "mt-1")} placeholder="Tuliskan alasan kebutuhan ini..." />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={lbl}>Judul Link / Sumber (opsional)
                    <input value={f.link_title} onChange={set("link_title")} className={cn(inputCls, "mt-1")} placeholder="Contoh: Shopee, Tokopedia" />
                  </label>
                  <label className={lbl}>URL Link (opsional)
                    <input value={f.link_url} onChange={set("link_url")} className={cn(inputCls, "mt-1")} placeholder="https://..." />
                  </label>
                </div>
              </div>

              {reimburse && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-700">Rekening Tujuan Reimburse</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className={lbl}>Bank
                      <select value={f.bank_id} onChange={set("bank_id")} className={cn(selectCls, "mt-1 w-full")}>
                        <option value="">— Pilih bank —</option>
                        {opt.banks.map((x) => <option key={x.bank_id} value={x.bank_id}>{x.bank_name}</option>)}
                      </select>
                    </label>
                    <label className={lbl}>No. Rekening
                      <input inputMode="numeric" value={f.bank_account_number} onChange={(e) => setF((p) => ({ ...p, bank_account_number: digits(e.target.value) }))} className={cn(inputCls, "mt-1")} />
                    </label>
                    <label className={lbl}>Atas Nama <span className="text-rose-500">*</span>
                      <input value={f.atas_nama} maxLength={200} onChange={set("atas_nama")} className={cn(inputCls, "mt-1")} />
                    </label>
                  </div>
                </div>
              )}

              {skipGa && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-700">Info Vendor / Sumber (opsional)</p>
                  <div className="flex flex-wrap gap-4">
                    {[["", "Belum ada"], ["vendor", "Vendor"], ["link", "Link"], ["offline", "Offline"]].map(([v, text]) => (
                      <label key={v || "none"} className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700">
                        <input type="radio" name="vendor_mode" checked={f.vendor_mode === v} onChange={() => setF((p) => ({ ...p, vendor_mode: v, vendor: "", vendor_id: "", offline_desc: "" }))} className="accent-brand-600" />
                        {text}
                      </label>
                    ))}
                  </div>
                  {f.vendor_mode === "vendor" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className={lbl}>Pilih Vendor dari Daftar
                        <select
                          value={f.vendor_id ? `${f.vendor_source}:${f.vendor_id}` : ""}
                          onChange={(e) => {
                            const found = opt.vendors.find((x) => x.key === e.target.value);
                            setF((p) => ({ ...p, vendor_id: found ? String(found.vendor_id) : "", vendor_source: found?.vendor_source || "", vendor: found ? found.nama_vendor : p.vendor }));
                          }}
                          className={cn(selectCls, "mt-1 w-full")}
                        >
                          <option value="">— Pilih dari daftar (opsional) —</option>
                          {opt.vendors.map((x) => <option key={x.key} value={x.key}>{x.nama_vendor} ({x.kategori}) · {x.unit_label}</option>)}
                        </select>
                      </label>
                      <label className={lbl}>Atau Tulis Nama Vendor
                        <input value={f.vendor} maxLength={255} onChange={(e) => setF((p) => ({ ...p, vendor: e.target.value, vendor_id: "" }))} className={cn(inputCls, "mt-1")} placeholder="Nama vendor / supplier..." />
                      </label>
                    </div>
                  )}
                  {f.vendor_mode === "link" && <p className="text-[11px] italic text-slate-400">Gunakan kolom Judul Link dan URL Link di atas sebagai sumber.</p>}
                  {f.vendor_mode === "offline" && (
                    <label className={cn("block", lbl)}>Keterangan Tempat <span className="text-rose-500">*</span>
                      <input value={f.offline_desc} maxLength={255} onChange={set("offline_desc")} className={cn(inputCls, "mt-1")} placeholder="Contoh: Supermarket, Foto Kopi Cendikia, Toko Alat Tulis..." />
                    </label>
                  )}
                </div>
              )}

              <label className={cn("block", lbl)}>Lampiran (maks 10 file × 10 MB, gambar atau PDF)
                <input
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.png,.webp,.pdf"
                  onChange={(e) => { const picked = Array.from(e.target.files || []); e.target.value = ""; setFiles((p) => [...p, ...picked].slice(0, 10)); }}
                  className="mt-1 block w-full rounded-lg border border-slate-200 bg-white p-1.5 text-xs text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-brand-700"
                />
              </label>
              {files.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {files.map((file, i) => (
                    <PickedFilePreview key={`${file.name}-${i}`} file={file} className="h-24 w-28" onRemove={() => setFiles((p) => p.filter((_, j) => j !== i))} />
                  ))}
                </div>
              )}
            </>
          )}

          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 p-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-500">Batal</button>
          <button type="button" onClick={submit} disabled={busy || !opt} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-60">
            {busy ? "Menyimpan..." : "Ajukan"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
