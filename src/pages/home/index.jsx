import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  HiOutlineComputerDesktop,
  HiOutlineBookOpen,
  HiOutlineScale,
  HiOutlineUsers,
  HiOutlineWallet,
  HiOutlineShoppingCart,
  HiOutlineCube,
  HiOutlineBuildingOffice2,
  HiOutlineDocumentChartBar,
  HiOutlineCog6Tooth,
  HiOutlineBanknotes,
  HiOutlineArrowsRightLeft,
  HiOutlineArrowRightOnRectangle,
} from 'react-icons/hi2';
import { clearSession } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { getBusiness, isPathHidden, isPathReady, menuLabel } from '../../lib/business';
import waschenLogo from '../../assets/logo/waschen.webp';
import cleanoxLogo from '../../assets/logo/cleanox.png';

// Menu utama sesuai referensi tim finance (Dashboard tidak di sini: sudah jadi tab terkunci di tab bar).
// status: 'ready' = halaman sudah ada & bisa diklik, 'soon' = belum tersedia.
// Untuk bisnis selain Waschen, menu yang belum siap (isPathReady) ikut tampil sebagai 'soon'.
// `group` disiapkan bila nanti menu dikelompokkan per modul.
export const MENU_ITEMS = [
  { key: 'integrasi-pos', group: 'front-office', path: '/finance-ho/integrasi-pos', label: 'Frontliner Kasir', hint: 'Transaksi POS & Setoran Kasir', status: 'ready', icon: HiOutlineComputerDesktop, iconWrap: 'bg-sky-50 text-sky-700 group-hover:bg-sky-100/70', labelHover: 'group-hover:text-sky-700' },
  { key: 'rekonsiliasi', group: 'front-office', path: '/finance-ho/rekonsiliasi', label: 'Rekonsiliasi Pendapatan', hint: 'Mutasi bank, Kas & QRIS', status: 'ready', icon: HiOutlineScale, iconWrap: 'bg-indigo-50 text-indigo-700 group-hover:bg-indigo-100/70', labelHover: 'group-hover:text-indigo-700' },
  { key: 'jurnal', group: 'general-ledger', path: '/finance-ho/general-ledger', label: 'Buku Besar', hint: 'Buku Besar & Jurnal', status: 'ready', icon: HiOutlineBookOpen, iconWrap: 'bg-teal-50 text-teal-700 group-hover:bg-teal-100/70', labelHover: 'group-hover:text-teal-700' },
  { key: 'kas-kecil', group: 'front-office', path: '/finance-ho/petty-cash', label: 'Kas Kecil', hint: 'Pengajuan POS & persetujuan', status: 'ready', icon: HiOutlineWallet, iconWrap: 'bg-amber-50 text-amber-700 group-hover:bg-amber-100/70', labelHover: 'group-hover:text-amber-700' },
  { key: 'pembelian', group: 'purchasing', path: '/finance-ho/pembelian/pengajuan', label: 'Pembelian', hint: 'Faktur, Pembayaran Vendor', status: 'ready', icon: HiOutlineShoppingCart, iconWrap: 'bg-orange-50 text-orange-700 group-hover:bg-orange-100/70', labelHover: 'group-hover:text-orange-700' },
  { key: 'persediaan', group: 'inventory', path: '/finance-ho/inventory/dashboard', label: 'Persediaan', hint: 'Dashboard, Stock Opname & Store Request', status: 'ready', icon: HiOutlineCube, iconWrap: 'bg-lime-50 text-lime-700 group-hover:bg-lime-100/70', labelHover: 'group-hover:text-lime-700' },
  { key: 'pelanggan', group: 'front-office', path: '/finance-ho/pelanggan/daftar', label: 'Pelanggan', hint: 'Daftar & Riwayat Deposit', status: 'ready', icon: HiOutlineUsers, iconWrap: 'bg-rose-50 text-rose-700 group-hover:bg-rose-100/70', labelHover: 'group-hover:text-rose-700' },
  { key: 'aset-tetap', group: 'fixed-asset', path: '/finance-ho/aset-tetap', label: 'Aset Tetap', hint: 'Daftar & Penyusutan', status: 'ready', icon: HiOutlineBuildingOffice2, iconWrap: 'bg-violet-50 text-violet-700 group-hover:bg-violet-100/70', labelHover: 'group-hover:text-violet-700' },
  { key: 'laporan', group: 'report-setup', path: '/finance-ho/laporan', label: 'Laporan', hint: 'Laba Rugi, Neraca & Arus Kas', status: 'ready', icon: HiOutlineDocumentChartBar, iconWrap: 'bg-cyan-50 text-cyan-700 group-hover:bg-cyan-100/70', labelHover: 'group-hover:text-cyan-700' },
  { key: 'antar-perusahaan', group: 'report-setup', path: '/finance-ho/antar-perusahaan', label: 'Antar Perusahaan', hint: 'Tagihan Cleanox ↔ Waschen', status: 'ready', icon: HiOutlineArrowsRightLeft, iconWrap: 'bg-fuchsia-50 text-fuchsia-700 group-hover:bg-fuchsia-100/70', labelHover: 'group-hover:text-fuchsia-700' },
  { key: 'pengaturan', group: 'report-setup', path: '/finance-ho/pengaturan', label: 'Pengaturan', hint: 'Cabang, Metode Bayar & Akun', status: 'ready', icon: HiOutlineCog6Tooth, iconWrap: 'bg-slate-100 text-slate-700 group-hover:bg-slate-200/70', labelHover: 'group-hover:text-slate-700' },
];

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('user') || '{}') || {};
  } catch {
    return {};
  }
}

function greeting() {
  const h = new Date().getHours();
  if (h >= 3 && h < 11) return 'Selamat Pagi,';
  if (h >= 11 && h < 15) return 'Selamat Siang,';
  if (h >= 15 && h < 18) return 'Selamat Sore,';
  return 'Selamat Malam,';
}

const SLOGANS = [
  'Reliable numbers are the foundation of every sound decision.',
  'Accurate records today build stronger reports tomorrow.',
  'Financial clarity that supports confident business decisions.',
  'Every transaction recorded, every balance accounted for.',
  'Disciplined bookkeeping drives sustainable growth.',
  'Transparent reporting builds lasting trust.',
  'Strong controls lead to a smooth and timely close.',
  'Consistent accuracy keeps the business on course.',
  'Sound financial data for well-informed leadership.',
  'Integrity in every entry, confidence in every report.',
];

// embedded: dipakai sebagai isi "tab baru" di dalam layout Alora Finance (tanpa kepala halaman sendiri)
export default function Home({ embedded = false }) {
  const navigate = useNavigate();
  const { user: authUser, logout } = useAuth();
  const user = authUser || getStoredUser();
  const fullName = user.fullName || user.name || user.username || 'User';
  const department = user.department || user.position || 'Portal User';
  const [sloganIndex, setSloganIndex] = useState(0);
  const rootRef = useRef(null);

  // Di dalam layout, tinggi halaman = sisa layar di bawah tab bar, supaya footer menempel di dasar layar
  useLayoutEffect(() => {
    if (!embedded) return undefined;
    const fit = () => {
      const el = rootRef.current;
      if (el) el.style.minHeight = `${Math.max(window.innerHeight - (el.getBoundingClientRect().top + window.scrollY), 320)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [embedded]);

  const today = new Date().toLocaleDateString('id-ID', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });

  useEffect(() => {
    document.title = 'Alora Finance | Menu';
    const t = setInterval(() => setSloganIndex((i) => (i + 1) % SLOGANS.length), 4500);
    return () => clearInterval(t);
  }, []);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div ref={rootRef} className={`relative flex flex-col overflow-x-hidden bg-slate-50 font-sans text-slate-800 antialiased ${embedded ? "" : "min-h-screen"}`}>
      {/* Brand glow halus */}
      <div className="pointer-events-none absolute -left-64 -top-64 h-[500px] w-[500px] rounded-full bg-brand-600/5 blur-[150px]" />
      <div className="pointer-events-none absolute bottom-0 right-0 h-[500px] w-[500px] rounded-full bg-teal-500/5 blur-[150px]" />

      {/* Top navbar */}
      {!embedded && (
        <header className="relative z-30 border-b border-slate-200/70 bg-white">
          <div className="flex items-center justify-between gap-3 px-3 py-2.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 to-teal-500 shadow-md shadow-brand-600/20">
                <HiOutlineBanknotes className="h-5 w-5 text-white" />
              </div>
              <div className="min-w-0 leading-tight">
                <p className="truncate text-sm font-extrabold tracking-tight text-slate-800">Alora Finance</p>
                <p className="truncate text-[11px] text-slate-400">Alora SuperApp</p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-4">
              <div className="hidden text-right sm:block">
                <p className="text-xs font-bold leading-none text-slate-800">{fullName}</p>
                <p className="mt-1 text-[11px] leading-none text-slate-400">{department}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition-all hover:border-rose-300 hover:text-rose-600 sm:px-3 sm:py-2 sm:text-xs"
              >
                <HiOutlineArrowRightOnRectangle className="h-4 w-4" />
                <span>Keluar</span>
              </button>
            </div>
          </div>
        </header>
      )}

      <main className="relative z-10 mx-auto flex w-full max-w-[1600px] flex-grow flex-col gap-5 p-3 sm:p-4 lg:gap-6 lg:p-6">
        {/* Banner */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-gradient-to-r from-white to-white p-5 shadow-[0_10px_24px_-14px_rgb(var(--brand-700)/0.35),inset_0_-4px_0_rgb(var(--gold-400))] sm:rounded-3xl sm:p-7">
          {/* Ilustrasi dompet dan koin, dibuat samar seperti bayangan */}
          <svg aria-hidden="true" viewBox="0 0 260 150" fill="none" className="pointer-events-none absolute bottom-3 right-5 hidden h-[88%] overflow-visible w-auto md:right-10 lg:right-16 text-brand-700 sm:block">
            {/* Bayangan alas */}
            <ellipse cx="132" cy="150" rx="96" ry="3.5" fill="currentColor" opacity=".06" />
            {/* Dompet: tutup, badan, kantong kancing — dimiringkan supaya tidak kaku */}
            <g transform="translate(0 -8) rotate(-8 105 94)">
            <path d="M46 50 L136 22 Q147 19 150 30 L156 50 Z" fill="currentColor" opacity=".06" />
            <rect x="34" y="50" width="142" height="88" rx="16" fill="currentColor" opacity=".08" />
            <path d="M48 64 H160" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" opacity=".14" />
            <rect x="130" y="78" width="54" height="32" rx="11" fill="currentColor" opacity=".09" />
            <circle cx="148" cy="94" r="6" fill="rgb(var(--gold-400))" opacity=".55" />
            </g>
            {/* Koin: digambar utuh lalu disamarkan sekaligus supaya lapisannya tidak keruh */}
            <g opacity=".48" transform="translate(-16 2.5)">
              <path d="M195 125 v6 a22 6.5 0 0 0 44 0 v-6" fill="rgb(var(--gold-400))" stroke="white" strokeWidth="1.2" />
              <ellipse cx="217" cy="125" rx="22" ry="6.5" fill="rgb(var(--gold-400))" />
              <ellipse cx="217" cy="125" rx="22" ry="6.5" fill="white" opacity=".45" />
              <path d="M193 116 v6 a22 6.5 0 0 0 44 0 v-6" fill="rgb(var(--gold-400))" stroke="white" strokeWidth="1.2" />
              <ellipse cx="215" cy="116" rx="22" ry="6.5" fill="rgb(var(--gold-400))" />
              <ellipse cx="215" cy="116" rx="22" ry="6.5" fill="white" opacity=".45" />
              <path d="M196 107 v6 a22 6.5 0 0 0 44 0 v-6" fill="rgb(var(--gold-400))" stroke="white" strokeWidth="1.2" />
              <ellipse cx="218" cy="107" rx="22" ry="6.5" fill="rgb(var(--gold-400))" />
              <ellipse cx="218" cy="107" rx="22" ry="6.5" fill="white" opacity=".45" />
              <path d="M194 98 v6 a22 6.5 0 0 0 44 0 v-6" fill="rgb(var(--gold-400))" stroke="white" strokeWidth="1.2" />
              <ellipse cx="216" cy="98" rx="22" ry="6.5" fill="rgb(var(--gold-400))" />
              <ellipse cx="216" cy="98" rx="22" ry="6.5" fill="white" opacity=".45" />
              <ellipse cx="216" cy="98" rx="13" ry="3.6" stroke="rgb(var(--gold-400))" strokeWidth="1.3" />
              <circle cx="192.24" cy="124" r="14" fill="rgb(var(--gold-400))" />
              <circle cx="190" cy="124" r="14" fill="rgb(var(--gold-400))" stroke="white" strokeWidth="1.2" />
              <circle cx="190" cy="124" r="13" fill="white" opacity=".45" />
              <circle cx="190" cy="124" r="8.7" stroke="rgb(var(--gold-400))" strokeWidth="1.8" />
            </g>
            {/* Kilau */}
            <path d="M203 36 Q203 51 218 51 Q203 51 203 66 Q203 51 188 51 Q203 51 203 36 Z" fill="rgb(var(--gold-400))" opacity=".55" />
            <path d="M229 63 Q229 71 237 71 Q229 71 229 79 Q229 71 221 71 Q229 71 229 63 Z" fill="rgb(var(--gold-400))" opacity=".42" />
            <path d="M184 28 Q184 34 190 34 Q184 34 184 40 Q184 34 178 34 Q184 34 184 28 Z" fill="rgb(var(--gold-400))" opacity=".32" />
          </svg>
          <p className="relative text-xs font-semibold uppercase tracking-widest text-slate-400">{today}</p>
          <h1 className="relative mt-2 tracking-tight">
            <span className="block text-base font-bold text-slate-600 sm:text-lg">{greeting()}</span>
            <span className="mt-0.5 block text-3xl font-extrabold text-brand-700 sm:text-4xl">{fullName}</span>
          </h1>
          <p key={sloganIndex} className="relative mt-2 text-xs text-slate-500 sm:text-sm">
            {SLOGANS[sloganIndex]}
          </p>
        </div>

        {/* Menu cepat */}
        <div>
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Menu Utama Alora Finance</h3>
          </div>
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {MENU_ITEMS.filter((m) => !isPathHidden(m.path)).map((base) => {
              const item = { ...base, ...menuLabel(base.path) };
              const Icon = item.icon;
              const soon = item.status === 'soon' || !isPathReady(item.path);
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={soon}
                  onClick={() => navigate(item.path)}
                  className={`group flex flex-col items-center rounded-2xl border border-slate-200/80 bg-white px-4 py-4 text-center transition-all duration-300 ${soon
                    ? 'cursor-not-allowed opacity-70'
                    : 'cursor-pointer transform hover:-translate-y-1 hover:border-brand-600/60 hover:shadow-md'
                    }`}
                >
                  <div className={`mb-2.5 rounded-2xl p-3 transition-all duration-200 ${soon ? '' : 'group-hover:scale-110'} ${item.iconWrap}`}>
                    <Icon className="h-[22px] w-[22px]" />
                  </div>
                  <span className={`text-[13px] font-bold text-slate-800 transition-colors ${soon ? '' : item.labelHover}`}>
                    {item.label}
                  </span>
                  <span className="mt-1 hidden text-[10px] text-slate-400 sm:inline">
                    {soon ? 'Segera hadir' : item.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </main>

      {/* Footer: menempel di dasar layar */}
      <footer className="relative z-10 mt-auto bg-slate-50">
        <div className="mx-auto h-px w-full max-w-[1600px] bg-gradient-to-r from-transparent via-brand-700/25 to-transparent" />
        <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
          {getBusiness() === 'cleanox'
            ? <img src={cleanoxLogo} alt="Cleanox" className="h-10 w-auto mix-blend-multiply" />
            : <img src={waschenLogo} alt="Waschen" className="h-6 w-auto mix-blend-multiply" />}
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-gold-600">2026</p>
        </div>
      </footer>
    </div>
  );
}
