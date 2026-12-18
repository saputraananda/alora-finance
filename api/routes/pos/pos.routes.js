import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { getPosDay, getPosDetail, postPos, postPosAll, postSync, getRefreshPreview, postRefresh, getRefreshList } from '../../controllers/pos/pos.controller.js';

import { getNota } from '../../controllers/pos/nota.controller.js';
import { getSetoran, getSetoranDetail, koreksiSetoran, postSetoranSync, proofMiddleware, uploadSetoranBukti } from '../../controllers/pos/setoran.controller.js';
import { getFocMeta, getTransactions, getVoids, getPayVoids, getPiutangAging, exportPiutang, exportTransactions } from '../../controllers/pos/foc.controller.js';
import { approveVoid, rejectVoid } from '../../controllers/pos/void.controller.js';
import { approvePayVoid, rejectPayVoid } from '../../controllers/pos/payVoid.controller.js';
import { listRefunds, getRefund, approveRefund, rejectRefund, saveSurat, getSuratPdf, buktiMiddleware, uploadBukti, journalRefund, getRefundJournalSuggestion } from '../../controllers/pos/refund.controller.js';

const router = express.Router();

router.use(authenticateToken);

router.get('/pos/day', getPosDay);
router.get('/pos/detail', getPosDetail);
router.get('/pos/refresh/list', getRefreshList);
router.get('/pos/refresh', getRefreshPreview);
router.post('/pos/refresh', postRefresh);
router.get('/pos/foc/meta', getFocMeta);
router.get('/pos/transactions/export', exportTransactions);
router.get('/pos/transactions', getTransactions);
router.get('/pos/voids', getVoids);
router.get('/pos/piutang/aging', getPiutangAging);
router.get('/pos/piutang/export', exportPiutang);
router.get('/pos/pay-voids', getPayVoids);
router.post('/pos/pay-voids/:id/approve', approvePayVoid);
router.post('/pos/pay-voids/:id/reject', rejectPayVoid);
router.post('/pos/voids/:id/approve', approveVoid);
router.post('/pos/voids/:id/reject', rejectVoid);
router.get('/pos/refunds', listRefunds);
router.get('/pos/refunds/:id', getRefund);
router.post('/pos/refunds/:id/approve', approveRefund);
router.post('/pos/refunds/:id/reject', rejectRefund);
router.put('/pos/refunds/:id/surat', saveSurat);
router.get('/pos/refunds/:id/surat.pdf', getSuratPdf);
router.post('/pos/refunds/:id/bukti', buktiMiddleware, uploadBukti);
router.get('/pos/refunds/:id/journal', getRefundJournalSuggestion);
router.post('/pos/refunds/:id/journal', journalRefund);
router.get('/pos/setoran', getSetoran);
router.post('/pos/setoran/sync', postSetoranSync);
router.post('/pos/setoran/shift/:shiftId/bukti', proofMiddleware, uploadSetoranBukti);
router.get('/pos/setoran/:id', getSetoranDetail);
router.put('/pos/setoran/:id', koreksiSetoran);
router.get('/pos/nota', getNota);
router.get('/pos/nota/:id', getNota);
router.post('/pos/sync', postSync);
router.post('/pos/post', postPos);
router.post('/pos/post-all', postPosAll);

export default router;
