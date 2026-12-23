import path from "path";
import { loadRefund } from "./refund.controller.js";
import { assetUrl, employeeNames } from "./nota.controller.js";
import { refundJournalOf } from "../../utils/refundJournal.js";
import { refundIdFromKey } from "../../utils/refundViewLink.js";

// ════════════════════════════════════════════════════════════════════════════
// Halaman publik LIHAT SAJA untuk pengajuan refund FL + progres Finance (dibuka dari surat refund).
// Tanpa login: hanya lewat alamat bertanda tangan. Nomor HP dan rekening pelanggan sengaja tidak ditampilkan.
// ════════════════════════════════════════════════════════════════════════════

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rupiah = (v) => `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(v) || 0)}`;
const when = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(v || ""));
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}${m[4] ? `, ${m[4]}.${m[5]}` : ""}` : "";
};

function proofTile(url, label) {
  if (!url) return "";
  const pdf = /\.pdf(\?|$)/i.test(url);
  const body = pdf ? '<span class="thumb pdf"><b>PDF</b>Buka dokumen</span>' : `<img class="thumb" src="${esc(url)}" alt="${esc(label)}">`;
  return `<a class="tile" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${body}<span class="cap">${esc(label)}</span></a>`;
}

// Kartu tegak di tengah layar (tampilan seperti modal), ringkas supaya muat satu layar.
const CSS = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;padding:12px;background:#64748b;color:#0f172a;font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
main{width:100%;max-width:440px;margin:auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 20px 48px rgba(15,23,42,.35)}
p,h1,h2{margin:0;overflow-wrap:anywhere}
header{padding:12px 18px;background:#5f1340;color:#fff}
.eyebrow{font-size:10px;letter-spacing:.08em;text-transform:uppercase;opacity:.75}
.title{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin:2px 0}
h1{font-size:15px;letter-spacing:.01em}
header .meta{font-size:11px;opacity:.8}
.badge{padding:2px 10px;border-radius:99px;font-size:11px;font-weight:700;background:#fef3c7;color:#92400e}
.badge.ok{background:#d1fae5;color:#065f46}.badge.no{background:#ffe4e6;color:#9f1239}
section{padding:9px 18px;border-top:1px solid #eef2f7}
h2{margin-bottom:5px;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#94a3b8}
.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;border-top:0}
.summary h2{margin-bottom:1px}.summary b{font-size:13px}
.amount b{font-size:17px;color:#0369a1}
.muted{color:#64748b;font-size:11px}
.note{padding:7px 10px;border-radius:10px;background:#f8fafc;border:1px solid #eef2f7;font-size:12px}
ol{list-style:none;margin:0;padding:0}
li{position:relative;display:flex;gap:10px;padding-bottom:6px}
li:last-child{padding-bottom:0}
li:not(:last-child)::before{content:"";position:absolute;left:8px;top:18px;bottom:0;width:2px;background:#e2e8f0}
li.done:not(:last-child)::before{background:#a7f3d0}
.dot{flex:none;width:18px;height:18px;border-radius:50%;border:2px solid #cbd5e1;background:#fff;text-align:center;line-height:14px;font-size:10px;font-weight:700}
.done .dot{background:#059669;border-color:#059669;color:#fff}.bad .dot{background:#e11d48;border-color:#e11d48;color:#fff}
.label{font-weight:600;font-size:12px}li:not(.done):not(.bad) .label{color:#64748b;font-weight:500}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.tile{display:block;color:#334155;text-decoration:none}
.thumb{display:block;width:100%;height:96px;object-fit:cover;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc}
.tile:hover .thumb{border-color:#5f1340}
.pdf{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:#64748b;font-size:11px}
.pdf b{padding:2px 8px;border-radius:5px;background:#fee2e2;color:#b91c1c}
.cap{display:block;margin-top:4px;font-size:11px;font-weight:600}
footer{padding:7px 18px;background:#f8fafc;border-top:1px solid #eef2f7;color:#94a3b8;font-size:10px;text-align:center}
`;

const page = (title, body) => `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>${CSS}</style></head><body><main>${body}</main></body></html>`;

const message = (text) => `<section style="border-top:0;text-align:center"><p>${esc(text)}</p></section>`;

// GET /api/finance-ho/pos/refunds/lihat/:key
export async function getRefundView(req, res) {
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", // alamat bertanda tangan tidak ikut terkirim saat memuat gambar dari POS
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' https: http:; style-src 'unsafe-inline'",
  });
  const missing = () => res.status(404).send(page("Tidak ditemukan", message("Pengajuan refund tidak ditemukan.")));
  try {
    const id = refundIdFromKey(req.params.key);
    const d = id ? await loadRefund(id) : null;
    if (!d) return missing();
    const { r, review } = d;
    const rejected = r.pos_status === "Rejected" || (r.pos_status !== "Approved" && review?.status === "REJECTED");
    const approved = !rejected && (r.pos_status === "Approved" || review?.status === "APPROVED");
    const posBy = r.reviewed_by_employee_id ? (await employeeNames([r.reviewed_by_employee_id])).get(Number(r.reviewed_by_employee_id)) : null;
    const decidedBy = review?.reviewed_by_name || posBy;
    const decidedAt = review?.reviewed_at || r.reviewed_at;
    const journal = await refundJournalOf(id);
    const rejectNote = r.decline_notes || review?.reject_reason;
    const proofUrl = review?.proof_url ? `/api/finance-ho/pos/refunds/bukti/${path.basename(review.proof_url)}` : null;

    // Bukti bisa diunggah di alfi, atau di SuperApp saat menyetujui (approve_path)
    const transferUrl = proofUrl || assetUrl(r.approve_path);
    const step = (done, label, detail, bad = false) => ({ done, label, detail, bad });
    const join = (...x) => x.filter(Boolean).join(" · ");
    const steps = [step(true, "Diajukan frontliner", join(when(r.requested_at), d.cashier))];
    if (rejected) {
      steps.push(step(true, "Ditolak", join(when(decidedAt), decidedBy, rejectNote && `Alasan: ${rejectNote}`), true));
    } else {
      steps.push(step(approved, approved ? "Disetujui Finance" : "Menunggu persetujuan Finance", approved ? join(when(decidedAt), decidedBy) : ""));
      if (r.refund_type !== "Deposit") {
        steps.push(step(Boolean(review?.letter_saved_at), "Surat refund dibuat", review?.letter_saved_at ? join(when(review.letter_date), review.letter_no) : "Belum dibuat"));
        steps.push(step(Boolean(transferUrl), "Bukti transfer diunggah", proofUrl ? when(review.proof_uploaded_at) : transferUrl ? join(when(r.reviewed_at), "diunggah lewat SuperApp") : "Belum diunggah"));
      }
      // Refund uang karena Hapus Nota tidak dijurnal tersendiri
      if (r.refund_type === "Deposit" || !/hapus\s*nota/i.test(String(r.source || ""))) {
        steps.push(step(Boolean(journal), "Dijurnal", journal ? journal.entry_no : "Belum dijurnal"));
      }
    }

    const tiles = [
      proofTile(assetUrl(r.payment_proof_url), "Bukti bayar nota"),
      proofTile(assetUrl(r.attachment_url), "Bukti tambahan"),
      proofTile(transferUrl, "Bukti transfer refund"),
    ].join("");

    const badge = rejected ? ["no", "Ditolak"]
      : !approved ? ["", "Menunggu persetujuan"]
      : steps.every((x) => x.done) ? ["ok", "Selesai"]
      : ["ok", "Disetujui · diproses"];

    return res.send(page(`Refund ${r.order_no}`, `
<header>
<p class="eyebrow">Pengajuan refund</p>
<div class="title"><h1>${esc(r.order_no)}</h1><span class="badge ${badge[0]}">${esc(badge[1])}</span></div>
<p class="meta">${esc(join(d.outlet_name, d.cashier && `diajukan ${d.cashier}`, when(r.requested_at)))}</p>
</header>
<div class="body"><div class="info">
<section class="summary">
<div class="amount"><h2>Nominal ${esc(r.refund_type)}</h2><b>${esc(rupiah(r.amount))}</b></div>
<div><h2>Pelanggan</h2><b>${esc(r.customer_name || "-")}</b></div>
<div><h2>Sudah dibayar</h2><b>${esc(rupiah(r.paid_amount))}</b><p class="muted">${esc(r.methods || r.payment_method || "-")}</p></div>
</section>
<section><h2>Alasan pengajuan</h2><p class="note">${esc(r.reason || "-")}</p></section>
${review?.kronologi ? `<section><h2>Kronologi</h2><p class="note">${esc(review.kronologi)}</p></section>` : ""}
<section><h2>Status pengerjaan</h2><ol>${steps.map((x) => `<li class="${x.bad ? "bad" : x.done ? "done" : ""}"><span class="dot">${x.bad ? "✕" : x.done ? "✓" : ""}</span><div><p class="label">${esc(x.label)}</p><p class="muted">${esc(x.detail)}</p></div></li>`).join("")}</ol></section>
</div>
<section class="proofs"><h2>Bukti</h2>${tiles ? `<div class="tiles">${tiles}</div>` : '<p class="muted">Belum ada bukti.</p>'}</section></div>
<footer>Halaman lihat saja · Alora Finance</footer>`));
  } catch (err) {
    console.error("[getRefundView]", err);
    return res.status(500).send(page("Gagal memuat", message("Halaman gagal dimuat. Coba lagi.")));
  }
}
