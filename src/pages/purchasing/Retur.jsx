import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImageLink } from "../../components/ui/ImageDialog";
import { createPortal } from "react-dom";
import { HiOutlineArrowUturnLeft, HiOutlineCheck, HiOutlineDocumentText, HiOutlinePhoto, HiOutlinePlus, HiOutlineXMark } from "react-icons/hi2";
import { api, apiFileUrl, authHeaders } from "../../lib/api";
import DateFilter, { useDateFilter } from "../../components/DateFilter";
import PageHeader, { PrimaryButton, RefreshButton } from "../../components/ui/PageHeader";
import TabWidthSearch from "../../components/ui/TabWidthSearch";
import FinanceOnly from "./components/FinanceOnly";
import { cn, dmy, rp, thCls } from "./utils/format";

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10 disabled:bg-slate-50 disabled:text-slate-500";
const lbl = "text-[11px] font-bold text-slate-500";
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const n = (v) => Number(v) || 0;
const q = (v) => Math.round(n(v) * 1000) / 1000;
const proofUrl = (f) => apiFileUrl(`/api/finance-ho/purchasing/returns/bukti/${f}`);

const REASONS = [
  ["rusak", "Barang rusak / cacat"],
  ["salah", "Barang tidak sesuai pesanan"],
  ["lebih", "Kelebihan kirim"],
  ["expired", "Kadaluarsa / mendekati kadaluarsa"],
  ["lain", "Lainnya"],
];
const SETTLEMENTS = [
  { id: "refund", title: "Refund ke rekening", hint: "Uang dikembalikan vendor ke bank" },
  { id: "tukar", title: "Tukar barang", hint: "Vendor kirim barang pengganti" },
  { id: "utang", title: "Potong utang", hint: "Hanya untuk faktur tempo yang belum lunas", disabled: true },
  { id: "saldo", title: "Saldo di vendor", hint: "Jadi saldo / voucher di toko" },
];
const SETTLE_LABEL = { refund: "Refund ke rekening", tukar: "Tukar barang", utang: "Potong utang", saldo: "Saldo di vendor" };
const EMPTY_ITEM = { id: null, name: "", unit: "", stocks: [], returned: 0 };
const blankRow = (item = EMPTY_ITEM) => ({ key: `r-${Math.random().toString(36).slice(2, 9)}`, item, outlet_id: "", qty_buy: "", qty_return: "", price: "", account_id: "" });

function Modal({ title, subtitle, onClose, busy, children, footer, wide }) {
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className={cn("relative flex max-h-[94vh] w-full flex-col overflow-hidden rounded-3xl bg-white shadow-2xl", wide ? "max-w-5xl" : "max-w-md")}>
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">{title}</h3>{subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}</div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-auto p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 p-4">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

// Kolom Item pada baris retur: ketik nama barang, pilih dari daftar Inventory (POS). Daftar memakai posisi fixed
// supaya tidak terpotong oleh tabel yang bisa digulung.
function RowItemPicker({ item, voucherId, onPick }) {
  const [text, setText] = useState(item.name || "");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState([]);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  useEffect(() => { setText(item.name || ""); }, [item.name]);
  useEffect(() => {
    if (!open || !voucherId) return undefined;
    const t = setTimeout(() => api(`/finance-ho/purchasing/returns/items?search=${encodeURIComponent(text.trim())}&voucher_id=${voucherId}`).then((r) => setHits(r.data || [])).catch(() => setHits([])), text.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [text, open, voucherId]);
  const show = () => { const r = ref.current?.getBoundingClientRect(); if (r) setPos({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 260) }); setOpen(true); };
  return (
    <div>
      <input ref={ref} value={text} disabled={!voucherId}
        onChange={(e) => { setText(e.target.value); show(); }} onFocus={show} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={voucherId ? "Ketik nama item…" : "Pilih faktur dulu"} className={cn(inputCls, "min-w-[11rem]")} />
      {item.id && item.unit ? <p className="mt-0.5 text-[10px] text-slate-400">{item.unit}</p> : null}
      {open && pos && createPortal(
        <div style={{ position: "fixed", left: pos.left, top: pos.top, width: pos.width }} className="z-[9999] max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xl">
          {hits.map((i) => (
            <button key={i.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(i); setOpen(false); }} className="block w-full px-3 py-2 text-left text-xs hover:bg-brand-50">
              <b className="text-slate-700">{i.name}</b> <span className="text-slate-400">· {i.unit || "-"}</span>
            </button>
          ))}
          {hits.length === 0 && <p className="px-3 py-2 text-xs text-slate-400">Tidak ada barang yang cocok di Inventory.</p>}
        </div>,
        document.body
      )}
    </div>
  );
}

// ── Form retur (berdasarkan faktur pembelian) ───────────────────────────────
function ReturForm({ onClose, onDone }) {
  const [accounts, setAccounts] = useState([]);
  const [fq, setFq] = useState("");
  const [fhits, setFhits] = useState([]);
  const [fopen, setFopen] = useState(false);
  const [voucher, setVoucher] = useState(null);
  const [returnDate, setReturnDate] = useState(today());
  const [rows, setRows] = useState([blankRow()]);
  const [reason, setReason] = useState("rusak");
  const [note, setNote] = useState("");
  const [files, setFiles] = useState([]);
  const [settlement, setSettlement] = useState("refund");
  const [bankId, setBankId] = useState("");
  const [recvId, setRecvId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts((r.data || []).filter((a) => !Number(a.is_header)))).catch((e) => setError(e.message));
  }, []);
  const banks = useMemo(() => accounts.filter((a) => /^1-13\d\d$/.test(a.code)), [accounts]);

  useEffect(() => {
    if (voucher || !fopen) { setFhits([]); return undefined; }
    const t = setTimeout(() => api(`/finance-ho/purchasing/returns/vouchers?search=${encodeURIComponent(fq.trim())}`).then((r) => setFhits(r.data || [])).catch(() => setFhits([])), fq.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [fq, voucher, fopen]);

  const pickVoucher = (v) => { setVoucher(v); setFq(""); setFhits([]); setFopen(false); setRows([blankRow()]); };
  const upd = (key, patch) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const stockOf = (row) => row.item.stocks.find((s) => String(s.outlet_id) === String(row.outlet_id))?.qty ?? null;
  const maxQty = (row) => {
    const byBuy = Math.max(0, n(row.qty_buy) - n(row.item.returned));
    const st = stockOf(row);
    return st == null ? byBuy : Math.min(byBuy, st);
  };
  const amount = (row) => Math.round(n(row.qty_return) * n(row.price) * 100) / 100;
  const total = rows.reduce((a, r) => a + amount(r), 0);

  const onFiles = (e) => {
    const picked = [...(e.target.files || [])];
    e.target.value = "";
    setFiles((f) => [...f, ...picked].slice(0, 4).map((x) => (x.preview ? x : Object.assign(x, { preview: URL.createObjectURL(x) }))));
  };

  const recvAcc = accounts.find((a) => String(a.id) === String(recvId));
  const bankAcc = accounts.find((a) => String(a.id) === String(bankId));
  const creditAccs = [...new Set(rows.map((r) => r.account_id).filter(Boolean))].map((id) => accounts.find((a) => String(a.id) === String(id))).filter(Boolean);
  const label = (a) => (a ? `${a.code} ${a.name}` : "…");
  const journalLines = (() => {
    if (!rows.length || !total) return [];
    const cr = creditAccs.length ? creditAccs.map((a) => label(a)).join(" + ") : "akun asal pembelian";
    if (settlement === "tukar") return ["Tukar barang tidak dijurnal (tidak ada arus uang)."];
    const dr = settlement === "saldo" ? (recvAcc ? label(recvAcc) : "akun piutang saldo vendor") : (recvAcc ? label(recvAcc) : "akun piutang retur");
    const out = [`Saat retur berhasil: Dr ${dr} ${rp(total)} · Cr ${cr} ${rp(total)}`];
    if (settlement === "refund") out.push(`Saat dana masuk: Dr ${bankAcc ? label(bankAcc) : "rekening bank"} ${rp(total)} · Cr ${dr} ${rp(total)}`);
    return out;
  })();

  const submit = async () => {
    setError("");
    if (!voucher) return setError("Pilih faktur pembelian terlebih dahulu.");
    if (!rows.length) return setError("Tambahkan minimal satu barang yang diretur.");
    for (const r of rows) {
      if (!r.item.id) return setError("Pilih item dari daftar Inventory pada setiap baris.");
      if (!r.outlet_id) return setError(`${r.item.name}: pilih gudang asal.`);
      if (!n(r.qty_buy)) return setError(`${r.item.name}: isi qty beli.`);
      if (!n(r.qty_return)) return setError(`${r.item.name}: isi qty retur.`);
      if (n(r.qty_return) > maxQty(r) + 1e-9) return setError(`${r.item.name}: qty retur maksimal ${q(maxQty(r))}.`);
      if (!n(r.price)) return setError(`${r.item.name}: isi harga.`);
      if (!r.account_id) return setError(`${r.item.name}: pilih akun asal pembelian.`);
    }
    if (reason === "lain" && !note.trim()) return setError('Alasan "Lainnya" wajib dijelaskan di catatan.');
    if (settlement === "refund" && !bankId) return setError("Pilih rekening tujuan dana masuk.");
    if ((settlement === "refund" || settlement === "saldo") && !recvId) return setError("Pilih akun piutang retur.");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("payload", JSON.stringify({
        voucher_id: voucher.id, return_date: returnDate, reason_code: reason, note, settlement,
        bank_account_id: settlement === "refund" ? Number(bankId) : null, receivable_account_id: settlement === "tukar" ? null : Number(recvId),
        items: rows.map((r) => ({ item_id: r.item.id, outlet_id: Number(r.outlet_id), qty_buy: n(r.qty_buy), qty_return: n(r.qty_return), price: n(r.price), account_id: Number(r.account_id) })),
      }));
      files.forEach((f) => fd.append("proof", f));
      const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
      const res = await fetch(`${base}/api/finance-ho/purchasing/returns`, { method: "POST", headers: authHeaders(), body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Gagal menyimpan retur.");
      onDone(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal wide busy={busy} onClose={onClose} title="Retur Pembelian" subtitle="Pilih faktur pembelian, centang barang yang dikembalikan, lalu tentukan penyelesaiannya"
      footer={<>
        <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700">Batal</button>
        <button type="button" onClick={submit} disabled={busy} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-60">{busy ? "Menyimpan..." : "Simpan Retur"}</button>
      </>}>
      {/* Faktur */}
      <div className="relative">
        <p className={lbl}>Cari faktur *</p>
        {voucher ? (
          <div className="mt-1 flex items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-brand-600 shadow-sm"><HiOutlineDocumentText className="h-5 w-5" /></span>
              <div className="min-w-0 text-xs">
                <p className="truncate font-bold text-slate-800">{voucher.voucher_no}{voucher.items ? <span className="font-normal text-slate-500"> · {voucher.items}</span> : null}</p>
                <p className="truncate text-slate-500">{voucher.vendor_name} · {dmy(voucher.pay_date)} · {rp(voucher.amount)} <span className="font-semibold text-emerald-600">· Lunas via {voucher.bank_name || "bank"}</span></p>
              </div>
            </div>
            <button type="button" onClick={() => { setVoucher(null); setRows([blankRow()]); }} className="text-xs font-bold text-brand-600 hover:underline">Ganti</button>
          </div>
        ) : (
          <>
            <input value={fq} onChange={(e) => { setFq(e.target.value); setFopen(true); }} onFocus={() => setFopen(true)} onBlur={() => setTimeout(() => setFopen(false), 150)} placeholder="Klik untuk memilih faktur, atau ketik no. faktur, vendor, nama item…" className={cn(inputCls, "mt-1")} />
            {fopen && fhits.length === 0 && !voucher && <p className="absolute left-0 right-0 top-full z-20 mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-400 shadow-xl">Belum ada faktur pembelian yang cocok.</p>}
            {fhits.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xl">
                {fhits.map((v) => (
                  <button key={v.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pickVoucher(v)} className="block w-full px-3 py-2 text-left text-xs hover:bg-brand-50">
                    <b className="text-slate-700">{v.voucher_no}</b> · {v.vendor_name} <span className="text-slate-400">· {dmy(v.pay_date)} · {rp(v.amount)}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className={lbl}>Vendor<input value={voucher?.vendor_name || ""} disabled className={cn(inputCls, "mt-1")} /></label>
        <label className={lbl}>Tanggal faktur<input value={voucher ? dmy(voucher.pay_date) : ""} disabled className={cn(inputCls, "mt-1")} /></label>
        <label className={lbl}>Tanggal retur *<input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      </div>

      {/* Barang */}
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Barang yang diretur</p>
        <div className="mt-2 rounded-xl border border-slate-200">
          <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50"><tr>
              <th className={thCls}>Item</th><th className={thCls}>Gudang asal</th><th className={cn(thCls, "text-right")}>Qty beli</th><th className={cn(thCls, "text-right")}>Sudah diretur</th>
              <th className={cn(thCls, "text-right")}>Qty retur</th><th className={cn(thCls, "text-right")}>Harga</th><th className={cn(thCls, "text-right")}>Nilai retur</th><th className={thCls}>Akun pembelian</th><th className="w-8" />
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const st = stockOf(r);
                return (
                  <tr key={r.key} className="align-top">
                    <td className="px-3 py-2"><RowItemPicker item={r.item} voucherId={voucher?.id} onPick={(i) => upd(r.key, { item: { ...i, stocks: i.stocks || [], returned: i.returned || 0 }, outlet_id: "", qty_return: "" })} /></td>
                    <td className="px-3 py-2">
                      <select value={r.outlet_id} disabled={!r.item.id} onChange={(e) => upd(r.key, { outlet_id: e.target.value, qty_return: "" })} className={inputCls}>
                        <option value="">{r.item.id ? "Pilih gudang" : "Pilih item dulu"}</option>
                        {r.item.stocks.map((s) => <option key={s.outlet_id} value={s.outlet_id}>{s.outlet_name} (stok {s.qty})</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2"><input type="number" min="0" value={r.qty_buy} onChange={(e) => upd(r.key, { qty_buy: e.target.value })} className={cn(inputCls, "w-20 text-right")} /></td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-500">{q(r.item.returned)}</td>
                    <td className="px-3 py-2">
                      <input type="number" min="0" value={r.qty_return} onChange={(e) => upd(r.key, { qty_return: e.target.value })} className={cn(inputCls, "w-20 text-right")} />
                      <p className="mt-0.5 text-right text-[10px] text-slate-400">{r.outlet_id && r.qty_buy ? `maks. ${q(maxQty(r))}` : st != null ? `stok ${st}` : ""}</p>
                    </td>
                    <td className="px-3 py-2"><input type="number" min="0" value={r.price} onChange={(e) => upd(r.key, { price: e.target.value })} className={cn(inputCls, "w-24 text-right")} /></td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-700">{rp(amount(r))}</td>
                    <td className="px-3 py-2">
                      <select value={r.account_id} onChange={(e) => upd(r.key, { account_id: e.target.value })} className={cn(inputCls, "w-44")}>
                        <option value="">Pilih akun</option>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                      </select>
                    </td>
                    <td className="px-1 py-2"><button type="button" disabled={rows.length === 1} onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} className="text-slate-300 hover:text-rose-500 disabled:opacity-30" aria-label="Hapus"><HiOutlineXMark className="h-4 w-4" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <button type="button" onClick={() => setRows((x) => [...x, blankRow()])} className="px-3 py-2.5 text-xs font-bold text-brand-600 hover:underline">+ Tambah baris</button>
        </div>
      </div>

      {/* Alasan */}
      <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto]">
        <label className={lbl}>Alasan retur *
          <select value={reason} onChange={(e) => setReason(e.target.value)} className={cn(inputCls, "mt-1")}>{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className={lbl}>Catatan<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Keterangan tambahan" className={cn(inputCls, "mt-1")} /></label>
        <div className={lbl}>Foto bukti
          <div className="mt-1 flex items-center gap-2">
            {files.map((f, i) => (
              <span key={f.preview} className="group relative h-9 w-9 overflow-hidden rounded-lg border border-slate-200">
                <img src={f.preview} alt="" className="h-full w-full object-cover" />
                <button type="button" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} className="absolute inset-0 hidden items-center justify-center bg-black/50 text-white group-hover:flex" aria-label="Hapus foto"><HiOutlineXMark className="h-4 w-4" /></button>
              </span>
            ))}
            {files.length < 4 && (
              <label className="flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 text-[11px] font-bold text-brand-600 hover:border-brand-400">
                <HiOutlinePhoto className="h-4 w-4" /> + Unggah
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={onFiles} className="hidden" />
              </label>
            )}
          </div>
        </div>
      </div>

      {/* Penyelesaian */}
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Penyelesaian</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-4">
          {SETTLEMENTS.map((s) => (
            <button key={s.id} type="button" disabled={s.disabled} onClick={() => setSettlement(s.id)}
              className={cn("rounded-xl border p-3 text-left transition", s.disabled ? "cursor-not-allowed border-slate-100 bg-slate-50 opacity-60" : settlement === s.id ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-600/15" : "border-slate-200 hover:border-slate-300")}>
              <span className="flex items-center gap-2 text-xs font-bold text-slate-700">
                <span className={cn("flex h-4 w-4 items-center justify-center rounded-full border", settlement === s.id && !s.disabled ? "border-brand-600 bg-brand-600" : "border-slate-300")}>{settlement === s.id && !s.disabled && <span className="h-1.5 w-1.5 rounded-full bg-white" />}</span>{s.title}
              </span>
              <span className="mt-1 block text-[10px] text-slate-400">{s.hint}</span>
            </button>
          ))}
        </div>
        {settlement !== "tukar" && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {settlement === "refund" && (
              <label className={lbl}>Dana masuk ke rekening *
                <select value={bankId} onChange={(e) => setBankId(e.target.value)} className={cn(inputCls, "mt-1")}><option value="">Pilih rekening</option>{banks.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
              </label>
            )}
            <label className={lbl}>{settlement === "saldo" ? "Akun piutang saldo vendor *" : "Akun piutang retur *"}
              <select value={recvId} onChange={(e) => setRecvId(e.target.value)} className={cn(inputCls, "mt-1")}><option value="">Pilih akun</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
            </label>
            {settlement === "refund" && <div className={lbl}>Status dana<div className="mt-1 rounded-lg bg-slate-50 px-2.5 py-2 text-xs font-normal text-slate-500">Menunggu dana masuk · dicocokkan saat rekonsiliasi bank</div></div>}
          </div>
        )}
      </div>

      {/* Ringkasan */}
      <div className="grid gap-3 sm:grid-cols-[1fr_1.6fr]">
        <div className="rounded-xl bg-slate-50 p-4">
          <p className="text-[11px] font-bold text-slate-500">Nilai retur <span className="ml-1 text-lg font-extrabold text-brand-700">Rp {rp(total)}</span></p>
          {rows.filter((r) => r.item.id && r.outlet_id && n(r.qty_return)).map((r) => (
            <p key={r.key} className="mt-1 text-[11px] text-slate-500">Stok {r.item.stocks.find((s) => String(s.outlet_id) === String(r.outlet_id))?.outlet_name}: {r.item.name} <b className="text-slate-700">−{q(r.qty_return)} {r.item.unit || ""}</b></p>
          ))}
          <p className="mt-2 text-[10px] text-slate-400">Stok baru berkurang setelah Anda menekan "Retur berhasil" pada daftar retur.</p>
        </div>
        <div className="rounded-xl bg-slate-50 p-4">
          <p className="text-[11px] font-bold text-slate-600">Jurnal otomatis</p>
          {journalLines.length ? journalLines.map((l, i) => <p key={i} className="mt-1 font-mono text-[10px] leading-relaxed text-slate-500">{l}</p>) : <p className="mt-1 text-[11px] text-slate-400">Isi barang dan harga untuk melihat jurnalnya.</p>}
        </div>
      </div>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
    </Modal>
  );
}

// ── Retur berhasil ──────────────────────────────────────────────────────────
function SuccessModal({ row, onClose, onDone }) {
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true); setError("");
    try { onDone(await api(`/finance-ho/purchasing/returns/${row.id}/success`, { method: "POST", body: JSON.stringify({ date, note }) })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal busy={busy} onClose={onClose} title="Retur berhasil" subtitle={`${row.return_no} · ${row.vendor_name}`}
      footer={<><button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-500">Batal</button>
        <button type="button" onClick={go} disabled={busy} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-60">{busy ? "Memproses..." : "Retur berhasil"}</button></>}>
      <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Tekan ini setelah barang <b>benar-benar diserahkan atau dikirim kembali ke vendor</b>. Stok gudang akan berkurang{row.settlement !== "tukar" ? " dan jurnal retur dibuat" : ""}. Tindakan ini tidak bisa dibatalkan dari sini.</p>
      <label className={lbl}>Tanggal diserahkan<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      <label className={lbl}>Catatan singkat<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} placeholder="Mis. dibawa kurir vendor" className={cn(inputCls, "mt-1")} /></label>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
    </Modal>
  );
}

// ── Dana masuk (refund) ─────────────────────────────────────────────────────
function RefundModal({ row, onClose, onDone }) {
  const [accounts, setAccounts] = useState([]);
  const [date, setDate] = useState(today());
  const [bankId, setBankId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts((r.data || []).filter((a) => /^1-13\d\d$/.test(a.code) && !Number(a.is_header)))).catch(() => {});
    api(`/finance-ho/purchasing/returns/${row.id}`).then((r) => setBankId(String(r.data.bank_account_id || ""))).catch(() => {});
  }, [row.id]);
  const go = async () => {
    setBusy(true); setError("");
    try { onDone(await api(`/finance-ho/purchasing/returns/${row.id}/refund`, { method: "POST", body: JSON.stringify({ date, bank_account_id: Number(bankId) || undefined }) })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal busy={busy} onClose={onClose} title="Catat dana masuk" subtitle={`${row.return_no} · ${row.vendor_name} · Rp ${rp(row.total_value)}`}
      footer={<><button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-500">Batal</button>
        <button type="button" onClick={go} disabled={busy} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-60">{busy ? "Menyimpan..." : "Catat dana masuk"}</button></>}>
      <label className={lbl}>Tanggal dana masuk<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(inputCls, "mt-1")} /></label>
      <label className={lbl}>Rekening penerima<select value={bankId} onChange={(e) => setBankId(e.target.value)} className={cn(inputCls, "mt-1")}><option value="">Pilih rekening</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></label>
      <p className="text-[11px] text-slate-400">Jurnal: Dr rekening bank · Cr akun piutang retur, sebesar nilai retur.</p>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
    </Modal>
  );
}

// ── Detail ──────────────────────────────────────────────────────────────────
function DetailModal({ id, onClose }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api(`/finance-ho/purchasing/returns/${id}`).then((r) => setD(r.data)).catch((e) => setErr(e.message)); }, [id]);
  const Row = ({ k, v }) => (v ? <div className="flex justify-between gap-3 text-xs"><span className="text-slate-400">{k}</span><span className="text-right font-semibold text-slate-700">{v}</span></div> : null);
  return (
    <Modal wide onClose={onClose} title={d ? d.return_no : "Detail retur"} subtitle={d ? `${d.vendor_name}${d.voucher_no ? ` · faktur ${d.voucher_no}` : ""}` : ""}>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      {!d && !err && <p className="text-xs text-slate-400">Memuat...</p>}
      {d && (
        <>
          <div className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
            <Row k="Status" v={d.status} />
            <Row k="Tanggal retur" v={dmy(d.return_date)} />
            <Row k="Alasan" v={d.reason} />
            <Row k="Catatan" v={d.note} />
            <Row k="Penyelesaian" v={SETTLE_LABEL[d.settlement]} />
            <Row k="Rekening dana masuk" v={d.bank_label} />
            <Row k="Akun piutang retur" v={d.receivable_label} />
            <Row k="Diserahkan ke vendor" v={d.success_date ? `${dmy(d.success_date)}${d.success_note ? ` · ${d.success_note}` : ""}` : null} />
            <Row k="Jurnal retur" v={d.journal_no} />
            <Row k="Dana masuk" v={d.refund_date ? dmy(d.refund_date) : null} />
            <Row k="Jurnal dana masuk" v={d.refund_journal_no} />
            <Row k="Nilai retur" v={`Rp ${rp(d.total_value)}`} />
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50"><tr><th className={thCls}>Item</th><th className={thCls}>Gudang</th><th className={cn(thCls, "text-right")}>Qty beli</th><th className={cn(thCls, "text-right")}>Qty retur</th><th className={cn(thCls, "text-right")}>Harga</th><th className={cn(thCls, "text-right")}>Nilai</th><th className={thCls}>Akun</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.items.map((i) => (
                  <tr key={i.id}><td className="px-3 py-2 font-semibold text-slate-700">{i.item_name}</td><td className="px-3 py-2 text-slate-500">{i.outlet_name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{q(i.qty_buy)}</td><td className="px-3 py-2 text-right tabular-nums">{q(i.qty_return)} {i.unit || ""}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{rp(i.price)}</td><td className="px-3 py-2 text-right font-bold tabular-nums">{rp(i.amount)}</td><td className="px-3 py-2 text-slate-500">{i.account_label}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.proofs.length > 0 && (
            <div><p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Foto bukti</p>
              <div className="flex flex-wrap gap-2">{d.proofs.map((f) => <ImageLink key={f} href={proofUrl(f)} image alt="Bukti retur"><img src={proofUrl(f)} alt="Bukti retur" className="h-20 w-20 cursor-zoom-in rounded-lg border border-slate-200 object-cover" /></ImageLink>)}</div></div>
          )}
        </>
      )}
    </Modal>
  );
}

const statusCls = { Diajukan: "bg-amber-50 text-amber-700 ring-amber-200", Berhasil: "bg-emerald-50 text-emerald-700 ring-emerald-200" };

export default function Retur() {
  const date = useDateFilter("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [detailId, setDetailId] = useState(null);
  const [successRow, setSuccessRow] = useState(null);
  const [refundRow, setRefundRow] = useState(null);

  useEffect(() => { document.title = "Alora Finance | Retur Pembelian"; }, []);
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

  const done = (setter) => (r) => { setter(null); setNotice(r.message); load(); };

  return (
    <FinanceOnly>
      <div className="space-y-4 p-4 sm:p-6">
        {creating && <ReturForm onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); setNotice(r.message); load(); }} />}
        {detailId && <DetailModal id={detailId} onClose={() => setDetailId(null)} />}
        {successRow && <SuccessModal row={successRow} onClose={() => setSuccessRow(null)} onDone={done(setSuccessRow)} />}
        {refundRow && <RefundModal row={refundRow} onClose={() => setRefundRow(null)} onDone={done(setRefundRow)} />}

        <PageHeader
          title="Retur Pembelian"
          subtitle="Retur barang ke vendor berdasarkan faktur pembelian. Stok berkurang dan jurnal dibuat saat Retur berhasil."
        >
          <PrimaryButton icon={HiOutlinePlus} onClick={() => setCreating(true)}>Buat Retur</PrimaryButton>
          <RefreshButton onClick={load} spinning={loading} />
        </PageHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabWidthSearch value={searchInput} onChange={setSearchInput} placeholder="Cari item, vendor, no faktur, atau no retur..." />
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
                  <th className={thCls}>No. retur</th><th className={thCls}>Tanggal</th><th className={thCls}>Faktur</th><th className={thCls}>Vendor</th><th className={thCls}>Barang</th>
                  <th className={cn(thCls, "text-right")}>Nilai</th><th className={thCls}>Penyelesaian</th><th className={thCls}>Status</th><th className={cn(thCls, "text-center")}>Aksi</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const legacy = !Number(r.item_count);
                    const waitRefund = r.status === "Berhasil" && r.settlement === "refund" && !r.refund_date;
                    return (
                      <tr key={r.id} onClick={() => !legacy && setDetailId(r.id)} className={cn("hover:bg-slate-50/70", !legacy && "cursor-pointer")}>
                        <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-700">{r.return_no}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmy(r.return_date)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{r.voucher_no || (legacy && r.pr_code ? `PR ${r.pr_code}` : "-")}</td>
                        <td className="px-3 py-2.5 text-slate-700">{r.vendor_name}</td>
                        <td className="max-w-[260px] truncate px-3 py-2.5 text-slate-700" title={r.items_text || r.item_name}>{r.items_text || `${r.item_name} ×${Number(r.qty)}`}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums font-semibold text-slate-700">{legacy ? "-" : `Rp ${rp(r.total_value)}`}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{SETTLE_LABEL[r.settlement] || "-"}{r.settlement === "refund" && r.status === "Berhasil" ? <span className="block text-[10px] text-slate-400">{r.refund_date ? `Dana masuk ${dmy(r.refund_date)}` : "Menunggu dana masuk"}</span> : null}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">{legacy ? <span className="text-slate-300">-</span> : <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold ring-1", statusCls[r.status])}>{r.status}</span>}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                          {!legacy && r.status === "Diajukan" && (
                            <button type="button" onClick={() => setSuccessRow(r)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"><HiOutlineCheck className="h-3.5 w-3.5" /> Retur berhasil</button>
                          )}
                          {waitRefund && (
                            <button type="button" onClick={() => setRefundRow(r)} className="rounded-lg border border-brand-300 px-2.5 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-50">Catat dana masuk</button>
                          )}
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
    </FinanceOnly>
  );
}
