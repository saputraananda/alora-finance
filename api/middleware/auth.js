import jwt from 'jsonwebtoken';
import { canAccessAlfi, DENIED_MESSAGE } from '../config/access.js';

const RELOGIN = 'Token tidak valid atau kadaluwarsa. Silakan masuk kembali.';

export const JWT_SECRET = () => process.env.SESSION_SECRET || 'alfisecret';

export const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Akses ditolak. Token otentikasi tidak ditemukan.',
    });
  }

  jwt.verify(token, JWT_SECRET(), (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: RELOGIN });
    }
    // token lama milik akun yang kini tidak berhak ikut ditolak
    if (!canAccessAlfi(user.role, user.username)) {
      return res.status(403).json({ success: false, message: DENIED_MESSAGE });
    }
    req.user = user;
    next();
  });
};
