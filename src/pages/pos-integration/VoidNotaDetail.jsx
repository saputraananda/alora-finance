import { useEffect, useState } from "react";
import {
  HiOutlineArrowLeft,
  HiOutlineBuildingStorefront,
  HiOutlineCalendarDays,
  HiOutlineCheck,
  HiOutlineChevronDown,
  HiOutlineClipboardDocument,
  HiOutlineClock,
  HiOutlineExclamationTriangle,
  HiOutlineKey,
  HiOutlinePhoto,
  HiOutlineQrCode,
  HiOutlineSparkles,
  HiOutlineTruck,
  HiOutlineUser,
} from "react-icons/hi2";
import { api } from "../../lib/api";
import ConfirmModal from "../../components/ui/ConfirmModal";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const when = (d) => {
  const s = String(d || "");
  if (s.length < 16) return "-";
  return `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1] || ""} ${s.slice(0, 4)}, ${s.slice(11, 13)}.${s.slice(14, 16)}`;
};

// Tahap pengerjaan seperti di SuperApp: status item dipetakan ke satu tahap.
const FLOW = [
  { key: "Antrean", label: "Antrean", match: ["Antrean", "Diterima"] },
  { key: "Cuci", label: "Cuci", match: ["Pencucian", "Proses Cuci"] },
  { key: "Setrika", label: "Setrika", match: ["Penyetrikaan", "Proses Setrika"] },
  { key: "Kemas", label: "Kemas", match: ["Pengemasan", "Proses Packing"] },
  { key: "Siap", label: "Siap", match: ["Siap Diambil", "Siap Diantar", "Sedang Diantar", "Delivery"] },
  { key: "Selesai", label: "Selesai", match: ["Selesai"] },
];
const STATUS_TONE = {
  Antrean: "border-slate-200 bg-slate-100 text-slate-700",
  Pencucian: "border-sky-200 bg-sky-50 text-sky-700",
  Penyetrikaan: "border-violet-200 bg-violet-50 text-violet-700",
  Pengemasan: "border-amber-200 bg-amber-50 text-amber-800",
  "Siap Diambil": "border-brand-200 bg-brand-50 text-brand-700",
  "Siap Diantar": "border-teal-200 bg-teal-50 text-teal-700",
  "Sedang Diantar": "border-orange-200 bg-orange-50 text-orange-700",
  Selesai: "border-success-300 bg-success-100 text-success-800",
  Dibatalkan: "border-rose-200 bg-rose-50 text-rose-700",
};
const statusTone = (s) => STATUS_TONE[s] || "border-slate-200 bg-slate-100 text-slate-600";

function PayBadge({ status, onDark }) {
  const s = status || "Outstanding";
  const light = {
    Lunas: "border-success-200 bg-success-50 text-success-700",
    DP: "border-amber-200 bg-amber-50 text-amber-800",
    Outstanding: "border-rose-200 bg-rose-50 text-rose-700",
  };
  const dark = {
    Lunas: "border-success-300/40 bg-success-400/20 text-success-100",
    DP: "border-amber-300/40 bg-amber-400/20 text-amber-100",
    Outstanding: "border-rose-300/40 bg-rose-400/20 text-rose-100",
  };
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold", (onDark ? dark : light)[s] || (onDark ? dark.Outstanding : light.Outstanding))}>
      <HiOutlineExclamationTriangle className="h-3 w-3" />
      {s}
    </span>
  );
}

function CopyBtn({ text, light }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      title="Salin"
      onClick={async () => {
        try { await navigator.clipboard.writeText(String(text)); setOk(true); setTimeout(() => setOk(false), 1200); } catch { /* abaikan */ }
      }}
      className={cn("flex h-6 w-6 items-center justify-center rounded-md border transition", light ? "border-white/20 bg-white/10 text-white hover:bg-white/20" : "border-slate-200 text-slate-500 hover:bg-slate-50")}
    >
      {ok ? <HiOutlineCheck className="h-3 w-3" /> : <HiOutlineClipboardDocument className="h-3 w-3" />}
    </button>
  );
}

const Card = ({ title, icon: Icon, right, children, className }) => (
  <section className={cn("overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm", className)}>
    {title && (
      <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
          {Icon && <Icon className="h-4 w-4 text-brand-800" />}
          {title}
        </h3>
        {right}
      </header>
    )}
    {children}
  </section>
);

const InfoRow = ({ icon: Icon, label, children }) => (
  <div className="flex items-start gap-3 border-b border-slate-100 py-3 last:border-0">
    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Icon className="h-4 w-4" /></span>
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-0.5 text-sm font-bold text-slate-900">{children}</div>
    </div>
  </div>
);

const Mini = ({ label, value, tone }) => (
  <div className={cn("min-w-0 rounded-xl px-3 py-2", tone)}>
    <p className="text-[9px] font-bold uppercase tracking-wider opacity-70">{label}</p>
    <p className="truncate text-xs font-extrabold tabular-nums">Rp {rp(value)}</p>
  </div>
);

// approval di POS: 1 = disetujui, 2 = ditolak, selain itu menunggu
export const approvalLabel = (v) => (Number(v) === 1 ? "Disetujui" : Number(v) === 2 ? "Ditolak" : "Menunggu");

export const approvalTone = (v) => (Number(v) === 1 ? "bg-emerald-50 text-emerald-700" : Number(v) === 2 ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700");

// Halaman detail nota void, tampilan mengikuti halaman detail nota di SuperApp.
export default function VoidNotaDetail({ id, row, onBack, onDecided }) {
  const [notes, setNotes] = useState("");
  const [ask, setAsk] = useState(null); // "approve" | "reject"
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const decide = async () => {
    setBusy(true);
    setFail("");
    try {
      await api(`/finance-ho/pos/voids/${id}/${ask}`, { method: "POST", body: JSON.stringify({ notes }) });
      onDecided();
    } catch (e) {
      setFail(e.message);
      setAsk(null);
    } finally {
      setBusy(false);
    }
  };
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const [img, setImg] = useState(null);

  useEffect(() => {
    let alive = true;
    setD(null);
    setErr("");
    api(`/finance-ho/pos/nota/${id}`).then((r) => alive && setD(r)).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [id]);

  const n = d?.nota;
  const items = d?.items || [];
  const total = Number(n?.grand_total) || 0;
  const paid = Number(n?.paid_amount) || 0;
  const sisa = Math.max(0, total - paid);
  const pct = total > 0 ? Math.min(100, (paid / total) * 100) : 0;
  const counts = FLOW.map((s) => items.filter((i) => s.match.includes(i.item_work_status || "Antrean")).length);
  const work = Math.round(Number(n?.work_status) || 0);

  return (
    <div className="space-y-4">
      {img && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={() => setImg(null)}>
          <img src={img} alt="Bukti" className="max-h-full max-w-full rounded-xl" />
        </div>
      )}

      <ConfirmModal
        open={Boolean(ask)}
        tone={ask === "approve" ? "success" : "warning"}
        title={ask === "approve" ? "Setujui hapus nota?" : "Tolak pengajuan hapus?"}
        desc={ask === "approve" ? "Nota dibatalkan di POS. Keputusan ini tidak bisa diubah dari sini." : "Nota aktif kembali dan dihitung lagi sebagai pendapatan."}
        confirmLabel={ask === "approve" ? "Setujui" : "Tolak"}
        loading={busy}
        onClose={() => !busy && setAsk(null)}
        onConfirm={decide}
      />

      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-brand-800">
        <HiOutlineArrowLeft className="h-4 w-4" /> Kembali ke daftar Void Nota
      </button>

      {err && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</p>}
      {!n && !err && <p className="py-16 text-center text-sm text-slate-400">Memuat rincian nota...</p>}

      {n && (
        <>
          <div className="rounded-3xl bg-gradient-to-br from-brand-950 via-brand-800 to-brand-700 px-5 py-5 text-white shadow-lg">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-mono text-2xl font-black tracking-wide">{n.order_no}</h2>
              <CopyBtn text={n.order_no} light />
              {n.access_code && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 py-1 pl-2.5 pr-1.5 text-[11px] font-bold">
                  <HiOutlineKey className="h-3 w-3" /> PIN <span className="font-mono tracking-widest">{n.access_code}</span>
                  <CopyBtn text={n.access_code} light />
                </span>
              )}
              <span className="ml-auto rounded-full border border-rose-200/50 bg-rose-500/30 px-3 py-1 text-[11px] font-black uppercase tracking-wider">Void · diajukan hapus</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-white/90">
              <span className="inline-flex items-center gap-1.5"><HiOutlineUser className="h-3.5 w-3.5" />{n.customer_name}</span>
              <span className="inline-flex items-center gap-1.5"><HiOutlineBuildingStorefront className="h-3.5 w-3.5" />{n.outlet_full_name || n.outlet_name}</span>
              <span className="inline-flex items-center gap-1.5"><HiOutlineCalendarDays className="h-3.5 w-3.5" />{when(n.order_date)}</span>
              <PayBadge status={n.payment_status} onDark />
            </div>
          </div>

          {row && (row.reason || row.approval) && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
              <p className="font-extrabold">Pengajuan hapus nota · {approvalLabel(row.approval)}</p>
              {row.reason && <p className="mt-1 whitespace-pre-line text-rose-800">{row.reason}</p>}
              {row.requested_at && <p className="mt-1 text-[11px] text-rose-700/80">Diajukan {when(row.requested_at)}</p>}
              {approvalLabel(row.approval) === "Menunggu" && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="Catatan (opsional)" className="min-w-[200px] flex-1 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs text-slate-700 outline-none focus:border-brand-600" />
                  <button type="button" onClick={() => setAsk("reject")} className="rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100">Tolak</button>
                  <button type="button" onClick={() => setAsk("approve")} className="rounded-xl bg-success-600 px-4 py-2 text-xs font-bold text-white hover:bg-success-700">Setujui</button>
                </div>
              )}
              {fail && <p className="mt-2 font-semibold text-rose-700">{fail}</p>}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
            {/* Kolom kiri */}
            <div className="space-y-4">
              <Card
                title="QR nota"
                icon={HiOutlineQrCode}
                right={
                  <button type="button" onClick={() => setQrOpen((v) => !v)} className="text-slate-400 hover:text-slate-700">
                    <HiOutlineChevronDown className={cn("h-4 w-4 transition", qrOpen && "rotate-180")} />
                  </button>
                }
              >
                {qrOpen && (
                  <div className="space-y-1 px-4 py-3 text-xs text-slate-500">
                    {n.tracking_url ? <a href={n.tracking_url} target="_blank" rel="noreferrer" className="break-all font-semibold text-brand-800 underline">{n.tracking_url}</a> : <p>Tautan lacak tidak tersedia di alfi.</p>}
                  </div>
                )}
              </Card>

              <Card>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total tagihan</p>
                      <p className="mt-1 text-2xl font-black tracking-tight text-slate-900">Rp {rp(total)}</p>
                    </div>
                    <PayBadge status={n.payment_status} />
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} /></div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-success-50 px-3 py-2"><p className="text-[9px] font-bold uppercase text-success-700">Dibayar</p><p className="text-xs font-extrabold text-success-900">Rp {rp(paid)}</p></div>
                    <div className="rounded-xl bg-rose-50 px-3 py-2"><p className="text-[9px] font-bold uppercase text-rose-700">Sisa</p><p className="text-xs font-extrabold text-rose-800">Rp {rp(sisa)}</p></div>
                  </div>
                </div>
              </Card>

              <Card title="Info nota" icon={HiOutlineUser}>
                <div className="px-4">
                  <InfoRow icon={HiOutlineUser} label="Pelanggan">
                    <p>{n.customer_name}</p>
                    {n.customer_phone && <p className="mt-0.5 font-mono text-xs font-medium text-slate-500">{n.customer_phone}</p>}
                  </InfoRow>
                  <InfoRow icon={HiOutlineSparkles} label="Layanan">
                    <p>{[n.order_category, n.speed_name].filter(Boolean).join(" · ") || "-"}</p>
                    {n.parfume_name && <p className="mt-0.5 text-xs font-medium text-slate-500">Aroma {n.parfume_name}</p>}
                  </InfoRow>
                  <InfoRow icon={HiOutlineClock} label="Tanggal bayar">
                    <p>{n.paid_at ? when(n.paid_at) : "Belum dibayar"}</p>
                  </InfoRow>
                  <InfoRow icon={HiOutlineTruck} label="Pengambilan">
                    <p>{n.is_delivery ? "Diantar" : "Ambil di outlet"}</p>
                    {n.is_delivery && n.delivery_address && <p className="mt-0.5 text-xs font-medium text-slate-500">{n.delivery_address}</p>}
                  </InfoRow>
                  <InfoRow icon={HiOutlineUser} label="Kasir"><p>{n.cashier || "-"}</p></InfoRow>
                </div>
              </Card>

              <Card title="Riwayat pembayaran" icon={HiOutlineClock}>
                <div className="space-y-3 p-4">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <Mini label="Tagihan" value={total} tone="bg-slate-100 text-slate-800" />
                    <Mini label="Dibayar" value={paid} tone="bg-success-50 text-success-800" />
                    <Mini label="Sisa" value={sisa} tone="bg-rose-50 text-rose-700" />
                  </div>
                  {(d.payments || []).length === 0 ? (
                    <p className="text-xs text-slate-400">Belum ada pembayaran.</p>
                  ) : (
                    <ul className="space-y-2.5">
                      {d.payments.map((p) => (
                        <li key={p.id} className="flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900">{p.log_type}{p.payment_method ? ` · ${p.payment_method}` : ""}</p>
                            <p className="text-[11px] text-slate-500">{p.cashier || "-"}</p>
                            <p className="text-[10px] text-slate-400">{when(p.at)}</p>
                          </div>
                          <p className="shrink-0 font-bold tabular-nums text-slate-500">Rp {rp(p.amount)}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(d.proofs || []).length > 0 && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {d.proofs.map((p, i) => (
                        <button key={i} type="button" onClick={() => p.url && setImg(p.url)} className="overflow-hidden rounded-xl border border-slate-200 text-left">
                          {p.url ? <img src={p.url} alt={p.label} className="h-24 w-full object-cover" loading="lazy" /> : <div className="flex h-24 items-center justify-center bg-slate-50 text-slate-300"><HiOutlinePhoto className="h-6 w-6" /></div>}
                          <p className="truncate px-2 py-1 text-[10px] text-slate-500">{p.label}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            </div>

            {/* Kolom kanan */}
            <div className="space-y-4">
              <Card>
                <div className="p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900">Progres pengerjaan</h3>
                      <p className="text-[11px] text-slate-400">Jumlah item di tiap tahap</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-800" style={{ width: `${work}%` }} /></div>
                      <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-black text-brand-800">{work}%</span>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {FLOW.map((s, i) => (
                      <div key={s.key} className={cn("rounded-xl border px-2 py-2 text-center", counts[i] > 0 ? "border-brand-800/40 bg-brand-50/60" : "border-slate-200 bg-slate-50/60")}>
                        <p className={cn("text-[10px] font-extrabold uppercase tracking-wider", counts[i] > 0 ? "text-brand-800" : "text-slate-400")}>{s.label}</p>
                        <p className={cn("text-lg font-black", counts[i] > 0 ? "text-slate-900" : "text-slate-300")}>{counts[i]}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>

              <Card title="Item" icon={HiOutlineSparkles} right={<span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500">{items.length}</span>}>
                <div className="space-y-2 p-4">
                  {items.length === 0 && <p className="text-xs text-slate-400">Tidak ada item.</p>}
                  {items.map((i, idx) => (
                    <div key={i.id || idx} className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-xs font-black text-brand-800">{idx + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-extrabold text-slate-900">
                          {i.service_name}
                          {i.service_code && <span className="ml-1.5 font-mono text-[10px] font-medium text-slate-400">{i.service_code}</span>}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {i.qty} {i.unit || ""} · Rp {rp(i.unit_price)}
                          {i.is_cleanox && <span className="ml-1.5 rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-black text-sky-700">CLEANOX</span>}
                        </p>
                      </div>
                      <span className={cn("shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-bold", statusTone(i.item_work_status || "Antrean"))}>{i.item_work_status || "Antrean"}</span>
                      <p className="hidden shrink-0 text-sm font-extrabold tabular-nums text-slate-900 sm:block">Rp {rp(i.subtotal)}</p>
                    </div>
                  ))}
                  {items.length > 0 && (
                    <div className="space-y-1 border-t border-dashed border-slate-200 pt-3 text-xs text-slate-500">
                      <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">Rp {rp(n.subtotal)}</span></div>
                      {Number(n.speed_surcharge) > 0 && <div className="flex justify-between"><span>Biaya kecepatan</span><span className="tabular-nums">Rp {rp(n.speed_surcharge)}</span></div>}
                      {Number(n.discount_amount) > 0 && <div className="flex justify-between"><span>Diskon{n.discount_notes ? ` (${n.discount_notes})` : ""}</span><span className="tabular-nums">- Rp {rp(n.discount_amount)}</span></div>}
                      <div className="flex justify-between text-sm font-black text-slate-900"><span>Total</span><span className="tabular-nums">Rp {rp(total)}</span></div>
                    </div>
                  )}
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
