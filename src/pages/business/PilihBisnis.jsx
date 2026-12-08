import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { HiOutlineArrowRightOnRectangle } from "react-icons/hi2";
import { useAuth } from "../../context/AuthContext";
import { setBusiness } from "../../lib/business";
import waschenLogo from "../../assets/logo/waschen.webp";
import cleanoxLogo from "../../assets/logo/cleanox.png";

const OPTIONS = [
  { id: "waschen", name: "Waschen", desc: "Atur sistem keuangan Waschen", logo: waschenLogo, size: "max-h-32 max-w-[82%]", to: "/finance-ho/dashboard", ready: true },
  { id: "cleanox", name: "Cleanox", desc: "Atur sistem keuangan Cleanox", logo: cleanoxLogo, size: "max-h-24 max-w-[72%]", to: "/cleanox", ready: false },
];

// Pilihan lain: "'Playfair Display', serif" atau "'Cormorant Garamond', serif" (keduanya cocok dengan tebal 700).
const TITLE_FONT = "'DM Serif Display', serif";
const TITLE = ["Pilih", "bisnis", "yang", "ingin", "Anda", "atur"];

// Halaman pilihan setelah login: mengatur sistem untuk Waschen atau Cleanox. Seluruh kartu bisa diklik.
export default function PilihBisnis() {
  const navigate = useNavigate();
  const { logout } = useAuth();

  useEffect(() => { document.title = "Pilih Bisnis | Alora Finance"; }, []);

  const pick = (o) => {
    setBusiness(o.id);
    navigate(o.to, { replace: true });
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-white via-emerald-50 to-emerald-200 px-4 py-12 font-sans">
      {/* Cahaya latar */}
      <style>{`
        @keyframes pb-rise { from { opacity: 0; transform: translateY(18px); filter: blur(6px); } to { opacity: 1; transform: none; filter: blur(0); } }
        @keyframes pb-shine { to { background-position: 200% center; } }
        @keyframes pb-drift { 0%,100% { transform: translate(0,0); } 50% { transform: translate(28px,-22px); } }
        .pb-rise { animation: pb-rise .7s cubic-bezier(.2,.7,.2,1) backwards; }
        .pb-shine { background-size: 200% auto; animation: pb-shine 3.5s linear infinite; }
        .pb-drift { animation: pb-drift 14s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .pb-rise, .pb-shine, .pb-drift { animation: none; } }
      `}</style>
      <div className="pb-drift pointer-events-none absolute -left-40 -top-40 h-[30rem] w-[30rem] rounded-full bg-white blur-3xl" />
      <div className="pb-drift pointer-events-none absolute -bottom-48 -right-32 h-[32rem] w-[32rem] rounded-full bg-emerald-300/30 blur-3xl [animation-delay:-7s]" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.3] [background-image:radial-gradient(#6ee7b7_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />

      <div className="relative w-full max-w-3xl">
        <div className="mb-10 text-center">
          <div className="pb-rise flex items-center justify-center gap-4">
            <span className="h-px w-10 bg-gradient-to-r from-transparent to-emerald-500/70 sm:w-16" />
            <span className="text-sm font-bold uppercase tracking-[0.35em] text-emerald-800 sm:text-base">
              Alora <span className="font-medium text-emerald-600">Finance</span>
            </span>
            <span className="h-px w-10 bg-gradient-to-l from-transparent to-emerald-500/70 sm:w-16" />
          </div>
          <h1 className="mx-auto mt-6 max-w-lg text-3xl font-normal leading-tight text-emerald-800 sm:text-4xl" style={{ fontFamily: TITLE_FONT }}>
            {TITLE.map((w, i) => (
              <span key={i} className="pb-rise mr-[0.28em] inline-block last:mr-0" style={{ animationDelay: `${150 + i * 90}ms` }}>
                <span className="pb-shine bg-gradient-to-r from-emerald-800 via-emerald-400 to-emerald-800 bg-clip-text text-transparent" style={{ animationDelay: `${1000 + i * 220}ms` }}>{w}</span>
              </span>
            ))}
          </h1>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          {OPTIONS.map((o, i) => (
            <button
              key={o.id}
              type="button"
              onClick={() => pick(o)}
              style={{ animationDelay: `${650 + i * 140}ms` }}
              className="pb-rise group relative flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-[1.75rem] bg-white px-8 text-center shadow-xl shadow-emerald-900/15 ring-1 ring-emerald-900/10 transition duration-300 hover:-translate-y-1.5 hover:shadow-2xl hover:shadow-emerald-900/25 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              {!o.ready && (
                <span className="absolute right-4 top-4 z-10 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-700">Segera hadir</span>
              )}
              <div className="relative flex h-32 w-full items-center justify-center">
                <img
                  src={o.logo}
                  alt={`Logo ${o.name}`}
                  className={`block w-full ${o.size} object-contain transition duration-300 group-hover:scale-105 ${o.ready ? "" : "opacity-80"}`}
                />
              </div>
              <span className="relative h-px w-12 bg-gradient-to-r from-transparent via-emerald-500 to-transparent transition-all duration-500 group-hover:w-28" />
              <p className="relative text-xs font-medium tracking-wide text-slate-500">{o.desc}</p>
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
