import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineDocumentText, HiOutlineEye, HiOutlinePlus, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import { brandColor } from "../../lib/theme";
import DateFilter, { useDateFilter } from "../../components/DateFilter";
import PageHeader, { PrimaryButton, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import FinanceOnly from "./components/FinanceOnly";
import AccountSelect from "./components/AccountSelect";
import VendorField from "./components/VendorField";
import { cn, dmy, rp, thCls } from "./utils/format";

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const lbl = "text-[11px] font-bold text-slate-500";
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const n = (v) => Number(v) || 0;

// Form Faktur Pembelian: Pembayaran ke (vendor), Nama item, Bank (akun bank), Nilai pembayaran, Tanggal bayar.
function FakturForm({ onClose, onDone }) {
  const [vendor, setVendor] = useState({ vendor_id: null, vendor_name: "" });
  const [accounts, setAccounts] = useState([]);
  const [item, setItem] = useState("");
  const [bank, setBank] = useState("");
  const [payDate, setPayDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [credit, setCredit] = useState([]);

  useEffect(() => {
    api("/finance-ho/purchasing/credit?paid=unpaid").then((r) => setCredit(r.data || [])).catch(() => {});
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts((r.data || []).filter((a) => /^1-13\d\d$/.test(a.code) && !Number(a.is_header)))).catch((e) => setError(e.message));
  }, []);

  // Vendor ini masih punya hutang pengajuan kredit? Bayarnya lewat Proses Pelunasan, bukan di sini.
  const name = vendor.vendor_name.trim().toLowerCase();
  const debts = name
    ? credit.filter((r) => (vendor.vendor_id && Number(r.vendor_id) === Number(vendor.vendor_id)) || String(r.vendor || "").trim().toLowerCase() === name)
    : [];

  const submit = async () => {
    setError("");
    if (!vendor.vendor_name.trim()) return setError("Pembayaran ke (vendor) wajib diisi.");
    if (!item.trim()) return setError("Nama item wajib diisi.");
    if (!bank) return setError("Bank wajib dipilih.");
    if (!n(amount)) return setError("Nilai pembayaran wajib diisi.");
    setBusy(true);
    try {
      onDone(await api("/finance-ho/purchasing/vouchers", {
        method: "POST",
        body: JSON.stringify({ ...vendor, item_name: item.trim(), bank_account_id: Number(bank), pay_date: payDate, amount: n(amount) }),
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
      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 p-5">
          <div>
            <h3 className="text-base font-bold text-slate-800">Faktur Pembelian</h3>
            <p className="text-xs text-slate-500">Tersimpan di alfi dan dijurnal: Debit Utang Usaha, Kredit akun bank.</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 overflow-auto p-5">
          <div><p className={lbl}>Pembayaran ke *</p><div className="mt-1"><VendorField value={vendor} onChange={setVendor} /></div></div>
          {debts.length > 0 && (
            <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <p className="font-bold">Vendor ini masih punya hutang dari pengajuan kredit.</p>
              <ul className="mt-1 space-y-0.5">
                {debts.map((r) => <li key={r.pr_id} className="flex justify-between gap-3"><span className="min-w-0 truncate">{r.pr_code} · {r.nama_barang}</span><span className="shrink-0 font-semibold tabular-nums">Rp {rp(r.sisa)}</span></li>)}
              </ul>
              <p className="mt-1.5">Kalau yang dibayar tagihan ini, pakai <b>Proses Pelunasan</b> di tab Pembayaran Vendor supaya tidak terbayar dua kali.</p>
            </div>
          )}
          <label className={cn("block", lbl)}>Nama item *<input type="text" maxLength={200} value={item} onChange={(e) => setItem(e.target.value)} className={cn(inputCls, "mt-1")} placeholder="Mis. Hanger kawat 500 pcs" /></label>
          <div><p className={lbl}>Bank *</p><div className="mt-1"><AccountSelect accounts={accounts} value={bank} onChange={setBank} placeholder="— Pilih akun bank —" ariaLabel="Bank" /></div></div>
          <label className={cn("block", lbl)}>Nilai pembayaran *<input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(inputCls, "mt-1")} placeholder="0" /></label>
          <label className={cn("block", lbl)}>Tanggal bayar *<input type="date" value={payDate} onChange={(e) => e.target.value && setPayDate(e.target.value)} className={cn(inputCls, "mt-1")} /></label>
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

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Surat Faktur Pembelian (bukti pembayaran ke vendor) — bisa dicetak / disimpan PDF
function SuratModal({ id, onClose }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api(`/finance-ho/purchasing/vouchers/${id}`).then(setD).catch((e) => setErr(e.message));
  }, [id]);
  const v = d?.data;
  const lines = d?.lines || [];

  const print = () => {
    const w = window.open("", "_blank", "width=900,height=800");
    if (!w) return;
    const rows = lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.invoice_no)}</td><td>${esc(l.item_name || "-")}</td><td>${esc(dmy(l.invoice_date))}</td><td class="r">${rp(l.total)}</td><td class="r">${rp(l.discount)}</td><td class="r"><b>${rp(l.pay_amount)}</b></td></tr>`).join("");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(v.voucher_no)}</title><style>
      body{font-family:Arial,sans-serif;color:#0f172a;margin:32px;font-size:12px} h1{font-size:18px;margin:0} .top{display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:16px}
      .t{font-weight:700;letter-spacing:.08em;color:${brandColor(700)};text-align:right} .g{display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;margin-bottom:16px} .k{font-size:9px;color:#94a3b8;text-transform:uppercase;letter-spacing:.08em}
      table{width:100%;border-collapse:collapse} th{background:#f1f5f9;text-align:left;font-size:10px;text-transform:uppercase;padding:6px} td{padding:6px;border-bottom:1px solid #e2e8f0} .r{text-align:right}
      .sum{text-align:right;margin-top:12px;font-size:14px} .sig{display:flex;gap:80px;margin-top:48px} .sig div{width:180px;border-top:1px solid #0f172a;padding-top:4px;font-size:11px}
    </style></head><body>
      <div class="top"><div><h1>PT WASCHEN ALORA INDONESIA</h1><div style="color:#64748b">Alora Group Indonesia</div></div><div><div class="t">FAKTUR PEMBELIAN</div><div style="text-align:right"><b>${esc(v.voucher_no)}</b><br>${esc(dmy(v.pay_date))}</div></div></div>
      <div class="g"><div><div class="k">Pembayaran ke</div><b>${esc(v.vendor_name)}</b></div><div><div class="k">Bank / akun kas</div><b>${esc(v.bank_code || "")} ${esc(v.bank_name || "")}</b></div>
      <div><div class="k">Tanggal bayar</div><b>${esc(dmy(v.pay_date))}</b></div><div><div class="k">Jurnal</div><b>${esc(v.entry_no || "-")}</b></div></div>
      <table><thead><tr><th>#</th><th>No. Faktur</th><th>Item</th><th>Tgl Faktur</th><th class="r">Total</th><th class="r">Diskon</th><th class="r">Pembayaran</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="sum">Nilai pembayaran: <b>Rp ${rp(v.amount)}</b></div>
      ${v.note ? `<p><span class="k">Catatan</span><br>${esc(v.note)}</p>` : ""}
      <div class="sig"><div>Dibuat oleh</div><div>Disetujui oleh</div></div>
      <script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body></html>`);
    w.document.close();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 p-5">
          <div><h3 className="text-base font-bold text-slate-800">Surat Faktur Pembelian</h3><p className="text-xs text-slate-400">{v?.voucher_no}</p></div>
          <div className="flex items-center gap-2">
            <button type="button" disabled={!v} onClick={print} className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">Cetak / Save PDF</button>
            <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="overflow-auto p-6">
          {err && <p className="text-xs text-rose-600">{err}</p>}
          {!v && !err && <p className="py-10 text-center text-xs text-slate-400">Memuat...</p>}
          {v && (
            <div className="rounded-2xl border border-slate-200 p-6">
              <div className="flex justify-between border-b-2 border-slate-900 pb-3">
                <div><p className="text-xl font-extrabold text-slate-900">PT WASCHEN ALORA INDONESIA</p><p className="text-sm text-slate-400">Alora Group Indonesia</p></div>
                <div className="text-right"><p className="text-sm font-extrabold tracking-widest text-brand-700">FAKTUR PEMBELIAN</p><p className="font-bold">{v.voucher_no}</p><p className="text-xs text-slate-400">{dmy(v.pay_date)}</p></div>
              </div>
              <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Pembayaran ke</p><p className="font-bold text-slate-800">{v.vendor_name}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Bank / akun kas</p><p className="font-bold text-slate-800">{v.bank_code} {v.bank_name}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Tanggal bayar</p><p className="font-bold text-slate-800">{dmy(v.pay_date)}</p></div>
                <div><p className="text-[10px] font-bold uppercase text-slate-400">Jurnal</p><p className="font-bold text-slate-800">{v.entry_no || "-"}</p></div>
              </div>
              <div className="mt-4 overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50"><tr>{["#", "No. Faktur", "Item", "Tgl Faktur", "Total", "Diskon", "Pembayaran"].map((h, i) => <th key={h} className={cn(thCls, i >= 4 && "text-right")}>{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((l, i) => (
                      <tr key={l.id}><td className="px-3 py-2 text-slate-400">{i + 1}</td><td className="px-3 py-2 font-semibold">{l.invoice_no}</td><td className="px-3 py-2">{l.item_name || "-"}</td><td className="px-3 py-2">{dmy(l.invoice_date)}</td><td className="px-3 py-2 text-right tabular-nums">{rp(l.total)}</td><td className="px-3 py-2 text-right tabular-nums">{rp(l.discount)}</td><td className="px-3 py-2 text-right font-bold tabular-nums">{rp(l.pay_amount)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-right text-sm">Nilai pembayaran <b className="ml-2 text-lg text-brand-700">Rp {rp(v.amount)}</b></p>
              {v.note && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">{v.note}</p>}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function Faktur() {
  const date = useDateFilter("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [suratId, setSuratId] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => { document.title = "Faktur Pembelian | Alora Finance"; }, []);
  useEffect(() => { const t = setTimeout(() => setSearch(searchInput.trim()), 400); return () => clearTimeout(t); }, [searchInput]);

  const load = useCallback(async () => {
    if (!date.ready) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (date.mode !== "all") { qs.set("date_from", date.from); qs.set("date_to", date.to); }
      setRows((await api(`/finance-ho/purchasing/voucher-lines?${qs}`)).data || []);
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
        {creating && <FakturForm onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); setNotice(r.message); load(); }} />}
        {suratId && <SuratModal id={suratId} onClose={() => setSuratId(null)} />}

        <PageHeader
          title="Faktur Pembelian"
          subtitle="Pembayaran ke vendor atas faktur pembelian. Tersimpan di alfi dan dijurnal otomatis."
        >
          <PrimaryButton icon={HiOutlinePlus} onClick={() => setCreating(true)}>Buat Faktur</PrimaryButton>
          <RefreshButton onClick={load} spinning={loading} />
        </PageHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <SearchBox value={searchInput} onChange={setSearchInput} placeholder="Cari nama item..." />
          <DateFilter f={date} />
        </div>

        {notice && (
          <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
            <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
        )}
        {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center"><HiOutlineDocumentText className="h-10 w-10 text-slate-300" /><p className="text-sm text-slate-400">{loading ? "Memuat..." : "Belum ada faktur pembelian."}</p></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 bg-slate-50"><tr>
                  {["No. Faktur", "Nama Item", "Tgl Faktur", "Total Faktur", "Terutang", "Bayar", "Diskon", "Pembayaran"].map((h, i) => (
                    <th key={h} className={cn(thCls, i <= 1 ? "text-left" : "text-center")}>{h}</th>
                  ))}
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.id} onClick={() => setSuratId(r.voucher_id)} className="cursor-pointer hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-700">{r.invoice_no}</p>
                        <p className="max-w-[240px] truncate text-[10px] text-slate-400">{r.vendor_name}</p>
                      </td>
                      <td className="max-w-[260px] truncate px-3 py-2.5 text-slate-700" title={r.item_name || ""}>{r.item_name || "-"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-center tabular-nums text-slate-500">{dmy(r.invoice_date)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{rp(r.total)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">{n(r.outstanding) ? rp(r.outstanding) : "-"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">-</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">{n(r.discount) ? rp(r.discount) : "-"}</td>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums text-brand-700">{rp(r.pay_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="ml-auto grid w-full max-w-md grid-cols-2 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white text-xs shadow-sm">
          <div className="px-4 py-2.5"><p className="text-slate-400">Nilai pembayaran</p><p className="text-right text-base font-extrabold tabular-nums">Rp {rp(rows.reduce((a, r) => a + n(r.pay_amount), 0))}</p></div>
          <div className="px-4 py-2.5"><p className="text-slate-400">Faktur dibayar</p><p className="text-right text-base font-extrabold tabular-nums">Rp {rp(rows.reduce((a, r) => a + n(r.pay_amount), 0))}</p></div>
        </div>
      </div>
    </FinanceOnly>
  );
}
