import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArrowUturnLeft, HiOutlinePlus, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import DateFilter, { useDateFilter } from "../../components/DateFilter";
import PageHeader, { PrimaryButton, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import FinanceOnly from "./components/FinanceOnly";
import VendorField from "./components/VendorField";
import { cn, dmy, thCls } from "./utils/format";

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const lbl = "text-[11px] font-bold text-slate-500";
const blank = { vendor: { vendor_id: null, vendor_name: "" }, qty: "", item_name: "", reason: "", pr_code: "", pr_date: "", po_no: "", po_date: "" };

// Form Retur Pembelian. No PR bisa dicari dari SuperApp (baca saja): tanggal PR, item, qty, dan vendor terisi otomatis.
// No PO & tanggal PO diisi Finance (PO dibuat Finance setelah menerima PR).
function ReturForm({ onClose, onDone }) {
  const [f, setF] = useState(blank);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return undefined; }
    const t = setTimeout(() => api(`/finance-ho/purchasing/pr-lookup?search=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.data || [])).catch(() => setHits([])), 300);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (p) => {
    setF((x) => ({
      ...x,
      pr_code: p.pr_code, pr_date: p.pr_date || "", po_no: p.po_no || x.po_no, po_date: p.po_date || x.po_date, item_name: p.nama_barang || x.item_name, qty: p.qty ? String(p.qty) : x.qty,
      vendor: p.vendor_name ? { vendor_id: p.vendor_id ? Number(p.vendor_id) : null, vendor_name: p.vendor_name } : x.vendor,
    }));
    setQ(""); setHits([]);
  };

  const submit = async () => {
    setError("");
    setBusy(true);
    try {
      onDone(await api("/finance-ho/purchasing/returns", {
        method: "POST",
        body: JSON.stringify({ ...f.vendor, qty: Number(f.qty), item_name: f.item_name, reason: f.reason, pr_code: f.pr_code, pr_date: f.pr_date, po_no: f.po_no, po_date: f.po_date }),
      }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">Retur Pembelian</h3><p className="text-xs text-slate-500">Cari No PR untuk mengisi tanggal PR, No PO, tanggal PO, item, qty, dan vendor otomatis dari SuperApp.</p></div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-auto p-5">
          <div className="relative">
            <p className={lbl}>Cari No PR (dari SuperApp)</p>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ketik kode PR atau nama barang…" className={cn(inputCls, "mt-1")} />
            {hits.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xl">
                {hits.map((p) => (
                  <button key={p.pr_id} type="button" onClick={() => pick(p)} className="block w-full px-3 py-2 text-left text-xs hover:bg-brand-50">
                    <b className="text-slate-700">{p.pr_code}</b> · {p.nama_barang} <span className="text-slate-400">· {dmy(p.pr_date)}{p.vendor_name ? ` · ${p.vendor_name}` : ""}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><p className={lbl}>Nama vendor *</p><div className="mt-1"><VendorField value={f.vendor} onChange={(v) => set("vendor", v)} /></div></div>
            <label className={lbl}>Item *<input value={f.item_name} onChange={(e) => set("item_name", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
            <label className={lbl}>Qty *<input type="number" min="0" value={f.qty} onChange={(e) => set("qty", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
            <label className={lbl}>No PR<input value={f.pr_code} onChange={(e) => set("pr_code", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
            <label className={lbl}>Tanggal PR<input type="date" value={f.pr_date} onChange={(e) => set("pr_date", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
            <label className={lbl}>No PO (purchase order)<input value={f.po_no} onChange={(e) => set("po_no", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
            <label className={lbl}>Tanggal PO<input type="date" value={f.po_date} onChange={(e) => set("po_date", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
            <label className={cn(lbl, "sm:col-span-2")}>Alasan retur *<textarea rows={2} value={f.reason} onChange={(e) => set("reason", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
          </div>
          <p className="text-[10px] text-slate-400">No PO & tanggal PO mengikuti dokumen Purchase Order di SuperApp (No PO = kode PR; tanggal = approve GA/Finance) dan boleh diubah. Retur tersimpan di alfi saja (tidak mengubah data SuperApp).</p>
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 p-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-500">Batal</button>
          <button type="button" onClick={submit} disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-60">{busy ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function Retur() {
  const date = useDateFilter("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => { document.title = "Retur Pembelian | Alora Finance"; }, []);
  useEffect(() => { const t = setTimeout(() => setSearch(searchInput.trim()), 400); return () => clearTimeout(t); }, [searchInput]);

  const load = useCallback(async () => {
    if (!date.ready) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (date.mode !== "all") { qs.set("date_from", date.from); qs.set("date_to", date.to); }
      setRows((await api(`/finance-ho/purchasing/returns?${qs}`)).data || []);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [search, date.mode, date.from, date.to, date.ready]);
  useEffect(() => { load(); }, [load]);

  return (
    <FinanceOnly>
      <div className="space-y-4 p-4 sm:p-6">
        {creating && <ReturForm onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); setNotice(r.message); load(); }} />}

        <PageHeader
          title="Retur Pembelian"
          subtitle="Retur barang ke vendor. PO diisi Finance setelah menerima PR."
        >
          <PrimaryButton icon={HiOutlinePlus} onClick={() => setCreating(true)}>Buat Retur</PrimaryButton>
          <RefreshButton onClick={load} spinning={loading} />
        </PageHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <SearchBox value={searchInput} onChange={setSearchInput} placeholder="Cari item, vendor, no PR, atau no PO..." />
          <DateFilter f={date} />
        </div>

        {notice && (
          <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
            <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
        )}
        {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center"><HiOutlineArrowUturnLeft className="h-10 w-10 text-slate-300" /><p className="text-sm text-slate-400">{loading ? "Memuat..." : "Belum ada retur pembelian."}</p></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 bg-slate-50"><tr>
                  <th className={thCls}>No.</th><th className={thCls}>Tanggal</th><th className={thCls}>Vendor</th><th className={thCls}>Item</th><th className={cn(thCls, "text-right")}>Qty</th><th className={thCls}>No PR</th><th className={thCls}>No PO</th><th className={thCls}>Alasan</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-700">{r.return_no}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmy(r.created_date)}</td>
                      <td className="px-3 py-2.5 text-slate-700">{r.vendor_name}</td>
                      <td className="max-w-[200px] truncate px-3 py-2.5 text-slate-700" title={r.item_name}>{r.item_name}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{Number(r.qty)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{r.pr_code || "-"}{r.pr_date ? <span className="block text-[10px] text-slate-400">{dmy(r.pr_date)}</span> : null}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{r.po_no || "-"}{r.po_date ? <span className="block text-[10px] text-slate-400">{dmy(r.po_date)}</span> : null}</td>
                      <td className="max-w-[220px] truncate px-3 py-2.5 text-slate-500" title={r.reason}>{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </FinanceOnly>
  );
}
