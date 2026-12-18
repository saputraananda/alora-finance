import { SearchBox } from "./PageHeader";

// Kolom cari halaman Pembelian (Pengajuan, Pembayaran Vendor, Faktur, Retur): selebar baris,
// mengisi sisa ruang di samping filter/tombol di kanannya. Taruh sebagai anak pertama pada barisnya.
export default function TabWidthSearch(props) {
  return (
    <div className="min-w-[14rem] max-w-full flex-1 basis-0">
      <SearchBox className="!w-full sm:!w-full" {...props} />
    </div>
  );
}
