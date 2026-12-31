import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineCheck, HiOutlineInboxArrowDown, HiOutlinePlus, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import PageHeader, { PrimaryButton, RefreshButton, SearchBox, SegmentedTabs } from "../../components/ui/PageHeader";
import { cn, dmy, dmyTime, thCls } from "../purchasing/utils/format";
import { MOVE_CLS, fmtQty, inputCls, lbl, todayStr } from "./utils";

const STATUS = {
  PENDING: { label: "Menunggu", cls: "border-amber-200 bg-amber-50 text-amber-700" },
  APPROVED: { label: "Disetujui", cls: "border-success-200 bg-success-50 text-success-700" },
  REJECTED: { label: "Ditolak", cls: "border-rose-200 bg-rose-50 text-rose-700" },
};
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

function Shell({ title, subtitle, onClose, busy, wide, children, footer }) {
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className={cn("relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-3xl bg-white shadow-2xl", wide ? "max-w-3xl" : "max-w-lg")}>
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">{title}</h3>{subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}</div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-auto p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 p-4">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

// Dropdown centang banyak outlet. Tidak ada pilihan kosong: minimal satu outlet harus dicentang.
function OutletMulti({ outlets, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  // Daftar dirender lewat portal (fixed) supaya tidak terpotong area scroll modal.
  const show = () => {
    const r = btn.current.getBoundingClientRect();
    const h = Math.min(260, 44 + outlets.length * 40);
    const below = window.innerHeight - r.bottom - 8;
    setPos(below >= h || below >= r.top ? { left: r.left, width: r.width, top: r.bottom + 4, maxH: Math.max(120, Math.min(h, below - 4)) } : { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4, maxH: Math.max(120, Math.min(h, r.top - 12)) });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [open]);
  const all = value.length === outlets.length && outlets.length > 0;
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const label = value.length === 0 ? "Pilih outlet..." : all ? "Semua outlet" : value.length === 1 ? (outlets.find((o) => o.id === value[0])?.full_name || outlets.find((o) => o.id === value[0])?.name) : `${value.length} outlet dipilih`;
  return (
    <div className="relative">
      <button ref={btn} type="button" onClick={() => (open ? setOpen(false) : show())} className={cn(inputCls, "mt-1 flex items-center justify-between text-left", value.length === 0 && "text-slate-400")}>
        <span className="truncate">{label}</span><span className="ml-2 text-[10px] text-slate-400">▾</span>
      </button>
      {open && pos && createPortal(
        <>
          <div className="fixed inset-0 z-[9995]" onClick={() => setOpen(false)} />
          <div className="fixed z-[9996] overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg" style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}>
            <label className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <input type="checkbox" checked={all} onChange={() => onChange(all ? [] : outlets.map((o) => o.id))} />Pilih semua
            </label>
            {outlets.map((o) => (
              <label key={o.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                <input type="checkbox" checked={value.includes(o.id)} onChange={() => toggle(o.id)} />{o.full_name || o.name}
              </label>
            ))}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}

// Form permintaan baru. Item dipilih dari katalog POS (baca saja) atau diketik sendiri.
function RequestForm({ outlets, onClose, onDone }) {
  const [f, setF] = useState({ item_id: null, item_name: "", unit: "", qty: "", target_date: "", requester_name: "", note: "" });
  const [outletIds, setOutletIds] = useState([]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return undefined; }
    const t = setTimeout(() => api(`/finance-ho/inventory/items?search=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.data || [])).catch(() => setHits([])), 300);
    return () => clearTimeout(t);
  }, [q]);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      onDone(await api("/finance-ho/inventory/requests", { method: "POST", body: JSON.stringify({ ...f, qty: Number(f.qty), outlet_ids: outletIds }) }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Store Request Baru" subtitle="Cari item dari katalog POS, atau ketik nama item sendiri." onClose={onClose} busy={busy}
      footer={<>
        <button type="button" onClick={onClose} disabled={busy} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
        <PrimaryButton onClick={submit} disabled={busy || !f.item_name.trim() || !(Number(f.qty) > 0) || !f.target_date || outletIds.length === 0}>{busy ? "Menyimpan..." : "Simpan"}</PrimaryButton>
      </>}>
      <div className="relative">
        <span className={lbl}>Cari item katalog</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ketik minimal 2 huruf..." className={cn(inputCls, "mt-1")} />
        {hits.length > 0 && (
          <div className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
            {hits.map((h) => (
              <button key={h.id} type="button" onClick={() => { setF((x) => ({ ...x, item_id: h.id, item_name: h.name, unit: h.unit || "" })); setQ(""); setHits([]); }} className="block w-full px-3 py-2 text-left text-xs hover:bg-brand-50">
                <b className="text-slate-700">{h.name}</b> <span className="text-slate-400">{h.code} · {h.unit}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className="col-span-2 block"><span className={lbl}>Nama item *</span><input value={f.item_name} onChange={(e) => setF((x) => ({ ...x, item_id: null, item_name: e.target.value }))} className={cn(inputCls, "mt-1")} /></label>
        <label className="block"><span className={lbl}>Satuan</span><input value={f.unit} onChange={(e) => set("unit", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={lbl}>Jumlah *</span><input type="number" min="0" step="any" value={f.qty} onChange={(e) => set("qty", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
        <label className="block"><span className={lbl}>Target Tiba *</span><input type="date" min={todayStr()} value={f.target_date} onChange={(e) => set("target_date", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="block"><span className={lbl}>Outlet peminta *</span>
          <OutletMulti outlets={outlets} value={outletIds} onChange={setOutletIds} />
          {outletIds.length > 1 && <span className="mt-1 block text-[11px] text-slate-400">Jumlah berlaku untuk tiap outlet.</span>}</div>
        <label className="block"><span className={lbl}>Pemohon</span><input value={f.requester_name} onChange={(e) => set("requester_name", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      </div>
      <label className="block"><span className={lbl}>Catatan</span><textarea rows={2} value={f.note} onChange={(e) => set("note", e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p>}
    </Shell>
  );
}

// ACC / Tolak. Tolak wajib alasan.
function DecideModal({ row, action, onClose, onDone }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const approve = action === "approve";
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      onDone(await api(`/finance-ho/inventory/requests/${row.id}/decide`, { method: "POST", body: JSON.stringify({ action, note }) }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title={approve ? "Setujui request ini?" : "Tolak request ini?"} subtitle={`${row.request_no} · ${row.item_name} · ${fmtQty(row.qty)} ${row.unit || ""} · tiba ${dmy(row.target_date)}`} onClose={onClose} busy={busy}
      footer={<>
        <button type="button" onClick={onClose} disabled={busy} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
        <button type="button" onClick={go} disabled={busy || (!approve && !note.trim())} className={cn("h-9 rounded-lg px-4 text-xs font-bold text-white disabled:opacity-60", approve ? "bg-success-600 hover:bg-success-700" : "bg-rose-600 hover:bg-rose-700")}>{busy ? "Memproses..." : approve ? "Setujui" : "Tolak"}</button>
      </>}>
      <label className="block"><span className={lbl}>{approve ? "Catatan (opsional)" : "Alasan penolakan *"}</span><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p>}
    </Shell>
  );
}

// Detail + riwayat penggunaan item (dari log POS, baca saja)
function DetailModal({ id, onClose, onDecide }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { api(`/finance-ho/inventory/requests/${id}/usage`).then(setD).catch((e) => setError(e.message)); }, [id]);
  const r = d?.request;
  return (
    <Shell wide title={r ? `${r.request_no} · ${r.item_name}` : "Detail Request"} subtitle="Riwayat penggunaan item dari POS" onClose={onClose}
      footer={r?.status === "PENDING" ? <>
        <button type="button" onClick={() => onDecide(r, "reject")} className="h-9 rounded-lg border border-rose-200 px-4 text-xs font-bold text-rose-600 hover:bg-rose-50">Tolak</button>
        <button type="button" onClick={() => onDecide(r, "approve")} className="h-9 rounded-lg bg-success-600 px-4 text-xs font-bold text-white hover:bg-success-700">Setujui</button>
      </> : null}>
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">{error}</p>}
      {!d && !error && <p className="py-8 text-center text-xs text-slate-400">Memuat...</p>}
      {r && (
        <>
          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div><p className={lbl}>Jumlah</p><p className="font-bold text-slate-800">{fmtQty(r.qty)} {r.unit}</p></div>
            <div><p className={lbl}>Target Tiba</p><p className="font-bold text-slate-800">{dmy(r.target_date)}</p></div>
            <div><p className={lbl}>Pemohon</p><p className="font-bold text-slate-800">{r.requester_name || "-"}</p></div>
            <div><p className={lbl}>Status</p><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", STATUS[r.status].cls)}>{STATUS[r.status].label}</span></div>
          </div>
          {r.note && <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">Catatan: {r.note}</p>}
          {r.decide_note && <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">Keputusan: {r.decide_note}</p>}
          {!d.linked ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">Item ini tidak ada di katalog POS, jadi riwayat penggunaannya tidak tersedia.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 p-3"><p className={lbl}>Terpakai 30 hari</p><p className="text-lg font-extrabold tabular-nums text-slate-800">{fmtQty(d.summary.used_30d)}</p></div>
                <div className="rounded-xl border border-slate-200 p-3"><p className={lbl}>Terpakai 90 hari</p><p className="text-lg font-extrabold tabular-nums text-slate-800">{fmtQty(d.summary.used_90d)}</p></div>
                <div className="rounded-xl border border-slate-200 p-3"><p className={lbl}>Stok saat ini</p>
                  {d.stock.length === 0 ? <p className="text-xs text-slate-400">-</p> : d.stock.map((s) => <p key={s.outlet_id} className="text-xs text-slate-700">{s.outlet_name}: <b className={cn("tabular-nums", s.min_stock > 0 && s.qty_current <= s.min_stock && "text-rose-600")}>{fmtQty(s.qty_current)}</b></p>)}
                </div>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <p className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-600">Riwayat pergerakan (60 terakhir)</p>
                {d.logs.length === 0 ? <p className="py-8 text-center text-xs text-slate-400">Belum ada riwayat.</p> : (
                  <div className="max-h-72 overflow-auto"><table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-white"><tr><th className={thCls}>Waktu</th><th className={thCls}>Outlet</th><th className={thCls}>Jenis</th><th className={cn(thCls, "text-right")}>Qty</th><th className={cn(thCls, "text-right")}>Sisa</th><th className={thCls}>Petugas</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {d.logs.map((l) => (
                        <tr key={l.id}>
                          <td className="whitespace-nowrap px-3 py-2 text-slate-500">{dmyTime(l.created_at)}</td>
                          <td className="px-3 py-2 text-slate-600">{l.outlet_name || "-"}</td>
                          <td className="px-3 py-2"><span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", MOVE_CLS[l.movement_type] || "border-slate-200 bg-slate-50 text-slate-600")}>{l.movement_type}</span></td>
                          <td className="px-3 py-2 text-right tabular-nums">{fmtQty(l.qty)}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtQty(l.qty_after)}</td>
                          <td className="px-3 py-2 text-slate-500">{l.employee_name || "-"}</td>
                        </tr>
                      ))}
                    </tbody></table></div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </Shell>
  );
}

export default function StoreRequest() {
  const [status, setStatus] = useState("PENDING");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [outlets, setOutlets] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [decide, setDecide] = useState(null);

  useEffect(() => {
    document.title = "Alora Finance | Store Request";
    api("/finance-ho/inventory/outlets").then((r) => setOutlets(r.data || [])).catch(() => {});
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (status !== "ALL") qs.set("status", status);
      if (search) qs.set("search", search);
      setData(await api(`/finance-ho/inventory/requests?${qs}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [status, search]);
  useEffect(() => { load(); }, [load]);

  const rows = data?.data || [];
  const c = data?.counts;
  const today = todayStr();

  return (
    <div className="space-y-4 p-4 sm:p-6">
      {creating && <RequestForm outlets={outlets} onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); setNotice(`${r.message} (${(r.created || [r]).map((c) => c.request_no).join(", ")})`); load(); }} />}
      {detailId && !decide && <DetailModal id={detailId} onClose={() => setDetailId(null)} onDecide={(row, action) => setDecide({ row, action })} />}
      {decide && <DecideModal row={decide.row} action={decide.action} onClose={() => setDecide(null)} onDone={(r) => { setDecide(null); setDetailId(null); setNotice(r.message); load(); }} />}

      <PageHeader title="Store Request" subtitle="Permintaan barang. Klik baris untuk melihat riwayat penggunaan item."
        search={<SearchBox value={searchInput} onChange={setSearchInput} placeholder="Cari item, no request, atau pemohon..." />}>
        <PrimaryButton icon={HiOutlinePlus} onClick={() => setCreating(true)}>Buat Request</PrimaryButton>
        <RefreshButton onClick={load} spinning={loading} />
      </PageHeader>

      <SegmentedTabs label="Status" value={status} onChange={setStatus} tabs={[
        { id: "PENDING", label: `Menunggu (${c?.pending ?? 0})` },
        { id: "APPROVED", label: `Disetujui (${c?.approved ?? 0})` },
        { id: "REJECTED", label: `Ditolak (${c?.rejected ?? 0})` },
        { id: "ALL", label: `Semua (${c?.total ?? 0})` },
      ]} />

      {notice && (
        <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
          <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
      )}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center"><HiOutlineInboxArrowDown className="h-10 w-10 text-slate-300" /><p className="text-sm text-slate-400">{loading ? "Memuat..." : "Belum ada store request."}</p></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50"><tr>
                <th className={thCls}>No.</th><th className={thCls}>Item</th><th className={cn(thCls, "text-right")}>Jumlah</th><th className={thCls}>Target Tiba</th>
                <th className={thCls}>Outlet</th><th className={thCls}>Pemohon</th><th className={thCls}>Status</th><th className={cn(thCls, "text-center")}>Aksi</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const left = dayDiff(String(r.target_date).slice(0, 10), today);
                  const late = r.status !== "REJECTED" && left < 0;
                  return (
                    <tr key={r.id} onClick={() => setDetailId(r.id)} className="cursor-pointer hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-700">{r.request_no}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800">{r.item_name}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{fmtQty(r.qty)} {r.unit}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className={cn("tabular-nums", late ? "font-bold text-rose-600" : "text-slate-600")}>{dmy(r.target_date)}</span>
                        {r.status === "PENDING" && <span className={cn("block text-[10px]", late ? "text-rose-500" : "text-slate-400")}>{left < 0 ? `lewat ${-left} hari` : left === 0 ? "hari ini" : `${left} hari lagi`}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.outlet_name || "-"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{r.requester_name || "-"}</td>
                      <td className="px-3 py-2.5">
                        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", STATUS[r.status].cls)}>{STATUS[r.status].label}</span>
                        {r.decided_by_name && <span className="block text-[10px] text-slate-400">{r.decided_by_name}</span>}
                      </td>
                      <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                        {r.status === "PENDING" ? (
                          <div className="flex justify-center gap-1">
                            <button type="button" title="Setujui" onClick={() => setDecide({ row: r, action: "approve" })} className="rounded-lg p-1.5 text-success-600 hover:bg-success-50"><HiOutlineCheck className="h-4 w-4" /></button>
                            <button type="button" title="Tolak" onClick={() => setDecide({ row: r, action: "reject" })} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"><HiOutlineXMark className="h-4 w-4" /></button>
                          </div>
                        ) : <span className="block text-center text-slate-300">-</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
