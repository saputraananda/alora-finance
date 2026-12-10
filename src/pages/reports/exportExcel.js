// ════════════════════════════════════════════════════════════════════════════
// EKSPOR EXCEL LAPORAN KEUANGAN (.xlsx)
// Tampilan mengikuti halaman web: judul + cabang/periode, kartu ringkasan, header tabel abu-abu muda,
// baris judul kelompok, subtotal tebal bergaris, total hijau muda, angka rata kanan dengan pemisah ribuan,
// negatif dalam kurung, nol tampil "-". Kode akun abu-abu di depan nama akun.
// exceljs dimuat saat tombol Excel diklik saja (tidak membebani halaman).
// ════════════════════════════════════════════════════════════════════════════

const NUM = '#,##0;(#,##0);"-"';
const NUM_RED = '#,##0;[Red](#,##0);"-"';
const INT = "#,##0";
const PCT = "0.0%";
const FONT = "Calibri";

const COLOR = {
  headFill: "F1F5F9", headText: "475569", sectionFill: "F8FAFC", sectionText: "64748B",
  totalFill: "ECFDF5", line: "E2E8F0", strong: "94A3B8", name: "1E293B", code: "94A3B8", muted: "64748B", title: "0F172A", cardFill: "FFFFFF",
};

const toNum = (n) => Math.round(Number(n) * 100) / 100;
const dmy = (d) => (d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : "-");
const rpText = (n) => `${Number(n) < 0 ? "-" : ""}Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.abs(Number(n) || 0))}`;
const pctCell = (n) => (n == null ? "-" : { v: Number(n) / 100, fmt: PCT });
const acc = (a) => ({ code: a.code, name: a.name });

// ── Susunan tiap laporan ────────────────────────────────────────────────────
// spec: { widths, aligns?, header: [[...]], merges?: [[r1,c1,r2,c2]] (relatif header), summary?: [[label, value]], rows: [{ kind, cells, merge?, red? }], notes?: [] }
// kind: line | section | subtotal | strong | total | muted | empty

function profitLoss(d, compare) {
  const cols = d.columns;
  const show = cols.length > 1;
  const n = 1 + (show ? cols.length : 0) + 1 + (compare ? 1 : 0);
  const rowOf = (a) => ({ kind: "line", cells: [acc(a), ...(show ? cols.map((c) => a.byOutlet[c.key] || 0) : []), a.total, ...(compare ? [a.prev_total || 0] : [])] });
  const totOf = (label, t, kind, red) => ({ kind, red, cells: [label, ...(show ? cols.map((c) => t[c.key]) : []), t.total, ...(compare ? [t.prev] : [])] });
  const section = (type, title, tot) => {
    const list = d.accounts.filter((a) => a.type === type);
    return [
      { kind: "section", cells: [title.toUpperCase()], merge: [0, n - 1] },
      ...(list.length ? list.map(rowOf) : [{ kind: "empty", cells: ["Tidak ada transaksi."], merge: [0, n - 1] }]),
      totOf(`Total ${title.toLowerCase()}`, tot, "subtotal"),
    ];
  };
  const m = d.totals.margin;
  return {
    widths: [44, ...(show ? cols.map(() => 17) : []), 18, ...(compare ? [18] : [])],
    header: [["Rp", ...(show ? cols.map((c) => c.name) : []), "Total", ...(compare ? ["Periode lalu"] : [])]],
    rows: [
      ...section("PENDAPATAN", "Pendapatan", d.totals.revenue),
      ...section("BEBAN", "Beban", d.totals.expense),
      totOf("Laba (rugi) bersih", d.totals.profit, "total", true),
      { kind: "muted", cells: ["Margin", ...(show ? cols.map((c) => pctCell(m[c.key])) : []), pctCell(m.total), ...(compare ? [pctCell(m.prev)] : [])] },
    ],
  };
}

function balanceSheet(d) {
  const block = (title, list, total, extra) => [
    { kind: "section", cells: [title.toUpperCase()], merge: [0, 1] },
    ...list.map((r) => ({ kind: "line", cells: [acc(r), r.amount] })),
    ...(extra || []),
    ...(!list.length && !extra ? [{ kind: "empty", cells: ["Tidak ada saldo."], merge: [0, 1] }] : []),
    { kind: "subtotal", cells: [`Total ${title.toLowerCase()}`, total] },
  ];
  return {
    widths: [52, 22],
    header: [["Rp", "Jumlah"]],
    rows: [
      ...block("Aset", d.aset, d.totals.aset),
      ...block("Kewajiban", d.kewajiban, d.totals.kewajiban),
      ...block("Ekuitas", d.ekuitas, toNum(d.totals.ekuitas + d.current_profit), [{ kind: "line", cells: ["Laba (rugi) berjalan", d.current_profit] }]),
      { kind: "total", cells: ["Total kewajiban + ekuitas", d.totals.pasiva] },
    ],
    notes: [d.balanced ? "Neraca seimbang: total aset sama dengan kewajiban + ekuitas." : `Neraca tidak seimbang (selisih ${rpText(Math.abs(d.totals.aset - d.totals.pasiva))}).`, d.note].filter(Boolean),
  };
}

function trialBalance(d) {
  const t = d.totals;
  return {
    widths: [46, 16, 16, 16, 16, 16, 16],
    header: [
      ["Akun", "Saldo awal", "", "Mutasi", "", "Saldo akhir", ""],
      ["", "Debit", "Kredit", "Debit", "Kredit", "Debit", "Kredit"],
    ],
    merges: [[0, 0, 1, 0], [0, 1, 0, 2], [0, 3, 0, 4], [0, 5, 0, 6]],
    rows: [
      ...(d.accounts.length ? d.accounts.map((a) => ({ kind: "line", cells: [acc(a), a.opening.d, a.opening.k, a.debit, a.credit, a.closing.d, a.closing.k] })) : [{ kind: "empty", cells: ["Belum ada jurnal sampai akhir periode."], merge: [0, 6] }]),
      { kind: "total", cells: ["Total", t.opening_d, t.opening_k, t.debit, t.credit, t.closing_d, t.closing_k] },
    ],
  };
}

function aging(d) {
  const b = d.buckets;
  return {
    widths: [40, ...b.map(() => 16), 18, 14],
    header: [["Pelanggan", ...b.map((x) => x.label), "Total", "Tertua"]],
    summary: [["Total piutang", d.total, `${new Intl.NumberFormat("id-ID").format(d.count)} nota`], ...b.map((x) => [x.label, x.amount, `${new Intl.NumberFormat("id-ID").format(x.count)} nota`])],
    rows: d.top_customers.length
      ? d.top_customers.map((c) => ({ kind: "line", cells: [`${c.customer} · ${c.count} nota`, ...c.buckets, c.amount, { v: c.oldest, fmt: '#,##0" hari"' }] }))
      : [{ kind: "empty", cells: ["Tidak ada piutang."], merge: [0, b.length + 2] }],
    notes: ["Menampilkan 50 pelanggan dengan sisa terbesar. Umur dihitung sejak nota dibuat."],
  };
}

function apAging(d) {
  const b = d.buckets;
  return {
    widths: [40, ...b.map(() => 18), 18, 16],
    header: [["Vendor", ...b.map((x) => x.label), "Total", "Terlama lewat"]],
    summary: [["Total hutang", d.total, `${new Intl.NumberFormat("id-ID").format(d.count)} pengajuan`], ...b.map((x) => [x.label, x.amount, `${new Intl.NumberFormat("id-ID").format(x.count)} pengajuan`])],
    rows: d.top_vendors.length
      ? d.top_vendors.map((v) => ({ kind: "line", cells: [`${v.vendor} · ${v.count} pengajuan`, ...v.buckets, v.amount, v.max_overdue ? { v: v.max_overdue, fmt: '#,##0" hari"' } : "-"] }))
      : [{ kind: "empty", cells: ["Tidak ada hutang kredit yang belum lunas."], merge: [0, b.length + 2] }],
    notes: ["Sisa hutang pengajuan kredit ke vendor (SuperApp), dihitung dari tanggal jatuh tempo. Tidak dibagi per cabang."],
  };
}

function cashDiff(d) {
  const t = d.totals;
  return {
    widths: [13, 20, 16, 16, 16, 44, 20],
    header: [["Tanggal", "Cabang", "Seharusnya", "Disetor", "Selisih", "Penjelasan", "Perlakuan"]],
    summary: [["Kejadian", t.events, ""], ["Kas kurang", t.shortage, ""], ["Kas lebih", t.surplus, ""], ["Selisih bersih", t.net, ""]],
    rows: d.rows.length
      ? d.rows.map((r) => ({
        kind: "line",
        cells: [dmy(r.date), r.outlet_name, r.pos, r.deposited, { v: r.diff, fmt: NUM_RED }, r.explanation || "-", r.diff < 0 ? (r.treatment === "PIUTANG_KARYAWAN" ? "Piutang Karyawan" : "Selisih Kas") : "Pendapatan Lain"],
      }))
      : [{ kind: "empty", cells: ["Tidak ada selisih kas pada hari yang sudah dikunci."], merge: [0, 6] }],
  };
}

function mdr(d) {
  const t = d.totals;
  return {
    widths: [22, 20, 10, 18, 16, 18, 16],
    header: [["Cabang", "Penyedia", "Baris", "Bruto", "MDR", "Neto", "Tarif efektif"]],
    rows: [
      ...(d.rows.length
        ? d.rows.map((r) => ({ kind: "line", cells: [r.outlet_name, r.provider, { v: r.count, fmt: INT }, r.gross, r.mdr, r.net, pctCell(r.rate)] }))
        : [{ kind: "empty", cells: ["Belum ada selisih QRIS/EDC yang dijelaskan sebagai MDR pada periode ini."], merge: [0, 6] }]),
      { kind: "total", cells: ["Total", "", "", t.gross, t.mdr, t.net, pctCell(t.rate)], merge: [0, 2] },
    ],
  };
}

function cashFlow(d, compare) {
  if (!d.mapped) {
    return { widths: [80], header: [["Arus kas"]], rows: [{ kind: "empty", cells: ["Belum ada akun kas atau bank. Atur akun kas cabang dan rekening bank di Pengaturan, atau pilih kelompok Kas & bank pada akun di Master COA."], merge: [0, 0] }] };
  }
  const n = compare ? 5 : 4;
  const totalIn = toNum(d.sections.reduce((s, x) => s + x.total.in, 0) + d.transfer.in);
  const totalOut = toNum(d.sections.reduce((s, x) => s + x.total.out, 0) + d.transfer.out);
  const strong = (label, v, prev, kind) => ({ kind, merge: [0, 2], red: v < 0, cells: [label, "", "", v, ...(compare ? [prev] : [])] });
  const rows = [strong("Saldo kas & bank awal periode", d.opening, d.prev.opening, "strong")];
  d.sections.forEach((s) => {
    rows.push({ kind: "section", cells: [s.label.toUpperCase()], merge: [0, n - 1] });
    if (!s.rows.length) rows.push({ kind: "empty", cells: ["Tidak ada."], merge: [0, n - 1] });
    s.rows.forEach((r) => rows.push({ kind: "line", cells: [acc(r), r.in, r.out, { v: r.net, fmt: NUM_RED }, ...(compare ? [r.prev_net || 0] : [])] }));
    rows.push({ kind: "subtotal", cells: [`Kas bersih dari ${s.short.toLowerCase()}`, s.total.in, s.total.out, { v: s.total.net, fmt: NUM_RED }, ...(compare ? [s.total.prev] : [])] });
  });
  if (d.transfer.in || d.transfer.out || d.transfer.prev) {
    rows.push({ kind: "section", cells: ["PINDAHAN ANTAR KAS/BANK"], merge: [0, n - 1] });
    rows.push({ kind: "line", cells: ["Dari / ke cabang lain atau Pusat", d.transfer.in, d.transfer.out, { v: d.transfer.net, fmt: NUM_RED }, ...(compare ? [d.transfer.prev] : [])] });
  }
  rows.push(strong("Kenaikan (penurunan) kas bersih", d.net, d.prev.net, "subtotal"));
  rows.push(strong("Saldo kas & bank akhir periode", d.closing, d.prev.closing, "total"));
  return {
    widths: [52, 18, 18, 18, ...(compare ? [18] : [])],
    header: [["Rp", "Masuk", "Keluar", "Bersih", ...(compare ? ["Periode lalu"] : [])]],
    summary: [["Saldo awal", d.opening, ""], ["Kas masuk", totalIn, ""], ["Kas keluar", totalOut, ""], ["Saldo akhir", d.closing, ""]],
    rows,
    notes: [
      Math.abs(d.check_diff) < 1 ? `Saldo akhir sama dengan saldo Kas + Bank di Neraca per ${dmy(d.period.to)}.` : `Saldo akhir berbeda ${rpText(Math.abs(d.check_diff))} dari saldo awal + arus kas. Laporkan ke tim IT.`,
      `Dihitung sebagai kas & bank: ${d.cash_accounts.map((a) => `${a.code} ${a.name} (${a.reason})`).join(", ")}.`,
    ],
  };
}

const BUILD = {
  "profit-loss": (d, c) => profitLoss(d, c),
  "balance-sheet": (d) => balanceSheet(d),
  "trial-balance": (d) => trialBalance(d),
  aging: (d) => aging(d),
  "ap-aging": (d) => apAging(d),
  "cash-diff": (d) => cashDiff(d),
  mdr: (d) => mdr(d),
  "cash-flow": (d, c) => cashFlow(d, c),
};

// ── Gambar ke lembar kerja ──────────────────────────────────────────────────
const thin = (color = COLOR.line) => ({ style: "thin", color: { argb: `FF${color}` } });
const fill = (rgb) => ({ type: "pattern", pattern: "solid", fgColor: { argb: `FF${rgb}` } });
const font = (o = {}) => ({ name: FONT, size: 10, ...o, ...(o.color ? { color: { argb: `FF${o.color}` } } : {}) });

function styleRow(row, kind, n, red) {
  for (let c = 1; c <= n; c += 1) {
    const cell = row.getCell(c);
    const numeric = typeof cell.value === "number";
    cell.alignment = { vertical: "middle", horizontal: numeric ? "right" : cell.alignment?.horizontal || "left", wrapText: !numeric };
    if (kind === "line") {
      cell.border = { bottom: thin() };
      if (!cell.font || !cell.font.bold) cell.font = font({ color: numeric ? "334155" : COLOR.name });
    } else if (kind === "section") {
      cell.fill = fill(COLOR.sectionFill);
      cell.font = font({ bold: true, size: 9, color: COLOR.sectionText });
      cell.border = { top: thin(), bottom: thin() };
    } else if (kind === "subtotal" || kind === "strong") {
      cell.font = font({ bold: true, color: red && numeric ? "DC2626" : COLOR.title });
      cell.border = { top: thin("CBD5E1"), bottom: thin() };
      if (kind === "strong") cell.fill = fill(COLOR.sectionFill);
    } else if (kind === "total") {
      cell.font = font({ bold: true, size: 11, color: red && numeric && cell.value < 0 ? "DC2626" : COLOR.title });
      cell.fill = fill(COLOR.totalFill);
      cell.border = { top: { style: "medium", color: { argb: "FF94A3B8" } }, bottom: thin("CBD5E1") };
    } else if (kind === "muted") {
      cell.font = font({ italic: true, color: COLOR.muted });
    } else if (kind === "empty") {
      cell.font = font({ italic: true, color: "94A3B8" });
      cell.border = { bottom: thin() };
    }
    if (kind !== "section" && kind !== "empty" && cell.value && typeof cell.value === "object" && cell.value.richText) cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
  }
  row.height = kind === "total" ? 22 : kind === "section" ? 20 : 18;
}

function setCell(cell, v, defaultFmt) {
  if (v && typeof v === "object" && "code" in v) {
    cell.value = { richText: [{ text: `${v.code} `, font: font({ color: COLOR.code, name: "Consolas", size: 9 }) }, { text: v.name, font: font({ bold: true, color: COLOR.name }) }] };
  } else if (v && typeof v === "object" && "v" in v) {
    cell.value = v.v;
    if (v.fmt) cell.numFmt = v.fmt;
  } else {
    cell.value = v === "" || v == null ? null : v;
    if (typeof v === "number") cell.numFmt = defaultFmt;
  }
}

/** Buat dan unduh file Excel laporan. */
export async function exportReportExcel({ type, data, compare, title, outletName, periodText, fileName }) {
  const spec = (BUILD[type] || BUILD.mdr)(data, compare);
  const n = spec.widths.length;
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "alfi · Alora Finance";
  wb.created = new Date();
  const ws = wb.addWorksheet(String(title).replace(/[\\/?*:\[\]]/g, " ").slice(0, 30), { properties: { defaultRowHeight: 18 }, pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } } });
  ws.views = [{ showGridLines: false }];
  spec.widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  // Judul
  const printed = new Date(Date.now() + 7 * 3600 * 1000).toISOString();
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = font({ bold: true, size: 15, color: COLOR.title });
  ws.getCell("A2").value = `${outletName} · ${periodText}`;
  ws.getCell("A2").font = font({ size: 10, color: COLOR.muted });
  ws.getCell("A3").value = `Dicetak ${dmy(printed)} ${printed.slice(11, 16)} WIB · alfi · Alora Finance`;
  ws.getCell("A3").font = font({ size: 9, italic: true, color: "94A3B8" });
  ws.getRow(1).height = 24;

  let r = 5;
  // Kartu ringkasan
  if (spec.summary?.length) {
    spec.summary.forEach(([label, value, hint]) => {
      const row = ws.getRow(r);
      row.getCell(1).value = label;
      row.getCell(1).font = font({ bold: true, size: 9, color: COLOR.sectionText });
      row.getCell(1).fill = fill(COLOR.sectionFill);
      const vc = row.getCell(2);
      vc.value = Number(value) || 0;
      vc.numFmt = NUM_RED;
      vc.font = font({ bold: true, size: 11, color: COLOR.title });
      vc.alignment = { horizontal: "right", vertical: "middle" };
      vc.fill = fill(COLOR.sectionFill);
      if (hint) { row.getCell(3).value = hint; row.getCell(3).font = font({ size: 9, color: "94A3B8" }); }
      row.height = 18;
      r += 1;
    });
    r += 1;
  }

  // Header tabel
  const headStart = r;
  spec.header.forEach((cells, i) => {
    const row = ws.getRow(headStart + i);
    cells.forEach((v, c) => { row.getCell(c + 1).value = v === "" ? null : v; });
    for (let c = 1; c <= n; c += 1) {
      const cell = row.getCell(c);
      cell.fill = fill(COLOR.headFill);
      cell.font = font({ bold: true, size: 9, color: COLOR.headText });
      cell.alignment = { vertical: "middle", horizontal: c === 1 || (type === "cash-diff" && c <= 2) || (type === "cash-diff" && c >= 6) || (type === "mdr" && c <= 2) ? "left" : "center", wrapText: true };
      cell.border = { top: thin("CBD5E1"), bottom: thin("94A3B8") };
    }
    row.height = 22;
  });
  // Rata kanan untuk judul kolom angka (laporan satu baris header)
  if (spec.header.length === 1) {
    for (let c = 2; c <= n; c += 1) {
      const leftCols = type === "cash-diff" ? [1, 2, 6, 7] : type === "mdr" ? [1, 2] : [1];
      if (!leftCols.includes(c)) ws.getRow(headStart).getCell(c).alignment = { vertical: "middle", horizontal: "right", wrapText: true };
    }
  }
  (spec.merges || []).forEach(([r1, c1, r2, c2]) => ws.mergeCells(headStart + r1, c1 + 1, headStart + r2, c2 + 1));
  r = headStart + spec.header.length;
  const bodyStart = r;

  // Isi
  const defaultFmt = (kind, red) => (kind === "total" && red ? NUM_RED : kind === "subtotal" && red ? NUM_RED : NUM);
  spec.rows.forEach((rw) => {
    const row = ws.getRow(r);
    rw.cells.forEach((v, c) => setCell(row.getCell(c + 1), v, defaultFmt(rw.kind, rw.red)));
    if (rw.merge) ws.mergeCells(r, rw.merge[0] + 1, r, rw.merge[1] + 1);
    styleRow(row, rw.kind, n, rw.red);
    r += 1;
  });

  // Catatan
  if (spec.notes?.length) {
    r += 1;
    spec.notes.forEach((t) => {
      ws.mergeCells(r, 1, r, n);
      const cell = ws.getCell(r, 1);
      cell.value = t;
      cell.font = font({ italic: true, size: 9, color: COLOR.muted });
      cell.alignment = { wrapText: true, vertical: "top" };
      ws.getRow(r).height = Math.max(16, Math.ceil(t.length / (spec.widths.reduce((a, b) => a + b, 0) * 1.1)) * 14);
      r += 1;
    });
  }

  // Bekukan judul kolom + kolom pertama
  ws.views = [{ state: "frozen", xSplit: n > 3 ? 1 : 0, ySplit: bodyStart - 1, showGridLines: false }];
  ws.pageSetup.printTitlesRow = `${headStart}:${bodyStart - 1}`;

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = String(fileName).replace(/[\\/:*?"<>|]/g, "-");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { rows: bodyStart, buffer: buf };
}

// Dipakai pengujian: membuat buku kerja tanpa mengunduh
export const _specFor = (type, data, compare) => (BUILD[type] || BUILD.mdr)(data, compare);
