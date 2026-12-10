import { useEffect, useState } from "react";
import { HiOutlinePlus, HiOutlineShoppingCart } from "react-icons/hi2";
import { api } from "../../lib/api";
import { PrimaryButton } from "../../components/ui/PageHeader";
import BuatPengajuanModal from "./components/BuatPengajuanModal";
import FinanceOnly from "./components/FinanceOnly";
import RequestList from "./components/RequestList";

export default function Pengajuan() {
  const [me, setMe] = useState(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    document.title = "Pengajuan | Alora Finance";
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
            }}
          />
        )}

        {notice && (
          <p className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50 p-3 text-xs font-semibold text-brand-700">
            {notice}
            <button type="button" onClick={() => setNotice("")} className="text-brand-500 hover:text-brand-700">Tutup</button>
          </p>
        )}

        <RequestList
          key={reload}
          tab="faktur"
          headerAction={me?.is_finance && me?.employee_id ? <PrimaryButton icon={HiOutlinePlus} onClick={() => setCreating(true)}>Buat Pengajuan</PrimaryButton> : null}
          emptyText="Belum ada pengajuan pada periode ini."
          headerProps={{
            icon: HiOutlineShoppingCart,
            tone: "bg-orange-50 text-orange-700",
            title: "Pengajuan",
            subtitle: "Pengajuan dan reimburse yang menunggu persetujuan atau pembayaran Finance, beserta hasilnya (Terbayar, Selesai, Ditolak). Gunakan ikon centang untuk menyetujui dan ikon unggah untuk membayar; klik baris untuk melihat detail.",
          }}
        />
      </div>
    </FinanceOnly>
  );
}
