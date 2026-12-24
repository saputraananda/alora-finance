// Foto terima barang / SO disimpan di folder assets SuperApp (subfolder warehouse/), sama dengan uploadWarehouse SuperApp.
import multer from 'multer';
import path from 'path';
import fs from 'fs';

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const base = process.env.SUPERAPP_ASSETS_DIR;
    if (!base) return cb(new Error('SUPERAPP_ASSETS_DIR belum diisi di .env alfi.'));
    const dir = path.join(base, 'warehouse');
    fs.mkdir(dir, { recursive: true }, (e) => cb(e, dir));
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(new Error('Foto harus berupa gambar.'));
  },
  limits: { fileSize: 8 * 1024 * 1024 },
}).single('photo');

export const warehousePhoto = (req, res, next) => upload(req, res, (err) => (err ? res.status(400).json({ message: err.message }) : next()));
