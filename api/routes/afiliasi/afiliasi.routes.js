import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { getAfiliasiRecap, postAfiliasiJournal } from '../../controllers/afiliasi/afiliasi.controller.js';

// Antar Perusahaan (Cleanox ↔ Waschen) — Tahap 7. Bisa dibuka dari kedua bisnis; jurnal selalu ke kedua buku.
const router = express.Router();

router.use(authenticateToken);
router.get('/afiliasi/recap', getAfiliasiRecap);
router.post('/afiliasi/journal', postAfiliasiJournal);

export default router;
