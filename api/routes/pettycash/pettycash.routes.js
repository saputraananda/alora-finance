import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { listPettyCash, getPettyCash, approvePettyCash, rejectPettyCash, updatePettyAccounts } from '../../controllers/pettycash/pettycash.controller.js';

const router = express.Router();

router.use(authenticateToken);

router.get('/petty-cash', listPettyCash);
router.get('/petty-cash/:id', getPettyCash);
router.post('/petty-cash/:id/approve', approvePettyCash);
router.post('/petty-cash/:id/reject', rejectPettyCash);
router.post('/petty-cash/:id/accounts', updatePettyAccounts);

export default router;
