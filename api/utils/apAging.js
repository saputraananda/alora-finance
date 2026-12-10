import { toFixed2 } from "./currencyHelpers.js";
import { loadCreditOutstanding } from "../controllers/purchasing/pengajuan.controller.js";

// Aging hutang = sisa hutang pengajuan KREDIT ke vendor (SuperApp), dikelompokkan menurut
// lamanya lewat jatuh tempo. Tanpa tanggal jatuh tempo dianggap "Belum jatuh tempo".
export const AP_BUCKETS = [
  { key: "belum", label: "Belum jatuh tempo", min: -Infinity, max: 0 },
  { key: "1-30", label: "Lewat 1–30 hari", min: 1, max: 30 },
  { key: "31-60", label: "Lewat 31–60 hari", min: 31, max: 60 },
  { key: "61-90", label: "Lewat 61–90 hari", min: 61, max: 90 },
  { key: "90+", label: "Lewat > 90 hari", min: 91, max: Infinity },
];

const dayDiff = (from, to) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

export async function computeApAging(today, topN = 50) {
  const rows = await loadCreditOutstanding();
  const buckets = AP_BUCKETS.map((b) => ({ key: b.key, label: b.label, amount: 0, count: 0 }));
  const vendors = new Map();
  let total = 0;
  for (const r of rows) {
    const due = r.jatuh_tempo ? String(r.jatuh_tempo).slice(0, 10) : null;
    const overdue = due ? dayDiff(due, today) : 0;
    const bi = AP_BUCKETS.findIndex((b) => overdue >= b.min && overdue <= b.max);
    const sisa = Number(r.sisa) || 0;
    buckets[bi].amount += sisa;
    buckets[bi].count += 1;
    total += sisa;
    const name = String(r.vendor || "").trim() || "Tanpa nama vendor";
    const v = vendors.get(name.toLowerCase()) || { vendor: name, amount: 0, count: 0, max_overdue: null, buckets: AP_BUCKETS.map(() => 0), items: [] };
    v.amount += sisa;
    v.count += 1;
    v.buckets[bi] += sisa;
    if (due && overdue > 0) v.max_overdue = Math.max(v.max_overdue || 0, overdue);
    v.items.push({ pr_code: r.pr_code, item: r.nama_barang, due_date: due, overdue: due ? overdue : null, total: toFixed2(r.amount), paid: toFixed2(r.total_paid), sisa: toFixed2(sisa) });
    vendors.set(name.toLowerCase(), v);
  }
  const view = (v) => ({ ...v, amount: toFixed2(v.amount), buckets: v.buckets.map(toFixed2), items: [...v.items].sort((a, b) => (b.overdue ?? -1e9) - (a.overdue ?? -1e9)) });
  const all = [...vendors.values()];
  return {
    as_of: today,
    total: toFixed2(total),
    count: rows.length,
    buckets: buckets.map((b) => ({ ...b, amount: toFixed2(b.amount) })),
    top_vendors: [...all].sort((a, b) => b.amount - a.amount).slice(0, topN).map(view),
    top_by_bucket: Object.fromEntries(
      AP_BUCKETS.map((bk, i) => [bk.key, all.filter((v) => v.buckets[i] > 0.004).sort((x, y) => y.buckets[i] - x.buckets[i]).slice(0, topN).map(view)])
    ),
  };
}
