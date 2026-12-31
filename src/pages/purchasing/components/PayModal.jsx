import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArrowUpTray, HiOutlineDocumentText, HiOutlinePlus, HiOutlineTrash, HiOutlineXMark } from "react-icons/hi2";
import { api, authHeaders } from "../../../lib/api";
import { cn, rp } from "../utils/format";
import AccountSelect from "./AccountSelect";
import FakturFormModal from "./FakturFormModal";
import AttachmentPreview from "./AttachmentPreview";
import PickedFilePreview from "./PickedFilePreview";

const WASCHEN_COMPANY_ID = 5;
const ADMIN_PRESETS = [2500, 6500]; // biaya transfer yang umum
const ADMIN_FALLBACK_CODE = "6-1800";

let rowSeq = 0;
const newRow = (extra) => ({ key: ++rowSeq, id: "", nominal: "", ...extra });
const sumRows = (rows) => rows.reduce((a, r) => a + (Number(r.nominal) || 0), 0);
const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10";

const nowLocal = () => {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
};

// Target alokasi: tiap perusahaan; khusus Waschen Laundry (5) dipecah per outlet.
function buildTargets(scope = []) {
  const targets = [];
  const seen = new Set();
  for (const s of scope) {
    const waschen = Number(s.company_id) === WASCHEN_COMPANY_ID && s.outlet_id;
    const key = `${s.company_id}|${waschen ? s.outlet_id : 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      company_id: Number(s.company_id),
      outlet_id: waschen ? Number(s.outlet_id) : null,
      label: waschen ? s.outlet_name : s.company_name,
    });
  }
  return targets;
}

// Isian rupiah: tampil dengan pemisah ribuan, nilainya disimpan sebagai angka polos.
function Money({ value, onChange, label, disabled }) {
  return (
    <div>
      <input
        type="text" inputMode="numeric" aria-label={label} placeholder="0" disabled={disabled}
        value={value ? rp(value) : ""}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, "").replace(/^0+/, ""))}
        className={cn(inputCls, "text-right font-semibold tabular-nums text-slate-800 disabled:bg-slate-50 disabled:text-slate-600")}
      />
    </div>
  );
}

const gridCls = "grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]";
const capCls = "text-[10px] font-bold uppercase tracking-wider text-slate-400";

// Satu sisi jurnal (Debit atau Kredit): baris akun + nominal yang bisa ditambah dan dihapus.
function Lines({ title, rows, accounts, onChange, onRemove, onAdd, extra }) {
  return (
    <div className="px-4 py-3.5">
      <p className="mb-2 text-xs font-bold text-slate-800">{title}</p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={r.key} className={gridCls}>
            <div className="flex min-w-0 items-center gap-2">
              {rows.length > 1 && !r.locked && (
                <button type="button" onClick={() => onRemove(r.key)} aria-label="Hapus baris" title="Hapus baris" className="shrink-0 text-slate-400 transition hover:text-rose-500"><HiOutlineTrash className="h-4 w-4" /></button>
              )}
              <div className={cn("min-w-0 flex-1 [&_button]:h-9 [&_button]:rounded-lg", r.locked && "pointer-events-none opacity-70")}>
              <AccountSelect accounts={accounts} value={r.id} onChange={(id) => onChange(r.key, { id })} placeholder="Pilih akun…" ariaLabel={`Akun ${title} baris ${i + 1}`} />
              {r.locked && <span className="mt-0.5 block text-[10px] font-semibold text-success-700">otomatis dari faktur</span>}
              </div>
            </div>
            <Money value={r.nominal} disabled={r.locked} onChange={(nominal) => onChange(r.key, { nominal, auto: false })} label={`Nominal ${title} baris ${i + 1}`} />
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onAdd} className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-700 hover:underline"><HiOutlinePlus className="h-3.5 w-3.5" /> Tambah baris</button>
        {extra && <div className="ml-auto">{extra}</div>}
      </div>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section>
      <h4 className={cn(capCls, "mb-2")}>{title}</h4>
      {children}
    </section>
  );
}

// Ringkasan yang perlu dilihat saat mengisi nominal: total, tujuan transfer, alasan, rincian klasifikasi/outlet.
function Summary({ pr, scope = [], classifications = [], allocations = [] }) {
  const outlets = [...new Set(scope.map((s) => s.outlet_name || s.company_name).filter(Boolean))].join(", ") || pr.outlet_name;
  const rows = allocations.length
    ? allocations.map((a) => [`${a.classification_name} · ${a.outlet_name || "Semua outlet"}`, a.nominal])
    : classifications.map((c) => [c.classification_name, c.nominal]);
  const info = [
    ["Rekening tujuan", pr.bank_name ? `${pr.bank_name} ${pr.nomor_rekening || ""} a.n. ${pr.atas_nama || "-"}` : null],
    ["Outlet", outlets],
    ["Jumlah", pr.qty ? `${Number(pr.qty)} ${pr.satuan_name || ""}` : null],
    ["Alasan", pr.alasan_pembelian || pr.deskripsi],
  ];
  return (
    <div className="rounded-2xl bg-slate-50 p-4">
      <p className={capCls}>Total yang perlu dibayar</p>
      <p className="mt-0.5 text-2xl font-bold tabular-nums text-brand-700">Rp {rp(pr.amount)}</p>
      <dl className="mt-3 space-y-1.5 border-t border-slate-200/70 pt-3 text-xs">
        {info.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3">
            <dt className="text-slate-400">{k}</dt>
            <dd className="whitespace-pre-line break-words font-medium text-slate-700">{v || "-"}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-slate-200/70 pt-3 text-xs">
          {rows.map(([label, n], i) => (
            <li key={i} className="flex justify-between gap-3">
              <span className="text-slate-500">{label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-700">{Number(n) ? `Rp ${rp(n)}` : "-"}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Isian persen porsi pengajuan campuran (boleh desimal, mis. 33,33).
function Percent({ value, onChange, label }) {
  return (
    <div className="relative">
      <input
        type="text" inputMode="decimal" aria-label={label} placeholder="0"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value.replace(",", ".").replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
        className={cn(inputCls, "pr-7 text-right font-semibold tabular-nums text-slate-800")}
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
    </div>
  );
}

// campuran: pengajuan melibatkan lebih dari satu bisnis yang dibukukan di alfi → porsi diisi dalam persen.
export default function PayModal({ pr, scope, classifications, allocations, attachments = [], campuran = false, pettyAlloc = null, onClose, onDone }) {
  const [accounts, setAccounts] = useState([]);
  // Baris jurnal. Baris Kredit pertama "auto": nominalnya mengikuti total Debit sampai diketik sendiri.
  const [faktur, setFaktur] = useState(null); // draf Faktur Pembelian terlampir
  const [fakturOpen, setFakturOpen] = useState(null); // null | "edit" | "view"
  // Hasil alokasi Kas Kecil: Debit akun beban transaksi itu, Kredit Cash Central (belum dijurnal saat transaksi POS disetujui)
  const [debits, setDebits] = useState(() => {
    const amount = Math.round(Number(pr.amount) || 0);
    if (!pettyAlloc?.expense_account_id) return [newRow({ nominal: amount > 0 ? String(amount) : "" })];
    const kk = Math.round(pettyAlloc.total || 0);
    const first = amount > 0 ? Math.min(amount, kk) : kk;
    const rows = [newRow({ id: String(pettyAlloc.expense_account_id), nominal: String(first) })];
    if (amount > kk) rows.push(newRow({ nominal: String(amount - kk) })); // kelebihan di luar Kas Kecil: akun beban dipilih Finance
    return rows;
  });
  const [credits, setCredits] = useState(() => [newRow({ auto: true })]);
  const [creditTouched, setCreditTouched] = useState(false);
  const [adminAccId, setAdminAccId] = useState("");
  const [defaults, setDefaults] = useState({});
  const [method, setMethod] = useState("cash");
  const [terminValue, setTerminValue] = useState("");
  const [terminUnit, setTerminUnit] = useState("hari");
  const [paidAt, setPaidAt] = useState(nowLocal());
  const [note, setNote] = useState("");
  const [files, setFiles] = useState([]);
  const [cells, setCells] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/finance-ho/accounts/select?headers=1").then((r) => setAccounts(r.data || [])).catch((e) => setError(e.message));
    api("/finance-ho/purchasing/pay-accounts")
      .then((r) => {
        setAdminAccId(r.admin_fee_account_id ? String(r.admin_fee_account_id) : "");
        setDefaults({ bank: r.bank_account_id ? String(r.bank_account_id) : "", central: r.central_account_id ? String(r.central_account_id) : "", utang: r.utang_usaha_account_id ? String(r.utang_usaha_account_id) : "" });
      })
      .catch(() => {});
  }, []);

  const accountByCode = (code) => String(accounts.find((a) => a.code === code)?.id || "");
  const adminId = adminAccId || accountByCode(ADMIN_FALLBACK_CODE);

  // Kredit bawaan: tunai → Cash Central (1-1101), kredit → Utang Usaha (2-1100); boleh diganti
  const bankId = defaults.bank || accountByCode("1-1301");
  useEffect(() => {
    if (creditTouched) return;
    const id = method === "kredit" ? defaults.utang || String(accounts.find((a) => a.code === "2-1100")?.id || "") : defaults.central || String(accounts.find((a) => a.code === "1-1101")?.id || "");
    setCredits((rows) => rows.map((r, i) => (i === 0 ? { ...r, id } : r)));
  }, [method, accounts, creditTouched, defaults]);

  // Debit dari faktur: nominal per akun biaya, terkunci. Baris manual (biaya admin, tambahan) tetap bisa diubah.
  const fakturRows = useMemo(() => {
    if (!faktur) return [];
    const m = new Map();
    for (const r of faktur.rows) m.set(String(r.account_id), (m.get(String(r.account_id)) || 0) + Math.round(Number(r.qty) * Number(r.price) * 100) / 100);
    return [...m].map(([id, v]) => ({ key: `f-${id}`, id, nominal: String(Math.round(v * 100) / 100), locked: true }));
  }, [faktur]);
  const allDebits = [...fakturRows, ...debits];
  const totalDebit = sumRows(allDebits);
  const creditRows = credits.map((r) => (r.auto ? { ...r, nominal: String(Math.max(0, totalDebit - sumRows(credits.filter((x) => x.key !== r.key))) || "") } : r));
  const totalCredit = sumRows(creditRows);
  const feeNum = sumRows(allDebits.filter((r) => adminId && r.id === adminId));
  const nominalNum = totalDebit - feeNum; // nilai pengajuan yang dicatat di SuperApp
  const diff = totalDebit - totalCredit;
  const balanced = totalDebit > 0 && Math.round(diff) === 0;

  const patch = (setter) => (key, v) => setter((rows) => rows.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const removeRow = (setter) => (key) => setter((rows) => rows.filter((r) => r.key !== key));
  const patchCredit = (key, v) => { setCreditTouched(true); patch(setCredits)(key, v); };

  // Biaya admin otomatis: baris Debit Beban Administrasi Bank. Untuk kredit (hutang), biaya admin
  // dibayar dari Bank, jadi baris Kredit Bank ikut ditambahkan supaya tidak masuk Utang Usaha.
  const addAdmin = (amount) => {
    setError("");
    if (!adminId) return setError("Akun Beban Administrasi Bank belum dipetakan di Pengaturan.");
    const nominal = amount ? String(amount) : "";
    setDebits((rows) => (rows.some((r) => r.id === adminId)
      ? rows.map((r) => (r.id === adminId ? { ...r, nominal } : r))
      : [...rows, newRow({ id: adminId, nominal })]));
    if (method === "kredit") {
      setCredits((rows) => (rows.some((r) => r.fromAdmin)
        ? rows.map((r) => (r.fromAdmin ? { ...r, nominal } : r))
        : [...rows, newRow({ id: bankId, nominal, fromAdmin: true })]));
    }
  };
  const removeDebit = (key) => {
    if (debits.find((r) => r.key === key)?.id === adminId) setCredits((rows) => rows.filter((r) => !r.fromAdmin));
    removeRow(setDebits)(key);
  };
  const changeMethod = (v) => {
    setMethod(v);
    if (v === "cash") setCredits((rows) => rows.filter((r) => !r.fromAdmin));
  };

  const attachFaktur = (d) => {
    setFaktur(d);
    setFakturOpen(null);
    setError("");
    // baris Debit kosong bawaan diganti baris dari faktur; baris biaya admin tetap
    setDebits((rows) => rows.filter((r) => r.id && r.id !== ""));
  };
  const canFaktur = pr.type !== "reimburse";

  // Lampiran yang sudah ada otomatis jadi bukti bayar; kalau Finance mengunggah file, file itu yang dipakai.
  const proofId = attachments.length ? Math.max(...attachments.map((a) => a.attachment_id)) : null;

  const targets = useMemo(() => buildTargets(scope), [scope]);
  const needGrid = targets.length > 1;
  const cellKey = (t) => `${t.company_id}|${t.outlet_id || 0}`;
  // Campuran: isian persen → nominal dihitung dari nominal bayar; sisa pembulatan ke baris terakhir
  const pctSum = Math.round(targets.reduce((s, t) => s + (Number(cells[cellKey(t)]) || 0), 0) * 100) / 100;
  const allocOf = useMemo(() => {
    if (!campuran) return (t) => Number(cells[cellKey(t)]) || 0;
    const out = new Map();
    let left = Math.round(nominalNum);
    targets.forEach((t, i) => {
      const v = i === targets.length - 1 && pctSum === 100 ? left : Math.round((nominalNum * (Number(cells[cellKey(t)]) || 0)) / 100);
      left -= v;
      out.set(cellKey(t), v);
    });
    return (t) => out.get(cellKey(t)) || 0;
  }, [campuran, cells, targets, nominalNum, pctSum]);
  const gridSum = targets.reduce((s, t) => s + allocOf(t), 0);

  const submit = async () => {
    setError("");
    for (const [label, rows] of [["Debit", allDebits], ["Kredit", creditRows]]) {
      if (rows.some((r) => !r.id || !(Number(r.nominal) > 0))) return setError(`Setiap baris ${label} wajib punya akun dan nominal.`);
      if (new Set(rows.map((r) => r.id)).size !== rows.length) return setError(`Akun ${label} tidak boleh dipakai dua kali.`);
    }
    if (allDebits.some((d) => creditRows.some((c) => c.id === d.id))) return setError("Akun Debit dan Kredit tidak boleh sama.");
    if (!balanced) return setError(`Total Debit (Rp ${rp(totalDebit)}) harus sama dengan total Kredit (Rp ${rp(totalCredit)}).`);
    if (nominalNum <= 0) return setError("Isi baris Debit untuk nilai pengajuan, bukan hanya biaya admin.");
    if (method === "kredit" && (!terminValue || Number(terminValue) <= 0)) return setError("Termin wajib diisi untuk kredit.");
    if (!files.length && !proofId) return setError("Bukti pembayaran wajib diunggah.");
    if (needGrid && campuran && pctSum !== 100) return setError(`Total porsi harus 100% (sekarang ${pctSum}%).`);
    if (needGrid && Math.round(gridSum) !== Math.round(nominalNum)) {
      return setError(`Total alokasi (Rp ${rp(gridSum)}) harus sama dengan nominal bayar (Rp ${rp(nominalNum)}).`);
    }

    const fd = new FormData();
    const toLines = (rows) => rows.map((r) => ({ account_id: Number(r.id), nominal: Number(r.nominal) }));
    fd.append("postings", JSON.stringify({ debit: toLines(allDebits), credit: toLines(creditRows) }));
    if (faktur) fd.append("faktur", JSON.stringify(faktur.payload));
    fd.append("payment_method", method);
    if (method === "kredit") {
      fd.append("termin_value", terminValue);
      fd.append("termin_unit", terminUnit);
    }
    if (paidAt) fd.append("paid_at", paidAt);
    if (note.trim()) fd.append("payment_note", note.trim());
    if (needGrid) {
      fd.append(
        "allocations",
        JSON.stringify(targets.map((t) => ({ company_id: t.company_id, outlet_id: t.outlet_id, nominal: allocOf(t) })))
      );
    }
    files.forEach((f) => fd.append("attachments", f));
    if (!files.length && proofId) fd.append("proof_attachment_id", String(proofId));

    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/finance-ho/purchasing/requests/${pr.pr_id}/pay`, {
        method: "POST",
        headers: authHeaders(),
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Gagal memproses pembayaran");
      onDone(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const lbl = "block text-[11px] font-semibold text-slate-500";

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={busy ? undefined : onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-800">Bayar pengajuan</h3>
            <p className="truncate text-xs text-slate-400">{pr.pr_code} · {pr.nama_barang}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
        </div>

        <div className="space-y-6 overflow-y-auto overflow-x-hidden px-6 py-5">
          <Summary pr={pr} scope={scope} classifications={classifications} allocations={allocations} />

          <Section title="Pembayaran">
            <div className={cn("grid gap-3", method === "kredit" ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
              <label className={lbl}>Waktu
                <input type="datetime-local" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} className={cn(inputCls, "mt-1")} />
              </label>
              <label className={lbl}>Metode
                <select value={method} onChange={(e) => changeMethod(e.target.value)} className={cn(inputCls, "mt-1")}>
                  <option value="cash">Tunai / transfer langsung</option>
                  <option value="kredit">Kredit (hutang)</option>
                </select>
              </label>
              {method === "kredit" && (
                <div>
                  <p className={lbl}>Termin</p>
                  <div className="mt-1 flex gap-2">
                    <input type="number" min="1" value={terminValue} onChange={(e) => setTerminValue(e.target.value)} className={cn(inputCls, "min-w-0 flex-1")} placeholder="30" aria-label="Lama termin" />
                    <select value={terminUnit} onChange={(e) => setTerminUnit(e.target.value)} className={cn(inputCls, "!w-24 shrink-0")} aria-label="Satuan termin">
                      <option value="hari">hari</option>
                      <option value="bulan">bulan</option>
                      <option value="tahun">tahun</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          </Section>

          <Section title="Jurnal">
            {faktur && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-success-200 bg-success-50/60 px-4 py-3">
                <p className="min-w-0 text-xs text-slate-700">
                  <b className="text-success-700">Faktur terlampir</b> · {faktur.rows.length} item · Rp {rp(faktur.total)}{faktur.refNo ? ` · ${faktur.refNo}` : ""}
                  <span className="block text-[10px] text-slate-400">Disimpan beserta pembayaran; stok bertambah di gudang tujuan.</span>
                </p>
                <span className="flex shrink-0 gap-3 text-[11px] font-bold">
                  <button type="button" onClick={() => setFakturOpen("view")} className="text-slate-600 hover:underline">Lihat</button>
                  <button type="button" onClick={() => setFakturOpen("edit")} className="text-brand-700 hover:underline">Ubah</button>
                </span>
              </div>
            )}
            {pettyAlloc && (
              <p className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-[11px] text-indigo-700">
                <b>Pengajuan ini berisi {pettyAlloc.count} transaksi Kas Kecil Cash Central (Rp {rp(pettyAlloc.total)}).</b> Bagian itu Debit akun beban dan Kredit Cash Central. Jurnalnya baru dibuat saat pengajuan ini dibayar. Kelebihan nominal di atas Rp {rp(pettyAlloc.total)} dipilih akunnya sendiri.
              </p>
            )}
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 shadow-sm">
              <Lines
                title="Debit" rows={allDebits} accounts={accounts} onChange={(k, v) => { if (!String(k).startsWith("f-")) patch(setDebits)(k, v); }} onRemove={removeDebit} onAdd={() => setDebits((r) => [...r, newRow()])}
                extra={
                  <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    Biaya admin
                    {[...ADMIN_PRESETS, 0].map((v) => (
                      <button key={v} type="button" onClick={() => addAdmin(v)} className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600 transition hover:bg-brand-50 hover:text-brand-700">{v ? rp(v) : "Lainnya"}</button>
                    ))}
                  </span>
                }
              />
              <Lines title="Kredit" rows={creditRows} accounts={accounts} onChange={patchCredit} onRemove={removeRow(setCredits)} onAdd={() => setCredits((r) => [...r, newRow()])} />
              <div className="space-y-1 bg-slate-50 px-4 py-3 text-xs">
                {[["Total Debit", totalDebit], ["Total Kredit", totalCredit]].map(([k, v]) => (
                  <div key={k} className={gridCls}>
                    <span className="text-slate-500">{k}</span>
                    <span className="pr-2.5 text-right font-bold tabular-nums text-slate-800">{rp(v)}</span>
                  </div>
                ))}
                <p className={cn("pt-1 text-right text-[11px] font-bold", "pr-2.5", balanced ? "text-success-700" : "text-amber-600")}>
                  {balanced ? "✓ Seimbang" : totalDebit || totalCredit ? `Belum seimbang, selisih Rp ${rp(Math.abs(diff))}` : "Isi nominal Debit dan Kredit"}
                </p>
              </div>
            </div>
          </Section>

          {needGrid && !campuran && (
            <Section title="Alokasi per outlet">
              <div className="space-y-2 rounded-2xl border border-slate-200 px-4 py-3.5">
                {targets.map((t) => (
                  <div key={cellKey(t)} className={gridCls}>
                    <span className="text-xs text-slate-600">{t.label}</span>
                    <Money value={cells[cellKey(t)]} onChange={(v) => setCells((p) => ({ ...p, [cellKey(t)]: v }))} label={`Alokasi ${t.label}`} />
                  </div>
                ))}
                <p className={cn("pr-2.5 pt-1 text-right text-[11px] font-bold", Math.round(gridSum) === Math.round(nominalNum) ? "text-success-700" : "text-amber-600")}>
                  Teralokasi Rp {rp(gridSum)} dari Rp {rp(nominalNum)}
                </p>
              </div>
            </Section>
          )}

          {needGrid && campuran && (
            <Section title="Porsi per perusahaan · pengajuan campuran">
              <div className="space-y-2 rounded-2xl border border-slate-200 px-4 py-3.5">
                {targets.map((t) => (
                  <div key={cellKey(t)} className="grid grid-cols-[minmax(0,1fr)_5.5rem_7rem] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_9rem]">
                    <span className="text-xs text-slate-600">{t.label}</span>
                    <Percent value={cells[cellKey(t)]} onChange={(v) => setCells((p) => ({ ...p, [cellKey(t)]: v }))} label={`Porsi ${t.label}`} />
                    <span className="pr-2.5 text-right text-xs font-semibold tabular-nums text-slate-700">Rp {rp(allocOf(t))}</span>
                  </div>
                ))}
                <p className={cn("pr-2.5 pt-1 text-right text-[11px] font-bold", pctSum === 100 ? "text-success-700" : "text-amber-600")}>
                  Total porsi {pctSum}% {pctSum === 100 ? "✓" : "— harus 100%"}
                </p>
                <p className="border-t border-slate-100 pt-2 text-[11px] leading-relaxed text-slate-500">
                  Porsi perusahaan lain dicatat sebagai <b>Piutang Afiliasi</b> di buku ini (kredit Bank tetap penuh). Buku perusahaan itu menjurnal porsinya sendiri dari menu Pengajuan-nya.
                </p>
              </div>
            </Section>
          )}

          <Section title="Bukti & catatan">
            <div className="flex flex-wrap items-start gap-3">
              {attachments.map((a) => (
                <div key={a.attachment_id} className="w-36 min-w-0">
                  <AttachmentPreview prId={pr.pr_id} file={a} />
                </div>
              ))}
              {files[0] && <PickedFilePreview file={files[0]} onRemove={() => setFiles([])} />}
              <label className="flex h-28 w-36 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 px-2 text-center transition hover:border-brand-400 hover:bg-brand-50/40 focus-within:border-brand-500">
                <HiOutlineArrowUpTray className="h-5 w-5 text-slate-400" />
                <span className="line-clamp-2 max-w-full break-all text-[11px] font-semibold text-slate-700">
                  {files.length ? "Ganti bukti" : attachments.length ? "Tambah bukti (opsional)" : <>Unggah bukti pembayaran <span className="text-rose-500">*</span></>}
                </span>
                <span className="text-[10px] text-slate-400">Foto / PDF · maks 10 MB</span>
                <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => { setFiles(Array.from(e.target.files || []).slice(0, 1)); e.target.value = ""; }} className="sr-only" />
              </label>
            </div>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Catatan (opsional)" aria-label="Catatan" className={cn(inputCls, "mt-2 h-auto py-2")} />
          </Section>
        </div>

        {error && <p className="border-t border-rose-200 bg-rose-50 px-6 py-2.5 text-xs text-rose-700">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100">Batal</button>
          {canFaktur && (
            <button type="button" onClick={() => setFakturOpen(faktur ? "edit" : "edit")} disabled={busy} className={cn("inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-bold", faktur ? "border-success-200 bg-success-50 text-success-700" : "border-brand-300 text-brand-700 hover:bg-brand-50")}>
              {faktur ? "✓ Faktur terlampir" : <><HiOutlineDocumentText className="h-4 w-4" /> Buat Faktur Pembelian</>}
            </button>
          )}
          <button type="button" onClick={submit} disabled={busy || !balanced} title={balanced ? "" : "Total Debit dan Kredit harus sama"} className="rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50">
            {busy ? "Memproses..." : "Catat pembayaran"}
          </button>
        </div>
      </div>
      {fakturOpen && (
        <FakturFormModal
          mode="draft" pr={pr} initial={faktur} readOnly={fakturOpen === "view"}
          onClose={() => setFakturOpen(null)} onDone={attachFaktur}
        />
      )}
    </div>,
    document.body
  );
}
