import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { requireFinance } from '../../utils/pengajuanAccess.js';
import {
  getMe,
  getSummary,
  listRequests,
  listCredit,
  getRequest, getDocumentData,
  listClassifications,
  listCompanies,
  listDepartments,
  saveClassificationAccount,
} from '../../controllers/purchasing/pengajuan.controller.js';
import { approveFinance, rejectFinance } from '../../controllers/purchasing/pengajuanActions.controller.js';
import { payRequest, getPayAccounts, rejectPayment, journalRequest, addAttachments, getAttachmentFile } from '../../controllers/purchasing/pengajuanPayment.controller.js';
import { getInstallments, addInstallment, journalInstallment } from '../../controllers/purchasing/pengajuanInstallment.controller.js';
import { createRequest, getFormOptions } from '../../controllers/purchasing/pengajuanCreate.controller.js';
import { listVendors, lookupPr, listVouchers, listVoucherLines, getVoucher, createVoucher, nextVoucherNo, listInventoryItems, listGudang } from '../../controllers/purchasing/pengajuanVoucher.controller.js';
import { lookupVouchers, lookupItems, listReturns, getReturn, createReturn, markSuccess, recordRefund, returnProofMiddleware } from '../../controllers/purchasing/purchaseReturn.controller.js';
import { purchaseProofUpload, purchaseAttachmentUpload } from '../../utils/purchaseUpload.js';

const router = express.Router();

router.use(authenticateToken);

// /me boleh diakses semua pengguna login (dipakai frontend untuk menampilkan/menolak menu).
router.get('/purchasing/me', getMe);

// Selebihnya hanya tim Finance — termasuk detail (di SuperApp endpoint detail tidak dicek role).
router.use('/purchasing', requireFinance);
router.get('/purchasing/summary', getSummary);
router.get('/purchasing/pay-accounts', getPayAccounts);
router.get('/purchasing/form-options', getFormOptions);
router.get('/purchasing/requests', listRequests);
router.post('/purchasing/requests', purchaseAttachmentUpload, createRequest);
router.get('/purchasing/requests/:id', getRequest);
router.get('/purchasing/requests/:id/document', getDocumentData);
router.get('/purchasing/requests/:id/attachments/:attachmentId/file', getAttachmentFile);
router.get('/purchasing/credit', listCredit);
router.get('/purchasing/classifications', listClassifications);
router.get('/purchasing/companies', listCompanies);
router.get('/purchasing/departments', listDepartments);
router.put('/purchasing/classifications/:id/account', saveClassificationAccount);

// Aksi Finance — MENULIS ke database SuperApp (lihat pengajuanActions.controller.js)
router.post('/purchasing/requests/:id/approve', approveFinance);
router.post('/purchasing/requests/:id/reject', rejectFinance);
router.post('/purchasing/requests/:id/pay', purchaseProofUpload, payRequest);
router.post('/purchasing/requests/:id/reject-payment', rejectPayment);
router.post('/purchasing/requests/:id/journal', journalRequest);
router.get('/purchasing/requests/:id/installments', getInstallments);
router.post('/purchasing/requests/:id/installments', purchaseProofUpload, addInstallment);
router.post('/purchasing/requests/:id/installments/:paymentId/journal', journalInstallment);
router.post('/purchasing/requests/:id/attachments', purchaseAttachmentUpload, addAttachments);

// Faktur Pembelian & Retur Pembelian — hanya DB alfi (SuperApp dibaca saja)
router.get('/purchasing/vendors', listVendors);
router.get('/purchasing/pr-lookup', lookupPr);
router.get('/purchasing/vouchers', listVouchers);
router.get('/purchasing/voucher-lines', listVoucherLines);
router.get('/purchasing/vouchers/next-no', nextVoucherNo);
router.get('/purchasing/inventory-items', listInventoryItems);
router.get('/purchasing/gudang', listGudang);
router.get('/purchasing/vouchers/:id', getVoucher);
router.post('/purchasing/vouchers', createVoucher);
router.get('/purchasing/returns/vouchers', lookupVouchers);
router.get('/purchasing/returns/items', lookupItems);
router.get('/purchasing/returns', listReturns);
router.get('/purchasing/returns/:id', getReturn);
router.post('/purchasing/returns', returnProofMiddleware, createReturn);
router.post('/purchasing/returns/:id/success', markSuccess);
router.post('/purchasing/returns/:id/refund', recordRefund);

export default router;
