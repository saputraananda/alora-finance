import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { HiOutlineArrowRightOnRectangle } from "react-icons/hi2";
import { useAuth } from "../../context/AuthContext";
import { setBusiness } from "../../lib/business";
import waschenLogo from "../../assets/logo/waschen.webp";
import cleanoxLogo from "../../assets/logo/cleanox.png";

const OPTIONS = [
  { id: "waschen", name: "Waschen", desc: "Atur sistem keuangan Waschen", logo: waschenLogo, size: "max-h-40 max-w-[88%]", to: "/finance-ho/dashboard", ready: true },
  { id: "cleanox", name: "Cleanox", desc: "Atur sistem keuangan Cleanox", logo: cleanoxLogo, size: "max-h-28 max-w-[80%]", to: "/cleanox", ready: false },
];

// Halaman pilihan setelah login: mengatur sistem untuk Waschen atau Cleanox. Seluruh kartu bisa diklik.
export default function PilihBisnis() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const name = user?.fullName || user?.name || user?.username || "";

  useEffect(() => { document.title = "Pilih Bisnis | Alora Finance"; }, []);

  const pick = (o) => {
    setBusiness(o.id);
    navigate(o.to, { replace: true });
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-white via-emerald-50 to-emerald-200 px-4 py-12 font-sans">
      {/* Cahaya latar */}
      <div className="pointer-events-none absolute -left-40 -top-40 h-[30rem] w-[30rem] rounded-full bg-white blur-3xl" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 h-[32rem] w-[32rem] rounded-full bg-emerald-300/30 blur-3xl" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.3] [background-image:radial-gradient(#6ee7b7_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />

      <div className="relative w-full max-w-3xl">
        <div className="mb-10 text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-white/80 px-3.5 py-1 text-[11px] font-semibold tracking-wide text-emerald-800 shadow-sm backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Alora Finance
          </span>
          <h1 className="mt-5 text-3xl font-semibold tracking-tight text-slate-800 sm:text-4xl">{name ? `Halo, ${name}` : "Selamat datang"}</h1>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate-500">Pilih bisnis yang ingin Anda atur hari ini.</p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          {OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => pick(o)}
              className="group relative flex aspect-square w-full flex-col items-center justify-center gap-5 overflow-hidden rounded-3xl bg-white px-8 py-0 text-center shadow-xl shadow-emerald-900/15 ring-1 ring-emerald-900/10 transition duration-300 hover:-translate-y-1.5 hover:shadow-2xl hover:shadow-emerald-900/25 hover:ring-2 hover:ring-emerald-400 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              {!o.ready && (
                <span className="absolute right-4 top-4 z-10 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-700">Segera hadir</span>
              )}
              <div className="flex h-40 w-full items-center justify-center">
                <img
                  src={o.logo}
                  alt={`Logo ${o.name}`}
                  className={`block w-full ${o.size} object-contain transition duration-300 group-hover:scale-105 ${o.ready ? "" : "opacity-80"}`}
                />
              </div>
              <p className="text-xs font-medium tracking-wide text-slate-500">{o.desc}</p>
            </button>
          ))}
        </div>

        <div className="mt-10 text-center">
          <button
            type="button"
            onClick={() => { logout(); navigate("/login", { replace: true }); }}
            className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium text-slate-500 transition hover:bg-white/70 hover:text-slate-800"
          >
            <HiOutlineArrowRightOnRectangle className="h-4 w-4" /> Keluar
          </button>
        </div>
      </div>
    </div>
  );
}
