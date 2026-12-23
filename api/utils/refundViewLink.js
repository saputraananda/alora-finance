// Link "Lampiran" pada surat refund → halaman lihat-saja tanpa login (controllers/pos/refundPublic.controller.js).
// Alamatnya memuat tanda tangan HMAC, jadi tidak bisa ditebak atau diganti ke refund lain.
import crypto from "crypto";

const sign = (id) => crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`refund-view:${id}`).digest("hex").slice(0, 32);

/** null bila ALFI_PUBLIC_URL / SESSION_SECRET belum diisi. */
export function refundViewUrl(id) {
  const base = String(process.env.ALFI_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (!base || !process.env.SESSION_SECRET || !id) return null;
  return `${base}/api/finance-ho/pos/refunds/lihat/${id}-${sign(id)}`;
}

/** "id-tandatangan" → id refund, atau 0 bila tidak sah. */
export function refundIdFromKey(key) {
  const m = /^(\d{1,10})-([0-9a-f]{32})$/.exec(String(key || ""));
  if (!m || !process.env.SESSION_SECRET) return 0;
  return crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(Number(m[1])))) ? Number(m[1]) : 0;
}
