import { useCallback, useEffect, useState } from "react";
import { HiOutlineUsers } from "react-icons/hi2";
import { api } from "../../lib/api";
import DepositHistoryDialog from "./DepositHistoryDialog";
import DepositRequests from "./DepositRequests";
import PageHeader, { FieldSelect, RefreshButton, SearchBox } from "../../components/ui/PageHeader";

const cn = (...c) => c.filter(Boolean).join(" ");
const rp = (n) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-");
const th = "px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400";

function Kpi({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-extrabold tracking-tight text-slate-800">{value}</p>
      <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>
    </div>
  );
}

// Deposit non-member: saldo yang diberikan (Deposit, Kompensasi, Partnership, KOL), plus pengajuan yang menunggu persetujuan.
export default function DepositNonMember({ subnav }) {
  const [outlet, setOutlet] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (outlet) qs.set("outlet", outlet);
      if (q) qs.set("search", q);
      setData(await api(`/finance-ho/customers/deposit/non-member?${qs}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [outlet, q]);
  useEffect(() => {
    load();
  }, [load]);

  const k = data?.kpis;
  const rows = data?.rows || [];

  return (
    <div className="space-y-5 p-4 sm:p-6">
      {openId && <DepositHistoryDialog id={openId} nonMember onClose={() => setOpenId(null)} />}

      <PageHeader crumb="Pelanggan" icon={HiOutlineUsers} tone="bg-rose-50 text-rose-700" title="Riwayat Deposit"
        subtitle="Saldo tanpa membership: Deposit, Kompensasi, Partnership, KOL. Tidak hangus dan tidak bisa dicairkan."
        search={<SearchBox value={search} onChange={setSearch} placeholder="Cari nama, kategori, atau alasan" />}>
        {subnav}
        <FieldSelect label="Cabang" value={outlet} onChange={setOutlet}>
          <option value="">Semua</option>
          {(data?.outlets || []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </FieldSelect>
        <RefreshButton onClick={() => { load(); setTick((n) => n + 1); }} spinning={loading} />
      </PageHeader>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      {k && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Kpi label="Total deposit" value={`Rp ${rp(k.given)}`} hint={`Diberikan · terpakai Rp ${rp(k.used)} · sisa Rp ${rp(k.balance)}`} />
          <Kpi label="Total customer" value={rp(k.customers)} hint="yang menerima deposit" />
        </div>
      )}

      <DepositRequests tick={tick} onChanged={load} />

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50">
              <tr>
                <th className={th}>Customer</th><th className={th}>Kategori</th><th className={th}>Alasan</th><th className={th}>Disetujui oleh</th>
                <th className={cn(th, "text-right")}>Diberikan</th><th className={cn(th, "text-right")}>Terpakai</th><th className={cn(th, "text-right")}>Sisa</th><th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !data ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400">Memuat...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400">Belum ada deposit non-member.</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={`${r.id}-${r.category}`} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-slate-800">{r.name}</p>
                      <p className="text-[10px] text-slate-400">{r.outlet_name}</p>
                    </td>
                    <td className="px-3 py-2.5"><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{r.category}</span></td>
                    <td className="max-w-[240px] truncate px-3 py-2.5 text-slate-600" title={r.reason}>{r.reason || "-"}</td>
                    <td className="px-3 py-2.5">
                      <p className="text-slate-600">{r.approved_by || "-"}</p>
                      {r.approved_date && <p className="text-[10px] text-slate-400">{dmy(r.approved_date)}</p>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{rp(r.given)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.used ? rp(r.used) : "-"}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{rp(r.balance)}</td>
                    <td className="px-3 py-2.5 text-right"><button type="button" onClick={() => setOpenId(r.id)} className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-brand-400 hover:text-brand-700">Lihat riwayat</button></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
