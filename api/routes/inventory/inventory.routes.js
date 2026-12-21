import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { listOutlets, listItems, dashboard, listStock, stockLogs, listDailyUsage, saveDailyUsage, listOpname, saveOpname, listTransfers, createTransfer, receiveTransfer, centralLogs, listRequests, createRequest, decideRequest, requestUsage } from '../../controllers/inventory/inventory.controller.js';

const router = express.Router();
router.use(authenticateToken);

router.get('/inventory/outlets', listOutlets);
router.get('/inventory/items', listItems);
router.get('/inventory/dashboard', dashboard);
router.get('/inventory/stock', listStock);
router.get('/inventory/stock/:itemId/logs', stockLogs);
router.get('/inventory/daily', listDailyUsage);
router.post('/inventory/daily', saveDailyUsage);
router.get('/inventory/opname', listOpname);
router.post('/inventory/opname', saveOpname);
router.get('/inventory/central/transfers', listTransfers);
router.post('/inventory/central/transfers', createTransfer);
router.post('/inventory/central/transfers/:id/receive', receiveTransfer);
router.get('/inventory/central/:id/logs', centralLogs);
router.get('/inventory/requests', listRequests);
router.post('/inventory/requests', createRequest);
router.post('/inventory/requests/:id/decide', decideRequest);
router.get('/inventory/requests/:id/usage', requestUsage);

export default router;
