import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlinePrinter, HiOutlineXMark } from "react-icons/hi2";
import { api } from "../../../lib/api";
import { DOCUMENTS, documentHtml } from "../utils/dokumen";

// Pratinjau dokumen pengajuan. "Cetak / Simpan PDF" memakai dialog cetak browser.
export default function DocumentModal({ prId, kind, onClose }) {
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const frame = useRef(null);

  useEffect(() => {
    let alive = true;
    api(`/finance-ho/purchasing/requests/${prId}/document`)
      .then((r) => alive && setHtml(documentHtml(kind, r.data)))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [prId, kind]);

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h3 className="text-base font-bold text-slate-800">{DOCUMENTS[kind].label}</h3>
          <div className="flex items-center gap-2">
            <button type="button" disabled={!html} onClick={() => frame.current?.contentWindow?.print()} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50">
              <HiOutlinePrinter className="h-4 w-4" /> Cetak / Simpan PDF
            </button>
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Tutup"><HiOutlineXMark className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-hidden bg-slate-100 p-4">
          {error ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</p>
          ) : !html ? (
            <p className="py-10 text-center text-xs text-slate-400">Memuat...</p>
          ) : (
            <iframe ref={frame} title={DOCUMENTS[kind].label} srcDoc={html} sandbox="allow-same-origin allow-modals" className="h-full w-full rounded-xl border border-slate-200 bg-white" />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
