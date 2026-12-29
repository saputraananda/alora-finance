import { myWaschenPool, cleanoxPosPool, mainPool, getOutlets, usesWaschenPos } from "../../db/pool.js";
import { toFixed2 } from "../../utils/currencyHelpers.js";
import fs from "fs";
import path from "path";

// ════════════════════════════════════════════════════════════════════════════
// RINCIAN NOTA (read-only dari POS) — dipakai Frontliner Kasir, Customer, dan Account Receivable.
// Bukti pembayaran disimpan POS sebagai path (/uploads/...). Alamat lengkapnya = POS_ASSET_BASE_URL + path.
// ════════════════════════════════════════════════════════════════════════════

export const assetUrl = (p) => {
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  const base = String(process.env.POS_ASSET_BASE_URL || "").replace(/\/+$/, "");
  return base ? `${base}${p.startsWith("/") ? "" : "/"}${p}` : null;
};

// Halaman riwayat nota di aplikasi POS: {POS_APP_URL}/riwayat/{no nota}. Alamat POS berbeda di dev dan production, jadi dari .env.
export const posNotaUrl = (orderNo) => {
  const origin = String(process.env.POS_APP_URL || "").trim().replace(/\/+$/, "");
  return origin && orderNo ? `${origin}/riwayat/${encodeURIComponent(orderNo)}` : null;
};

export const trackingUrl = (orderNo) => {
  const origin = String(process.env.CUSTOMER_APP_URL || "").trim().replace(/\/+$/, "");
  return origin && orderNo ? `${origin}/tracking?trackingNo=${encodeURIComponent(orderNo)}` : null;
};

export async function employeeNames(ids) {
  const uniq = [...new Set(ids.map(Number).filter(Boolean))];
  const map = new Map();
  if (!uniq.length) return map;
  try {
    const [rows] = await mainPool.query("SELECT employee_id, full_name FROM mst_employee WHERE employee_id IN (?)", [uniq]);
    rows.forEach((r) => map.set(Number(r.employee_id), r.full_name));
  } catch (err) {
    console.error("[nota] nama pegawai gagal dibaca:", err.message);
  }
  return map;
}

// Foto bukti bayar POS Cleanox: path /pos-transactions/payment-proof/... + CLEANOX_ASSET_BASE_URL (alamat POS Cleanox, dari .env).
// Foto bukti bayar Cleanox ada di folder server (bukan alamat web publik). Folder dibaca langsung.
// Isi CLEANOX_PAYMENT_PROOF_DIR, atau cukup CLEANOX_ASSET_BASE_URL berisi folder situs (diawali "/").
const cleanoxProofDirs = () => {
  const d = String(process.env.CLEANOX_PAYMENT_PROOF_DIR || "").trim();
  if (d) return [d];
  const base = String(process.env.CLEANOX_ASSET_BASE_URL || "").trim();
  if (!(base.startsWith("/") || /^[a-z]:[\\/]/i.test(base))) return [];
  return [path.join(base, "storage", "transaction-payment-proofs"), path.join(base, "storage", "assets", "transaction-payment-proofs")];
};
const cleanoxProofFile = (file) => {
  for (const dir of cleanoxProofDirs()) { const full = path.join(dir, file); if (fs.existsSync(full)) return full; }
  return null;
};
const cleanoxAssetUrl = (p) => {
  if (!p) return null;
  const file = path.basename(String(p));
  if (!file || !cleanoxProofFile(file)) return null;
  return `/api/finance-ho/pos/bukti-cleanox/${encodeURIComponent(file)}`;
};

// Publik (dipakai <img>, nama file dari database): hanya membaca satu nama file di folder bukti.
export async function getBuktiCleanox(req, res) {
  const file = path.basename(String(req.params.file || ""));
  if (!/^[\w.-]+\.(jpe?g|png|webp|gif)$/i.test(file)) return res.status(404).end();
  const full = cleanoxProofFile(file);
  if (!full) return res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=3600");
  return res.sendFile(path.resolve(full));
}

const CLX_PAY = { lunas: "Lunas", belum_lunas: "Belum Lunas", dp: "DP" };
const CLX_WORK_PCT = { Scheduled: 10, In_Progress: 50, Completed: 100, Cancelled: 0 };
const CLX_MODE = { home_service: "Home service", take_home: "Take home" };

// Rincian nota POS Cleanox (hanya baca). Bentuk jawabannya sama dengan nota Waschen supaya NotaModal dipakai bersama.
async function getNotaCleanox(req, res) {
  const byNo = String(req.query.order_no || "").trim();
  const id = Number(req.params.id) || 0;
  const [tx] = await cleanoxPosPool.query(
    byNo ? "SELECT * FROM tr_transactions WHERE transaction_no = ? LIMIT 1" : "SELECT * FROM tr_transactions WHERE id = ? LIMIT 1",
    [byNo || id]
  );
  const t = tx[0];
  if (!t) return res.status(404).json({ message: "Nota tidak ditemukan." });

  const [items] = await cleanoxPosPool.query(
    `SELECT i.id, i.service_id, s.name AS service_name, i.qty, COALESCE(NULLIF(i.unit_label, ''), s.satuan_name) AS unit,
            i.final_price_snapshot AS unit_price, i.line_total AS subtotal, i.promo_name_snapshot, i.item_source
     FROM tr_transaction_items i LEFT JOIN mst_services s ON s.id = i.service_id WHERE i.transaction_id = ? ORDER BY i.id`,
    [t.id]
  );
  const [pays] = await cleanoxPosPool.query(
    `SELECT p.id, p.payment_kind AS log_type, p.amount, p.created_by, DATE_FORMAT(COALESCE(p.created_at, p.paid_date), '%Y-%m-%d %H:%i') AS at,
            COALESCE(NULLIF(m.label, ''), m.name) AS payment_method
     FROM tr_transaction_payments p LEFT JOIN mst_payment_method m ON m.id = p.payment_method_id
     WHERE p.transaction_id = ? AND p.voided_at IS NULL ORDER BY p.id`,
    [t.id]
  );
  const [pm] = t.payment_method_id ? await cleanoxPosPool.query("SELECT COALESCE(NULLIF(label, ''), name) AS name FROM mst_payment_method WHERE id = ?", [t.payment_method_id]) : [[]];
  const [prf] = await cleanoxPosPool.query(
    "SELECT id, photo_path, payment_id FROM tr_transaction_payment_proofs WHERE transaction_id = ? ORDER BY sort_order, id",
    [t.id]
  );
  const names = await employeeNames([t.created_by, ...pays.map((p) => p.created_by)]);
  const payAt = new Map(pays.map((p) => [Number(p.id), p]));
  const proofs = prf.map((x) => {
    const p = payAt.get(Number(x.payment_id));
    return { label: p ? `${p.payment_method || "Pembayaran"} · ${p.at}` : "Pembayaran", path: x.photo_path, url: cleanoxAssetUrl(x.photo_path) };
  });
  const cancelled = t.status === "Cancelled";

  return res.json({
    nota: {
      id: Number(t.id),
      order_no: t.transaction_no,
      outlet_name: "Cleanox",
      outlet_full_name: "Cleanox",
      customer_address: t.customer_address || null,
      access_code: null,
      parfume_name: null,
      is_delivery: false,
      service_label: CLX_MODE[t.service_mode] || t.service_mode || null,
      detail_pill: t.total_people ? `${t.total_people} orang` : null,
      surcharge_label: "Biaya transport",
      delivery_address: null,
      settled_by: null,
      settled_at: t.payment_settled_date || null,
      change_amount: 0,
      tracking_url: null,
      customer_name: t.customer_name || "-",
      customer_phone: t.customer_phone || null,
      cashier: names.get(Number(t.created_by)) || null,
      order_date: t.service_date,
      paid_at: t.payment_settled_date || null,
      order_category: CLX_MODE[t.service_mode] || "Cleanox",
      speed_name: null,
      total_weight_kg: 0,
      total_pcs: 0,
      subtotal: toFixed2(t.subtotal_amount),
      speed_surcharge: toFixed2(t.transport_fee),
      discount_amount: toFixed2(t.discount_amount),
      discount_notes: t.discount_name_snapshot || null,
      grand_total: toFixed2(t.final_amount),
      paid_amount: toFixed2(t.paid_amount),
      payment_status: CLX_PAY[t.payment_status] || "Belum Lunas",
      payment_method: pm[0]?.name || null,
      work_status: String(cancelled ? 0 : CLX_WORK_PCT[t.status] ?? 10),
      special_notes: t.notes || null,
      is_void: cancelled,
      refund_nota: false,
    },
    items: items.map((i) => ({
      ...i,
      qty: Number(i.qty),
      unit: i.unit || "",
      unit_price: toFixed2(i.unit_price),
      subtotal: toFixed2(i.subtotal),
      is_cleanox: false,
      service_code: null,
      item_work_status: null,
      pickup: null,
      condition_notes: i.promo_name_snapshot ? `Promo: ${i.promo_name_snapshot}` : null,
    })),
    payments: pays.map((p) => ({ ...p, amount: toFixed2(p.amount), cashier: names.get(Number(p.created_by)) || null })),
    proofs,
    proof_base_configured: Boolean(process.env.CLEANOX_ASSET_BASE_URL),
  });
}

// GET /pos/nota/:id  (id transaksi POS) atau ?order_no=
export async function getNota(req, res) {
  try {
    if (!usesWaschenPos()) return await getNotaCleanox(req, res);
    const byNo = String(req.query.order_no || "").trim();
    const id = Number(req.params.id) || 0;
    const [tx] = await myWaschenPool.query(
      byNo
        ? "SELECT t.*, c.name AS customer_name, c.phone AS customer_phone FROM tr_transaction t LEFT JOIN mst_customer c ON c.id = t.customer_id WHERE t.order_no = ? LIMIT 1"
        : "SELECT t.*, c.name AS customer_name, c.phone AS customer_phone FROM tr_transaction t LEFT JOIN mst_customer c ON c.id = t.customer_id WHERE t.id = ? LIMIT 1",
      [byNo || id]
    );
    const t = tx[0];
    if (!t) return res.status(404).json({ message: "Nota tidak ditemukan." });

    // Item: kolom tambahan (status, kode layanan, catatan) dengan fallback bila kolom/tabel belum ada.
    let items;
    try {
      [items] = await myWaschenPool.query(
        `SELECT td.id, td.service_id, s.code AS service_code, td.service_name, td.qty, td.unit, td.unit_price, td.subtotal, td.is_cleanox,
                td.item_work_status, td.fulfillment_type, td.brand, td.color, td.material, td.size, td.condition_notes, td.laundry_method_id
         FROM tr_transaction_detail td LEFT JOIN mst_service s ON s.id = td.service_id
         WHERE td.transaction_id = ? ORDER BY td.id`,
        [t.id]
      );
    } catch (e) {
      console.error("[nota] item detail lengkap gagal, pakai kolom dasar:", e.message);
      [items] = await myWaschenPool.query(
        "SELECT service_name, qty, unit, unit_price, subtotal, is_cleanox FROM tr_transaction_detail WHERE transaction_id = ? ORDER BY id",
        [t.id]
      );
    }
    let extra = {};
    try {
      const [ex] = await myWaschenPool.query(
        `SELECT COALESCE(NULLIF(TRIM(c.full_address), ''), NULLIF(TRIM(c.address), '')) AS customer_address,
                COALESCE(NULLIF(TRIM(o.full_name), ''), o.name) AS outlet_full_name
         FROM tr_transaction t LEFT JOIN mst_customer c ON c.id = t.customer_id LEFT JOIN mst_outlet o ON o.id = t.outlet_id WHERE t.id = ?`,
        [t.id]
      );
      extra = ex[0] || {};
    } catch (e) {
      console.error("[nota] alamat/outlet tambahan gagal:", e.message);
    }
    const [pays] = await myWaschenPool.query(
      "SELECT id, log_type, amount, payment_method, payment_proof_url, notes, cashier_employee_id, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS at FROM tr_payment_log WHERE transaction_id = ? ORDER BY id",
      [t.id]
    );
    const outlets = await getOutlets();
    const names = await employeeNames([t.cashier_employee_id, t.settled_by_employee_id, ...pays.map((p) => p.cashier_employee_id)]);

    // Refund Nota: diajukan hapus tapi punya pengajuan refund yang tidak ditolak → tetap aktif di alfi
    const [[rfa]] = Number(t.is_delete_requested) === 1
      ? await myWaschenPool.query("SELECT COUNT(*) AS n FROM tr_transaction_refund WHERE transaction_id = ? AND status <> 'Rejected'", [t.id])
      : [[{ n: 0 }]];
    const refundNota = Number(rfa.n) > 0;

    const proofs = [];
    if (t.payment_proof_url) proofs.push({ label: `Pembayaran ${t.payment_method || ""}`.trim(), path: t.payment_proof_url, url: assetUrl(t.payment_proof_url) });
    pays.forEach((p) => {
      if (p.payment_proof_url && !proofs.some((x) => x.path === p.payment_proof_url)) proofs.push({ label: `${p.payment_method || "Pembayaran"} · ${p.at}`, path: p.payment_proof_url, url: assetUrl(p.payment_proof_url) });
    });

    return res.json({
      nota: {
        id: Number(t.id),
        order_no: t.order_no,
        outlet_name: outlets.find((o) => o.id === Number(t.outlet_id))?.name || `Outlet #${t.outlet_id}`,
        outlet_full_name: extra.outlet_full_name || outlets.find((o) => o.id === Number(t.outlet_id))?.name || null,
        customer_address: extra.customer_address || null,
        access_code: t.access_code || null,
        parfume_name: t.parfume_name || null,
        is_delivery: Number(t.is_delivery) === 1,
        delivery_address: t.delivery_address || null,
        settled_by: names.get(Number(t.settled_by_employee_id)) || null,
        settled_at: t.settled_at || null,
        change_amount: toFixed2(t.change_amount),
        tracking_url: trackingUrl(t.order_no),
        customer_name: t.customer_name || "-",
        customer_phone: t.customer_phone || null,
        cashier: names.get(Number(t.cashier_employee_id)) || t.legacy_cashier_name || null,
        order_date: t.order_date,
        paid_at: t.paid_at,
        order_category: t.order_category,
        speed_name: t.speed_name,
        total_weight_kg: Number(t.total_weight_kg) || 0,
        total_pcs: Number(t.total_pcs) || 0,
        subtotal: toFixed2(t.subtotal),
        speed_surcharge: toFixed2(t.speed_surcharge),
        discount_amount: toFixed2(t.discount_amount),
        discount_notes: t.discount_notes,
        grand_total: toFixed2(t.grand_total),
        paid_amount: toFixed2(t.paid_amount),
        payment_status: t.payment_status,
        payment_method: t.payment_method,
        work_status: t.work_status,
        special_notes: t.special_notes,
        is_void: Number(t.is_delete_requested) === 1 && !refundNota,
        refund_nota: refundNota,
      },
      items: items.map((i) => ({
        ...i,
        qty: Number(i.qty),
        unit_price: toFixed2(i.unit_price),
        subtotal: toFixed2(i.subtotal),
        is_cleanox: Number(i.is_cleanox) === 1,
        service_code: i.service_code || null,
        item_work_status: i.item_work_status || null,
        pickup: i.fulfillment_type ? (i.fulfillment_type === "Delivery_Kurir" ? "Diantar" : "Ambil di outlet") : null,
      })),
      payments: pays.map((p) => ({ ...p, amount: toFixed2(p.amount), cashier: names.get(Number(p.cashier_employee_id)) || null })),
      proofs,
      proof_base_configured: Boolean(process.env.POS_ASSET_BASE_URL),
    });
  } catch (err) {
    console.error("[getNota]", err);
    return res.status(500).json({ message: "Gagal memuat rincian nota", error: err.message });
  }
}
