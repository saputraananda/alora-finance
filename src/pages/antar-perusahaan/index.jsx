import { useCallback, useEffect, useState } from "react";
import { HiOutlineChevronDown, HiOutlineChevronRight } from "react-icons/hi2";
import { api } from "../../lib/api";
import { getBusiness } from "../../lib/business";
import PageHeader, { RefreshButton } from "../../components/ui/PageHeader";
import { DetailJurnalModal } from "../../components/DetailJurnalModal";

// ════════════════════════════════════════════════════════════════════════════
// Antar Perusahaan — tagihan bulanan Cleanox ↔ Waschen (Tahap 7, aiAgent/cleanox.md).
// Finance klik "Buat jurnal" per komponen → jurnal dibuat di buku Waschen dan/atau Cleanox sekaligus.
// Aturan jurnal: api/controllers/afiliasi/afiliasi.controller.js
// ════════════════════════════════════════════════════════════════════════════

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dmy = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "-");
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const monthName = (m) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : "");

// Bawaan: bulan lalu (bulan berjalan belum bisa dijurnal)
const lastMonth = () => {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

const STATUS = {
  SUDAH: { label: "Sudah dijurnal", cls: "bg-success-50 text-success-700 border-success-200", hint: "Jurnal sudah dibuat dan sama dengan hitungan sekarang." },
  BELUM: { label: "Belum dijurnal", cls: "bg-sky-50 text-sky-700 border-sky-200", hint: "Klik Buat jurnal." },
  BERUBAH: { label: "Data berubah", cls: "bg-amber-50 text-amber-800 border-amber-200", hint: "Hitungan sekarang beda dengan jurnal. Klik Perbarui jurnal: jurnal lama dibalik, lalu dibuat ulang." },
  TERKUNCI: { label: "Tanggal dikunci", cls: "bg-slate-100 text-slate-600 border-slate-200", hint: "Tanggal jurnal sudah dikunci di Pengaturan › Kunci Tanggal." },
  PERLU_DICEK: { label: "Perlu dicek", cls: "bg-rose-50 text-rose-700 border-rose-200", hint: "Pemetaan akun belum lengkap." },
  KOSONG: { label: "Tidak ada", cls: "bg-slate-50 text-slate-400 border-slate-200", hint: "Tidak ada transaksi bulan ini." },
  BULAN_BERJALAN: { label: "Bulan berjalan", cls: "bg-slate-100 text-slate-600 border-slate-200", hint: "Jurnal dibuat setelah bulan selesai." },
  BELUM_AKTIF: { label: "Belum aktif", cls: "bg-slate-100 text-slate-500 border-slate-200", hint: "Tanggal mulai jurnal Cleanox belum diatur." },
};

function Badge({ k }) {
  const s = STATUS[k] || { label: k, cls: "bg-slate-100 text-slate-600 border-slate-200" };
  return <span title={s.hint} className={cn("whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", s.cls)}>{s.label}</span>;
}

// Kartu saldo: angka buku Cleanox vs cerminannya di buku Waschen
function BalanceCard({ label, cleanox, waschen, hint }) {
  const diff = cleanox != null && waschen != null ? Math.round((cleanox - waschen) * 100) / 100 : null;
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-800">Rp {rp(cleanox)}</p>
      <p className="text-[11px] text-slate-400">{hint}</p>
      <p className={cn("mt-1 text-[11px] font-semibold", diff ? "text-amber-700" : "text-success-700")}>
        {diff ? `Buku Waschen Rp ${rp(waschen)} · selisih Rp ${rp(Math.abs(diff))}` : "✓ Sama dengan buku Waschen"}
      </p>
    </div>
  );
}

function ComponentRow({ c, month, business, onDone, onOpenJournal }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const canPost = ["BELUM", "BERUBAH"].includes(c.status);

  const post = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api("/finance-ho/afiliasi/journal", { method: "POST", body: JSON.stringify({ month, component: c.component }) });
      setMsg({ ok: true, text: r.message });
      onDone();
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const hasLines = c.books.some((b) => b.lines.length);
  return (
    <>
      <tr className="align-top">
        <td className="px-3 py-3">
          <button type="button" onClick={() => setOpen(!open)} disabled={!hasLines} className="flex items-start gap-1.5 text-left disabled:cursor-default">
            {hasLines ? (open ? <HiOutlineChevronDown className="mt-0.5 h-3.5 w-3.5 text-slate-400" /> : <HiOutlineChevronRight className="mt-0.5 h-3.5 w-3.5 text-slate-400" />) : <span className="w-3.5" />}
            <span>
              <span className="block font-bold text-slate-800">{c.label}</span>
              {c.component === "TRANSFER_BCA" && c.count > 0 && <span className="text-[10px] text-slate-400">{c.count} pembayaran · jurnal per pembayaran, tanggal bayar</span>}
            </span>
          </button>
          {c.issues.map((t) => <p key={t} className="ml-5 mt-1 text-[11px] text-rose-600">{t}</p>)}
        </td>
        <td className="px-3 py-3 text-right font-bold tabular-nums text-slate-800">{c.amount ? rp(c.amount) : "-"}</td>
        <td className="px-3 py-3">
          <div className="space-y-1">
            {c.books.length === 0 && <span className="text-slate-300">—</span>}
            {c.books.map((b) => (
              <div key={b.book} className="flex flex-wrap items-center gap-1.5">
                <span className="w-16 text-[11px] font-semibold text-slate-500">{b.name}</span>
                <Badge k={["BELUM_AKTIF", "BULAN_BERJALAN"].includes(c.status) && b.status === "BELUM" ? c.status : b.status} />
                {b.entries.slice(0, 3).map((e) =>
                  b.book === business ? (
                    <button key={e.id} type="button" onClick={() => onOpenJournal(e.id)} className="font-mono text-[10px] font-bold text-brand-700 hover:underline">{e.entry_no}</button>
                  ) : (
                    <span key={e.id} title={`Buka bisnis ${b.name} untuk melihat jurnal ini`} className="font-mono text-[10px] text-slate-400">{e.entry_no}</span>
                  ),
                )}
                {b.entries.length > 3 && <span className="text-[10px] text-slate-400">+{b.entries.length - 3}</span>}
              </div>
            ))}
          </div>
        </td>
        <td className="px-3 py-3 text-right">
          {canPost && (
            <button type="button" disabled={busy} onClick={post} className="h-8 whitespace-nowrap rounded-lg bg-brand-600 px-3 text-[11px] font-bold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? "Memproses..." : c.status === "BERUBAH" ? "Perbarui jurnal" : "Buat jurnal"}
            </button>
          )}
        </td>
      </tr>
      {msg && (
        <tr>
          <td colSpan={4} className="px-3 pb-3">
            <p className={cn("rounded-xl border p-2.5 text-xs", msg.ok ? "border-success-200 bg-success-50 text-success-700" : "border-rose-200 bg-rose-50 text-rose-700")}>{msg.text}</p>
          </td>
        </tr>
      )}
      {open && hasLines && (
        <tr>
          <td colSpan={4} className="bg-slate-50/60 px-3 pb-3 pt-1">
            <div className="grid gap-2 md:grid-cols-2">
              {c.books.filter((b) => b.lines.length).map((b) => (
                <div key={b.book} className="overflow-hidden rounded-xl border border-slate-200 bg-white text-[11px]">
                  <p className="border-b border-slate-100 px-3 py-1.5 font-bold text-slate-600">Buku {b.name}</p>
                  <table className="w-full">
                    <tbody className="divide-y divide-slate-50">
                      {b.lines.map((l, i) => (
                        <tr key={i}>
                          <td className="px-3 py-1.5 text-slate-600"><span className="mr-1.5 font-mono text-slate-400">{l.account_code}</span>{l.account_name}</td>
                          <td className="w-24 px-3 py-1.5 text-right tabular-nums text-slate-700">{l.debit ? rp(l.debit) : ""}</td>
                          <td className="w-24 px-3 py-1.5 text-right tabular-nums text-slate-700">{l.credit ? rp(l.credit) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">Kolom kiri debit, kanan kredit. Tanggal jurnal: akhir bulan.</p>
          </td>
        </tr>
      )}
    </>
  );
}

const TABS = [
  { id: "notes", label: "Nota bagi hasil" },
  { id: "payments", label: "Pembayaran Cleanox" },
  { id: "mixed", label: "Pengajuan campuran" },
];
const KIND = { COMPENSATION: "Compensation", E_PAYMENT: "Saldo E-Payment", TRANSFER_BCA: "Transfer BCA" };

function DetailTabs({ data }) {
  const [tab, setTab] = useState("notes");
  const count = { notes: data.notes.length, payments: data.payments.length, mixed: data.mixed.length };
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap gap-1 border-b border-slate-100 bg-slate-50 p-1.5">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} className={cn("rounded-lg px-3 py-1.5 text-xs font-bold", tab === t.id ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-800")}>
            {t.label} <span className="ml-0.5 text-slate-400">{count[t.id]}</span>
          </button>
        ))}
      </div>
      <div className="max-h-[420px] overflow-auto">
        {tab === "notes" && (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-100 bg-white">
              <tr><th className={th}>Tgl lunas</th><th className={th}>No. nota</th><th className={th}>Outlet</th><th className={cn(th, "text-right")}>Total nota</th><th className={cn(th, "text-right")}>Item Cleanox</th><th className={cn(th, "text-right")}>Setelah diskon</th><th className={cn(th, "text-right")}>70% Cleanox</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.notes.length === 0 ? <tr><td colSpan={7} className="py-8 text-center text-slate-400">Tidak ada nota Cleanox by Waschen yang lunas bulan ini.</td></tr> : data.notes.map((n) => (
                <tr key={n.id}>
                  <td className="px-3 py-2 tabular-nums text-slate-500">{dmy(n.date)}</td>
                  <td className="px-3 py-2 font-mono font-bold text-slate-700">{n.order_no}</td>
                  <td className="px-3 py-2 text-slate-600">{n.outlet}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{rp(n.grand_total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{rp(n.cleanox_subtotal)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{rp(n.base)}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-800">{rp(n.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "payments" && (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-100 bg-white">
              <tr><th className={th}>Tgl jurnal Cleanox</th><th className={th}>Tgl bayar</th><th className={th}>No. nota</th><th className={th}>Customer</th><th className={th}>Metode</th><th className={cn(th, "text-right")}>Nominal</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.payments.length === 0 ? <tr><td colSpan={6} className="py-8 text-center text-slate-400">Tidak ada pembayaran Compensation, E-Payment, atau Transfer BCA yang sudah dijurnal di buku Cleanox bulan ini.</td></tr> : data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 tabular-nums text-slate-500">{dmy(p.journal_date)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-500">{dmy(p.paid_date)}</td>
                  <td className="px-3 py-2 font-mono font-bold text-slate-700">{p.transaction_no}</td>
                  <td className="px-3 py-2 text-slate-600">{p.customer_name || "-"}</td>
                  <td className="px-3 py-2 text-slate-600">{KIND[p.kind] || p.method}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-800">{rp(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "mixed" && (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-100 bg-white">
              <tr><th className={th}>Tanggal</th><th className={th}>Pengajuan</th><th className={th}>Dibayar</th><th className={cn(th, "text-right")}>Porsi ditalangi</th><th className={th}>Porsi di buku lain</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.mixed.length === 0 ? <tr><td colSpan={5} className="py-8 text-center text-slate-400">Tidak ada pengajuan campuran bulan ini.</td></tr> : data.mixed.map((m) => (
                <tr key={`${m.payer}-${m.entry_no}`}>
                  <td className="px-3 py-2 tabular-nums text-slate-500">{dmy(m.entry_date)}</td>
                  <td className="px-3 py-2"><p className="font-mono font-bold text-slate-700">{m.pr_code}</p><p className="max-w-[320px] truncate text-[10px] text-slate-400" title={m.description}>{m.description}</p></td>
                  <td className="px-3 py-2 text-slate-600">{m.payer_name}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-800">{rp(m.amount)}</td>
                  <td className="px-3 py-2">
                    {m.af_done
                      ? <span className="text-[11px] font-bold text-success-700">✓ {m.entry_no}-AF</span>
                      : <span className="text-[11px] text-amber-700">Belum — buka bisnis {m.other_name} › Pengajuan › Jurnalkan porsi</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function AntarPerusahaan() {
  const business = getBusiness();
  const [month, setMonth] = useState(lastMonth);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [journalId, setJournalId] = useState(null);

  useEffect(() => { document.title = "Alora Finance | Antar Perusahaan"; }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api(`/finance-ho/afiliasi/recap?month=${month}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [month]);
  useEffect(() => { load(); }, [load]);

  const b = data?.balances;
  const monthOpen = data && data.components.some((c) => c.status === "BULAN_BERJALAN");
  return (
    <div className="space-y-5 p-4 sm:p-6">
      <DetailJurnalModal open={!!journalId} journalId={journalId} onClose={() => setJournalId(null)} onChanged={load} />

      <PageHeader title="Antar Perusahaan" subtitle="Tagihan bulanan Cleanox ↔ Waschen · jurnal dibuat di kedua buku sekaligus">
        <label className="flex h-9 items-center gap-1.5 text-xs font-semibold text-slate-500">
          Bulan
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10" />
        </label>
        <RefreshButton onClick={load} spinning={loading} />
      </PageHeader>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
      {data && !data.start_date && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <p className="text-sm font-extrabold text-amber-900">Jurnal antar perusahaan belum aktif</p>
          <p className="mt-0.5 text-xs text-amber-800">Tanggal mulai pembukuan Cleanox belum diatur (bisnis Cleanox › Transaksi Pendapatan). Angka bagi hasil di bawah hanya pratinjau.</p>
        </div>
      )}
      {monthOpen && <p className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">{monthName(month)} belum selesai. Angka masih bisa bertambah; jurnal dibuat setelah {dmy(data.month_end)}.</p>}

      {b && (
        <div className="grid gap-3 md:grid-cols-3">
          <BalanceCard label="Piutang Cleanox ke Waschen" cleanox={b.cleanox.piutang} waschen={b.waschen.utang} hint={`Saldo s/d ${dmy(b.as_of)} · Piutang Afiliasi Cleanox`} />
          <BalanceCard label="Utang Cleanox ke Waschen" cleanox={b.cleanox.utang} waschen={b.waschen.piutang} hint={`Saldo s/d ${dmy(b.as_of)} · pengajuan yang ditalangi Waschen`} />
          <div className="rounded-2xl border border-brand-200 bg-brand-50/50 px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-brand-700/70">Saldo bersih</p>
            <p className="mt-0.5 text-lg font-extrabold tracking-tight text-brand-800">Rp {rp(Math.abs(b.net_cleanox))}</p>
            <p className="text-[11px] text-slate-500">
              {b.net_cleanox > 0 ? "Waschen masih harus membayar Cleanox" : b.net_cleanox < 0 ? "Cleanox masih harus membayar Waschen" : "Tidak ada saldo terbuka"}
            </p>
            {b.net_cleanox !== b.net_waschen && <p className="mt-1 text-[11px] font-semibold text-amber-700">Buku Waschen: Rp {rp(Math.abs(b.net_waschen))}. Ada jurnal yang belum dibuat di salah satu buku.</p>}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr><th className={th}>Komponen · {monthName(month)}</th><th className={cn(th, "text-right")}>Nominal</th><th className={th}>Jurnal per buku</th><th className={th} /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data ? (
                <tr><td colSpan={4} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "-"}</td></tr>
              ) : data.components.map((c) => (
                <ComponentRow key={`${month}-${c.component}`} c={c} month={month} business={business} onDone={load} onOpenJournal={setJournalId} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-[11px] text-slate-500">
          Compensation, E-Payment, dan Transfer BCA diambil dari pembayaran yang sudah dijurnal di buku Cleanox (Transaksi Pendapatan). Bagi hasil = 70% dari nilai item Cleanox setelah diskon, nota lunas bulan ini.
        </p>
      </div>

      {data && <DetailTabs data={data} />}
    </div>
  );
}
