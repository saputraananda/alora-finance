import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { listCustomers, listCustomerTransactions } from '../../controllers/customers/customers.controller.js';
import { getDepositOverview, getMemberMutations, getNonMemberDeposits, getDepositJournalSuggestion, journalDeposit } from '../../controllers/customers/deposit.controller.js';
import { listDepositRequests, approveDepositRequest, rejectDepositRequest } from '../../controllers/customers/depositRequest.controller.js';

const router = express.Router();

router.use(authenticateToken);

router.get('/customers', listCustomers);
router.get('/customers/:id/transactions', listCustomerTransactions);
router.get('/customers/deposit', getDepositOverview);
router.get('/customers/deposit/non-member', getNonMemberDeposits);
router.get('/customers/deposit/requests', listDepositRequests);
router.post('/customers/deposit/requests/:id/approve', approveDepositRequest);
router.post('/customers/deposit/requests/:id/reject', rejectDepositRequest);
router.get('/customers/deposit/entry/:depositId/journal', getDepositJournalSuggestion);
router.post('/customers/deposit/entry/:depositId/journal', journalDeposit);
router.get('/customers/deposit/:id', getMemberMutations);

export default router;
