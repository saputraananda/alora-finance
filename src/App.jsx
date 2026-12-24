import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import Login from './pages/auth/login.jsx';
import { ProtectedRoute, GuestRoute, BusinessGate, HomeRedirect } from './components/RouteGuards.jsx';
import PilihBisnis from './pages/business/PilihBisnis';
import FinanceLayout from './components/FinanceLayout.jsx';
import DashboardFinance from './pages/dashboard';
import Rekonsiliasi from './pages/rekonsiliasi';
import GeneralLedgerHub from './pages/general-ledger/Hub';
import JurnalManual from './pages/journal/FormJurnalManual';
import COA from './pages/coa';
import AnggaranBeban from './pages/budgets';
import Home from './pages/home';
import PosIntegration from './pages/pos-integration';
import Pengaturan from './pages/settings';
import LaporanKeuangan from './pages/reports';
import DepositMember from './pages/customers/DepositMember';
import DaftarCustomer from './pages/customers/DaftarCustomer';
import AsetTetap from './pages/fixed-assets';
import Pengajuan from './pages/purchasing/Pengajuan';
import Pembayaran from './pages/purchasing/Pembayaran';
import Faktur from './pages/purchasing/Faktur';
import Retur from './pages/purchasing/Retur';
import PettyCash from './pages/petty-cash';
import DashboardInventory from './pages/inventory/DashboardInventory';
import ManajemenInventory from './pages/inventory/ManajemenInventory';
import StoreRequest from './pages/inventory/StoreRequest';
import StockOpname from './pages/inventory/StockOpname';
// Inventory v2 (percobaan untuk demo Finance)
import InventoryVersion from './pages/inventory/v2/VersionSwitch';
import StokOutletV2 from './pages/inventory/v2/StokOutlet';
import LaporanPeriodeV2 from './pages/inventory/v2/LaporanPeriode';
import WarehouseAloraV2 from './pages/inventory/v2/WarehouseAlora';
import DashboardInventoryV2 from './pages/inventory/v2/Dashboard';
import AntarPerusahaan from './pages/antar-perusahaan';

// Halaman Alora Finance. Path RELATIF terhadap "/finance-ho/*": dirender oleh FinanceLayout sebagai tab
// (tiap tab membawa alamatnya sendiri), sehingga halaman yang tidak aktif tetap hidup di belakang layar.
const FINANCE_ROUTES = [
  { path: 'dashboard', element: <DashboardFinance /> },
  { path: 'tab-baru', element: <Home embedded /> }, // isi tab baru (tombol +)
  { path: 'menu', element: <Home embedded /> }, // dibuka lewat tombol Menu di tab bar
  { path: 'integrasi-pos', element: <PosIntegration /> },
  { path: 'pengaturan/*', element: <Pengaturan /> },
  { path: 'laporan', element: <LaporanKeuangan /> },
  { path: 'pelanggan/daftar', element: <DaftarCustomer /> },
  { path: 'pelanggan/deposit', element: <DepositMember /> },
  { path: 'pembelian/pengajuan', element: <Pengajuan /> },
  { path: 'pembelian/pembayaran', element: <Pembayaran /> },
  { path: 'pembelian/faktur', element: <Faktur /> },
  { path: 'pembelian/retur', element: <Retur /> },
  { path: 'pembelian/kredit', element: <Navigate to="/finance-ho/pembelian/pembayaran" replace /> },
  { path: 'petty-cash', element: <PettyCash /> },
  { path: 'inventory/dashboard', element: <InventoryVersion current={<DashboardInventory />} next={<DashboardInventoryV2 />} /> },
  { path: 'inventory/manajemen', element: <InventoryVersion current={<ManajemenInventory />} next={<LaporanPeriodeV2 />} /> },
  { path: 'inventory/stock-opname', element: <InventoryVersion current={<StockOpname />} next={<StokOutletV2 />} /> },
  { path: 'inventory/store-request', element: <InventoryVersion current={<StoreRequest />} next={<WarehouseAloraV2 />} /> },
  { path: 'aset-tetap', element: <AsetTetap /> },
  { path: 'rekonsiliasi', element: <Rekonsiliasi /> },
  { path: 'antar-perusahaan', element: <AntarPerusahaan /> },
  { path: 'general-ledger', element: <GeneralLedgerHub /> },
  { path: 'jurnal-umum/baru', element: <JurnalManual /> },
  { path: 'jurnal-umum/:id/ubah', element: <JurnalManual /> },
  { path: 'coa', element: <COA /> },
  { path: 'anggaran-beban', element: <AnggaranBeban /> },
];

function App() {
  return (
    <Router>
      <AuthProvider>
        <Routes>
          {/* Guest routes (diarahkan ke Alora Finance bila sudah login) */}
          <Route element={<GuestRoute />}>
            <Route path="/login" element={<Login />} />
          </Route>

          {/* Alora Finance (wajib login) */}
          <Route element={<ProtectedRoute />}>
            <Route path="/pilih-bisnis" element={<PilihBisnis />} />
            <Route element={<BusinessGate />}>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/finance-ho" element={<Navigate to="/" replace />} />
            <Route path="/finance-ho/pembelian" element={<Navigate to="/finance-ho/pembelian/pengajuan" replace />} />
            <Route path="/finance-ho/inventory" element={<Navigate to="/finance-ho/inventory/dashboard" replace />} />
            <Route path="/finance-ho/*" element={<FinanceLayout routes={FINANCE_ROUTES} />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </AuthProvider>
    </Router>
  );
}

export default App;
