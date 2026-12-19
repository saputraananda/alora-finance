import { useEffect, useState } from "react";
import { ImageLink } from "../../../components/ui/ImageDialog";
import { HiOutlineDocumentText } from "react-icons/hi2";
import { authHeaders } from "../../../lib/api";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

// Preview satu lampiran. File diambil lewat API dengan token, lalu ditampilkan sebagai blob.
// Gambar tampil sebagai thumbnail; PDF sebagai ikon. Klik membuka file di tab baru.
export default function AttachmentPreview({ prId, file }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const name = file.original_name || file.file_path;
  const isImage = /\.(jpe?g|png|webp)$/i.test(file.file_path || "");

  useEffect(() => {
    let alive = true;
    let objectUrl = "";
    fetch(`${API_BASE}/api/finance-ho/purchasing/requests/${prId}/attachments/${file.attachment_id}/file`, {
      headers: authHeaders(),
    })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("gagal"))))
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [prId, file.attachment_id]);

  const body = (
    <>
      <div className="flex h-28 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
        {failed ? (
          <span className="px-2 text-center text-[10px] text-slate-400">File tidak ditemukan</span>
        ) : !url ? (
          <span className="text-[10px] text-slate-400">Memuat...</span>
        ) : isImage ? (
          <img src={url} alt={name} className="h-full w-full object-cover" />
        ) : (
          <HiOutlineDocumentText className="h-8 w-8 text-brand-600" />
        )}
      </div>
      <p className="mt-1 truncate text-[11px] text-slate-500" title={name}>{name}</p>
    </>
  );
  return url ? (
    <ImageLink href={url} image={!!isImage} alt={name} className="block min-w-0 transition hover:opacity-80">{body}</ImageLink>
  ) : (
    <div className="min-w-0">{body}</div>
  );
}
