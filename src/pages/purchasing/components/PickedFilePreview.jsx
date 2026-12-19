import { useEffect, useState } from "react";
import { ImageLink } from "../../../components/ui/ImageDialog";
import { HiOutlineCheckCircle, HiOutlineDocumentText, HiOutlineXMark } from "react-icons/hi2";

// Pratinjau file yang baru dipilih (belum terkirim): gambar tampil sebagai thumbnail,
// PDF sebagai ikon + nama. Tanda centang hijau menunjukkan file sudah terpasang.
export default function PickedFilePreview({ file, onRemove, className = "h-28 w-36" }) {
  const [url, setUrl] = useState("");
  const isImage = file?.type?.startsWith("image/");

  useEffect(() => {
    if (!file || !isImage) return undefined;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, isImage]);

  if (!file) return null;
  const sizeKb = Math.max(1, Math.round(file.size / 1024));

  return (
    <div className={`relative shrink-0 overflow-hidden rounded-xl border border-success-300 bg-white ${className}`} title={file.name}>
      {isImage && url ? (
        <ImageLink href={url} image alt={file.name}>
          <img src={url} alt={file.name} className="h-full w-full object-cover" />
        </ImageLink>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-slate-50 px-2 text-center">
          <HiOutlineDocumentText className="h-7 w-7 text-rose-500" />
          <span className="line-clamp-2 max-w-full break-all text-[10px] font-semibold text-slate-600">{file.name}</span>
        </div>
      )}
      <span className="absolute bottom-0 left-0 right-0 flex items-center gap-1 bg-success-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
        <HiOutlineCheckCircle className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">Terpasang · {sizeKb >= 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`}</span>
      </span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label="Hapus file" title="Hapus file"
          className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-slate-600 shadow hover:bg-rose-50 hover:text-rose-600">
          <HiOutlineXMark className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
