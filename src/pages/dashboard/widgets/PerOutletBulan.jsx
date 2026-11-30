import { useDashData } from "../data";
import { Card, State, cn, juta, rupiah } from "../ui";

// Angka sangat kecil (< Rp50 rb) tetap terlihat ada isinya, bukan "0,0"
const jtCell = (v) => (Math.abs(v) > 0 && Math.abs(v) < 50000 ? "<0,1" : juta(v));

// Tabel outlet × bulan (Jan–Des) untuk Pendapatan atau Biaya, angka dalam juta rupiah.
// Bulan = periode cutoff 26–25. Tahun mengikuti periode yang dipilih di filter dashboard.
function Matrix({ kind }) {
  const entry = useDashData("outletmonthly");
  const d = entry.data;
  const block = d?.[kind];
  const cur = d?.current ?? 0; // 1–12 = bulan berjalan; 13 = tahun sudah lewat; 0 = tahun belum mulai
  const cell = (v, m) => {
    if (m > cur && !v) return <span className="text-slate-300">-</span>; // bulan belum berjalan
    return v ? <span title={`Rp ${rupiah(v)}`}>{jtCell(v)}</span> : <span className="text-slate-300">0</span>;
  };
  const curCls = (m) => m === cur && "bg-emerald-50/70";

  return (
    <Card
      title={kind === "revenue" ? "Pendapatan per Outlet" : "Biaya per Outlet"}
      subtitle={d ? `Per bulan ${d.year} · juta Rp · bulan = periode 26–25` : undefined}
      right={block ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">Total {jtCell(block.grand)} jt</span> : null}
    >
      <State entry={entry} empty={block && !block.rows.length ? "Belum ada data." : undefined}>
        {block && (
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[860px] text-xs">
              <thead>
                <tr className="border-y border-slate-100 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="sticky left-0 z-10 bg-slate-50 px-5 py-2 text-left">Outlet</th>
                  {d.months.map((m) => (
                    <th key={m.month} className={cn("px-2 py-2 text-right", m.month === cur && "bg-emerald-50 text-emerald-700")}>{m.label}</th>
                  ))}
                  <th className="px-5 py-2 text-right text-slate-500">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {block.rows.map((r) => (
                  <tr key={r.outlet_id ?? "pusat"} className="hover:bg-slate-50/70">
                    <td className={cn("sticky left-0 z-10 whitespace-nowrap bg-white px-5 py-2 font-semibold", r.outlet_id ? "text-slate-700" : "text-slate-500")}>{r.name}</td>
                    {r.values.map((v, i) => (
                      <td key={i} className={cn("px-2 py-2 text-right tabular-nums text-slate-600", curCls(i + 1))}>{cell(v, i + 1)}</td>
                    ))}
                    <td className="px-5 py-2 text-right font-bold tabular-nums text-slate-800" title={`Rp ${rupiah(r.total)}`}>{jtCell(r.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-extrabold text-slate-800">
                  <td className="sticky left-0 z-10 bg-slate-50 px-5 py-2.5">Total</td>
                  {block.totals.map((v, i) => (
                    <td key={i} className={cn("px-2 py-2.5 text-right tabular-nums", curCls(i + 1))}>{cell(v, i + 1)}</td>
                  ))}
                  <td className="px-5 py-2.5 text-right tabular-nums" title={`Rp ${rupiah(block.grand)}`}>{jtCell(block.grand)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </State>
    </Card>
  );
}

export const PendapatanOutlet = () => <Matrix kind="revenue" />;
export const BiayaOutlet = () => <Matrix kind="expense" />;
