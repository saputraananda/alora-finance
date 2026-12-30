import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineArrowUturnLeft, HiOutlineArrowUturnRight, HiOutlineArrowsPointingIn, HiOutlineMagnifyingGlassMinus, HiOutlineMagnifyingGlassPlus, HiOutlineXMark } from "react-icons/hi2";

const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)($|[?#])/i;

// Dialog pratinjau gambar (pengganti buka tab baru). Tutup: klik latar, tombol X, atau tombol Esc.
// Bisa di-zoom (tombol, scroll mouse, klik dua kali), diputar, dan digeser saat diperbesar.
const MIN_Z = 1, MAX_Z = 5;
export default function ImageDialog({ src, alt = "Pratinjau", onClose }) {
  const [zoom, setZoom] = useState(1);
  const [rot, setRot] = useState(0);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef(null);
  const clamp = (z) => Math.min(MAX_Z, Math.max(MIN_Z, Math.round(z * 100) / 100));
  const setZ = (fn) => setZoom((z) => { const n = clamp(typeof fn === "function" ? fn(z) : fn); if (n === 1) setPos({ x: 0, y: 0 }); return n; });
  const reset = () => { setZoom(1); setRot(0); setPos({ x: 0, y: 0 }); };
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "+" || e.key === "=") setZ((z) => z + 0.5);
      else if (e.key === "-") setZ((z) => z - 0.5);
      else if (e.key.toLowerCase() === "r") setRot((r) => r + (e.shiftKey ? -90 : 90));
      else if (e.key === "0") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const stop = (e) => e.stopPropagation();
  const btn = "flex h-9 w-9 items-center justify-center rounded-full text-white transition hover:bg-white/20 disabled:opacity-30 disabled:hover:bg-transparent";
  return createPortal(
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center overflow-hidden bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={alt}
      onClick={(e) => { e.stopPropagation(); onClose(); }}
      onWheel={(e) => { e.stopPropagation(); setZ((z) => z + (e.deltaY < 0 ? 0.25 : -0.25)); }}
    >
      <button type="button" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Tutup" className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25">
        <HiOutlineXMark className="h-5 w-5" />
      </button>
      <img
        src={src} alt={alt} draggable={false}
        onClick={stop}
        onDoubleClick={(e) => { e.stopPropagation(); zoom > 1 ? setZ(1) : setZ(2.5); }}
        onPointerDown={(e) => { if (zoom <= 1) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }; }}
        onPointerMove={(e) => { if (drag.current) setPos({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }); }}
        onPointerUp={() => { drag.current = null; }}
        style={{ transform: `translate(${pos.x}px, ${pos.y}px) rotate(${rot}deg) scale(${zoom})`, cursor: zoom > 1 ? (drag.current ? "grabbing" : "grab") : "zoom-in", touchAction: "none", transition: drag.current ? "none" : "transform .15s ease" }}
        className="max-h-full max-w-full select-none rounded-xl bg-white object-contain shadow-2xl"
      />
      <div onClick={stop} className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-slate-900/80 px-2 py-1.5 shadow-lg ring-1 ring-white/10 backdrop-blur">
        <button type="button" className={btn} onClick={() => setZ((z) => z - 0.5)} disabled={zoom <= MIN_Z} aria-label="Perkecil" title="Perkecil (-)"><HiOutlineMagnifyingGlassMinus className="h-5 w-5" /></button>
        <span className="w-12 text-center text-[11px] font-semibold tabular-nums text-white/80">{Math.round(zoom * 100)}%</span>
        <button type="button" className={btn} onClick={() => setZ((z) => z + 0.5)} disabled={zoom >= MAX_Z} aria-label="Perbesar" title="Perbesar (+)"><HiOutlineMagnifyingGlassPlus className="h-5 w-5" /></button>
        <span className="mx-1 h-5 w-px bg-white/20" />
        <button type="button" className={btn} onClick={() => setRot((r) => r - 90)} aria-label="Putar ke kiri" title="Putar ke kiri (Shift+R)"><HiOutlineArrowUturnLeft className="h-5 w-5" /></button>
        <button type="button" className={btn} onClick={() => setRot((r) => r + 90)} aria-label="Putar ke kanan" title="Putar ke kanan (R)"><HiOutlineArrowUturnRight className="h-5 w-5" /></button>
        <span className="mx-1 h-5 w-px bg-white/20" />
        <button type="button" className={btn} onClick={reset} disabled={zoom === 1 && rot % 360 === 0 && pos.x === 0 && pos.y === 0} aria-label="Atur ulang" title="Atur ulang (0)"><HiOutlineArrowsPointingIn className="h-5 w-5" /></button>
      </div>
    </div>,
    document.body
  );
}

// Pengganti <a href target="_blank"> untuk gambar: gambar tampil di dialog, selain gambar (PDF dll.) tetap dibuka di tab baru.
// image: paksa dianggap gambar (mis. alamat blob:/tanpa ekstensi). hint: teks lain untuk menebak jenis file (mis. nama file).
export function ImageLink({ href, image, hint = "", children, className, title, onClick, alt }) {
  const [open, setOpen] = useState(false);
  const isImage = image ?? (IMAGE_RE.test(href || "") || IMAGE_RE.test(hint || ""));
  return (
    <>
      <a
        href={href} target="_blank" rel="noreferrer" className={className} title={title}
        onClick={(e) => {
          onClick?.(e);
          if (!isImage || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </a>
      {open && <ImageDialog src={href} alt={alt || title || "Pratinjau"} onClose={() => setOpen(false)} />}
    </>
  );
}
