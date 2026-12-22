import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArchiveBox, HiOutlineBuildingStorefront, HiOutlineChevronDown, HiOutlineClipboardDocumentList, HiOutlineClock, HiOutlineExclamationTriangle, HiOutlineMagnifyingGlass, HiOutlinePlus, HiOutlineTrash, HiOutlineTruck, HiOutlineXMark } from "react-icons/hi2";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import PageHeader, { RefreshButton } from "../../components/ui/PageHeader";
import { cn, dmyTime, rp } from "../purchasing/utils/format";
import { fmtQty } from "./utils";
import { CENTRAL, DailyUsageModal, LogModal } from "./InventoryModals";

const OWNER_ROLES = [["Frontliner", "Frontliner"], ["Washing Staff", "Tim Cuci"], ["Ironing Staff", "Tim Setrika"], ["Packing Staff", "Tim Packing"], ["Delivery Staff", "Tim Delivery"]];
const ownerLabel = (v) => String(v || "").split(",").map((p) => OWNER_ROLES.find(([r]) => r === p.trim())?.[1] || p.trim()).filter(Boolean).join(", ");
const inCls = "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const lblCls = "mb-1 block text-[11px] font-bold text-slate-500";

function Modal({ title, subtitle, onClose, busy, children, footer, wide }) {
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className={cn("relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl bg-white shadow-2xl", wide ? "max-w-3xl" : "max-w-xl")}>
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">{title}</h3>{subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}</div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">{footer}</div>
      </div>
    </div>,
    document.body
  );
}

// Kirim ke Cabang (Gudang Sentral): item + qty (bisa tambah baris), gudang tujuan, kirim via.
// Stok Gudang Sentral langsung berkurang; stok cabang di POS baru bertambah saat ditandai Diterima.
function KirimModal({ outlets, items, onClose, onSaved }) {
  const sendable = items.filter((i) => i.item_id && i.qty_end > 0);
  const [lines, setLines] = useState([{ central_id: "", qty: "" }]);
  const [to, setTo] = useState("");
  const [via, setVia] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const byId = useMemo(() => Object.fromEntries(items.map((i) => [String(i.central_id), i])), [items]);
  const setLine = (i, k, v) => setLines((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const submit = async () => {
    setError("");
    const out = lines.filter((l) => l.central_id).map((l) => ({ central_id: Number(l.central_id), qty: Number(l.qty) }));
    if (!out.length) return setError("Pilih minimal 1 item");
    if (out.some((l) => !(l.qty > 0))) return setError("Qty kirim harus lebih dari 0");
    const over = out.find((l) => l.qty > (byId[l.central_id]?.qty_end || 0));
    if (over) return setError(`Qty ${byId[over.central_id]?.item_name} melebihi stok Gudang Sentral (${fmtQty(byId[over.central_id]?.qty_end)})`);
    if (!to) return setError("Pilih gudang tujuan");
    if (!via.trim()) return setError('Isi "Kirim via"');
    setBusy(true);
    try {
      const r = await api("/finance-ho/inventory/central/transfers", { method: "POST", body: JSON.stringify({ to_outlet_id: Number(to), via: via.trim(), notes: notes.trim(), lines: out }) });
      onSaved(r.message);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Kirim ke Cabang" subtitle="Dari Gudang Sentral" onClose={onClose} busy={busy} wide
      footer={<>
        <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
        <button type="button" onClick={submit} disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Mengirim..." : "Kirim"}</button>
      </>}>
      {error && <p className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      {sendable.length === 0 ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Belum ada stok Gudang Sentral yang bisa dikirim. Item harus terdaftar di katalog inventory POS dan stoknya lebih dari 0.</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-[10px] uppercase text-slate-400"><tr><th className="pb-2 text-left font-semibold">Item</th><th className="w-32 pb-2 text-right font-semibold">Qty</th><th className="w-10" /></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const it = byId[l.central_id];
              const taken = new Set(lines.filter((_, j) => j !== i).map((x) => String(x.central_id)));
              return (
                <tr key={i}>
                  <td className="py-1.5 pr-2">
                    <select value={l.central_id} onChange={(e) => setLine(i, "central_id", e.target.value)} className={inCls}>
                      <option value="">Pilih item...</option>
                      {sendable.filter((s) => !taken.has(String(s.central_id))).map((s) => <option key={s.central_id} value={s.central_id}>{s.item_name} (stok {fmtQty(s.qty_end)} {s.item_unit})</option>)}
                    </select>
                  </td>
                  <td className="py-1.5 pr-2">
                    <div className="flex items-center gap-1.5">
                      <input type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} placeholder="0" className={cn(inCls, "text-right")} />
                      <span className="w-10 text-[10px] text-slate-400">{it?.item_unit || ""}</span>
                    </div>
                  </td>
                  <td className="py-1.5 text-right">
                    {lines.length > 1 && <button type="button" onClick={() => setLines((p) => p.filter((_, j) => j !== i))} className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-500" aria-label="Hapus baris"><HiOutlineTrash className="h-4 w-4" /></button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {sendable.length > 0 && (
        <button type="button" onClick={() => setLines((p) => [...p, { central_id: "", qty: "" }])} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-[11px] font-bold text-slate-600 hover:border-brand-400 hover:text-brand-700">
          <HiOutlinePlus className="h-3.5 w-3.5" /> Tambah baris
        </button>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label><span className={lblCls}>Kirim ke gudang</span>
          <select value={to} onChange={(e) => setTo(e.target.value)} className={inCls}>
            <option value="">Pilih gudang cabang...</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.full_name || o.name}</option>)}
          </select>
        </label>
        <label><span className={lblCls}>Kirim via</span>
          <input value={via} onChange={(e) => setVia(e.target.value)} maxLength={120} placeholder="mis. Kurir internal, Gojek, nama sopir" className={inCls} />
        </label>
        <label className="sm:col-span-2"><span className={lblCls}>Catatan (opsional)</span>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={255} className={inCls} />
        </label>
      </div>
    </Modal>
  );
}

// Tandai Diterima: isi qty yang benar-benar diterima cabang. Selisih wajib diberi keterangan.
function ReceiveModal({ transfer, onClose, onSaved }) {
  const [qty, setQty] = useState(() => Object.fromEntries(transfer.items.map((i) => [i.id, String(i.qty_sent)])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const short = transfer.items.some((i) => qty[i.id] !== "" && Number(qty[i.id]) !== i.qty_sent);

  const submit = async () => {
    setError("");
    if (transfer.items.some((i) => qty[i.id] === "" || !(Number(qty[i.id]) >= 0))) return setError("Isi qty diterima untuk semua item (0 bila tidak sampai)");
    const over = transfer.items.find((i) => Number(qty[i.id]) > i.qty_sent);
    if (over) return setError(`Qty diterima ${over.item_name} melebihi qty dikirim`);
    if (short && !note.trim()) return setError("Ada selisih antara qty dikirim dan diterima. Isi keterangannya.");
    setBusy(true);
    try {
      const r = await api(`/finance-ho/inventory/central/transfers/${transfer.id}/receive`, { method: "POST", body: JSON.stringify({ note: note.trim(), lines: transfer.items.map((i) => ({ id: i.id, qty_received: Number(qty[i.id]) })) }) });
      onSaved(r.message);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Terima ${transfer.transfer_no}`} subtitle={`${transfer.to_outlet_name} · via ${transfer.via || "-"}`} onClose={onClose} busy={busy}
      footer={<>
        <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
        <button type="button" onClick={submit} disabled={busy} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Menyimpan..." : "Tandai Diterima"}</button>
      </>}>
      {error && <p className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      <table className="w-full text-xs">
        <thead className="text-[10px] uppercase text-slate-400"><tr><th className="pb-2 text-left font-semibold">Item</th><th className="pb-2 text-right font-semibold">Dikirim</th><th className="w-32 pb-2 text-right font-semibold">Diterima</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {transfer.items.map((i) => (
            <tr key={i.id}>
              <td className="py-2 pr-2 font-semibold text-slate-800">{i.item_name}<span className="ml-1 text-[10px] font-normal text-slate-400">{i.unit}</span></td>
              <td className="py-2 pr-2 text-right tabular-nums text-slate-500">{fmtQty(i.qty_sent)}</td>
              <td className="py-2"><input type="number" min="0" step="any" value={qty[i.id]} onChange={(e) => setQty((p) => ({ ...p, [i.id]: e.target.value }))} className={cn(inCls, "text-right")} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {short && (
        <label className="mt-3 block"><span className={lblCls}>Keterangan selisih</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} placeholder="mis. 2 pcs rusak di jalan" className={inCls} />
        </label>
      )}
      <p className="mt-3 text-[11px] text-slate-500">Stok {transfer.to_outlet_name} di POS bertambah sebesar qty diterima. Selisih tidak dikembalikan ke Gudang Sentral.</p>
    </Modal>
  );
}

// Daftar pengiriman Gudang Sentral → cabang (Dalam pengiriman / Diterima)
function Transfers({ reload, onReceive }) {
  const [status, setStatus] = useState("SENT");
  const [data, setData] = useState({ data: [], counts: {} });
  const [error, setError] = useState("");
  useEffect(() => {
    api(`/finance-ho/inventory/central/transfers?status=${status}`).then(setData).catch((e) => setError(e.message));
  }, [status, reload]);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4">
        <h2 className="text-sm font-bold text-slate-800">Pengiriman ke Cabang</h2>
        <div className="flex gap-1.5">
          {[["SENT", "Dalam pengiriman"], ["RECEIVED", "Diterima"]].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setStatus(k)} className={cn("rounded-xl px-3.5 py-1.5 text-xs font-bold transition", status === k ? "bg-brand-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-brand-400")}>
              {l} ({data.counts?.[k] ?? 0})
            </button>
          ))}
        </div>
      </div>
      {error && <p className="p-4 text-xs text-rose-600">{error}</p>}
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr><th className="px-4 py-2.5 text-left font-semibold">No.</th><th className="px-4 py-2.5 text-left font-semibold">Dikirim</th><th className="px-4 py-2.5 text-left font-semibold">Tujuan</th><th className="px-4 py-2.5 text-left font-semibold">Via</th><th className="px-4 py-2.5 text-left font-semibold">Item</th><th className="px-4 py-2.5 text-left font-semibold">Status</th><th className="px-4 py-2.5" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.data.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{status === "SENT" ? "Tidak ada barang dalam pengiriman." : "Belum ada pengiriman yang diterima."}</td></tr>
            ) : data.data.map((t) => {
              const diff = t.items.some((i) => i.qty_received != null && i.qty_received !== i.qty_sent);
              return (
                <tr key={t.id} className="align-top">
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-700">{t.transfer_no}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{dmyTime(t.sent_at)}{t.sent_by_name && <p className="text-[10px]">{t.sent_by_name}</p>}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-700">{t.to_outlet_name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{t.via || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {t.items.map((i) => (
                      <p key={i.id}>{i.item_name} · {fmtQty(i.qty_sent)} {i.unit}{i.qty_received != null && i.qty_received !== i.qty_sent && <span className="ml-1 font-semibold text-rose-600">(diterima {fmtQty(i.qty_received)})</span>}</p>
                    ))}
                    {t.notes && <p className="mt-0.5 text-[10px] text-slate-400">{t.notes}</p>}
                  </td>
                  <td className="px-4 py-2.5">
                    {t.status === "SENT"
                      ? <span className="whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">Dalam pengiriman</span>
                      : <div><span className={cn("whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold", diff ? "border-rose-200 bg-rose-50 text-rose-700" : "border-success-200 bg-success-50 text-success-700")}>{diff ? "Diterima, ada selisih" : "Diterima"}</span>
                          <p className="mt-1 text-[10px] text-slate-400">{dmyTime(t.received_at)}{t.received_by_name ? ` · ${t.received_by_name}` : ""}</p>
                          {t.receive_note && <p className="text-[10px] text-slate-500">{t.receive_note}</p>}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {t.status === "SENT" && <button type="button" onClick={() => onReceive(t)} className="whitespace-nowrap rounded-lg bg-brand-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-brand-700">Terima</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Manajemen Inventory (tahap6): Item, Satuan, Stok awal, In, Out, Stok akhir, Min, Harga, Status — per gudang (cabang atau Gudang Sentral).
// Out = pemakaian harian yang diinput (+ barang keluar manual). Cabang: tombol Pemakaian Harian; Gudang Sentral: tombol Kirim ke Cabang.
export default function ManajemenInventory() {
  const [params] = useSearchParams();
  const [outlets, setOutlets] = useState([]);
  const [gudang, setGudang] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [data, setData] = useState({ data: [], summary: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [logRow, setLogRow] = useState(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [kirimOpen, setKirimOpen] = useState(false);
  const [receiveT, setReceiveT] = useState(null);
  const central = gudang === CENTRAL;

  useEffect(() => {
    document.title = "Alora Finance | Manajemen Inventory";
    api("/finance-ho/inventory/outlets").then((r) => {
      setOutlets(r.data || []);
      const want = params.get("outlet");
      if (want === CENTRAL) return setGudang(CENTRAL);
      const pick = (r.data || []).find((o) => String(o.id) === want) || r.data?.[0];
      if (pick) setGudang(String(pick.id));
    }).catch(() => {});
  }, []);
  useEffect(() => { const t = setTimeout(() => setSearch(searchInput.trim()), 400); return () => clearTimeout(t); }, [searchInput]);
  useEffect(() => {
    if (!gudang) return;
    setLoading(true);
    setError("");
    const qs = new URLSearchParams({ outlet_id: gudang });
    if (search) qs.set("search", search);
    if (!central && owner) qs.set("owner", owner);
    if (!central && lowOnly) qs.set("low_only", "1");
    api(`/finance-ho/inventory/stock?${qs}`).then(setData).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [gudang, search, owner, lowOnly, reload]);

  const rows = data.data || [];
  const sm = data.summary;
  const gudangName = central ? "Gudang Sentral" : (outlets.find((o) => String(o.id) === gudang)?.full_name || outlets.find((o) => String(o.id) === gudang)?.name || "");
  const done = (m) => { setNotice(m); setReload((x) => x + 1); };
  const sel = "rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 outline-none focus:border-brand-500";

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title="Manajemen Inventory" subtitle="Stok per gudang sejak stok awal periode · Out = pemakaian harian">
        <RefreshButton onClick={() => setReload((x) => x + 1)} spinning={loading} />
      </PageHeader>

      {logRow && <LogModal outletId={gudang} row={logRow} onClose={() => setLogRow(null)} />}
      {usageOpen && <DailyUsageModal outletId={gudang} outletName={gudangName} onClose={() => setUsageOpen(false)} onSaved={(m) => { setUsageOpen(false); done(m); }} />}
      {kirimOpen && <KirimModal outlets={outlets} items={rows} onClose={() => setKirimOpen(false)} onSaved={(m) => { setKirimOpen(false); done(m); }} />}
      {receiveT && <ReceiveModal transfer={receiveT} onClose={() => setReceiveT(null)} onSaved={(m) => { setReceiveT(null); done(m); }} />}
      {notice && (
        <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
          <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
      )}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Gudang</p><p className="mt-1 truncate text-sm font-bold text-slate-800">{gudangName || "-"}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Item</p><p className="mt-1 text-xl font-bold text-slate-800">{sm?.totalItems ?? "-"}</p></div>
        <div className="rounded-2xl border border-rose-100 bg-rose-50/60 p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-rose-600/80">Di bawah Min</p><p className="mt-1 text-xl font-bold text-rose-700">{central ? "-" : sm?.lowStockCount ?? "-"}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Qty</p><p className="mt-1 text-xl font-bold text-slate-800">{sm ? fmtQty(sm.totalQty) : "-"}</p></div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4">
          <div className="relative min-w-[180px]">
            <HiOutlineBuildingStorefront className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <select value={gudang} onChange={(e) => setGudang(e.target.value)} className="w-full cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-9 text-sm font-semibold text-slate-700 outline-none focus:border-brand-500">
              {outlets.map((o) => <option key={o.id} value={o.id}>{o.full_name || o.name} ({o.outlet_code})</option>)}
              <option value={CENTRAL}>Gudang Sentral</option>
            </select>
            <HiOutlineChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
          <div className="relative min-w-[160px] flex-1">
            <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Cari item..." className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-brand-500" />
          </div>
          {!central && (
            <>
              <select value={owner} onChange={(e) => setOwner(e.target.value)} className={sel}>
                <option value="">Semua tim</option>
                {OWNER_ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">
                <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="rounded border-slate-300 accent-brand-600" /> Stok rendah saja
              </label>
            </>
          )}
          {central ? (
            <button type="button" onClick={() => setKirimOpen(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-white px-3.5 py-2.5 text-xs font-bold text-brand-700 hover:bg-brand-50">
              <HiOutlineTruck className="h-4 w-4" /> Kirim ke Cabang
            </button>
          ) : (
            <button type="button" onClick={() => setUsageOpen(true)} disabled={!gudang || !rows.length} className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-white px-3.5 py-2.5 text-xs font-bold text-brand-700 hover:bg-brand-50 disabled:opacity-50">
              <HiOutlineClipboardDocumentList className="h-4 w-4" /> Pemakaian Harian
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Item</th>
                <th className="px-4 py-3 text-left font-semibold">Satuan</th>
                <th className="px-4 py-3 text-center font-semibold" title="Stok di awal periode (sejak Stok Awal diisi)">Stok Awal</th>
                <th className="px-4 py-3 text-center font-semibold" title="Barang masuk: faktur pembelian, kiriman Gudang Sentral, restock, opname (+)">In</th>
                <th className="px-4 py-3 text-center font-semibold" title={central ? "Kirim ke cabang, opname (−)" : "Pemakaian harian yang diinput + barang keluar manual"}>Out</th>
                <th className="px-4 py-3 text-center font-semibold">Stok Akhir</th>
                <th className="px-4 py-3 text-center font-semibold">Min</th>
                <th className="px-4 py-3 text-right font-semibold" title="Harga satuan faktur pembelian terakhir">Harga</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-center font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className={cn("divide-y divide-slate-100", loading && "opacity-70")}>
              {rows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-16 text-center text-slate-400">
                  <HiOutlineArchiveBox className="mx-auto mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm font-semibold">{loading ? "Memuat..." : central ? "Belum ada stok di Gudang Sentral (stok masuk dari Faktur Pembelian ke Gudang Sentral)" : "Belum ada item di gudang ini"}</p>
                </td></tr>
              ) : rows.map((r) => {
                const gap = Math.round((r.qty_end - (r.qty_start + r.qty_in - r.qty_out)) * 1000) / 1000;
                return (
                  <tr key={r.id} className="hover:bg-brand-50/60">
                    <td className="px-4 py-3"><p className="font-semibold text-slate-800">{r.item_name}</p>{r.owner_role ? <p className="text-[10px] font-medium text-slate-400">{ownerLabel(r.owner_role)}</p> : null}</td>
                    <td className="px-4 py-3 text-slate-600">{r.item_unit || "-"}</td>
                    <td className="px-4 py-3 text-center text-slate-700">{fmtQty(r.qty_start)}{r.period_start ? <p className="text-[10px] font-normal text-slate-400">sejak {r.period_start}</p> : null}</td>
                    <td className="px-4 py-3 text-center text-success-700">{r.qty_in ? `+${fmtQty(r.qty_in)}` : "0"}</td>
                    <td className="px-4 py-3 text-center text-rose-600">{r.qty_out ? `−${fmtQty(r.qty_out)}` : "0"}</td>
                    <td className="px-4 py-3 text-center font-bold text-slate-800">
                      {fmtQty(r.qty_end)}
                      {gap !== 0 && <p className="text-[10px] font-medium text-amber-600" title="Stok akhir di POS diubah lewat Set Sisa (hitung fisik) tanpa mengubah stok awal, jadi Stok awal + In − Out tidak sama persis">set sisa {gap > 0 ? "+" : ""}{fmtQty(gap)}</p>}
                    </td>
                    <td className="px-4 py-3 text-center text-slate-600">{r.min_stock == null ? "-" : fmtQty(r.min_stock)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{r.price == null ? "-" : `Rp ${rp(r.price)}`}</td>
                    <td className="px-4 py-3">
                      {central ? <span className="text-slate-300">-</span> : r.is_low
                        ? <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700"><HiOutlineExclamationTriangle className="h-3 w-3" />Low</span>
                        : <span className="inline-flex rounded-full border border-success-200 bg-success-50 px-2 py-0.5 text-[10px] font-bold text-success-700">OK</span>}
                    </td>
                    <td className="px-4 py-3"><div className="flex justify-center"><button type="button" title="Riwayat stok" onClick={() => setLogRow(r)} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"><HiOutlineClock className="h-4 w-4" /></button></div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {central && <Transfers reload={reload} onReceive={setReceiveT} />}
    </div>
  );
}
