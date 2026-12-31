import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { HiOutlineArrowRightOnRectangle } from "react-icons/hi2";
import { Banknote } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { setBusiness, homePath } from "../../lib/business";
import waschenLogo from "../../assets/logo/waschen.webp";
import cleanoxLogo from "../../assets/logo/cleanox.png";

const OPTIONS = [
  { id: "waschen", name: "Waschen", desc: "Atur sistem keuangan Waschen", logo: waschenLogo, size: "max-h-[120px] max-w-[78%]", ready: true },
  { id: "cleanox", name: "Cleanox", desc: "Atur sistem keuangan Cleanox", logo: cleanoxLogo, size: "max-h-24 max-w-[62%]", ready: true },
];

const TITLE_FONT = "'DM Serif Display', serif";

// Halaman pilihan setelah login (tema Gelap Premium): mengatur sistem untuk Waschen atau Cleanox. Seluruh kartu bisa diklik.
export default function PilihBisnis() {
  const navigate = useNavigate();
  const { logout } = useAuth();

  useEffect(() => { document.title = "Alora Finance | Pilih Bisnis"; }, []);

  const pick = (o) => {
    setBusiness(o.id);
    navigate(homePath(o.id), { replace: true });
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center overflow-hidden bg-[#0a0e1a] px-6 pb-7 font-sans text-[#f3f4f6] [background-image:radial-gradient(1000px_520px_at_50%_-8%,#1d2a52,transparent_70%),radial-gradient(800px_460px_at_100%_100%,rgba(216,180,90,0.11),transparent_62%)]">
      <style>{`
        @keyframes pb-rise { from { opacity: 0; transform: translateY(16px); filter: blur(5px); } to { opacity: 1; transform: none; filter: blur(0); } }
        @keyframes pb-drift { 0%,100% { transform: translate(0,0); } 50% { transform: translate(28px,-22px); } }
        .pb-rise { animation: pb-rise .7s cubic-bezier(.2,.7,.2,1) backwards; }
        .pb-drift { animation: pb-drift 14s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .pb-rise, .pb-drift { animation: none; } }
      `}</style>
      {/* Garis emas tipis di tepi atas */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px] bg-gradient-to-r from-transparent via-[#f0d58a] to-transparent" />

      {/* Atas: brand + keluar */}
      <div className="relative z-10 flex w-full max-w-[1040px] items-center justify-between py-6">
        <div className="flex items-center gap-2.5 text-sm font-bold">
          <span className="flex h-[30px] w-[30px] items-center justify-center rounded-[9px] bg-gradient-to-br from-[#d8b45a] to-[#f0d58a] text-[#141414]">
            <Banknote className="h-4 w-4" />
          </span>
          Alora Finance
        </div>
        <button
          type="button"
          onClick={() => { logout(); navigate("/login", { replace: true }); }}
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-[#8b93a7] transition hover:bg-white/5 hover:text-[#f3f4f6]"
        >
          <HiOutlineArrowRightOnRectangle className="h-4 w-4" /> Keluar
        </button>
      </div>

      <div className="relative z-10 flex w-full flex-1 flex-col items-center justify-center pb-10">
        <div className="pb-rise mb-10 text-center">
          <h1
            className="bg-gradient-to-b from-white from-20% to-[#e9d9ab] bg-clip-text text-[clamp(28px,4vw,38px)] font-normal leading-tight text-transparent"
            style={{ fontFamily: TITLE_FONT }}
          >
            Pilih bisnis yang ingin Anda atur
          </h1>
          <span className="mx-auto mt-3.5 block h-0.5 w-11 rounded bg-gradient-to-r from-[#b8923a] via-[#f0d58a] to-[#b8923a]" />
          <p className="mt-3 text-sm text-[#8b93a7]">Pembukuan tiap bisnis terpisah.</p>
        </div>

        <div className="grid w-full max-w-[700px] gap-5 sm:grid-cols-2">
          {OPTIONS.map((o, i) => (
            <button
              key={o.id}
              type="button"
              onClick={() => pick(o)}
              style={{ animationDelay: `${300 + i * 140}ms` }}
              aria-label={`${o.name}. ${o.desc}`}
              className="pb-rise group relative rounded-3xl border border-white/10 bg-white/[0.04] p-2.5 text-left transition duration-300 hover:-translate-y-1 hover:border-[#d8b45a]/55 hover:shadow-[0_22px_44px_-22px_rgba(0,0,0,0.7)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d8b45a]/60"
            >
              {!o.ready && (
                <span className="absolute right-5 top-5 z-10 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-700">Segera hadir</span>
              )}
              <div className="flex h-[200px] items-center justify-center rounded-2xl bg-white">
                <img
                  src={o.logo}
                  alt={`Logo ${o.name}`}
                  className={`block w-full ${o.size} object-contain transition duration-300 group-hover:scale-105 ${o.ready ? "" : "opacity-80"}`}
                />
              </div>
            </button>
          ))}
        </div>
      </div>

      <p className="relative z-10 text-[11px] text-[#8b93a7]">&copy; 2026 Alora Group Indonesia</p>
    </div>
  );
}
