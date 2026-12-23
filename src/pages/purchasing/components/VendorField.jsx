import { useEffect, useState } from "react";
import { api } from "../../../lib/api";

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";
const MANUAL = "__manual__";

// Pilih vendor dari master vendor tiap unit bisnis (baca saja) atau ketik sendiri.
// value: { vendor_id: number|null, vendor_name: string }
export default function VendorField({ value, onChange, placeholder = "— Pilih vendor —" }) {
  const [vendors, setVendors] = useState([]);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    api("/finance-ho/purchasing/vendors").then((r) => setVendors(r.data || [])).catch(() => {});
  }, []);
  // Faktur hanya menyimpan vendor_id; bila id sama ada di dua unit, yang pertama (Waschen) dipakai
  const known = value.vendor_id ? vendors.find((v) => Number(v.vendor_id) === Number(value.vendor_id)) : null;
  const showManual = manual || (!known && value.vendor_name && !value.vendor_id);
  return (
    <div className="space-y-1.5">
      <select
        value={showManual ? MANUAL : known?.key || ""}
        onChange={(e) => {
          if (e.target.value === MANUAL) { setManual(true); onChange({ vendor_id: null, vendor_name: "" }); return; }
          setManual(false);
          const v = vendors.find((x) => x.key === e.target.value);
          onChange(v ? { vendor_id: Number(v.vendor_id), vendor_name: v.nama_vendor } : { vendor_id: null, vendor_name: "" });
        }}
        className={inputCls}
      >
        <option value="">{placeholder}</option>
        {vendors.map((v) => <option key={v.key} value={v.key}>{v.nama_vendor} · {v.unit_label}</option>)}
        <option value={MANUAL}>+ Vendor lain (ketik sendiri)…</option>
      </select>
      {showManual && (
        <input autoFocus value={value.vendor_name} onChange={(e) => onChange({ vendor_id: null, vendor_name: e.target.value })} placeholder="Nama vendor" className={inputCls} />
      )}
    </div>
  );
}
