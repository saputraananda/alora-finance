import { useEffect, useRef, useState } from "react";
import { SearchBox } from "./PageHeader";

// Kolom cari yang panjangnya sama dengan deretan tab Pembelian di atasnya (dari kiri kolom sampai tepi kanan deretan tab).
// Dipakai di semua tab Pembelian (Pengajuan, Pembayaran Vendor, Faktur, Retur) supaya panjangnya konsisten.
// Taruh sebagai anak pertama pada barisnya supaya tepi kirinya sejajar dengan card tab.
export default function TabWidthSearch(props) {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const findTabs = () => [...document.querySelectorAll('[role="tablist"]')].find((el) => /Retur\s*Pembelian/i.test(el.textContent || "")) || null;
    const measure = () => {
      const tabs = findTabs();
      const me = ref.current;
      setW(tabs && me ? Math.max(0, Math.round(tabs.getBoundingClientRect().right - me.getBoundingClientRect().left)) : 0);
    };
    measure();
    const t = setTimeout(measure, 300);
    const t2 = setTimeout(measure, 1000);
    const tabs = findTabs();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro && tabs) ro.observe(tabs);
    window.addEventListener("resize", measure);
    return () => { clearTimeout(t); clearTimeout(t2); ro?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  return (
    <div ref={ref} className="max-w-full flex-none" style={{ width: w || undefined, minWidth: w ? undefined : "20rem" }}>
      <SearchBox className="!w-full sm:!w-full" {...props} />
    </div>
  );
}
