import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { HiOutlineArrowLeft } from "react-icons/hi2";
import { clearBusiness } from "../../lib/business";
import cleanoxLogo from "../../assets/logo/cleanox.png";

// Placeholder: modul keuangan Cleanox belum dibuat.
export default function CleanoxSoon() {
  const navigate = useNavigate();
  useEffect(() => { document.title = "Cleanox | Alora Finance"; }, []);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 font-sans">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
        <img src={cleanoxLogo} alt="Logo Cleanox" className="mx-auto max-h-24 object-contain" />
        <h1 className="mt-6 text-lg font-extrabold text-slate-800">Cleanox segera hadir</h1>
        <p className="mt-2 text-sm text-slate-500">Sistem keuangan untuk Cleanox belum tersedia. Untuk saat ini gunakan Waschen.</p>
        <button type="button" onClick={() => { clearBusiness(); navigate("/pilih-bisnis", { replace: true }); }}
          className="mt-6 inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-5 py-2.5 text-xs font-bold text-white hover:bg-slate-900">
          <HiOutlineArrowLeft className="h-4 w-4" /> Kembali ke pilihan bisnis
        </button>
      </div>
    </div>
  );
}
