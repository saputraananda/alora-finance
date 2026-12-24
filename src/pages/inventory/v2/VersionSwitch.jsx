// Sementara SEMUA menu Inventory memakai versi SuperApp (2026-12-24); versi lama belum dihapus.
// Untuk memunculkan lagi saklar pembanding, isi SHOW_SWITCH = true.
// Bersih-bersih nanti: hapus file ini beserta versi yang tidak dipakai.
import { useState } from "react";
import { cn } from "../../purchasing/utils/format";

const SHOW_SWITCH = false;
const KEY = "alfi.inventory.versi";
const read = () => { try { return localStorage.getItem(KEY) === "v1" ? "v1" : "v2"; } catch { return "v2"; } };

export default function VersionSwitch({ current, next }) {
  const [version, setVersion] = useState(read);
  const pick = (v) => { setVersion(v); try { localStorage.setItem(KEY, v); } catch { /* abaikan */ } };
  if (!SHOW_SWITCH) return next;
  return (
    <div className="relative">
      {/* menumpang di baris judul (kanan) supaya tidak menambah baris kosong; di HP tetap baris sendiri */}
      <div className="flex justify-end px-4 pt-4 sm:absolute sm:right-6 sm:top-6 sm:z-10 sm:p-0">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-bold shadow-sm">
          {[["v1", "Versi Sekarang"], ["v2", "Versi SuperApp"]].map(([v, label]) => (
            <button key={v} type="button" onClick={() => pick(v)} className={cn("rounded-lg px-3 py-1.5", version === v ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50")}>{label}</button>
          ))}
        </div>
      </div>
      {version === "v2" ? next : current}
    </div>
  );
}
