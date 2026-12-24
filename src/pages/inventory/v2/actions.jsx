// Form aksi Inventory v2 — isian & validasi mengikuti SuperApp Warehouse Management System.
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { HiOutlinePlus, HiOutlineTrash, HiOutlineXMark, HiOutlinePhoto } from "react-icons/hi2";
import { API_BASE, authHeaders } from "../../../lib/api";
import { cn } from "../../purchasing/utils/format";
import { fmtQty } from "../utils";
import { useData } from "./ui";

const INPUT = "w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-brand-500";
const DEST_UNITS = [["ikm", "PT Intersolusi Karya Mandiri"], ["cleanox", "PT Cleanox Alora Indonesia"]];
const SOURCES = [["saldo_awal", "Saldo Awal"], ["pembelian", "Pembelian Langsung"], ["hibah", "Hibah / Sampel"], ["lainnya", "Lainnya"]];

const parseQty = (v) => Number(String(v ?? "").replace(",", ".")) || 0;
const qtyInput = (v) => v.replace(/[^\d.,]/g, "");
const digits = (v) => String(v ?? "").replace(/\D/g, "");
const round = (v) => Math.round(v * 100) / 100;

// `api()` memaksa Content-Type JSON, jadi unggahan multipart dikirim langsung.
async function send(path, body) {
  const form = body instanceof FormData;
  const res = await fetch(`${API_BASE}/api/finance-ho/inventory/v2/${path}`, {
    method: "POST",
    headers: { ...authHeaders(), ...(form ? {} : { "Content-Type": "application/json" }) },
    body: form ? body : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || "Gagal menyimpan");
  return json;
}

const formData = (fields) => {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => { if (v !== null && v !== undefined && v !== "") fd.append(k, v); });
  return fd;
};

export const ActionButton = ({ onClick, tone = "brand", children }) => (
  <button type="button" onClick={(e) => { e.stopPropagation(); onClick(); }}
    className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold",
      tone === "brand" && "bg-brand-600 text-white hover:bg-brand-700",
      tone === "plain" && "border border-slate-200 text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600")}>
    {children}
  </button>
);

const Field = ({ label, required, hint, children }) => (
  <label className="block">
    <span className="mb-1.5 block text-xs font-bold text-slate-600">{label}{required && <span className="text-rose-500"> *</span>}</span>
    {children}
    {hint && <span className="mt-1 block text-[11px] text-slate-400">{hint}</span>}
  </label>
);

const Photo = ({ onChange, required }) => {
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) return setUrl("");
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const size = !file ? "" : file.size < 1048576 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1048576).toFixed(1)} MB`;
  return (
    <Field label="Foto" required={required}>
      <span className="group relative block cursor-pointer overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50/60 transition hover:border-brand-500 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-brand-500/30">
        {url ? (
          <>
            <img src={url} alt="" className="h-44 w-full bg-slate-100 object-contain" />
            <span className="flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-2.5">
              <span className="min-w-0 truncate text-xs text-slate-600">{file.name} <span className="text-slate-400">· {size}</span></span>
              <span className="shrink-0 text-xs font-bold text-brand-700">Ganti</span>
            </span>
          </>
        ) : (
          <span className="flex flex-col items-center px-4 py-6 text-center">
            <span className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-white text-brand-700 shadow-sm ring-1 ring-slate-200 transition group-hover:-translate-y-0.5"><HiOutlinePhoto className="h-5 w-5" /></span>
            <span className="text-sm text-slate-500"><span className="font-bold text-brand-700">Klik untuk pilih foto</span> bukti</span>
            <span className="mt-1 text-[11px] text-slate-400">Gambar, maksimal 8 MB</span>
          </span>
        )}
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0] || null; setFile(f); onChange(f); }} />
      </span>
    </Field>
  );
};

/** Kerangka form: `submit` melempar Error untuk validasi; hasil server diteruskan ke onDone. */
function Modal({ title, subtitle, label, submit, onClose, onDone, wide, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const r = await submit();
      onDone(r.message);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <form onSubmit={save} noValidate className={cn("relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl bg-white shadow-2xl", wide ? "max-w-2xl" : "max-w-md")}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">{title}</h3><p className="text-xs text-slate-500">{subtitle}</p></div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Tutup" className="text-slate-400 hover:text-slate-600"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-5 overflow-y-auto p-5">{children}</div>
        <div className="border-t border-slate-100 p-4">
          {error && <p className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">Batal</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy ? "Menyimpan..." : label}</button>
          </div>
        </div>
      </form>
    </div>,
    document.body
  );
}

export function OutletCountModal({ outletId, row, ...modal }) {
  const [qty, setQty] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState(null);
  const diff = qty === "" ? 0 : round(parseQty(qty) - row.qty_current);
  const submit = async () => {
    if (qty === "") throw new Error("Isi hasil hitung fisik");
    return send("stock-count", formData({ outlet_id: outletId, lines: JSON.stringify([{ item_id: row.item_id, qty: parseQty(qty) }]), notes: notes.trim(), photo }));
  };
  return (
    <Modal {...modal} title="SO Management" subtitle={row.item_name} label="Simpan SO" submit={submit}>
      <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">Stok sistem: <b>{fmtQty(row.qty_current)} {row.unit}</b></p>
      <Field label={`Hasil hitung fisik (${row.unit || "-"})`} required hint={diff ? `Selisih ${diff > 0 ? "+" : ""}${fmtQty(diff)} dari stok sistem` : null}>
        <input autoFocus inputMode="decimal" value={qty} onChange={(e) => setQty(qtyInput(e.target.value))} className={INPUT} />
      </Field>
      <Field label="Catatan"><input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className={INPUT} /></Field>
      <Photo onChange={setPhoto} />
    </Modal>
  );
}

export function WarehouseCountModal({ row, ...modal }) {
  const [qty, setQty] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState(null);
  const diff = qty === "" ? 0 : round(parseQty(qty) - row.available);
  const submit = async () => {
    if (qty === "") throw new Error("Isi hasil hitung fisik");
    if (diff && !notes.trim()) throw new Error("Ada selisih — isi catatan penyebabnya");
    return send("warehouse/stock-count", formData({ item_id: row.item_id, qty_counted: parseQty(qty), notes: notes.trim(), photo }));
  };
  return (
    <Modal {...modal} title="SO Gudang" subtitle={row.name} label="Simpan SO" submit={submit}>
      <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">Seharusnya ada di gudang: <b>{fmtQty(row.available)} {row.unit}</b> · Dalam pengiriman: <b>{fmtQty(row.in_transit)}</b></p>
      <Field label={`Hasil hitung fisik (${row.unit || "-"})`} required hint={'Barang "Dalam Pengiriman" sudah keluar, jangan dihitung.' + (diff ? ` Selisih ${diff > 0 ? "+" : ""}${fmtQty(diff)}.` : "")}>
        <input autoFocus inputMode="decimal" value={qty} onChange={(e) => setQty(qtyInput(e.target.value))} className={INPUT} />
      </Field>
      <Field label="Catatan" required={diff !== 0}><textarea rows={2} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className={INPUT} /></Field>
      <Photo onChange={setPhoto} />
    </Modal>
  );
}

export function ReceiveModal({ row, ...modal }) {
  const [qty, setQty] = useState(String(row.qty).replace(".", ","));
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState(null);
  const diff = round(parseQty(qty) - row.qty);
  const submit = async () => {
    if (!(parseQty(qty) > 0)) throw new Error("Qty diterima wajib lebih dari 0");
    if (!photo) throw new Error("Foto barang wajib dilampirkan");
    if (diff && !notes.trim()) throw new Error("Qty berbeda dari pembelian — isi catatan alasannya");
    return send(`warehouse/incoming/${row.id}/receive`, formData({ qty_received: parseQty(qty), notes: notes.trim(), photo }));
  };
  return (
    <Modal {...modal} title="Terima Barang" subtitle={`${row.item_name} · ${row.pr_code}`} label="Konfirmasi Terima" submit={submit}>
      <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">Qty dibeli: <b>{fmtQty(row.qty)} {row.unit}</b></p>
      <Field label={`Qty diterima (${row.unit || "-"})`} required hint={diff ? `${diff > 0 ? "Lebih" : "Kurang"} ${fmtQty(Math.abs(diff))} dari yang dibeli — wajib isi catatan.` : "Stok Warehouse bertambah sesuai qty diterima."}>
        <input autoFocus inputMode="decimal" value={qty} onChange={(e) => setQty(qtyInput(e.target.value))} className={INPUT} />
      </Field>
      <Field label="Catatan" required={diff !== 0}><textarea rows={2} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className={INPUT} /></Field>
      <Photo onChange={setPhoto} required />
    </Modal>
  );
}

function ReasonModal({ path, hint, ...modal }) {
  const [reason, setReason] = useState("");
  const submit = async () => {
    if (!reason.trim()) throw new Error("Alasan wajib diisi");
    return send(path, { reason: reason.trim() });
  };
  return (
    <Modal {...modal} submit={submit}>
      <p className="text-xs text-slate-500">{hint}</p>
      <Field label="Alasan" required><textarea autoFocus rows={3} value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)} className={INPUT} /></Field>
    </Modal>
  );
}

export const RejectModal = ({ row, ...modal }) => (
  <ReasonModal {...modal} title="Tolak Barang" subtitle={`${row.item_name} · ${row.pr_code}`} label="Tolak"
    path={`warehouse/incoming/${row.id}/reject`} hint="Barang tidak masuk stok Warehouse. Pengajuan tidak berubah." />
);

export const CancelModal = ({ row, ...modal }) => (
  <ReasonModal {...modal} title="Batalkan Kiriman" subtitle={`${row.transfer_no} · ${row.item_name} → ${row.outlet_name}`} label="Batalkan Kiriman"
    path={`warehouse/distributions/${row.id}/cancel`} hint={`${fmtQty(row.qty_expected)} ${row.unit || ""} kembali tersedia di Warehouse. Outlet tidak bisa menerima kiriman ini lagi.`} />
);

let seq = 0;
const newLine = () => ({ key: ++seq, itemId: "", qty: "", price: "" });
const newBlock = () => ({ key: ++seq, itemId: "", qty: {} });

const rowCols = (removable) => (removable
  ? "grid-cols-[1fr_1.6fr_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_80px_144px_36px]"
  : "grid-cols-[1fr_1.6fr] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_80px_144px]");
const AddButton = ({ onClick }) => (
  <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-lg py-1 text-xs font-bold text-brand-600 hover:text-brand-700">
    <HiOutlinePlus className="h-4 w-4" /> Tambah item
  </button>
);
const RemoveButton = ({ onClick, disabled }) => (
  <button type="button" onClick={onClick} disabled={disabled} aria-label="Hapus baris" className="grid h-9 w-9 shrink-0 place-items-center self-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:invisible"><HiOutlineTrash className="h-4 w-4" /></button>
);

/** Barang masuk di luar pengajuan — stok Warehouse langsung bertambah. */
export function ReceiptModal(modal) {
  const stock = useData("/finance-ho/inventory/v2/warehouse/stock");
  const items = stock.res?.data || [];
  const [source, setSource] = useState("");
  const [lines, setLines] = useState(() => [newLine()]);
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState(null);
  const patch = (key, p) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const used = new Set(lines.map((l) => l.itemId).filter(Boolean));
  const priceRequired = source === "pembelian";
  const submit = async () => {
    if (!source) throw new Error("Pilih sumber barang");
    if (source === "lainnya" && !notes.trim()) throw new Error("Sumber Lainnya wajib isi keterangan");
    const filled = lines.filter((l) => l.itemId);
    if (!filled.length) throw new Error("Pilih minimal 1 item");
    if (filled.some((l) => !(parseQty(l.qty) > 0))) throw new Error("Qty setiap item harus lebih dari 0");
    if (priceRequired && filled.some((l) => !(Number(l.price) > 0))) throw new Error("Pembelian Langsung wajib isi harga satuan");
    if (!photo) throw new Error("Foto barang wajib dilampirkan");
    return send("warehouse/receipts", formData({ source, notes: notes.trim(), lines: JSON.stringify(filled.map((l) => ({ item_id: Number(l.itemId), qty: parseQty(l.qty), unit_price: l.price || null }))), photo }));
  };
  return (
    <Modal {...modal} wide title="Barang Masuk Lain" subtitle="Di luar pengajuan — stok langsung bertambah" label="Simpan" submit={submit}>
      <div>
        <p className="mb-1.5 text-xs font-bold text-slate-600">Sumber<span className="text-rose-500"> *</span></p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {SOURCES.map(([k, v]) => (
            <button key={k} type="button" aria-pressed={source === k} onClick={() => setSource(k)}
              className={cn("rounded-xl border px-2 py-2.5 text-xs font-bold transition", source === k ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50")}>{v}</button>
          ))}
        </div>
      </div>
      <div>
        <div className={cn(rowCols(lines.length > 1), "mb-1.5 hidden text-xs font-bold text-slate-600 sm:grid")}>
          <span>Item<span className="text-rose-500"> *</span></span><span>Qty<span className="text-rose-500"> *</span></span><span>Harga satuan{priceRequired && <span className="text-rose-500"> *</span>}</span>{lines.length > 1 && <span />}
        </div>
        {stock.error && <p className="mb-2 text-xs text-rose-700">{stock.error}</p>}
        <div className="space-y-2">
          {lines.map((l) => (
            <div key={l.key} className={cn(rowCols(lines.length > 1), "grid")}>
              <select value={l.itemId} onChange={(e) => patch(l.key, { itemId: e.target.value })} aria-label="Item" className={cn(INPUT, lines.length > 1 ? "col-span-3 sm:col-span-1" : "col-span-2 sm:col-span-1")}>
                <option value="">{stock.loading ? "Memuat item…" : "Pilih item…"}</option>
                {items.filter((i) => String(i.item_id) === l.itemId || !used.has(String(i.item_id))).map((i) => <option key={i.item_id} value={i.item_id}>{i.name} ({i.unit || "-"})</option>)}
              </select>
              <input value={l.qty} inputMode="decimal" placeholder="0" aria-label="Qty" onChange={(e) => patch(l.key, { qty: qtyInput(e.target.value) })} className={cn(INPUT, "tabular-nums")} />
              <input value={l.price ? `Rp ${new Intl.NumberFormat("id-ID").format(Number(l.price))}` : ""} inputMode="numeric" placeholder={priceRequired ? "Rp 0" : "Opsional"} aria-label="Harga satuan" onChange={(e) => patch(l.key, { price: digits(e.target.value) })} className={cn(INPUT, "tabular-nums")} />
              {lines.length > 1 && <RemoveButton onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />}
            </div>
          ))}
        </div>
        <div className="mt-2"><AddButton onClick={() => setLines((ls) => [...ls, newLine()])} /></div>
      </div>
      <Field label="Keterangan" required={source === "lainnya"}><textarea rows={2} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className={INPUT} /></Field>
      <Photo onChange={setPhoto} required />
    </Modal>
  );
}

/** Per item: isi qty untuk satu atau beberapa outlet / unit bisnis. */
export function DistributionModal(modal) {
  const stock = useData("/finance-ho/inventory/v2/warehouse/stock");
  const outlets = useData("/finance-ho/inventory/v2/warehouse/outlets").res?.data || [];
  const options = (stock.res?.data || []).filter((s) => s.available > 0);
  const [blocks, setBlocks] = useState(() => [newBlock()]);
  const [notes, setNotes] = useState("");
  const itemOf = (b) => options.find((o) => String(o.item_id) === b.itemId);
  const totalOf = (b) => round(Object.values(b.qty).reduce((a, v) => a + parseQty(v), 0));
  const patch = (key, fn) => setBlocks((bs) => bs.map((b) => (b.key === key ? fn(b) : b)));
  const used = new Set(blocks.map((b) => b.itemId).filter(Boolean));
  const submit = async () => {
    const lines = blocks.flatMap((b) => (b.itemId
      ? Object.entries(b.qty).filter(([, v]) => parseQty(v) > 0).map(([dest, v]) => (dest.startsWith("unit:")
        ? { item_id: Number(b.itemId), dest_unit: dest.slice(5), qty: parseQty(v) }
        : { item_id: Number(b.itemId), outlet_id: Number(dest), qty: parseQty(v) }))
      : []));
    if (!lines.length) throw new Error("Pilih item dan isi qty minimal 1 tujuan");
    if (blocks.some((b) => itemOf(b) && totalOf(b) > itemOf(b).available)) throw new Error("Ada item yang qty-nya melebihi stok tersedia");
    return send("warehouse/distributions", { notes: notes.trim() || null, lines });
  };
  return (
    <Modal {...modal} wide title="Buat Distribusi" subtitle="Warehouse Alora → outlet / unit bisnis" label="Kirim" submit={submit}>
      {stock.error && <p className="text-xs text-rose-700">{stock.error}</p>}
      {!stock.loading && !options.length && <p className="rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-500">Belum ada stok tersedia di Warehouse.</p>}
      {blocks.map((b) => {
        const item = itemOf(b);
        const dest = (key, name) => (
          <label key={key} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
            <span className="flex-1 text-xs font-semibold text-slate-700">{name}</span>
            <input value={b.qty[key] ?? ""} inputMode="decimal" placeholder="0" className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-right text-sm outline-none focus:border-brand-500"
              onChange={(e) => { const v = qtyInput(e.target.value); patch(b.key, (x) => ({ ...x, qty: { ...x.qty, [key]: v } })); }} />
          </label>
        );
        return (
          <div key={b.key} className="space-y-2 rounded-2xl border border-slate-200 p-3">
            <div className="flex gap-2">
              <select value={b.itemId} onChange={(e) => patch(b.key, (x) => ({ ...x, itemId: e.target.value }))} aria-label="Item" className={INPUT}>
                <option value="">{stock.loading ? "Memuat item…" : "Pilih item…"}</option>
                {options.filter((o) => String(o.item_id) === b.itemId || !used.has(String(o.item_id))).map((o) => <option key={o.item_id} value={o.item_id}>{o.name} — tersedia {fmtQty(o.available)} {o.unit || ""}</option>)}
              </select>
              {blocks.length > 1 && <RemoveButton onClick={() => setBlocks((bs) => bs.filter((x) => x.key !== b.key))} />}
            </div>
            {item && (
              <>
                <div className="grid gap-2 sm:grid-cols-2">{outlets.map((o) => dest(String(o.id), o.name || o.full_name))}</div>
                <p className="text-[11px] font-bold uppercase text-slate-400">Unit bisnis lain (langsung keluar)</p>
                <div className="grid gap-2 sm:grid-cols-2">{DEST_UNITS.map(([k, name]) => dest(`unit:${k}`, name))}</div>
                <p className={cn("text-right text-xs font-bold", totalOf(b) > item.available ? "text-rose-600" : "text-slate-500")}>Total {fmtQty(totalOf(b))} / tersedia {fmtQty(item.available)} {item.unit}</p>
              </>
            )}
          </div>
        );
      })}
      {blocks.length < options.length && <AddButton onClick={() => setBlocks((bs) => [...bs, newBlock()])} />}
      <Field label="Catatan"><textarea rows={2} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className={INPUT} /></Field>
      <p className="text-[11px] text-slate-400">Outlet Waschen: stok Warehouse berkurang setelah outlet Approve di POS.</p>
    </Modal>
  );
}
