// Dropdown "Tampilkan: 10 / 25 / 100" untuk jumlah data per halaman (sama dengan Kas Kecil dan Pembelian).
export const PAGE_SIZES = [10, 25, 100];

// Disembunyikan kalau datanya muat dalam satu halaman default (25).
export default function PageSizeSelect({ value, onChange, total }) {
  if (Number(total) <= 25) return null;
  return (
    <label className="flex items-center gap-1.5 text-xs">
      <span className="text-slate-400">Tampilkan:</span>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Jumlah data per halaman"
        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
      >
        {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </label>
  );
}
