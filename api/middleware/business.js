import { AsyncResource } from 'async_hooks';
import { DEFAULT_BUSINESS, getBusinessConfig } from '../config/businesses.js';
import { runWithBusiness, getBookPool, BusinessDbError } from '../db/pool.js';

// Menentukan bisnis (buku) untuk satu permintaan dari header X-Business (diisi frontend dari pilihan
// di halaman Pilih Bisnis). Tanpa header → Waschen, supaya perilaku lama tidak berubah.
// Semua query `pool` selama permintaan ini otomatis diarahkan ke database bisnis tersebut.
export function businessContext(req, res, next) {
  const id = String(req.get('X-Business') || DEFAULT_BUSINESS).trim().toLowerCase();
  const b = getBusinessConfig(id);
  if (!b) {
    return res.status(400).json({ code: 'UNKNOWN_BUSINESS', message: `Bisnis tidak dikenal: ${id}` });
  }
  if (!b.active) {
    return res.status(403).json({ code: 'BUSINESS_INACTIVE', message: `Sistem keuangan ${b.name} belum tersedia.` });
  }
  try {
    getBookPool(id); // pastikan database buku sudah diatur sebelum masuk controller
  } catch (err) {
    if (err instanceof BusinessDbError) {
      return res.status(503).json({ code: err.code, message: err.message });
    }
    throw err;
  }
  req.business = id;
  runWithBusiness(id, () => {
    if (req.is('multipart/form-data')) keepContextOnStream(req);
    next();
  });
}

// Upload file (multer) membaca body lewat event stream yang berjalan di luar konteks permintaan,
// sehingga bisnis aktif "hilang" dan query jatuh ke Waschen. Listener yang dipasang selama
// permintaan ini diikat ke konteksnya. Pelepasan listener tetap bekerja lewat peta asli → ikatan.
const LISTEN = ['on', 'addListener', 'once', 'prependListener', 'prependOnceListener'];
const UNLISTEN = ['off', 'removeListener'];
function keepContextOnStream(stream) {
  const bound = new WeakMap();
  for (const m of LISTEN) {
    const orig = stream[m];
    stream[m] = function (ev, fn) {
      if (typeof fn !== 'function') return orig.call(this, ev, fn);
      let b = bound.get(fn);
      if (!b) { b = AsyncResource.bind(fn); bound.set(fn, b); }
      return orig.call(this, ev, b);
    };
  }
  for (const m of UNLISTEN) {
    const orig = stream[m];
    stream[m] = function (ev, fn) { return orig.call(this, ev, bound.get(fn) || fn); };
  }
}
