import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HiOutlineBanknotes,
  HiOutlineBuildingStorefront,
  HiOutlineCheckCircle,
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineClock,
  HiOutlinePaperClip,
  HiOutlineUser,
  HiOutlineXCircle,
  HiOutlineXMark,
} from "react-icons/hi2";
import { api } from "../../lib/api";
import ConfirmModal from "../../components/ui/ConfirmModal";
import { filterQuery } from "./FocFilter";

// Frontliner Kasir › Request Hapus Pelunasan.
// Pengajuan kasir POS untuk membatalkan satu pembayaran pada nota (nota tidak dihapus). Setujui membatalkan pembayaran itu di POS (aturan sama dengan SuperApp); Tolak membiarkan pembayaran tetap.

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const when = (d) => {
  const s = String(d || "");
  if (s.length < 16) return "-";
  return `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1] || ""} ${s.slice(0, 4)}, ${s.slice(11, 13)}.${s.slice(14, 16)}`;
};
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

const STATUS = {
  Pending: { label: "Menunggu", Icon: HiOutlineClock, cls: "border-amber-200 bg-amber-50 text-amber-700" },
  Approved: { label: "Disetujui", Icon: HiOutlineCheckCircle, cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  Rejected: { label: "Ditolak", Icon: HiOutlineXCircle, cls: "border-slate-300 bg-slate-100 text-slate-600" },
};
const PAY_LABEL = { Outstanding: "Belum Bayar" };

function StatusBadge({ s }) {
  const m = STATUS[s] || STATUS.Pending;
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold", m.cls)}><m.Icon className="h-3 w-3" />{m.label}</span>;
}

function Attachment({ url }) {
  const [bad, setBad] = useState(false);
  if (!url) return <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-200 text-slate-300"><HiOutlinePaperClip className="h-4 w-4" /></span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="Buka lampiran" className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-400 hover:border-brand-300">
      {bad ? <HiOutlinePaperClip className="h-4 w-4" /> : <img src={url} alt="Lampiran" onError={() => setBad(true)} className="h-full w-full object-cover" />}
    </a>
  );
}

const CARDS = [
  ["", "Total Pengajuan", "all", "Pengajuan hapus pelunasan", HiOutlineBanknotes, "bg-rose-50 text-rose-500", "border-rose-400"],
  ["pending", "Menunggu", "pending", "Perlu keputusan", HiOutlineClock, "bg-amber-50 text-amber-500", "border-amber-400"],
  ["approved", "Disetujui", "approved", "Pembayaran dibatalkan", HiOutlineCheckCircle, "bg-emerald-50 text-emerald-500", "border-emerald-400"],
  ["rejected", "Ditolak", "rejected", "Pembayaran tetap", HiOutlineXCircle, "bg-slate-100 text-slate-500", "border-slate-400"],
];

function Row({ k, v }) {
  return <div><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k}</p><div className="mt-0.5 text-xs text-slate-800">{v}</div></div>;
}

// Rincian satu pengajuan (klik baris)
function DetailModal({ r, onClose, onDecide }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="font-mono text-base font-extrabold text-brand-800">{r.order_no}</h3>
            <p className="text-[11px] text-slate-500">Diajukan {when(r.requested_at)}{r.requested_by ? ` oleh ${r.requested_by}` : ""}</p>
          </div>
          <div className="flex items-center gap-2"><StatusBadge s={r.status} /><button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><HiOutlineXMark className="h-5 w-5" /></button></div>
        </div>
        <div className="space-y-4 overflow-auto px-5 py-4">
          <div className="grid grid-cols-2 gap-4">
            <Row k="Pelanggan" v={<>{r.customer_name}{r.customer_phone && <span className="block text-[11px] text-slate-500">{r.customer_phone}</span>}</>} />
            <Row k="Outlet" v={r.outlet_name} />
            <Row k="Pembayaran dihapus" v={<><b>Rp {rp(r.amount)}</b><span className="block text-[11px] text-slate-500">{r.log_type} · {r.payment_method || "-"}</span></>} />
            <Row k="Dibayar" v={when(r.paid_at)} />
            <Row k="Tagihan nota" v={`Rp ${rp(r.grand_total)}`} />
            <Row k="Status bayar nota" v={<>{PAY_LABEL[r.payment_status] || r.payment_status}{Number(r.paid_amount) > 0 && r.payment_status !== "Lunas" && <span className="block text-[11px] text-slate-500">dibayar Rp {rp(r.paid_amount)}</span>}</>} />
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Alasan</p>
            <p className="mt-1 whitespace-pre-line rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">{r.reason || "—"}</p>
          </div>
          {r.attachment && (
            <a href={r.attachment} target="_blank" rel="noreferrer" className="block"><img src={r.attachment} alt="Lampiran" className="max-h-64 w-full rounded-xl border border-slate-200 object-contain" /></a>
          )}
          {r.status !== "Pending" && (
            <p className="rounded-xl border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
              {r.status === "Approved" ? "Disetujui" : "Ditolak"}{r.reviewed_by ? ` oleh ${r.reviewed_by}` : ""} · {when(r.reviewed_at)}{r.review_notes ? ` — ${r.review_notes}` : ""}
            </p>
          )}
          <p className="text-[10px] text-slate-400">Nota tidak dihapus — hanya pembayaran ini yang dibatalkan bila disetujui.</p>
        </div>
        {r.status === "Pending" && (
          <div className="flex gap-2 border-t border-slate-100 px-5 py-3">
            <button type="button" onClick={() => onDecide("reject")} className="flex-1 rounded-xl border border-slate-300 bg-white py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Tolak</button>
            <button type="button" onClick={() => onDecide("approve")} className="flex-1 rounded-xl bg-brand-700 py-2.5 text-xs font-bold text-white hover:bg-brand-800">Setujui</button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export default function HapusPelunasan({ filter, q, tick }) {
  const [pstatus, setPstatus] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sel, setSel] = useState(null);
  const [decision, setDecision] = useState(null); // { row, mode: "approve" | "reject" }
  const [deciding, setDeciding] = useState(false);
  const [notice, setNotice] = useState("");
  const seq = useRef(0);

  useEffect(() => { setPage(1); }, [q, pstatus]);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const r = await api(`/finance-ho/pos/pay-voids?${filterQuery(filter, { search: q, page, pstatus })}`);
      if (my === seq.current) { setData(r); setError(""); }
    } catch (e) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [filter, q, page, pstatus]);
  useEffect(() => { load(); }, [load, tick]);

  const rows = data?.rows || [];
  const p = data?.pagination;
  const hasAction = rows.some((r) => r.status === "Pending");
  const decide = async () => {
    setDeciding(true);
    try {
      const r = await api(`/finance-ho/pos/pay-voids/${decision.row.id}/${decision.mode}`, { method: "POST", body: JSON.stringify({ notes: "" }) });
      setNotice(r.message || "");
      setError("");
      setSel(null);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setDeciding(false);
      setDecision(null);
    }
  };

  return (
    <div className="space-y-3">
      {sel && <DetailModal r={sel} onClose={() => setSel(null)} onDecide={(mode) => setDecision({ row: sel, mode })} />}
      <ConfirmModal
        open={Boolean(decision)}
        tone={decision?.mode === "approve" ? "success" : "warning"}
        title={decision?.mode === "approve" ? "Setujui hapus pelunasan?" : "Tolak pengajuan?"}
        desc={decision?.mode === "approve"
          ? `Pembayaran Rp ${rp(decision?.row.amount)} (${decision?.row.payment_method || "-"}) pada nota ${decision?.row.order_no} dibatalkan di POS dan status bayar nota dihitung ulang${/saldo/i.test(decision?.row.payment_method || "") ? ", saldo pelanggan dikembalikan" : ""}. Keputusan ini tidak bisa diubah dari sini.`
          : `Pembayaran pada nota ${decision?.row.order_no} tetap berlaku.`}
        confirmLabel={decision?.mode === "approve" ? "Setujui" : "Tolak"}
        loading={deciding}
        onClose={() => !deciding && setDecision(null)}
        onConfirm={decide}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {CARDS.map(([id, label, key, note, Icon, tint, ring]) => (
          <button key={key} type="button" onClick={() => setPstatus(id)} aria-pressed={pstatus === id}
            className={cn("flex items-center gap-3 rounded-2xl border bg-white px-4 py-3.5 text-left transition hover:shadow-sm", pstatus === id ? ring : "border-slate-200")}>
            <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", tint)}><Icon className="h-5 w-5" /></span>
            <span className="min-w-0">
              <span className="block truncate text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
              <span className="block text-xl font-extrabold text-slate-800">{data?.counts ? rp(data.counts[key]) : "-"}</span>
              <span className="block truncate text-[11px] text-slate-400">{note}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {[["", "Semua", "all"], ["pending", "Menunggu", "pending"], ["approved", "Disetujui", "approved"], ["rejected", "Ditolak", "rejected"]].map(([id, label, key]) => (
          <button key={key} type="button" onClick={() => setPstatus(id)} aria-pressed={pstatus === id} className={cn("rounded-xl border px-3.5 py-2 text-xs font-bold transition", pstatus === id ? "border-brand-700 bg-brand-700 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-brand-600/50")}>
            {label}{data?.counts ? ` · ${rp(data.counts[key])}` : ""}
          </button>
        ))}
      </div>

      <p className="text-[11px] text-slate-400">Periode berdasarkan tanggal pengajuan. Nota tidak dihapus — hanya pembayaran terakhirnya yang dibatalkan. Klik baris untuk melihat rincian.</p>
      {notice && (
        <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">{notice}
          <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button></p>
      )}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] table-fixed text-left text-xs">
            <colgroup>{(hasAction ? [17, 20, 17, 25, 11, 10] : [18, 22, 18, 27, 15]).map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
            <thead className="border-b border-slate-100 bg-slate-50/80">
              <tr><th className={th}>Nota & Pengajuan</th><th className={th}>Pelanggan & Outlet</th><th className={th}>Pembayaran Dihapus</th><th className={th}>Alasan & Lampiran</th><th className={th}>Status Pengajuan</th>{hasAction && <th className={cn(th, "text-center")}>Aksi</th>}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr><td colSpan={hasAction ? 6 : 5} className="py-10 text-center text-slate-400">{loading ? "Memuat..." : "Tidak ada pengajuan hapus pelunasan pada filter ini."}</td></tr>
              ) : rows.map((r) => (
                <tr key={r.id} onClick={() => setSel(r)} className="cursor-pointer align-top transition hover:bg-slate-50/80">
                  <td className="whitespace-nowrap px-3 py-3.5">
                    <p className={cn("font-mono font-bold", r.status === "Approved" ? "text-slate-400" : "text-brand-800")}>{r.order_no}</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">Diajukan {when(r.requested_at)}</p>
                    {r.requested_by && <p className="text-[10px] text-slate-400">oleh {r.requested_by}</p>}
                  </td>
                  <td className="min-w-[11rem] px-3 py-3.5">
                    <p className="break-words font-semibold text-slate-800">{r.customer_name}</p>
                    {r.customer_phone && <p className="text-[10px] text-slate-500">{r.customer_phone}</p>}
                    <p className="mt-1 flex items-center gap-1 text-[10px] text-slate-500"><HiOutlineBuildingStorefront className="h-3 w-3 shrink-0" /><span className="truncate">{r.outlet_name}</span></p>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3.5">
                    <p className="font-bold text-slate-800">Rp {rp(r.amount)}</p>
                    <p className="mt-0.5 text-[10px] text-slate-500">{r.log_type} · {r.payment_method || "-"}</p>
                    <p className="text-[10px] text-slate-400">dibayar {when(r.paid_at)}</p>
                  </td>
                  <td className="min-w-[14rem] px-3 py-3.5">
                    <div className="flex items-start gap-2.5">
                      <Attachment url={r.attachment} />
                      <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-line break-words text-slate-700" title={r.reason}>{r.reason || "—"}</p>
                    </div>
                  </td>
                  <td className="min-w-[9rem] px-3 py-3.5">
                    <StatusBadge s={r.status} />
                    {r.reviewed_by && <p className="mt-1.5 flex items-center gap-1 text-[10px] text-slate-500"><HiOutlineUser className="h-3 w-3 shrink-0" />oleh <span className="font-semibold text-slate-700">{r.reviewed_by}</span></p>}
                  </td>
                  {hasAction && (
                    <td className="px-3 py-3.5 text-center">
                      {r.status === "Pending" && (
                        <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button type="button" onClick={() => setDecision({ row: r, mode: "reject" })} className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Tolak</button>
                          <button type="button" onClick={() => setDecision({ row: r, mode: "approve" })} className="rounded-xl bg-brand-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-brand-800">Setujui</button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {p && (
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs text-slate-500">
            <span>{rp(p.total)} data</span>
            <div className="flex items-center gap-1.5">
              <button type="button" disabled={p.page <= 1} onClick={() => setPage(p.page - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronLeft className="h-4 w-4" /></button>
              <span className="px-1 font-bold text-slate-700">{p.page} / {p.totalPages}</span>
              <button type="button" disabled={p.page >= p.totalPages} onClick={() => setPage(p.page + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"><HiOutlineChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
