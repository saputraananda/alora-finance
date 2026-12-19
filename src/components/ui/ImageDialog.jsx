import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";

const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)($|[?#])/i;

// Dialog pratinjau gambar (pengganti buka tab baru). Tutup: klik latar, tombol X, atau tombol Esc.
export default function ImageDialog({ src, alt = "Pratinjau", onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={alt}
      onClick={(e) => { e.stopPropagation(); onClose(); }}
    >
      <button type="button" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Tutup" className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25">
        <HiOutlineXMark className="h-5 w-5" />
      </button>
      <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-xl bg-white object-contain shadow-2xl" />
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
