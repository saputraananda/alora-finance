// Metode bayar POS untuk rekonsiliasi: EDC dan QRIS dipisah per bank (sama dengan Pengaturan › Metode Pembayaran).
// Nama di POS (tr_payment_log.payment_method) mis. "EDC BCA - Debit Card", "QRIS Statis BSI", atau "QRIS" saja (data lama tanpa bank).

// Ekspresi SQL: nama metode ringkas per baris pembayaran QRIS/EDC
export const onlineMethodSql = (col = "l.payment_method") =>
  `CASE WHEN ${col} LIKE 'QRIS Statis BCA%' THEN 'QRIS Statis BCA'
        WHEN ${col} LIKE 'QRIS Statis BSI%' THEN 'QRIS Statis BSI'
        WHEN ${col} LIKE 'QRIS%' THEN 'QRIS'
        WHEN ${col} LIKE 'EDC BCA%' THEN 'EDC BCA'
        WHEN ${col} LIKE 'EDC BSI%' THEN 'EDC BSI'
        WHEN ${col} LIKE 'EDC BRI%' THEN 'EDC BRI'
        ELSE 'EDC' END`;

// Ekspresi SQL: kelompok besar (QRIS / EDC) dari nama metode ringkas di ref_key
export const onlineBaseSql = (expr) => `IF(${expr} LIKE 'QRIS%', 'QRIS', 'EDC')`;

// Kelompok besar dari nama metode ringkas: "EDC BCA" → "EDC", "QRIS Statis BSI" → "QRIS"; lainnya tetap
export const baseMethod = (m) => (/^QRIS/i.test(String(m || "")) ? "QRIS" : /^EDC/i.test(String(m || "")) ? "EDC" : m);

// Potongan SQL untuk memilih pembayaran POS milik satu metode ringkas
export function onlineMethodWhere(m, col = "l.payment_method") {
  switch (m) {
    case "QRIS Statis BCA":
    case "QRIS Statis BSI":
    case "EDC BCA":
    case "EDC BSI":
    case "EDC BRI":
      return `${col} LIKE '${m}%'`;
    case "QRIS":
      return `(${col} LIKE 'QRIS%' AND ${col} NOT LIKE 'QRIS Statis BCA%' AND ${col} NOT LIKE 'QRIS Statis BSI%')`;
    default:
      return `(${col} LIKE 'EDC%' AND ${col} NOT LIKE 'EDC BCA%' AND ${col} NOT LIKE 'EDC BSI%' AND ${col} NOT LIKE 'EDC BRI%')`;
  }
}
