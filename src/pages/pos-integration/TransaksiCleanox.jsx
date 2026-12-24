import { useCallback, useEffect, useState } from "react";
import { HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../lib/api";
import PageSizeSelect from "../../components/ui/PageSizeSelect";
import PageHeader, { FieldDateRange, FieldSelect, RefreshButton, SearchBox } from "../../components/ui/PageHeader";
import { DetailJurnalModal } from "../../components/DetailJurnalModal";

// ════════════════════════════════════════════════════════════════════════════
// Transaksi Pendapatan — CLEANOX (sumber cleanox_pos). Pendapatan dijurnal otomatis saat nota lunas;
// DP dijurnal sebagai Uang Muka Pelanggan. Aturan lengkap: api/controllers/cleanox/cleanox.controller.js
// ════════════════════════════════════════════════════════════════════════════

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dmy = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "-");
const dmyHm = (s) => (s ? `${dmy(s)} ${s.slice(11, 16)}` : "-");
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

const monthRange = () => {
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const pad = (n) => String(n).padStart(2, "0");
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
};

const PAY = {
  lunas: { label: "Lunas", cls: "bg-success-50 text-success-700 border-success-200" },
  dp: { label: "DP", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  belum_lunas: { label: "Belum lunas", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};
const WORK = { Draft: "Draft", Assigned: "Ditugaskan", Waiting_Confirmation: "Menunggu konfirmasi", Scheduled: "Terjadwal", In_Progress: "Dikerjakan", Completed: "Selesai", Cancelled: "Dibatalkan" };

// Keterangan status jurnal — dibuat jelas untuk Finance
const JOURNAL = {
  DIJURNAL: { label: "Sudah dijurnal", cls: "bg-success-50 text-success-700 border-success-200", hint: "Jurnal sudah dibuat dan sama dengan data POS." },
  SIAP: { label: "Siap dijurnal", cls: "bg-sky-50 text-sky-700 border-sky-200", hint: "Akan dijurnal otomatis malam ini, atau jurnalkan sekarang dari rincian nota." },
  MENUNGGU: { label: "Dijurnal malam ini", cls: "bg-slate-100 text-slate-600 border-slate-200", hint: "Transaksi hari ini dijurnal otomatis setelah hari berakhir." },
  PERLU_DICEK: { label: "Perlu dicek", cls: "bg-rose-50 text-rose-700 border-rose-200", hint: "Data nota tidak bisa dijurnal otomatis. Buka rincian untuk melihat alasannya." },
  BERUBAH: { label: "Data berubah", cls: "bg-amber-50 text-amber-800 border-amber-200", hint: "Data POS berbeda dengan jurnal yang sudah dibuat. Buka rincian lalu Perbarui jurnal." },
  TERKUNCI: { label: "Tanggal dikunci", cls: "bg-slate-100 text-slate-600 border-slate-200", hint: "Tanggalnya sudah dikunci di Pengaturan › Kunci Tanggal." },
  BELUM_AKTIF: { label: "Belum aktif", cls: "bg-slate-100 text-slate-500 border-slate-200", hint: "Tanggal mulai jurnal otomatis belum diatur." },
  SEBELUM_MULAI: { label: "Sebelum tgl mulai", cls: "bg-slate-100 text-slate-500 border-slate-200", hint: "Terjadi sebelum tanggal mulai jurnal, tidak dijurnal." },
  TIDAK_PERLU: { label: "Tidak perlu", cls: "bg-slate-50 text-slate-400 border-slate-200", hint: "Nilainya Rp0 (mis. Collaboration), tidak ada yang dijurnal." },
  BELUM_LUNAS: { label: "—", cls: "border-transparent text-slate-300", hint: "Belum ada pembayaran. Pendapatan dijurnal saat nota lunas." },
};

function Badge({ map, k, fallback }) {
  const s = map[k] || { label: fallback || k, cls: "bg-slate-100 text-slate-600 border-slate-200" };
  return <span title={s.hint} className={cn("whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", s.cls)}>{s.label}</span>;
}

function Stat({ label, value, hint, tone }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cn("mt-0.5 text-lg font-extrabold tracking-tight", tone || "text-slate-800")}>{value}</p>
      {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

// Tanggal mulai jurnal otomatis (belum diatur → kartu ajakan; sudah → satu baris keterangan)
function StartDate({ value, onSaved }) {
  const [edit, setEdit] = useState(false);
  const [date, setDate] = useState(value || "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => setDate(value || ""), [value]);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api("/finance-ho/cleanox/journal-settings", { method: "PUT", body: JSON.stringify({ start_date: date }) });
      setMsg({ ok: true, text: r.message });
      setEdit(false);
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const form = (
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
      <button type="button" disabled={!date || busy} onClick={save} className="h-9 rounded-lg bg-brand-600 px-4 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50">
        {busy ? "Menyimpan..." : "Simpan & jurnalkan"}
      </button>
      {value && <button type="button" onClick={() => { setEdit(false); setDate(value); }} className="h-9 px-2 text-xs font-semibold text-slate-500 hover:text-slate-800">Batal</button>}
    </div>
  );

  return (
    <div className="space-y-2">
      {!value ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-amber-900">Jurnal otomatis belum aktif</p>
            <p className="mt-0.5 text-xs text-amber-800">Pilih tanggal mulai pembukuan Cleanox. Nota sebelum tanggal itu tidak dijurnal (masuk lewat saldo awal).</p>
          </div>
          {form}
        </div>
      ) : edit ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
          <p className="text-xs font-semibold text-slate-600">Ubah tanggal mulai jurnal otomatis:</p>
          {form}
          <p className="w-full text-[11px] text-slate-400">Memajukan tanggal tidak menghapus jurnal yang sudah dibuat. Memundurkan tanggal akan menjurnal nota di rentang tambahan.</p>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500">
          Dijurnal otomatis sejak <strong className="text-slate-700">{dmy(value)}</strong> · pendapatan saat lunas, DP sebagai uang muka.{" "}
          <button type="button" onClick={() => setEdit(true)} className="font-bold text-brand-700 hover:underline">Ubah</button>
        </p>
      )}
      {msg && <p className={cn("rounded-xl border p-2.5 text-xs", msg.ok ? "border-success-200 bg-success-50 text-success-700" : "border-rose-200 bg-rose-50 text-rose-700")}>{msg.text}</p>}
    </div>
  );
}

// Rincian satu nota: layanan, pembayaran, jurnal
export function NotaCleanox({ id, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [journalId, setJournalId] = useState(null);

  const load = useCallback(() => {
    setError("");
    return api(`/finance-ho/cleanox/transactions/${id}`).then(setData).catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const t = data?.transaction;
  const actionable = (data?.events || []).filter((e) => ["SIAP", "BERUBAH"].includes(e.status));
  const refresh = actionable.some((e) => e.status === "BERUBAH");

  const post = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api(`/finance-ho/cleanox/transactions/${id}/journal`, { method: "POST" });
      setMsg({ ok: true, text: r.message });
      await load();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    {/* Di luar latar modal nota, supaya klik di modal jurnal tidak ikut menutup modal nota */}
    {journalId && <DetailJurnalModal open journalId={journalId} onClose={() => setJournalId(null)} onReversed={() => { setJournalId(null); load(); onChanged(); }} />}
    <div className="fixed inset-0 z-[900] flex justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-8" onClick={onClose}>
      <div className="my-auto h-fit w-full max-w-3xl rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <p className="font-mono text-sm font-extrabold text-brand-700">{t?.transaction_no || "Memuat..."}</p>
            {t && <p className="mt-0.5 text-xs text-slate-500">{t.customer_name || "-"}{t.customer_phone ? ` · ${t.customer_phone}` : ""} · layanan {dmyHm(t.service_date)}</p>}
          </div>
          <div className="flex items-center gap-2">
            {t && <Badge map={PAY} k={t.payment_status} />}
            <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><HiOutlineXMark className="h-5 w-5" /></button>
          </div>
        </div>

        {error && <p className="m-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        {data && (
          <div className="space-y-5 p-5 text-xs">
            {t.notes && <p className="rounded-xl bg-slate-50 p-3 text-slate-600">{t.notes}</p>}

            <section>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Layanan</p>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full">
                  <tbody className="divide-y divide-slate-100">
                    {data.items.map((i) => (
                      <tr key={i.id}>
                        <td className="px-3 py-2 text-slate-700">{i.service_name}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-500">{Number(i.qty) || 1}{i.meter ? ` × ${Number(i.meter)} m` : ""}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-800">{rp(i.line_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-slate-200 bg-slate-50/60 text-slate-600">
                    {t.discount_amount > 0 && <tr><td colSpan={2} className="px-3 py-1.5 text-right">Diskon</td><td className="px-3 py-1.5 text-right tabular-nums">−{rp(t.discount_amount)}</td></tr>}
                    {t.transport_fee > 0 && <tr><td colSpan={2} className="px-3 py-1.5 text-right">Transport</td><td className="px-3 py-1.5 text-right tabular-nums">{rp(t.transport_fee)}</td></tr>}
                    <tr><td colSpan={2} className="px-3 py-2 text-right font-bold text-slate-800">Tagihan</td><td className="px-3 py-2 text-right font-extrabold tabular-nums text-slate-900">Rp {rp(t.final_amount)}</td></tr>
                  </tfoot>
                </table>
              </div>
            </section>

            <section>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Pembayaran</p>
              {data.payments.length === 0 ? <p className="text-slate-400">Belum ada pembayaran.</p> : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {data.payments.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="text-slate-700">{dmy(p.date)} · {p.method}{p.kind === "dp" && <span className="ml-1.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">DP</span>}</span>
                      <span className="font-semibold tabular-nums text-slate-800">{rp(p.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Jurnal</p>
                {actionable.length > 0 && (
                  <button type="button" disabled={busy} onClick={post} className="rounded-lg bg-brand-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-brand-700 disabled:opacity-50">
                    {busy ? "Memproses..." : refresh ? "Perbarui jurnal" : "Jurnalkan sekarang"}
                  </button>
                )}
              </div>
              {data.events.length === 0 ? (
                <p className="text-slate-400">Belum ada yang dijurnal. Pendapatan dijurnal saat nota lunas; DP dijurnal sebagai uang muka.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.events.map((e) => (
                    <div key={e.key} className="rounded-xl border border-slate-200">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
                        <span className="font-bold text-slate-700">{e.label} · {dmy(e.date)}</span>
                        <span className="flex items-center gap-2">
                          {e.journal && (
                            <button type="button" onClick={() => setJournalId(e.journal.id)} className="font-mono text-[11px] font-bold text-brand-700 hover:underline">{e.journal.entry_no}</button>
                          )}
                          <Badge map={JOURNAL} k={e.status} />
                        </span>
                      </div>
                      {e.issues.length > 0 && <p className="border-b border-slate-100 bg-rose-50/60 px-3 py-2 text-rose-700">{e.issues.join(" · ")}</p>}
                      {e.lines.length > 0 && (
                        <table className="w-full">
                          <tbody className="divide-y divide-slate-50">
                            {e.lines.map((l, i) => (
                              <tr key={i}>
                                <td className="px-3 py-1.5 text-slate-600"><span className="font-mono text-slate-400">{l.account_code || "?"}</span> {l.account_name || "Akun belum dipetakan"}</td>
                                <td className="w-28 px-3 py-1.5 text-right tabular-nums text-slate-700">{l.debit ? rp(l.debit) : ""}</td>
                                <td className="w-28 px-3 py-1.5 text-right tabular-nums text-slate-700">{l.credit ? rp(l.credit) : ""}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  ))}
                  <p className="text-[10px] text-slate-400">Kolom kiri debit, kanan kredit. Untuk status Data berubah, baris di atas adalah jurnal baru yang akan dibuat; jurnal lama dibalik.</p>
                </div>
              )}
              {msg && <p className={cn("mt-2 rounded-xl border p-2.5", msg.ok ? "border-success-200 bg-success-50 text-success-700" : "border-rose-200 bg-rose-50 text-rose-700")}>{msg.text}</p>}
            </section>
          </div>
        )}
      </div>
    </div>
    </>
  );
}

export default function TransaksiCleanox() {
  const [range, setRange] = useState(monthRange);
  const [paystatus, setPaystatus] = useState("");
  const [journal, setJournal] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);

  useEffect(() => { document.title = "Alora Finance | Transaksi Pendapatan"; }, []);
  useEffect(() => {
    const t = setTimeout(() => { setQ(search); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const p = new URLSearchParams({ from: range.from, to: range.to, page: String(page), limit: String(limit) });
      if (q) p.set("q", q);
      if (paystatus) p.set("paystatus", paystatus);
      if (journal) p.set("journal", journal);
      setData(await api(`/finance-ho/cleanox/transactions?${p}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [range, q, paystatus, journal, page, limit]);
  useEffect(() => { load(); }, [load]);

  const s = data?.summary;
  return (
    <div className="space-y-5 p-4 sm:p-6">
      {open && <NotaCleanox id={open} onClose={() => setOpen(null)} onChanged={load} />}

      <PageHeader title="Transaksi Pendapatan" subtitle="Nota dari POS Cleanox, berdasarkan tanggal layanan" search={<SearchBox value={search} onChange={setSearch} placeholder="Cari nota / nama / no. HP" />}>
        <FieldDateRange from={range.from} to={range.to} onChange={(from, to) => { setRange({ from, to }); setPage(1); }} />
        <FieldSelect label="Status bayar" value={paystatus} onChange={(v) => { setPaystatus(v); setPage(1); }}>
          <option value="">Semua</option>
          <option value="lunas">Lunas</option>
          <option value="dp">DP</option>
          <option value="belum_lunas">Belum lunas</option>
        </FieldSelect>
        <FieldSelect label="Jurnal" value={journal} onChange={(v) => { setJournal(v); setPage(1); }}>
          <option value="">Semua</option>
          <option value="cek">Perlu dicek / berubah</option>
        </FieldSelect>
        <RefreshButton onClick={load} spinning={loading} />
      </PageHeader>

      {data && <StartDate value={data.start_date} onSaved={load} />}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Jumlah nota" value={rp(s.count)} />
          <Stat label="Total tagihan" value={`Rp ${rp(s.total)}`} hint="Tanpa nota dibatalkan" />
          <Stat label="Total dibayar" value={`Rp ${rp(s.paid)}`} hint={s.total - s.paid > 0 ? `Belum terbayar Rp ${rp(s.total - s.paid)}` : "Semua terbayar"} />
          <Stat label="Jurnal perlu dicek" value={rp(s.need_check)} tone={s.need_check ? "text-rose-600" : "text-slate-800"} hint={s.need_check ? "Buka nota untuk melihat alasannya" : "Tidak ada"} />
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr>
                <th className={th}>Tanggal layanan</th><th className={th}>No. nota</th><th className={th}>Customer</th><th className={th}>Pengerjaan</th>
                <th className={cn(th, "text-right")}>Tagihan</th><th className={cn(th, "text-center")}>Status bayar</th><th className={th}>Metode</th><th className={cn(th, "text-center")}>Jurnal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data || data.rows.length === 0 ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada nota pada filter ini."}</td></tr>
              ) : data.rows.map((r) => (
                <tr key={r.id} onClick={() => setOpen(r.id)} className="cursor-pointer hover:bg-brand-50/40">
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-slate-500">{dmyHm(r.service_date)}</td>
                  <td className="px-3 py-2.5 font-mono font-bold text-brand-700">{r.transaction_no}</td>
                  <td className="px-3 py-2.5"><p className="font-bold text-slate-800">{r.customer_name || "-"}</p>{r.customer_phone && <p className="font-mono text-[10px] text-slate-400">{r.customer_phone}</p>}</td>
                  <td className={cn("px-3 py-2.5", r.status === "Cancelled" ? "text-rose-500" : "text-slate-600")}>{WORK[r.status] || r.status}</td>
                  <td className={cn("px-3 py-2.5 text-right font-bold tabular-nums", r.status === "Cancelled" ? "text-slate-300 line-through" : "text-slate-800")}>{rp(r.final_amount)}</td>
                  <td className="px-3 py-2.5 text-center"><Badge map={PAY} k={r.payment_status} /></td>
                  <td className="max-w-[180px] truncate px-3 py-2.5 text-slate-500" title={r.methods || ""}>{r.methods || "-"}</td>
                  <td className="px-3 py-2.5 text-center">
                    {r.journal.status === "DIJURNAL" && r.journal.entries.length === 1
                      ? <span title={JOURNAL.DIJURNAL.hint} className="font-mono text-[10px] font-bold text-success-700">✓ {r.journal.entries[0].entry_no}</span>
                      : <Badge map={JOURNAL} k={r.journal.status} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data?.pagination && (
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-4"><span>{rp(data.pagination.total)} nota</span><PageSizeSelect total={data.pagination.total} value={limit} onChange={(n) => { setLimit(n); setPage(1); }} /></div>
            <div className="flex items-center gap-1.5">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronLeft className="h-4 w-4" /></button>
              <span className="px-1 font-bold text-slate-700">{data.pagination.page} / {data.pagination.totalPages}</span>
              <button type="button" disabled={page >= data.pagination.totalPages} onClick={() => setPage(page + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
