import { getBusiness, applyBusinessTheme } from './business';

// Wrapper fetch ke backend Alfi. Semua path dipanggil tanpa prefix "/api"
// (mis. api("/finance-ho/accounts")), prefix ditambahkan di sini.
export const API_BASE = (
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL
    ? import.meta.env.VITE_API_URL
    : ''
).replace(/\/$/, '');

export const getToken = () => {
  const token = localStorage.getItem('token');
  if (!token || token === 'null' || token === 'undefined' || token.trim() === '') {
    return null;
  }
  return token;
};

export function clearSession() {
  try {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    localStorage.removeItem('alfi.business'); // pilihan Waschen/Cleanox ditanyakan lagi di login berikutnya
    sessionStorage.removeItem('alfi.business');
  } catch {}
  applyBusinessTheme(null);
}

// Header wajib setiap permintaan ke backend: token login + bisnis yang sedang dibuka (Waschen/Cleanox).
// X-Business menentukan database buku yang dipakai server. Pakai ini juga untuk fetch manual (upload/unduh).
export function authHeaders() {
  const token = getToken();
  const business = getBusiness();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(business ? { 'X-Business': business } : {}),
  };
}

export async function api(path, options = {}) {
  const res = await fetch(`${API_BASE}/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...options.headers,
    },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: 'Network error' }));
    // Token tidak valid / kadaluwarsa -> kembali ke login.
    // 403 dengan code NO_ACCESS = login sah tetapi tidak punya hak menu itu: JANGAN dikeluarkan.
    // BUSINESS_INACTIVE = bisnis yang dipilih belum tersedia: JANGAN dikeluarkan juga.
    if (res.status === 401 || (res.status === 403 && err.code !== 'NO_ACCESS' && err.code !== 'BUSINESS_INACTIVE')) {
      clearSession();
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.replace('/login');
      }
    }
    throw new Error(err.message || 'Request failed');
  }

  return res.json();
}

// Alamat lengkap untuk berkas yang disajikan backend Alfi (mis. foto aset), path diawali /api/...
export const apiFileUrl = (p) => (p ? `${API_BASE}${p}` : null);
