// Bisnis yang sedang dikelola setelah login: "waschen" atau "cleanox". Disimpan di localStorage dan dihapus
// saat login/logout (lihat clearSession di lib/api.js), jadi pilihan selalu ditanyakan lagi setiap login.
// Bisnis menentukan database buku di server (header X-Business), tema warna, dan menu yang bisa dibuka.
const KEY = "alfi.business";

export const BUSINESSES = ["waschen", "cleanox"];

export const BUSINESS_NAME = { waschen: "Waschen", cleanox: "Cleanox" };

// Halaman yang SUDAH SIAP per bisnis (awalan path). null = semua halaman siap.
// Menu lain tetap tampil tetapi tidak bisa diklik ("Segera hadir"). Tambah di sini setiap tahap Cleanox selesai
// (lihat aiAgent/cleanox.md).
const READY_PATHS = {
  waschen: null,
  cleanox: [
    "/finance-ho/menu",
    "/finance-ho/tab-baru",
    "/finance-ho/coa",
    "/finance-ho/pengaturan",
    "/finance-ho/integrasi-pos", // Tahap 3: Transaksi Pendapatan Cleanox
    "/finance-ho/pembelian/pengajuan", // Tahap 4: hanya pengajuan Cleanox, jurnal ke buku Cleanox
    "/finance-ho/pembelian/pembayaran", // Tahap 4: kredit & cicilan pengajuan Cleanox
    "/finance-ho/general-ledger", // Tahap 5: Buku Besar & Jurnal
    "/finance-ho/jurnal-umum", // Tahap 5: jurnal manual
    "/finance-ho/laporan", // Tahap 5: laporan keuangan (lihat READY_REPORTS)
    "/finance-ho/rekonsiliasi", // Tahap 6: rekonsiliasi BSI 1342 dengan pembayaran POS Cleanox
    "/finance-ho/antar-perusahaan", // Tahap 7: tagihan Cleanox ↔ Waschen (jurnal ke dua buku)
    "/finance-ho/dashboard", // Tahap 8: widget akuntansi + tren & metode bayar POS Cleanox (lihat DASHBOARD_WIDGETS)
    "/finance-ho/pelanggan/daftar", // Tahap 8: pelanggan cleanox_pos (Riwayat Deposit tidak ada di Cleanox)
    "/finance-ho/aset-tetap", // Tahap 8: hanya aset perusahaan Cleanox (masih kosong), tanpa Impor Excel
  ],
};

// Menu yang tidak ada sama sekali di bisnis ini (disembunyikan dari kartu Menu, bukan "Segera hadir").
// Cleanox tidak punya kas kecil maupun deposit member.
const HIDDEN_PATHS = {
  cleanox: ["/finance-ho/petty-cash", "/finance-ho/pelanggan/deposit"],
};
export const isPathHidden = (pathname, business = getBusiness()) => (HIDDEN_PATHS[business] || []).includes(cleanPath(pathname));

// Bagian Pengaturan yang siap per bisnis (id di pages/settings/sections.js). null = semua.
// Cabang dan Metode Bayar Cleanox menyusul bersama sumber datanya.
const READY_SETTINGS = {
  waschen: null,
  cleanox: ["bank", "akun", "klasifikasi", "kategori-aset", "kategori", "penomoran", "saldo", "kunci"],
};

// Disimpan PER TAB browser (sessionStorage), supaya Waschen dan Cleanox bisa dibuka bersamaan di tab berbeda
// tanpa saling menimpa. localStorage hanya menyimpan pilihan terakhir untuk tab baru yang dibuka kemudian.
export function getBusiness() {
  try {
    const s = sessionStorage.getItem(KEY);
    if (BUSINESSES.includes(s)) return s;
    const v = localStorage.getItem(KEY);
    if (!BUSINESSES.includes(v)) return null;
    sessionStorage.setItem(KEY, v); // tab baru: kunci pilihan terakhir untuk tab ini
    return v;
  } catch {
    return null;
  }
}

// Tema per bisnis: <html data-business="..."> mengganti variabel warna --brand-* / --gold-* (src/index.css).
export function applyBusinessTheme(v = getBusiness()) {
  try {
    if (v && v !== "waschen") document.documentElement.dataset.business = v;
    else delete document.documentElement.dataset.business;
  } catch { /* abaikan */ }
}

export function setBusiness(v) {
  try { sessionStorage.setItem(KEY, v); localStorage.setItem(KEY, v); } catch { /* abaikan */ }
  applyBusinessTheme(v);
}

export function clearBusiness() {
  // Tab lain tetap memakai bisnisnya sendiri (sessionStorage masing-masing)
  try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch { /* abaikan */ }
  applyBusinessTheme(null);
}

const cleanPath = (p) => String(p || "").split(/[?#]/)[0].replace(/\/+$/, "");

// Apakah halaman ini sudah bisa dipakai untuk bisnis yang sedang dibuka?
export function isPathReady(pathname, business = getBusiness()) {
  const list = READY_PATHS[business];
  if (!list) return true;
  const p = cleanPath(pathname);
  return list.some((r) => p === r || p.startsWith(`${r}/`));
}

export function isSettingReady(sectionId, business = getBusiness()) {
  const list = READY_SETTINGS[business];
  return !list || list.includes(sectionId);
}

// Laporan keuangan yang siap per bisnis (id di pages/reports/index.jsx). null = semua.
// Cleanox: Rekap selisih kas (rekonsiliasi harian kasir Waschen) tidak dipakai.
const READY_REPORTS = {
  waschen: null,
  cleanox: ["profit-loss", "balance-sheet", "trial-balance", "cash-flow", "ap-aging", "aging", "mdr"],
};
// Laporan yang tidak ada sama sekali di bisnis ini (disembunyikan, bukan "Segera hadir")
const HIDDEN_REPORTS = { cleanox: ["cash-diff"] };
export const isReportHidden = (id, business = getBusiness()) => (HIDDEN_REPORTS[business] || []).includes(id);
export function isReportReady(id, business = getBusiness()) {
  const list = READY_REPORTS[business];
  return !list || list.includes(id);
}

// Bisnis yang punya cabang/outlet (filter Cabang ditampilkan). Cleanox belum punya data cabang.
export const hasOutlets = (business = getBusiness()) => business !== "cleanox";
// Deposit member (saldo pelanggan Waschen) — Cleanox tidak punya.
export const hasMemberDeposit = (business = getBusiness()) => business === "waschen";

// Sumber jurnal yang dipakai per bisnis (filter Sumber di daftar Jurnal). null = daftar Waschen.
const JOURNAL_SOURCES = {
  cleanox: [["CLEANOX", "Transaksi Cleanox"], ["PENGAJUAN", "Pengajuan"], ["AFILIASI", "Antar perusahaan"], ["MANUAL", "Manual"]],
};
export const journalSources = (business = getBusiness()) => JOURNAL_SOURCES[business] || null;

// Widget Dashboard yang tersedia per bisnis (id di pages/dashboard/registry.jsx), sekaligus urutan bawaannya. null = semua.
// Cleanox: widget khusus cabang/kasir Waschen (sinkron POS, rekon kas harian, volume cucian, per outlet) tidak dipakai.
const DASHBOARD_WIDGETS = {
  cleanox: ["tren-pendapatan", "laba-rugi", "beban", "arus-kas", "metode-bayar", "biaya-bayar", "aging", "jurnal-terkini"],
};
export const dashboardWidgets = (business = getBusiness()) => DASHBOARD_WIDGETS[business] || null;
// Impor Excel aset: Cleanox belum (foto aset masih dibaca dari buku Waschen)
export const canImportAssets = (business = getBusiness()) => business !== "cleanox";

// Nama menu yang berbeda per bisnis (path → label). Dipakai kartu Menu dan judul tab.
const MENU_LABEL = {
  cleanox: { "/finance-ho/integrasi-pos": { label: "Transaksi Pendapatan", hint: "Nota POS Cleanox & jurnalnya" } },
};
export const menuLabel = (path, business = getBusiness()) => MENU_LABEL[business]?.[path] || null;

// Halaman awal setelah memilih bisnis (Dashboard Cleanox belum ada → Menu).
export const homePath = (business = getBusiness()) => (isPathReady("/finance-ho/dashboard", business) ? "/finance-ho/dashboard" : "/finance-ho/menu");
