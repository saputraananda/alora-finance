// Warna tema (merek) dibaca dari variabel CSS --brand-* di src/index.css, supaya ganti tema per bisnis cukup
// mengubah variabel itu. Dipakai di tempat yang tidak bisa memakai kelas Tailwind brand-*: atribut SVG/grafik,
// jendela cetak terpisah, dan URL avatar. Nilai dibaca saat dipanggil (saat render), bukan saat file dimuat.
const FALLBACK = {
  50: [236, 253, 245], 100: [209, 250, 229], 200: [167, 243, 208], 300: [110, 231, 183], 400: [52, 211, 153], 500: [16, 185, 129],
  600: [5, 150, 105], 700: [4, 120, 87], 800: [6, 95, 70], 900: [6, 78, 59], 950: [2, 44, 34],
};

function channels(shade) {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(`--brand-${shade}`).trim();
    const c = raw.split(/\s+/).map(Number);
    if (c.length === 3 && c.every(Number.isFinite)) return c;
  } catch { /* abaikan */ }
  return FALLBACK[shade] || FALLBACK[600];
}

// "rgb(5 150 105)" atau dengan transparansi "rgb(5 150 105 / 0.5)"
export function brandColor(shade, alpha = 1) {
  const [r, g, b] = channels(shade);
  return alpha >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha})`;
}

// "059669" (tanpa #), untuk parameter URL seperti ui-avatars
export function brandHex(shade) {
  return channels(shade).map((n) => n.toString(16).padStart(2, "0")).join("");
}

// Aksen emas tema (CTA/sorotan), mis. seri pembanding di grafik
export function goldColor(alpha = 1) {
  try {
    const c = getComputedStyle(document.documentElement).getPropertyValue("--gold-400").trim().split(/\s+/).map(Number);
    if (c.length === 3 && c.every(Number.isFinite)) return alpha >= 1 ? `rgb(${c[0]} ${c[1]} ${c[2]})` : `rgb(${c[0]} ${c[1]} ${c[2]} / ${alpha})`;
  } catch { /* abaikan */ }
  return "rgb(229 184 44)";
}
