// Inventory v2 (percobaan) — baca: inventoryV2.controller.js, tulis: inventoryV2Write.controller.js
import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import * as v2 from '../../controllers/inventory/inventoryV2.controller.js';
import * as w from '../../controllers/inventory/inventoryV2Write.controller.js';
import { warehousePhoto } from '../../utils/wms/upload.js';

const router = express.Router();
router.use('/inventory/v2', authenticateToken);
router.get('/inventory/v2/dashboard', v2.dashboard);
router.get('/inventory/v2/stock', v2.outletStock);
router.get('/inventory/v2/stock/:outletId/:itemId/history', v2.outletItemHistory);
router.get('/inventory/v2/report', v2.periodReport);
router.get('/inventory/v2/warehouse/incoming', v2.incoming);
router.get('/inventory/v2/warehouse/stock', v2.warehouseStock);
router.get('/inventory/v2/warehouse/outlets', v2.activeOutlets);
router.get('/inventory/v2/warehouse/distributions', v2.distributions);
router.get('/inventory/v2/warehouse/logs', v2.warehouseLogs);

router.post('/inventory/v2/stock-count', warehousePhoto, w.outletCount);
router.post('/inventory/v2/warehouse/incoming/:id/receive', warehousePhoto, w.receiveIncoming);
router.post('/inventory/v2/warehouse/incoming/:id/reject', w.rejectIncoming);
router.post('/inventory/v2/warehouse/receipts', warehousePhoto, w.createReceipt);
router.post('/inventory/v2/warehouse/stock-count', warehousePhoto, w.warehouseCount);
router.post('/inventory/v2/warehouse/distributions', w.createDistribution);
router.post('/inventory/v2/warehouse/distributions/:id/cancel', w.cancelDistribution);

export default router;
