import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { pool } from '../../config/db.js';
import { requireAuth } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';

const router = Router();
const MAX_ATTEMPTS = 5;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { message: 'Too many attempts. Try again later.' },
});

/* ---------------------------- LOGIN ---------------------------- */

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

router.post('/login', loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: 'Username and password are required' });
  const { username, password } = parsed.data;

  const [rows] = await pool.query(
    `SELECT *, (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
     FROM users WHERE username = ?`, [username]);
  const user = rows[0];

  if (!user || !user.is_active)
    return res.status(401).json({ message: 'Wrong username or password' });
  if (user.is_locked)
    return res.status(423).json({ message: 'Account locked for 15 minutes after too many failed attempts' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    const attempts = user.failed_attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      await pool.query(
        'UPDATE users SET failed_attempts=0, locked_until=DATE_ADD(NOW(), INTERVAL 15 MINUTE) WHERE id=?',
        [user.id]);
    } else {
      await pool.query('UPDATE users SET failed_attempts=? WHERE id=?', [attempts, user.id]);
    }
    return res.status(401).json({ message: 'Wrong username or password' });
  }

  await pool.query(
    'UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=NOW() WHERE id=?',
    [user.id]);

  const payload = { id: user.id, role: user.role, name: user.name };
  const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '8h' });

  res.json({
    token,
    user: {
      ...payload,
      username: user.username,
      must_change_password: !!user.must_change_password,
    },
  });
});

/* ------------------------- WHO AM I ---------------------------- */
// Used by the frontend when the page is refreshed

router.get('/me', requireAuth, async (req, res) => {
  const [rows] = await pool.query(
    `SELECT id, name, username, role, must_change_password
     FROM users WHERE id=? AND is_active=1`, [req.user.id]);
  if (!rows[0]) return res.status(401).json({ message: 'Account disabled' });

  res.json({
    user: { ...rows[0], must_change_password: !!rows[0].must_change_password },
  });
});

/* ---------------------- CHANGE PASSWORD ------------------------ */

const changePwSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(8)
    .regex(/[A-Za-z]/, 'Need a letter')
    .regex(/\d/, 'Need a number'),
});

router.post('/change-password', requireAuth, async (req, res) => {
  const parsed = changePwSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ message: 'New password must be 8+ characters with a letter and a number' });
  const { current_password, new_password } = parsed.data;

  const [rows] = await pool.query('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
  if (!(await bcrypt.compare(current_password, rows[0].password_hash)))
    return res.status(400).json({ message: 'Current password is wrong' });
  if (current_password === new_password)
    return res.status(400).json({ message: 'New password must be different' });

  const hash = await bcrypt.hash(new_password, 10);
  await pool.query(
    'UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?',
    [hash, req.user.id]);
  await audit(req.user.id, 'user.change_password', 'user', req.user.id);

  res.json({ message: 'Password changed' });
});

export default router;