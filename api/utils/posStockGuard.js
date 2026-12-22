// Saklar penulisan stok ke POS (tr_inventory_stock, tr_inventory_log, tr_stock_opname).
// Dimatikan sementara karena fitur Inventory belum final. Aktifkan lagi dengan ALFI_POS_STOCK_WRITE=true di .env.
export const posStockWriteOn = () => String(process.env.ALFI_POS_STOCK_WRITE || '').toLowerCase() === 'true';
export const POS_STOCK_HOLD_MSG = 'Penulisan stok ke POS dihentikan sementara karena Inventory belum final. Tidak ada data yang diubah.';
