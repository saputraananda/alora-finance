// Tampilan nama metode bayar: "QRIS" ditulis "QRIS Statis" (yang sudah memuat "Statis" tidak diubah).
export const methodLabel = (s) => (typeof s === "string" ? s.replace(/\bQRIS\b(?!\s+statis)/gi, "QRIS Statis") : s);
