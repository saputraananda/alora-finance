import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import {
  getCleanoxTransactions,
  getCleanoxTransaction,
  journalCleanoxTransaction,
  getCleanoxJournalSettings,
  saveCleanoxJournalSettings,
} from '../../controllers/cleanox/cleanox.controller.js';

// Transaksi Pendapatan Cleanox (sumber cleanox_pos). Hanya bisa dipakai saat bisnis Cleanox dibuka:
// dari bisnis lain, koneksi cleanox_pos menolak query (lihat cleanoxPosPool di api/db/pool.js).
const router = express.Router();

router.use(authenticateToken);
router.use('/cleanox', (req, res, next) =>
  req.business === 'cleanox' ? next() : res.status(409).json({ code: 'WRONG_BUSINESS', message: 'Menu ini khusus bisnis Cleanox.' }),
);

router.get('/cleanox/transactions', getCleanoxTransactions);
router.get('/cleanox/transactions/:id', getCleanoxTransaction);
router.post('/cleanox/transactions/:id/journal', journalCleanoxTransaction);
router.get('/cleanox/journal-settings', getCleanoxJournalSettings);
router.put('/cleanox/journal-settings', saveCleanoxJournalSettings);

export default router;
