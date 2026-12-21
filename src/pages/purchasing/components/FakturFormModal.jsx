import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineTrash, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";
import AccountSelect from "./AccountSelect";
import VendorField from "./VendorField";
import { cn, rp, thCls } from "../utils/format";

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10 disabled:bg-slate-50 disabled:text-slate-500";
const lbl = "text-[11px] font-bold text-slate-500";
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const n = (v) => Number(v) || 0;

export const TERMINS = ["30 hari", "15 hari", "COD"];
const newRow = () => ({ key: Math.random().toString(36).slice(2, 9), item_id: null, item_name: "", unit: "", isNew: false, outlet_id: "0", qty: "", price: "", account_id: "" });

// Kolom Nama item: dropdown daftar barang Inventory (POS, baca saja) atau "+ Tambah item baru".
function ItemPicker({ row, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState([]);
  const [text, setText] = useState(row.item_name);
  useEffect(() => { setText(row.item_name); }, [row.item_name]);
  useEffect(() => {
    if (!open || row.isNew || disabled) return undefined;
    const t = setTimeout(() => api(`/finance-ho/purchasing/inventory-items?search=${encodeURIComponent(text.trim())}`).then((r) => setHits(r.data || [])).catch(() => setHits([])), 200);
    return () => clearTimeout(t);
  }, [text, open, row.isNew, disabled]);
  const choose = (i) => {
    onChange({ item_id: i.id, item_name: i.name, unit: i.unit || "", isNew: false, ...(i.account_id ? { account_id: String(i.account_id) } : {}) });
    setOpen(false);
  };
  return (
    <div className="relative">
      <div className="flex items-center gap-1.5">
        <input
          value={text}
          disabled={disabled}
          onChange={(e) => { setText(e.target.value); setOpen(true); onChange({ item_name: e.target.value, ...(row.isNew ? {} : { item_id: null }) }); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Ketik nama item…"
          className={cn(inputCls, "min-w-0 flex-1")}
        />
        {row.item_id && <span className="shrink-0 rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-600">Inventory</span>}
        {row.isNew && <span className="shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-600">Baru</span>}
      </div>
      {row.isNew ? (
        <input value={row.unit} disabled={disabled} onChange={(e) => onChange({ unit: e.target.value })} maxLength={30} placeholder="Satuan (mis. bungkus, roll)" className={cn(inputCls, "mt-1")} />
      ) : (
        row.item_id && row.unit ? <p className="mt-0.5 text-[10px] text-slate-400">{row.unit}</p> : null
      )}
      {open && !row.isNew && !disabled && (
        <div className="absolute left-0 top-full z-30 mt-1 max-h-56 w-full min-w-[16rem] overflow-auto rounded-xl border border-slate-200 bg-white shadow-xl">
          {hits.map((i) => (
            <button key={i.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)} className="block w-full px-3 py-2 text-left text-xs hover:bg-brand-50">
              <b className="text-slate-700">{i.name}</b> <span className="text-slate-400">· {i.unit || "-"}</span>
              {i.account_code && <span className="block text-[10px] text-slate-400">akun {i.account_code} {i.account_name}</span>}
            </button>
          ))}
          {hits.length === 0 && <p className="px-3 py-2 text-xs text-slate-400">Tidak ada di Inventory.</p>}
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange({ isNew: true, item_id: null, item_name: text, unit: "" }); setOpen(false); }}
            className="block w-full border-t border-slate-100 px-3 py-2 text-left text-xs font-bold text-brand-600 hover:bg-brand-50">+ Tambah item baru</button>
        </div>
      )}
    </div>
  );
}

// Form Faktur Pembelian: rincian barang (banyak baris), gudang tujuan, akun biaya per item.
//   mode "standalone": simpan lewat API (termin + bank bila COD).
//   mode "draft": dipanggil dari Bayar pengajuan — tidak ada termin/bank, hanya mengembalikan draf lewat onDone(draft);
//                 faktur disimpan bersama pembayaran. readOnly = hanya melihat draf.
export default function FakturFormModal({ mode = "standalone", pr = null, initial = null, readOnly = false, onClose, onDone }) {
  const draft = mode === "draft";
  const [vendor, setVendor] = useState(initial?.vendor || { vendor_id: pr?.vendor_id ? Number(pr.vendor_id) : null, vendor_name: pr?.vendor || pr?.nama_vendor || "" });
  const [refNo, setRefNo] = useState(initial?.refNo || "");
  const [fDate, setFDate] = useState(initial?.fDate || today());
  const [no, setNo] = useState("");
  const [gudang, setGudang] = useState([{ id: 0, name: "Gudang Sentral" }]);
  const [rows, setRows] = useState(initial?.rows || [newRow()]);
  const [termin, setTermin] = useState("");
  const [bank, setBank] = useState("");
  const [diffReason, setDiffReason] = useState(initial?.diffReason || "");
  const [accounts, setAccounts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/finance-ho/purchasing/gudang").then((r) => setGudang(r.data || [])).catch(() => {});
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts(r.data || [])).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { api(`/finance-ho/purchasing/vouchers/next-no?date=${fDate}`).then((r) => setNo(r.voucher_no || "")).catch(() => {}); }, [fDate]);

  const bankAccounts = accounts.filter((a) => /^1-13\d\d$/.test(a.code) && !Number(a.is_header));
  const expenseAccounts = accounts.filter((a) => !/^1-13\d\d$/.test(a.code));
  const accLabel = (id) => { const a = accounts.find((x) => String(x.id) === String(id)); return a ? `${a.code} ${a.name}` : ""; };

  const upd = (key, patch) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const lineTotal = (r) => Math.round(n(r.qty) * n(r.price) * 100) / 100;
  const total = rows.reduce((a, r) => a + lineTotal(r), 0);
  const prTotal = n(pr?.amount);
  const sesuai = draft && Math.abs(total - prTotal) < 1;

  const payload = () => ({
    ...vendor, ref_no: refNo.trim(), pay_date: fDate,
    items: rows.map((r) => ({ item_id: r.item_id, item_name: r.item_name.trim(), unit: r.unit.trim(), outlet_id: Number(r.outlet_id), qty: n(r.qty), price: n(r.price), account_id: Number(r.account_id) || null })),
  });

  const submit = async () => {
    setError("");
    if (!vendor.vendor_name.trim()) return setError("Pembayaran ke (vendor) wajib diisi.");
    if (!fDate) return setError("Tanggal faktur wajib diisi.");
    for (const r of rows) {
      const label = r.item_name.trim() || "Item";
      if (!r.item_name.trim()) return setError("Nama item wajib diisi pada setiap baris.");
      if (r.isNew && !r.unit.trim()) return setError(`${label}: isi satuan untuk item baru.`);
      if (!n(r.qty)) return setError(`${label}: qty wajib lebih dari 0.`);
      if (!n(r.price)) return setError(`${label}: harga satuan wajib diisi.`);
      if (!r.account_id) return setError(`${label}: pilih akun biaya.`);
    }
    if (draft) {
      if (!sesuai && !diffReason.trim()) return setError("Total faktur berbeda dengan total pengajuan. Isi alasan selisih.");
      return onDone({ vendor, refNo: refNo.trim(), fDate, rows, total, diffReason: sesuai ? "" : diffReason.trim(), payload: { ...payload(), diff_reason: sesuai ? "" : diffReason.trim() } });
    }
    if (!termin) return setError("Pilih termin (30 hari, 15 hari, atau COD).");
    if (termin === "COD" && !bank) return setError("Termin COD: pilih bank.");
    setBusy(true);
    try {
      onDone(await api("/finance-ho/purchasing/vouchers", {
        method: "POST",
        body: JSON.stringify({ ...payload(), termin, bank_account_id: termin === "COD" ? Number(bank) : null }),
      }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[10010] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-800">Faktur Pembelian {no && <span className="rounded-md bg-brand-50 px-1.5 py-0.5 font-mono text-xs font-bold text-brand-700">{no}</span>}</h3>
            <p className="text-xs text-slate-500">
              {draft ? `Dari Bayar pengajuan ${pr?.pr_code || ""} · rincian barang untuk inventory · jurnal dibuat dari menu Bayar` : "Rincian barang untuk inventory"}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-auto p-5">
          <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_1fr]">
            <div><p className={lbl}>Pembayaran ke *</p><div className={cn("mt-1", readOnly && "pointer-events-none opacity-70")}><VendorField value={vendor} onChange={setVendor} /></div></div>
            <label className={lbl}>No. referensi / No. pesanan<input value={refNo} disabled={readOnly} onChange={(e) => setRefNo(e.target.value)} maxLength={60} className={cn(inputCls, "mt-1")} /></label>
            <label className={lbl}>Tanggal faktur *<input type="date" value={fDate} disabled={readOnly} onChange={(e) => e.target.value && setFDate(e.target.value)} className={cn(inputCls, "mt-1")} /></label>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Item pembelian</p>
            <div className="mt-2 rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100"><tr>
                  <th className={thCls}>Nama item</th><th className={thCls}>Dikirim ke gudang</th><th className={cn(thCls, "text-right")}>Qty</th><th className={cn(thCls, "text-right")}>Harga satuan</th><th className={cn(thCls, "text-right")}>Total</th><th className="w-8" />
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.key} className="align-top">
                      <td className="min-w-[14rem] px-3 py-2">
                        <ItemPicker row={r} disabled={readOnly} onChange={(p) => upd(r.key, p)} />
                        {r.item_name.trim() && (
                          <div className={cn("mt-1.5", readOnly && "pointer-events-none opacity-70")}>
                            <p className="mb-0.5 text-[10px] text-slate-400">Akun biaya{r.account_id ? ` · ${accLabel(r.account_id)}` : " *"}</p>
                            <div className="[&_button]:h-8 [&_button]:rounded-lg">
                              <AccountSelect accounts={expenseAccounts} value={r.account_id} onChange={(id) => upd(r.key, { account_id: id })} placeholder="Pilih akun biaya…" ariaLabel="Akun biaya item" invalid={false} />
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <select value={r.outlet_id} disabled={readOnly} onChange={(e) => upd(r.key, { outlet_id: e.target.value })} className={inputCls}>
                          {gudang.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2"><input type="number" min="0" value={r.qty} disabled={readOnly} onChange={(e) => upd(r.key, { qty: e.target.value })} className={cn(inputCls, "w-16 text-right")} /></td>
                      <td className="px-3 py-2"><input type="number" min="0" value={r.price} disabled={readOnly} onChange={(e) => upd(r.key, { price: e.target.value })} className={cn(inputCls, "w-28 text-right")} /></td>
                      <td className="whitespace-nowrap px-3 py-2 pt-3 text-right font-bold tabular-nums text-slate-700">{rp(lineTotal(r))}</td>
                      <td className="px-1 py-2 pt-2.5">{!readOnly && <button type="button" disabled={rows.length === 1} onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} className="text-rose-400 hover:text-rose-600 disabled:opacity-30" aria-label="Hapus baris"><HiOutlineTrash className="h-4 w-4" /></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!readOnly && <button type="button" onClick={() => setRows((x) => [...x, newRow()])} className="px-3 py-2.5 text-xs font-bold text-brand-600 hover:underline">+ Tambah baris</button>}
            </div>
          </div>

          {draft ? (
            <div className="space-y-2 rounded-xl bg-slate-50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <p>Total faktur <b className="ml-1 text-base font-extrabold text-slate-800">Rp {rp(total)}</b></p>
                <p>Total pengajuan <b className="ml-1 text-slate-700">Rp {rp(prTotal)}</b></p>
                <p className={cn("font-bold", sesuai ? "text-success-700" : "text-amber-600")}>{sesuai ? "✓ Sesuai" : `Selisih Rp ${rp(Math.abs(total - prTotal))}`}</p>
              </div>
              {!sesuai && (
                <label className={lbl}>Alasan selisih *
                  <input value={diffReason} disabled={readOnly} onChange={(e) => setDiffReason(e.target.value)} maxLength={255} placeholder="mis. ongkir, diskon, pembulatan" className={cn(inputCls, "mt-1")} />
                </label>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Total faktur <b className="ml-1 text-base font-extrabold text-slate-800">Rp {rp(total)}</b></p>
              <div className="flex flex-wrap items-end gap-3">
                <label className={lbl}>Termin *
                  <select value={termin} onChange={(e) => setTermin(e.target.value)} className={cn(inputCls, "mt-1 w-32")}>
                    <option value="">Pilih</option>
                    {TERMINS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                {termin === "COD" && (
                  <div className="w-64"><p className={lbl}>Bank *</p><div className="mt-1"><AccountSelect accounts={bankAccounts} value={bank} onChange={setBank} placeholder="— Pilih akun bank —" ariaLabel="Bank" /></div></div>
                )}
              </div>
            </div>
          )}
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
            Faktur ini <b>tidak membuat jurnal sendiri</b>. Saat disimpan, stok di gudang tujuan bertambah{draft ? "; faktur baru tersimpan saat pembayaran dicatat." : "."}
          </p>
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 p-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700">{readOnly ? "Tutup" : "Batal"}</button>
          {!readOnly && (
            <button type="button" onClick={submit} disabled={busy} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-60">
              {busy ? "Menyimpan..." : draft ? "Simpan & kembali ke pembayaran" : "Simpan"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
