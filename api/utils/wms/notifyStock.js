// Kabari POS My Waschen (socket 'stock:updated') setelah stok / kiriman outlet berubah, seperti SuperApp.
// Env: WASCHEN_POS_PUBLIC_BASE_URL + WASCHEN_POS_TOKEN. Tanpa token dilewati: POS perlu dimuat ulang manual.
export function notifyStockChanged(outletIds, kind = 'stock') {
  const ids = [...new Set((outletIds || []).map(Number).filter(Boolean))];
  const token = process.env.WASCHEN_POS_TOKEN || '';
  if (!ids.length || !token) return;
  const base = (process.env.WASCHEN_POS_PUBLIC_BASE_URL || 'https://pos.mywaschen.com').replace(/\/$/, '');
  fetch(`${base}/api/internal/stock-updated`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Complaint-Sync-Token': token },
    body: JSON.stringify({ outletIds: ids, kind, source: 'superapp' }),
    signal: AbortSignal.timeout(5000),
  }).catch((err) => console.warn('[notifyStock POS] skipped:', err.cause?.code || err.message));
}
