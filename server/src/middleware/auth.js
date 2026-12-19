import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Not logged in' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'Session expired, please log in again' });
  }

  const [rows] = await pool.query(
    'SELECT id, name, role, is_active FROM users WHERE id=?', [payload.id]);
  const u = rows[0];
  if (!u || !u.is_active) return res.status(401).json({ message: 'Account disabled' });

  req.user = { id: u.id, name: u.name, role: u.role };   // role always comes from the DB
  next();
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role)
    ? next()
    : res.status(403).json({ message: 'You do not have permission for this action' });