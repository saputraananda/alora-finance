import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import authRoutes from './api/routes/auth/auth.routes.js';
import financeDashboardRoutes from './api/routes/dashboard/dashboard.routes.js';
import financeBudgetsRoutes from './api/routes/budgets/budgets.routes.js';
import financeCoaRoutes from './api/routes/coa/coa.routes.js';
import financeJournalRoutes from './api/routes/journal/journal.routes.js';
import financeGeneralLedgerRoutes from './api/routes/ledger/ledger.routes.js';

import financePosRoutes from './api/routes/pos/pos.routes.js';
import { getBuktiFile } from './api/controllers/pos/refund.controller.js';
import { getRefundView } from './api/controllers/pos/refundPublic.controller.js';
import { getSetoranBuktiFile } from './api/controllers/pos/setoran.controller.js';
import { getReturnProofFile } from './api/controllers/purchasing/purchaseReturn.controller.js';
import { getBuktiCleanox } from './api/controllers/pos/nota.controller.js';
import { getAssetPhoto } from './api/controllers/assets/assetCatalog.controller.js';
import { getAlfiAssetPhoto } from './api/controllers/assets/assetImport.controller.js';
import financeRekonRoutes from './api/routes/rekon/rekon.routes.js';
import financeSettingsRoutes from './api/routes/settings/settings.routes.js';
import financeReportsRoutes from './api/routes/reports/reports.routes.js';
import financeCustomersRoutes from './api/routes/customers/customers.routes.js';
import financeAssetsRoutes from './api/routes/assets/assets.routes.js';
import financePurchasingRoutes from './api/routes/purchasing/purchasing.routes.js';
import financePettyCashRoutes from './api/routes/pettycash/pettycash.routes.js';
import financeInventoryRoutes from './api/routes/inventory/inventory.routes.js';
import financeInventoryV2Routes from './api/routes/inventory/inventoryV2.routes.js';
import financeCleanoxRoutes from './api/routes/cleanox/cleanox.routes.js';
import financeAfiliasiRoutes from './api/routes/afiliasi/afiliasi.routes.js';
import { businessContext } from './api/middleware/business.js';
import { startPosSyncScheduler } from './api/jobs/posSync.js';
import { startPettyCashSync } from './api/controllers/pettycash/pettycash.controller.js';

// Resolve directory paths in ES module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json({ limit: "2mb" }));

// Lampiran jurnal (nama file acak, tidak bisa ditebak)
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Bisnis (buku) per permintaan dari header X-Business; tanpa header = Waschen.
app.use('/api', businessContext);

// Foto bukti refund dipakai <img> (tanpa token, nama file acak). Harus di atas router finance-ho yang memeriksa token.
app.get('/api/finance-ho/pos/refunds/bukti/:file', getBuktiFile);
// Halaman lihat-saja dari surat refund (tanpa login, alamat bertanda tangan)
app.get('/api/finance-ho/pos/refunds/lihat/:key', getRefundView);
app.get('/api/finance-ho/pos/setoran/bukti/:file', getSetoranBuktiFile);
app.get('/api/finance-ho/purchasing/returns/bukti/:file', getReturnProofFile);
// Foto aset tetap dipakai <img> (tanpa token, nama file acak). Harus di atas router finance-ho yang memeriksa token.
app.get('/api/finance-ho/assets/photo/:file', getAssetPhoto);
app.get('/api/finance-ho/pos/bukti-cleanox/:file', getBuktiCleanox);
app.get('/api/finance-ho/assets/photo-alfi/:file', getAlfiAssetPhoto);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/finance-ho', financeDashboardRoutes);
app.use('/api/finance-ho', financeBudgetsRoutes);
app.use('/api/finance-ho', financeCoaRoutes);
app.use('/api/finance-ho', financeJournalRoutes);
app.use('/api/finance-ho', financeGeneralLedgerRoutes);
app.use('/api/finance-ho', financePosRoutes);
app.use('/api/finance-ho', financeRekonRoutes);
app.use('/api/finance-ho', financeSettingsRoutes);
app.use('/api/finance-ho', financeReportsRoutes);
app.use('/api/finance-ho', financeCustomersRoutes);
app.use('/api/finance-ho', financeAssetsRoutes);
app.use('/api/finance-ho', financePurchasingRoutes);
app.use('/api/finance-ho', financePettyCashRoutes);
app.use('/api/finance-ho', financeInventoryRoutes);
app.use('/api/finance-ho', financeInventoryV2Routes);
app.use('/api/finance-ho', financeCleanoxRoutes);
app.use('/api/finance-ho', financeAfiliasiRoutes);

// Serve static assets in production
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, 'dist')));

  // Wildcard handler for client side routing
  app.get('*', (req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.send('Alfi API Server is running. Frontend dev server is active on port 5173.');
  });
}

// Start Server
app.listen(PORT, () => {
  console.log(`=========================================`);
  console.log(`  Alfi Server                              `);
  console.log(`  Status: Running                        `);
  console.log(`  Port:   http://localhost:${PORT}        `);
  console.log(`=========================================`);
  startPosSyncScheduler();
  startPettyCashSync();
});
