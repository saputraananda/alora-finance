import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArchiveBox, HiOutlineBuildingStorefront, HiOutlineChevronDown, HiOutlineMagnifyingGlass, HiOutlinePencilSquare, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import PageHeader, { RefreshButton } from "../../components/ui/PageHeader";
import { cn } from "../purchasing/utils/format";
import { fmtQty, todayStr } from "./utils";
import { CENTRAL, LogModal } from "./InventoryModals";

const diffCls = (d) => (d > 0 ? "text-success-700" : d < 0 ? "text-rose-600" : "text-slate-500");
const sign = (d) => (d > 0 ? `+${fmtQty(d)}` : fmtQty(d));

// Modal Aktual (per item): diisi dan disimpan satu per satu, supaya angka tidak tergeser atau lupa disimpan.
// Selisih ≠ 0 → keterangan wajib. Bila hari ini sudah pernah disimpan, hasil sebelumnya ditampilkan dan boleh diperbarui.
function AktualModal({ row, gudang, onClose, onSaved }) {
  const sv = row.saved;
  const [actual, setActual] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = actual !== "" && Number(actual) >= 0;
  const diff = valid ? Math.round((Number(actual) - row.qty_system) * 1000) / 1000 : null;

  const save = async (e) => {
    e.preventDefault();
    setError("");
    if (!valid) return setError("Isi Aktual (angka 0 atau lebih)");
    if (diff !== 0 && !note.trim()) return setError("Aktual berbeda dari stok akhir. Isi keterangan selisihnya.");
    setBusy(true);
    try {
      const r = await api("/finance-ho/inventory/opname", { method: "POST", body: JSON.stringify({ outlet_id: gudang, lines: [{ item_id: row.item_id, qty_actual: Number(actual), note: note.trim() }] }) });
      onSaved(r.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <form onSubmit={save} className="relative flex w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">Isi Aktual</h3><p className="text-xs text-slate-500">{row.item_name} · {row.unit || "-"}</p></div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3 p-5">
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
          {sv && (
            <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-3 text-xs text-slate-600">
              <p className="font-bold text-brand-700">Sudah disimpan hari ini</p>
              <p className="mt-0.5">Stok akhir saat itu {fmtQty(sv.qty_system)} · Aktual <b>{fmtQty(sv.qty_actual)}</b> · <span className={cn("font-bold", diffCls(sv.qty_diff))}>selisih {sign(sv.qty_diff)}</span></p>
              {sv.note && <p className="mt-0.5 text-slate-500">{sv.note}</p>}
              <p className="mt-1 text-[11px] text-slate-400">Isi di bawah hanya bila ingin memperbarui.</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div><p className="mb-1 text-[11px] font-bold text-slate-500">Stok akhir sistem</p><p className="flex h-10 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-bold text-slate-700">{fmtQty(row.qty_system)}</p></div>
            <label><span className="mb-1 block text-[11px] font-bold text-slate-500">Aktual (hitung fisik)</span>
              <input autoFocus type="number" min="0" step="any" inputMode="decimal" value={actual} onChange={(e) => setActual(e.target.value)} placeholder="0"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold tabular-nums outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
            </label>
          </div>
          <p className="text-xs text-slate-500">Selisih: <b className={diff == null ? "text-slate-300" : diffCls(diff)}>{diff == null ? "-" : sign(diff)}</b></p>
          {diff != null && diff !== 0 && (
            <label className="block"><span className="mb-1 block text-[11px] font-bold text-slate-500">Keterangan selisih (wajib)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="mis. 2 pcs rusak"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
            </label>
          )}
          <p className="text-[11px] text-slate-400">Setelah disimpan, stok akhir {gudang === CENTRAL ? "Gudang Sentral" : "di POS / SuperApp"} disamakan dengan Aktual.</p>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="submit" disabled={busy || !valid} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}

// Stock Opname (tahap6): pilih gudang (cabang / Gudang Sentral), klik Aktual → modal isi Aktual → Simpan (per item). Setelah disimpan, stok sistem disamakan dengan Aktual (cabang: stok POS; Gudang Sentral: stok alfi).
// Klik baris yang punya selisih → riwayat pemakaian item itu.
export default function StockOpname() {
  const [outlets, setOutlets] = useState([]);
  const [gudang, setGudang] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState({ data: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [aktualRow, setAktualRow] = useState(null);
  const [logRow, setLogRow] = useState(null);

  useEffect(() => {
    document.title = "Alora Finance | Stock Opname";
    api("/finance-ho/inventory/outlets").then((r) => { setOutlets(r.data || []); if (r.data?.[0]) setGudang(String(r.data[0].id)); }).catch(() => {});
  }, []);
  useEffect(() => { const t = setTimeout(() => setSearch(searchInput.trim()), 400); return () => clearTimeout(t); }, [searchInput]);
  useEffect(() => {
    if (!gudang) return;
    setLoading(true);
    setError("");
    const qs = new URLSearchParams({ outlet_id: gudang, date: todayStr() });
    if (search) qs.set("search", search);
    api(`/finance-ho/inventory/opname?${qs}`).then(setData).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [gudang, search, reload]);

  const rows = data.data || [];
  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title="Stock Opname" subtitle={`Hitung fisik hari ini (${todayStr()}) · stok disamakan dengan Aktual setelah disimpan`}>
        <RefreshButton onClick={() => setReload((x) => x + 1)} spinning={loading} />
      </PageHeader>

      {aktualRow && <AktualModal row={aktualRow} gudang={gudang} onClose={() => setAktualRow(null)} onSaved={(m) => { setAktualRow(null); setNotice(m); setReload((x) => x + 1); }} />}
      {logRow && <LogModal outletId={gudang} row={{ ...logRow, central_id: logRow.item_id }} onClose={() => setLogRow(null)} />}
      {notice && (
        <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
          <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
      )}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4">
          <div className="relative min-w-[200px]">
            <HiOutlineBuildingStorefront className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <select value={gudang} onChange={(e) => setGudang(e.target.value)} aria-label="Pilih gudang" className="w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-9 text-sm font-semibold text-slate-700 outline-none focus:border-brand-500">
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.full_name || o.name} ({o.outlet_code})</option>)}
              <option value={CENTRAL}>Gudang Sentral</option>
            </select>
            <HiOutlineChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
          <div className="relative min-w-[160px] flex-1">
            <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Cari item..." className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-500" />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Item</th>
                <th className="px-4 py-3 text-left font-semibold">Satuan</th>
                <th className="px-4 py-3 text-center font-semibold">Stok Akhir</th>
                <th className="px-4 py-3 text-center font-semibold">Aktual</th>
                <th className="px-4 py-3 text-center font-semibold">Selisih</th>
              </tr>
            </thead>
            <tbody className={cn("divide-y divide-slate-100", loading && "opacity-70")}>
              {rows.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-16 text-center text-slate-400">
                  <HiOutlineArchiveBox className="mx-auto mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm font-semibold">{loading ? "Memuat..." : "Belum ada item di gudang ini"}</p>
                </td></tr>
              ) : rows.map((r) => {
                const sv = r.saved;
                return (
                  <tr key={r.item_id} onClick={() => { if (sv && sv.qty_diff !== 0) setLogRow(r); }} className={cn("hover:bg-brand-50/60", sv?.qty_diff ? "cursor-pointer" : "")} title={sv?.qty_diff ? "Klik untuk melihat riwayat pemakaian" : undefined}>
                    <td className="px-4 py-3 font-semibold text-slate-800">{r.item_name}</td>
                    <td className="px-4 py-3 text-slate-600">{r.unit || "-"}</td>
                    <td className="px-4 py-3 text-center font-semibold text-slate-800">{fmtQty(r.qty_system)}</td>
                    <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                      {sv ? (
                        <button type="button" onClick={() => setAktualRow(r)} className="inline-flex flex-col items-center rounded-lg border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700 hover:bg-brand-100" title="Lihat / perbarui Aktual">
                          {fmtQty(sv.qty_actual)}
                          <span className="text-[9px] font-semibold text-brand-500">tersimpan</span>
                        </button>
                      ) : (
                        <button type="button" onClick={() => setAktualRow(r)} title="Isi Aktual" aria-label="Isi Aktual" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-500 hover:border-brand-400 hover:text-brand-700"><HiOutlinePencilSquare className="h-4 w-4" /></button>
                      )}
                    </td>
                    <td className={cn("px-4 py-3 text-center font-semibold", sv ? diffCls(sv.qty_diff) : "text-slate-300")}>{sv ? sign(sv.qty_diff) : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-[11px] text-slate-500">
          Klik "Isi Aktual" untuk mengisi hasil hitung fisik per item. Selisih = Aktual − Stok akhir. Setelah disimpan, stok akhir {gudang === CENTRAL ? "Gudang Sentral" : "di POS / SuperApp"} disamakan dengan Aktual. Klik baris yang punya selisih untuk melihat riwayat pemakaiannya.
        </p>
      </section>
    </div>
  );
}
