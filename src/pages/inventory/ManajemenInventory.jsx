import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArchiveBox, HiOutlineBuildingStorefront, HiOutlineChevronDown, HiOutlineClipboardDocumentList, HiOutlineClock, HiOutlineCube, HiOutlineExclamationTriangle, HiOutlineMagnifyingGlass, HiOutlineXMark } from "react-icons/hi2";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import PageHeader, { FieldSelect, PrimaryButton, RefreshButton } from "../../components/ui/PageHeader";
import { cn, dmyTime } from "../purchasing/utils/format";
import { MOVE_CLS, fmtQty, todayStr } from "./utils";

const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wide text-slate-500";
const OWNER_ROLES = [["Frontliner", "Frontliner"], ["Washing Staff", "Tim Cuci"], ["Ironing Staff", "Tim Setrika"], ["Packing Staff", "Tim Packing"], ["Delivery Staff", "Tim Delivery"]];
const ownerLabel = (v) => String(v || "").split(",").map((p) => OWNER_ROLES.find(([r]) => r === p.trim())?.[1] || p.trim()).filter(Boolean).join(", ");
const varCls = (v) => (v > 0 ? "font-semibold text-amber-700" : v < 0 ? "font-semibold text-success-700" : "text-slate-600");

// Modal keterangan: muncul bila Aktual yang disimpan membuat Selisih (Seharusnya − Aktual) tidak nol. Tiap item wajib diberi keterangan.
// Keterangan disimpan di catatan pemakaian harian POS (tr_stock_opname.notes) dan di riwayat stok.
function SelisihModal({ rows, notes, setNotes, busy, error, onClose, onSave }) {
  const missing = rows.some((r) => !String(notes[r.item_id] || "").trim());
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div>
            <h3 className="text-base font-bold text-slate-800">Stok akhir tidak sesuai</h3>
            <p className="text-xs text-slate-500">{rows.length} item punya selisih antara pemakaian seharusnya dan Aktual. Isi keterangan tiap item.</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-auto p-5">
          {rows.map((r) => (
            <div key={r.item_id} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-800">{r.item_name} <span className="font-normal text-slate-400">{r.item_unit}</span></p>
                <p className="text-xs tabular-nums text-slate-500">Seharusnya {fmtQty(r.qty_expected)} · Aktual {fmtQty(r.next)} · <b className={varCls(r.diff)}>{r.diff > 0 ? "+" : ""}{fmtQty(r.diff)}</b></p>
              </div>
              <label className="mt-2 block">
                <span className="text-[11px] font-bold text-slate-500">Keterangan selisih *</span>
                <textarea rows={2} value={notes[r.item_id] || ""} onChange={(e) => setNotes((x) => ({ ...x, [r.item_id]: e.target.value }))} placeholder="Mis. barang rusak, salah hitung, belum dicatat pemakaian..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
              </label>
            </div>
          ))}
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
          <button type="button" onClick={onClose} disabled={busy} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <PrimaryButton onClick={onSave} disabled={busy || missing}>{busy ? "Menyimpan..." : "Simpan Aktual"}</PrimaryButton>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Riwayat pergerakan stok satu item (dibaca dari POS)
function LogModal({ outletId, row, onClose }) {
  const [logs, setLogs] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api(`/finance-ho/inventory/stock/${row.item_id}/logs?outlet_id=${outletId}`).then((r) => setLogs(r.data || [])).catch((e) => setErr(e.message));
  }, [outletId, row.item_id]);
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">Riwayat Stok</h3><p className="text-xs text-slate-500">{row.item_name} · {row.item_unit}</p></div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="overflow-auto">
          {err ? <p className="p-5 text-xs text-rose-600">{err}</p> : !logs ? <p className="p-10 text-center text-xs text-slate-400">Memuat...</p> : logs.length === 0 ? <p className="p-10 text-center text-xs text-slate-400">Belum ada riwayat.</p> : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={th}>Waktu</th><th className={th}>Tipe</th><th className={cn(th, "text-right")}>Qty</th><th className={cn(th, "text-right")}>Sebelum</th><th className={cn(th, "text-right")}>Sesudah</th><th className={th}>Petugas</th><th className={th}>Catatan</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{dmyTime(l.created_at)}</td>
                    <td className="px-3 py-2"><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", MOVE_CLS[l.movement_type] || "border-slate-200 bg-slate-50 text-slate-600")}>{l.movement_type}</span></td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtQty(l.qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-500">{fmtQty(l.qty_before)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtQty(l.qty_after)}</td>
                    <td className="px-3 py-2 text-slate-600">{l.employee_name || "-"}</td>
                    <td className="max-w-[200px] px-3 py-2 text-slate-500"><span className="line-clamp-2" title={l.notes}>{l.notes || "-"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// Input Pemakaian Harian (sama seperti SuperApp). MENULIS ke POS: tr_stock_opname, tr_inventory_stock, tr_inventory_log.
function DailyUsageModal({ outletId, outletName, onClose, onSaved }) {
  const { user } = useAuth();
  const petugas = user?.fullName || user?.name || user?.username || "-";
  const [date, setDate] = useState(todayStr());
  const [lines, setLines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setLoading(true);
    api(`/finance-ho/inventory/daily?outlet_id=${outletId}&date=${date}`)
      .then((r) => setLines((r.data || []).map((x) => ({ ...x, qty: x.filled ? String(x.qty_used) : "" }))))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [outletId, date]);

  const save = async (e) => {
    e.preventDefault();
    const out = lines.filter((l) => l.qty !== "" && Number(l.qty) >= 0).map((l) => ({ item_id: l.item_id, qty_used: Number(l.qty), notes: l.notes || null }));
    if (!out.length) { setError("Isi minimal 1 item dengan qty pemakaian"); return; }
    setBusy(true);
    setError("");
    try {
      const r = await api("/finance-ho/inventory/daily", { method: "POST", body: JSON.stringify({ outlet_id: Number(outletId), date, lines: out }) });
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
      <form onSubmit={save} className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">Input Pemakaian Harian</h3><p className="text-xs text-slate-500">{outletName}</p></div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-3">
          <label className="text-[10px] font-bold uppercase text-slate-400">Tanggal
            <input type="date" value={date} max={todayStr()} onChange={(e) => e.target.value && setDate(e.target.value)} className="mt-1 block h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-brand-500" />
          </label>
          <div className="min-w-[180px] flex-1 text-[10px] font-bold uppercase text-slate-400">Petugas
            <p className="mt-1 flex h-9 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold normal-case text-slate-700">{petugas}</p>
          </div>
        </div>
        {error && <p className="px-5 pt-3 text-xs text-rose-600">{error}</p>}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          <table className="min-w-full text-xs">
            <thead className="text-[10px] uppercase text-slate-400"><tr><th className="py-2 text-left font-semibold">Item</th><th className="w-28 py-2 text-right font-semibold">Qty pakai</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {lines.length === 0 ? (
                <tr><td colSpan={2} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada item di outlet ini."}</td></tr>
              ) : lines.map((l, i) => (
                <tr key={l.item_id}>
                  <td className="py-2 pr-3"><p className="font-semibold text-slate-800">{l.item_name}</p><p className="text-[10px] text-slate-400">{l.unit}</p></td>
                  <td className="py-2"><input type="number" min="0" step="0.01" placeholder="0" value={l.qty} onChange={(e) => setLines((p) => p.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right text-sm font-semibold text-slate-800 outline-none focus:border-brand-500" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 p-4">
          <button type="submit" disabled={busy || loading} className="w-full rounded-xl bg-gradient-to-r from-[#F8DE86] via-gold-400 to-[#C8991A] py-2.5 text-xs font-bold text-gold-ink hover:brightness-105 disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan Pemakaian Harian"}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}


// Manajemen Stock Opname: tampilan seperti Manajemen Inventory di SuperApp. Kolom Aktual (pemakaian) bisa diubah langsung.
// Perubahan Aktual disimpan sebagai selisihnya pada pemakaian harian HARI INI (menulis ke POS, izin 2026-12-08).
function StockOpname({ outlets, outletId, setOutletId, tick }) {
  const [data, setData] = useState({ data: [], summary: { totalItems: 0, lowStockCount: 0, totalQty: 0 } });
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [logRow, setLogRow] = useState(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState("");
  const [edits, setEdits] = useState({}); // item_id -> teks Aktual yang diubah
  const [saving, setSaving] = useState(false);
  const [selisihOpen, setSelisihOpen] = useState(false);
  const [notes, setNotes] = useState({});
  const [modalError, setModalError] = useState("");

  useEffect(() => { const t = setTimeout(() => setSearch(searchInput.trim()), 400); return () => clearTimeout(t); }, [searchInput]);
  useEffect(() => {
    if (!outletId) return;
    setLoading(true);
    setError("");
    const qs = new URLSearchParams({ outlet_id: outletId });
    if (search) qs.set("search", search);
    if (owner) qs.set("owner", owner);
    if (lowOnly) qs.set("low_only", "1");
    api(`/finance-ho/inventory/stock?${qs}`).then((r) => { setData(r); setEdits({}); }).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [outletId, search, owner, lowOnly, tick, reload]);

  const rows = data.data || [];
  const nAct = (r) => (edits[r.item_id] !== undefined && String(edits[r.item_id]).trim() !== "" && Number(edits[r.item_id]) >= 0 ? Number(edits[r.item_id]) : r.qty_actual);
  const liveVar = (r) => Math.round((r.qty_expected - nAct(r)) * 1000) / 1000;
  const liveRemain = (r) => Math.round((r.qty_remaining - (nAct(r) - r.qty_actual)) * 1000) / 1000;
  const dirty = rows.filter((r) => edits[r.item_id] !== undefined && String(edits[r.item_id]).trim() !== "" && Number(edits[r.item_id]) !== r.qty_actual);
  const invalid = dirty.some((r) => !(Number(edits[r.item_id]) >= 0));

  // Aktual baru = total pemakaian sejak stok awal. Selisihnya ditambahkan ke pemakaian hari ini.
  const withDiff = dirty.map((r) => { const next = Number(edits[r.item_id]); return { ...r, next, diff: Math.round((r.qty_expected - next) * 1000) / 1000 }; }).filter((r) => r.diff !== 0);
  const onSimpan = () => { setModalError(""); if (withDiff.length) setSelisihOpen(true); else save(); };

  const save = async () => {
    setSaving(true);
    setError("");
    setModalError("");
    try {
      const today = todayStr();
      const cur = await api(`/finance-ho/inventory/daily?outlet_id=${outletId}&date=${today}`);
      const byItem = Object.fromEntries((cur.data || []).map((x) => [x.item_id, x]));
      const lines = [];
      for (const r of dirty) {
        const todayUsed = byItem[r.item_id]?.qty_used || 0;
        const next = Math.round((todayUsed + (Number(edits[r.item_id]) - r.qty_actual)) * 1000) / 1000;
        if (next < 0) throw new Error(`Aktual ${r.item_name} tidak bisa diturunkan sampai ${fmtQty(Number(edits[r.item_id]))}: pemakaian hari ini hanya ${fmtQty(todayUsed)} (sisanya sudah dicatat pada hari sebelumnya).`);
        const why = withDiff.some((w) => w.item_id === r.item_id) ? String(notes[r.item_id] || "").trim() : "";
        lines.push({ item_id: r.item_id, qty_used: next, notes: why || byItem[r.item_id]?.notes || null });
      }
      const res = await api("/finance-ho/inventory/daily", { method: "POST", body: JSON.stringify({ outlet_id: Number(outletId), date: today, lines }) });
      setNotice(res.message);
      setSelisihOpen(false);
      setNotes({});
      setReload((x) => x + 1);
    } catch (e) {
      setError(e.message);
      setModalError(e.message);
    } finally {
      setSaving(false);
    }
  };
  const sm = data.summary;
  const outlet = outlets.find((o) => String(o.id) === String(outletId));
  const sel = "rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 outline-none focus:border-brand-500";

  return (
    <>
      {logRow && <LogModal outletId={outletId} row={logRow} onClose={() => setLogRow(null)} />}
      {selisihOpen && <SelisihModal rows={withDiff} notes={notes} setNotes={setNotes} busy={saving} error={modalError} onClose={() => setSelisihOpen(false)} onSave={save} />}
      {usageOpen && <DailyUsageModal outletId={outletId} outletName={outlet?.name || ""} onClose={() => setUsageOpen(false)} onSaved={(m) => { setUsageOpen(false); setNotice(m); setReload((x) => x + 1); }} />}
      {notice && (
        <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
          <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
      )}
      {error && !selisihOpen && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Outlet</p><p className="mt-1 truncate text-sm font-bold text-slate-800">{outlet?.name || "—"}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Item</p><p className="mt-1 text-xl font-bold text-slate-800">{sm.totalItems}</p></div>
        <div className="rounded-2xl border border-rose-100 bg-rose-50/60 p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-rose-600/80">Di bawah Min</p><p className="mt-1 text-xl font-bold text-rose-800">{sm.lowStockCount}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Qty</p><p className="mt-1 text-xl font-bold text-slate-800">{fmtQty(sm.totalQty)}</p></div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4">
          <div className="relative min-w-[180px]">
            <HiOutlineBuildingStorefront className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <select value={outletId} onChange={(e) => setOutletId(e.target.value)} className="w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-9 text-sm font-semibold text-slate-700 outline-none focus:border-brand-500">
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.full_name || o.name} ({o.outlet_code})</option>)}
            </select>
            <HiOutlineChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
          <div className="relative min-w-[160px] flex-1">
            <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Cari item..." className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-500" />
          </div>
          <select value={owner} onChange={(e) => setOwner(e.target.value)} className={sel}>
            <option value="">Semua tim</option>
            {OWNER_ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {owner && <button type="button" onClick={() => setOwner("")} className="rounded-xl border border-brand-300 bg-brand-50 px-3 py-2.5 text-xs font-bold text-brand-700">Tampilkan Semua Item</button>}
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="rounded border-slate-300 accent-brand-600" /> Stok rendah saja
          </label>
          <button type="button" onClick={onSimpan} disabled={saving || !dirty.length || invalid} className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#F8DE86] via-gold-400 to-[#C8991A] px-3.5 py-2.5 text-xs font-bold text-gold-ink shadow-sm hover:brightness-105 disabled:opacity-50">
            {saving ? "Menyimpan..." : `Simpan Aktual${dirty.length ? ` (${dirty.length})` : ""}`}
          </button>
          <button type="button" onClick={() => setUsageOpen(true)} disabled={!outletId || !rows.length} className="inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-white px-3.5 py-2.5 text-xs font-bold text-brand-700 hover:bg-brand-50 disabled:opacity-50">
            <HiOutlineClipboardDocumentList className="h-4 w-4" /> Pemakaian Harian
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Item</th>
                <th className="px-4 py-3 text-left font-semibold">Satuan</th>
                <th className="px-4 py-3 text-center font-semibold" title="Stok awal periode">Stok Awal</th>
                <th className="px-4 py-3 text-center font-semibold">Min</th>
                <th className="px-4 py-3 text-center font-semibold" title="Dari transaksi selesai × BOM">Seharusnya</th>
                <th className="px-4 py-3 text-center font-semibold" title="Input harian tim produksi">Aktual</th>
                <th className="px-4 py-3 text-center font-semibold">Sisa</th>
                <th className="px-4 py-3 text-center font-semibold">Selisih</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-center font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className={cn("divide-y divide-slate-100", loading && "opacity-70")}>
              {rows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-16 text-center text-slate-400">
                  <HiOutlineArchiveBox className="mx-auto mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm font-semibold">{loading ? "Memuat..." : "Belum ada item di outlet ini"}</p>
                </td></tr>
              ) : rows.map((r) => (
                <tr key={r.id} className="hover:bg-brand-50/60">
                  <td className="px-4 py-3"><p className="font-semibold text-slate-800">{r.item_name}</p>{r.owner_role ? <p className="text-[10px] font-medium text-slate-400">{ownerLabel(r.owner_role)}</p> : null}</td>
                  <td className="px-4 py-3 text-slate-600">{r.item_unit}</td>
                  <td className="px-4 py-3 text-center font-semibold text-slate-800">{fmtQty(r.qty_opening)}{r.period_start ? <p className="text-[10px] font-normal text-slate-400">sejak {r.period_start}</p> : null}</td>
                  <td className="px-4 py-3 text-center text-slate-600">{fmtQty(r.min_stock)}</td>
                  <td className="px-4 py-3 text-center text-slate-600">{fmtQty(r.qty_expected)}</td>
                  <td className="px-4 py-3 text-center">
                    <input type="number" min="0" step="any" inputMode="decimal" value={edits[r.item_id] !== undefined ? edits[r.item_id] : r.qty_actual} onChange={(e) => setEdits((x) => ({ ...x, [r.item_id]: e.target.value }))}
                      className={cn("h-8 w-24 rounded-lg border bg-white px-2 text-center text-xs font-semibold tabular-nums outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10", edits[r.item_id] !== undefined && Number(edits[r.item_id]) !== r.qty_actual ? "border-amber-300 bg-amber-50/60" : "border-slate-200")} />
                  </td>
                  <td className="px-4 py-3 text-center font-bold text-slate-800">{fmtQty(liveRemain(r))}</td>
                  <td className={cn("px-4 py-3 text-center", varCls(liveVar(r)))}>{liveVar(r) > 0 ? "+" : ""}{fmtQty(liveVar(r))}</td>
                  <td className="px-4 py-3">
                    {r.is_low
                      ? <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700"><HiOutlineExclamationTriangle className="h-3 w-3" />Low</span>
                      : <span className="inline-flex rounded-full border border-success-200 bg-success-50 px-2 py-0.5 text-[10px] font-bold text-success-700">OK</span>}
                  </td>
                  <td className="px-4 py-3"><div className="flex justify-center"><button type="button" title="Riwayat stok" onClick={() => setLogRow(r)} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"><HiOutlineClock className="h-4 w-4" /></button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}


export default function ManajemenInventory() {
  const [params] = useSearchParams();
  const [mode, setMode] = useState("opname");
  const [outlets, setOutlets] = useState([]);
  const [outletId, setOutletId] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    document.title = "Manajemen Inventory | Alora Finance";
    api("/finance-ho/inventory/outlets").then((r) => {
      setOutlets(r.data || []);
      const want = params.get("outlet");
      const pick = (r.data || []).find((o) => String(o.id) === want) || r.data?.[0];
      if (pick) setOutletId(String(pick.id));
    }).catch(() => {});
  }, []);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Manajemen Inventory"
        subtitle={mode === "opname" ? "Stok awal · pemakaian harian · selisih vs BOM layanan selesai" : "Stok per outlet."}
      >
        <FieldSelect label="Tampilan" value={mode} onChange={setMode}>
          <option value="stock">Inventory Stock</option>
          <option value="opname">Manajemen Stock Opname</option>
        </FieldSelect>
        {mode === "opname" && <RefreshButton onClick={() => setTick((t) => t + 1)} />}
      </PageHeader>

      {mode === "stock" ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white py-20 text-center shadow-sm">
          <HiOutlineCube className="h-10 w-10 text-slate-300" />
          <p className="text-sm font-semibold text-slate-600">Inventory Stock belum tersedia</p>
          <p className="text-xs text-slate-400">Akan dibuat pada tahap berikutnya.</p>
        </div>
      ) : (
        <StockOpname outlets={outlets} outletId={outletId} setOutletId={setOutletId} tick={tick} />
      )}
    </div>
  );
}
