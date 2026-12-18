// Siapa yang boleh memakai alfi. Akun tetap berasal dari SuperApp (users.role); alfi hanya membaca.
//   · finance, spv_finance, bod  → semua akun dengan role itu
//   · admin                      → hanya akun IT di bawah (role admin SuperApp dipakai juga oleh non-IT)
export const ALLOWED_ROLES = ['finance', 'spv_finance', 'bod'];
export const IT_ADMIN_USERNAMES = ['latifaalora', 'putraalora', 'galihalora'];

export const canAccessAlfi = (role, username) => {
  const r = String(role || '').toLowerCase();
  if (ALLOWED_ROLES.includes(r)) return true;
  return r === 'admin' && IT_ADMIN_USERNAMES.includes(String(username || '').toLowerCase());
};

export const DENIED_MESSAGE = 'Akun ini tidak punya akses ke sistem ini. Hubungi tim IT.';
