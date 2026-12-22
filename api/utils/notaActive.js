// Nota "aktif" di alfi. Nota yang diajukan hapus di POS (is_delete_requested = 1) biasanya keluar dari hitungan,
// KECUALI nota yang punya pengajuan refund yang tidak ditolak: itu "Refund Nota" — pendapatannya tetap diakui,
// pengembalian dananya dicatat lewat jurnal refund (Biaya Refund). Lihat aiAgent/tahap6.md PART 2 poin a.
const refundExists = (id) =>
  `EXISTS (SELECT 1 FROM tr_transaction_refund rfa WHERE rfa.transaction_id = ${id} AND rfa.status <> 'Rejected')`;

/** Kondisi SQL nota aktif. `alias` = alias tabel tr_transaction ("t"), atau "" bila tanpa alias. */
export const activeNota = (alias = "t") => {
  const p = alias ? `${alias}.` : "";
  return `(${p}is_delete_requested = 0 OR ${refundExists(alias ? `${alias}.id` : "tr_transaction.id")})`;
};

/** Kondisi SQL nota yang benar-benar keluar dari hitungan (diajukan hapus, tanpa refund aktif). */
export const voidNota = (alias = "t") => {
  const p = alias ? `${alias}.` : "";
  return `(${p}is_delete_requested = 1 AND NOT ${refundExists(alias ? `${alias}.id` : "tr_transaction.id")})`;
};

/** Kolom SELECT: 1 bila nota ini Refund Nota (diajukan hapus + refund tidak ditolak). */
export const refundNotaCol = (alias = "t") =>
  `(${alias}.is_delete_requested = 1 AND ${refundExists(`${alias}.id`)}) AS refund_nota`;
