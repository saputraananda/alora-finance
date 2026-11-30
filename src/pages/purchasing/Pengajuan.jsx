import { useEffect, useState } from "react";
import { HiOutlinePlus, HiOutlineShoppingCart } from "react-icons/hi2";
import { api } from "../../lib/api";
import { PrimaryButton } from "../../components/ui/PageHeader";
import BuatPengajuanModal from "./components/BuatPengajuanModal";
import FinanceOnly from "./components/FinanceOnly";
import RequestList from "./components/RequestList";
import { cn, rp } from "./utils/format";

function Kpi({ label, value, hint, tone }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={cn("mt-1 text-xl font-extrabold tracking-tight text-slate-800", tone)}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

const TABS = [
  { key: "semua", label: "Semua pengajuan" },
  { key: "antrean", label: "Antrean Finance" },
];

export default function Pengajuan() {
  const [tab, setTab] = useState("antrean");
  const [sum, setSum] = useState(null);
  const [me, setMe] = useState(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  const loadSummary = () => api("/finance-ho/purchasing/summary").then(setSum).catch(() => setSum(null));

  useEffect(() => {
    document.title = "Pengajuan | HO Finance";
    loadSummary();
    api("/finance-ho/purchasing/me").then(setMe).catch(() => setMe(null));
  }, []);

  return (
    <FinanceOnly>
      <div className="space-y-5 p-4 sm:p-6">
        {creating && (
          <BuatPengajuanModal
            onClose={() => setCreating(false)}
            onDone={(r) => {
              setCreating(false);
              setNotice(r.message || "Pengajuan dibuat.");
              setReload((n) => n + 1);
              loadSummary();
            }}
          />
        )}

        {notice && (
          <p className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-700">
            {notice}
            <button type="button" onClick={() => setNotice("")} className="text-emerald-500 hover:text-emerald-700">Tutup</button>
          </p>
        )}

        <RequestList
          key={`${tab}-${reload}`}
          tab={tab}
          headerAction={me?.is_finance && me?.employee_id ? <PrimaryButton icon={HiOutlinePlus} onClick={() => setCreating(true)}>Buat Pengajuan</PrimaryButton> : null}
          emptyText={tab === "antrean" ? "Tidak ada pengajuan yang menunggu persetujuan Finance." : "Tidak ada pengajuan pada periode ini."}
          headerProps={{
            icon: HiOutlineShoppingCart,
            tone: "bg-orange-50 text-orange-700",
            title: "Pengajuan",
            subtitle: "Pengajuan karyawan dari SuperApp. Antrean Finance berisi yang sudah lolos SPV/GA dan menunggu persetujuan Finance. Klik baris untuk melihat detail; pengajuan di Antrean Finance bisa disetujui atau ditolak dari sana.",
          }}
          extra={
            <>
              {sum && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Kpi label="Antrean Finance" value={rp(sum.antrean.count)} hint={`Rp ${rp(sum.antrean.amount)}`} tone={sum.antrean.count ? "text-amber-600" : undefined} />
                  <Kpi label="Menunggu bayar" value={rp(sum.bayar.count)} hint={`Rp ${rp(sum.bayar.amount)} (nominal terisi)`} />
                  <Kpi label="Kredit belum lunas" value={rp(sum.kredit.open)} hint={`Sisa Rp ${rp(sum.kredit.sisa)}`} />
                  <Kpi label="Terbayar / ditolak" value={`${rp(sum.terbayar_count)} / ${rp(sum.ditolak_count)}`} hint="Seluruh periode" />
                </div>
              )}

              <div className="flex gap-1.5">
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className={cn(
                      "rounded-xl px-3.5 py-1.5 text-xs font-bold transition",
                      tab === t.key ? "bg-emerald-600 text-white shadow-sm" : "border border-slate-200 bg-white text-slate-600 hover:border-emerald-400"
                    )}
                  >
                    {t.label}
                    {t.key === "antrean" && sum ? ` (${rp(sum.antrean.count)})` : ""}
                  </button>
                ))}
              </div>
            </>
          }
        />
      </div>
    </FinanceOnly>
  );
}
