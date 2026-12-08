// Dokumen cetak pengajuan: Purchase Request, Purchase Order, Form Reimbursement.
// Isi dan susunannya mengikuti SuperApp (pengajuan-alora: PRModal, POModal, ReimburseModal).

const WASCHEN_COMPANY_ID = 5;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const title = (v) => (v ? esc(String(v).toLowerCase().replace(/(?:^|\s+)\S/g, (c) => c.toUpperCase())) : "—");
const money = (v) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(v) || 0);
const date = (v, month = "long") => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("id-ID", { day: "2-digit", month, year: "numeric" }) : "—";
};
const dateShort = (v) => date(v, "short");
const jobLabel = (level) => ({ 1: "Direktur", 2: "Manager", 3: "Supervisor" })[Number(level)] || "Staff";

const CSS = `
@page { size: A4 portrait; margin: 18mm 20mm; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; font-size: 12px; color: #1e293b; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media screen { body { padding: 28px 32px; } }
.kop { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2.5px solid #1e293b; padding-bottom: 18px; margin-bottom: 24px; }
.company { font-size: 20px; font-weight: 900; letter-spacing: -0.5px; color: #0f172a; }
.muted { font-size: 11px; color: #94a3b8; margin-top: 4px; }
.doc-name { font-size: 17px; font-weight: 900; color: #059669; text-transform: uppercase; letter-spacing: 0.1em; text-align: right; }
.doc-code { font-size: 14px; font-weight: 700; color: #334155; margin-top: 4px; text-align: right; }
.right { text-align: right; }
.grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; margin-bottom: 24px; }
.section-title { font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #94a3b8; margin-bottom: 12px; }
.info { margin-bottom: 12px; }
.info-label { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #94a3b8; margin-bottom: 2px; }
.info-value { font-size: 13px; font-weight: 700; white-space: pre-line; overflow-wrap: anywhere; }
.info-sub { font-size: 11px; color: #64748b; margin-top: 2px; overflow-wrap: anywhere; }
table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; margin-bottom: 20px; }
th { padding: 10px 12px; font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; background: #f1f5f9; border-bottom: 1px solid #e2e8f0; text-align: left; }
td { padding: 12px; border-bottom: 1px solid #f1f5f9; color: #334155; }
th.r, td.r { text-align: right; }
.item-name { font-weight: 700; color: #0f172a; font-size: 13px; }
.item-desc { font-size: 10px; color: #94a3b8; margin-top: 2px; }
tfoot td { background: #f8fafc; border-top: 2px solid #cbd5e1; font-weight: 700; color: #475569; }
.total { font-size: 15px; font-weight: 900; color: #059669; white-space: nowrap; }
.note { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; }
.note-text { font-size: 12px; color: #475569; line-height: 1.5; white-space: pre-line; }
.sigs { display: grid; gap: 12px; margin-top: 28px; }
.sig { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 8px; text-align: center; }
.sig-space { height: 52px; border-bottom: 1.5px dashed #cbd5e1; margin-bottom: 10px; }
.sig-name { font-size: 12px; font-weight: 700; color: #334155; }
.sig-role { font-size: 10px; color: #64748b; margin-top: 3px; }
.sig-date { font-size: 10px; color: #94a3b8; margin-top: 3px; }
.wait { color: #d97706; font-style: italic; }
.footer { display: flex; justify-content: space-between; font-size: 9px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 12px; margin-top: 32px; }
`;

const info = (label, value, sub) => `<div class="info"><div class="info-label">${label}</div><div class="info-value">${value}</div>${sub ? `<div class="info-sub">${sub}</div>` : ""}</div>`;
const note = (label, text) => (text ? `<div class="note"><div class="info-label">${label}</div><div class="note-text">${esc(text)}</div></div>` : "");

// signed = false → kotak menampilkan "Menunggu"
const sig = (label, name, role, when, signed = true) => `<div class="sig"><div class="info-label">${label}</div><div class="sig-space"></div>${
  signed && name
    ? `<div class="sig-name">${title(name)}</div><div class="sig-role">${role}</div><div class="sig-date">${dateShort(when)}</div>`
    : `<div class="sig-role">${role}</div><div class="sig-date wait">Menunggu</div>`
}</div>`;

const qtyOf = (d) => Number(d.ga_qty || d.qty);
const bankInfo = (d) => info("Bank", title(d.bank_name)) + info("No. Rekening", esc(d.nomor_rekening || "—")) + info("Atas Nama", title(d.atas_nama));
const outletSub = (d) => (d.outlet_name || Number(d.company_id) === WASCHEN_COMPANY_ID ? `Outlet: ${esc(d.outlet_name || "Seluruh Outlet")}` : "");
const requester = (d) => `<div><div class="section-title">Diajukan Oleh</div>${
  info("Nama", title(d.pengaju_name), esc(d.employee_code))
}${info("Departemen", title(d.department_name))}${info("Kategori", esc(d.company_name || "—"), outletSub(d))}${info("Tanggal Pengajuan", date(d.tanggal_pengajuan))}</div>`;

function itemTable(d, { nameHeader = "Nama Barang", totalLabel = "Total Estimasi" } = {}) {
  const qty = qtyOf(d);
  const total = d.estimasi_harga ? money(Number(d.estimasi_harga) * qty) : "—";
  return `<table><thead><tr><th>${nameHeader}</th><th>Merk</th><th class="r">Qty</th><th>Satuan</th><th class="r">Harga</th><th class="r">Subtotal</th></tr></thead>
<tbody><tr><td><div class="item-name">${title(d.nama_barang)}</div>${d.deskripsi ? `<div class="item-desc">${esc(d.deskripsi)}</div>` : ""}</td><td>${title(d.ga_merk || d.merk)}</td><td class="r">${qty}</td><td>${esc(d.satuan_name || "—")}</td><td class="r">${d.estimasi_harga ? money(d.estimasi_harga) : "—"}</td><td class="r">${total}</td></tr></tbody>
<tfoot><tr><td colspan="5" class="r">${totalLabel}</td><td class="r total">${total}</td></tr></tfoot></table>`;
}

function purchaseRequest(d) {
  const source = d.link_title ? info("Link Referensi", esc(d.link_title), esc(d.link_url)) : "";
  const signatures = d.is_routine || (d.ga_name && !d.spv_name)
    ? [sig("Diajukan Oleh", d.is_routine ? d.ga_name || d.pengaju_name : d.pengaju_name, "General Affair", d.approved_ga_at || d.tanggal_pengajuan)]
    : [
        sig("Diajukan Oleh", d.pengaju_name, jobLabel(d.pengaju_job_level), d.tanggal_pengajuan),
        sig("Disetujui Supervisor", d.spv_name, "Supervisor", d.approved_spv_at),
      ];
  return {
    date: d.approved_spv_at || d.created_at,
    body: `<div class="grid-2">${requester(d)}<div><div class="section-title">Detail</div>${info("Tipe", "Pengajuan Barang")}${source}</div></div>
${itemTable(d)}${note("Alasan Pembelian", d.alasan_pembelian)}
<div class="sigs" style="grid-template-columns:repeat(${signatures.length}, minmax(0, 240px));justify-content:${signatures.length === 1 ? "end" : "space-between"}">${signatures.join("")}</div>`,
  };
}

function purchaseOrder(d) {
  const poDate = d.approved_ga_at || d.approved_finance_at || d.created_at;
  const isLink = d.vendor_mode === "link";
  const address = (Number(d.company_id) === WASCHEN_COMPANY_ID && d.outlet_address) || d.company_address || "—";
  const to = [
    info(isLink ? "Sumber" : "Vendor", isLink ? esc(d.link_title || "—") : title(d.vendor)),
    !isLink && d.vendor_alamat ? info("Alamat", esc(d.vendor_alamat)) : "",
    !isLink && d.vendor_telepon ? info("Telepon", esc(d.vendor_telepon)) : "",
    isLink && d.link_url ? info("URL", esc(d.link_url)) : "",
    info("Tipe", "Pengajuan Barang"),
  ].join("");
  const submitterRole = d.ga_name ? "General Affair" : Number(d.requires_ga) === 0 ? "Finance, Accounting &amp; Tax" : "Pengaju";
  return {
    date: poDate,
    body: `<div class="grid-2"><div>${info("Kategori", esc(d.company_name || "—"), outletSub(d))}${info("Alamat", esc(address))}${info("Tanggal PO", date(poDate))}</div>
<div><div class="section-title">Kepada</div>${to}</div></div>
${itemTable(d)}${note("Alasan Pembelian", d.alasan_pembelian)}${note("Catatan General Affair", d.ga_note)}${note("Catatan Finance", d.finance_note)}
<div class="sigs" style="grid-template-columns:repeat(3, 1fr)">${
      sig("Mengajukan", d.ga_name || d.pengaju_name, submitterRole, d.approved_ga_at || d.tanggal_pengajuan)
    }${sig("Mengetahui", d.finance_spv_name, "Supervisor Finance", d.approved_finance_at)}${
      sig("Menyetujui", d.director_name, "Direktur Alora Group", d.approved_finance_at, !!d.approved_finance_at)
    }</div>`,
  };
}

function reimbursement(d) {
  return {
    date: d.created_at,
    body: `<div class="grid-2">${requester(d)}<div><div class="section-title">Detail Reimbursement</div>${info("Tipe", "Reimburse")}${bankInfo(d)}</div></div>
${itemTable(d, { nameHeader: "Nama Pengeluaran", totalLabel: "Total Pengajuan" })}${note("Keterangan", d.alasan_pembelian)}
<div class="sigs" style="grid-template-columns:repeat(5, 1fr)">${
      sig("Pemohon", d.pengaju_name, jobLabel(d.pengaju_job_level), d.tanggal_pengajuan)
    }${sig("Diketahui", d.spv_name, "SPV Departemen", d.approved_spv_at)}${
      sig("Disetujui", d.finance_spv_name, "SPV Finance", d.approved_finance_at)
    }${sig("Disetujui", d.director_name || d.bod_name, "BoD", d.approved_finance_at || d.approved_bod_at, !!(d.approved_finance_at || d.approved_bod_at))}${
      sig("Diperiksa", d.finance_staff_name, "Staf Finance", d.paid_at || d.completed_at)
    }</div>`,
  };
}

export const DOCUMENTS = {
  pr: { label: "Purchase Request", build: purchaseRequest },
  po: { label: "Purchase Order", build: purchaseOrder },
  reimburse: { label: "Form Reimbursement", heading: "Form Pengajuan Reimbursement", build: reimbursement },
};

// Dokumen yang tersedia untuk satu pengajuan, aturannya sama dengan SuperApp
export function documentsFor(pr) {
  const status = Number(pr.status);
  if (pr.type === "reimburse") return [2, 5, 6, 7].includes(status) ? ["reimburse"] : [];
  return [
    ...([2, 3, 4, 5, 6, 7].includes(status) ? ["pr"] : []),
    ...([4, 5, 6, 7].includes(status) ? ["po"] : []),
  ];
}

export function documentHtml(kind, d) {
  const doc = DOCUMENTS[kind];
  const { date: docDate, body } = doc.build(d);
  return `<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"/><title>${doc.label} — ${esc(d.pr_code)}</title><style>${CSS}</style></head><body>
<div class="kop"><div><div class="company">PT WASCHEN ALORA INDONESIA</div><div class="muted">Alora Group Indonesia</div></div>
<div><div class="doc-name">${doc.heading || doc.label}</div><div class="doc-code">${esc(d.pr_code)}</div><div class="muted right">${date(docDate)}</div></div></div>
${body}
<div class="footer"><span>Dicetak: ${new Date().toLocaleString("id-ID")}</span><span>${esc(d.pr_code)} · PT Waschen Alora Indonesia</span></div>
</body></html>`;
}
