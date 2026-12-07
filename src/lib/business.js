// Bisnis yang sedang dikelola setelah login: "waschen" atau "cleanox". Disimpan di localStorage dan dihapus
// saat login/logout (lihat clearSession di lib/api.js), jadi pilihan selalu ditanyakan lagi setiap login.
const KEY = "alfi.business";

export const BUSINESSES = ["waschen", "cleanox"];

export function getBusiness() {
  try {
    const v = localStorage.getItem(KEY);
    return BUSINESSES.includes(v) ? v : null;
  } catch {
    return null;
  }
}

export function setBusiness(v) {
  try { localStorage.setItem(KEY, v); } catch { /* abaikan */ }
}

export function clearBusiness() {
  try { localStorage.removeItem(KEY); } catch { /* abaikan */ }
}
