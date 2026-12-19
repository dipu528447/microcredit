import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

const ROLES = ['admin', 'manager', 'supervisor', 'accounts'];
const password = z.string().min(8, 'At least 8 characters')
  .regex(/[A-Za-z]/, 'Need a letter').regex(/\d/, 'Need a number');
const phone = z.string().trim().max(20).optional().nullable();

const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  username: z.string().trim().min(3).max(50).regex(/^[a-zA-Z0-9._-]+$/, 'Letters, numbers, . _ - only'),
  phone,
  password,
  role: z.enum(ROLES),
});
const updateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone,
  role: z.enum(ROLES),
  is_active: z.boolean(),
});
const resetSchema = z.object({ password });

const bad = (res, parsed) =>
  res.status(400).json({ message: parsed.error.issues[0]?.message || 'Invalid data' });

// List with search and filters
router.get('/', async (req, res) => {
  const { search = '', role, status } = req.query;
  const where = [], params = [];
  if (search) {
    where.push('(name LIKE ? OR username LIKE ? OR phone LIKE ?)');
    const s = `%${search}%`; params.push(s, s, s);
  }
  if (ROLES.includes(role)) { where.push('role=?'); params.push(role); }
  if (status === 'active') where.push('is_active=1');
  if (status === 'inactive') where.push('is_active=0');

  const [rows] = await pool.query(
    `SELECT id, name, username, phone, role, is_active, last_login_at, created_at,
            (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
     FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY is_active DESC, name`, params);

  res.json(rows.map((r) => ({ ...r, is_active: !!r.is_active, is_locked: !!r.is_locked })));
});

// Create
router.post('/', async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const { name, username, phone, password, role } = parsed.data;

  const [dup] = await pool.query('SELECT id FROM users WHERE username=?', [username]);
  if (dup[0]) return res.status(409).json({ message: 'Username already taken' });

  const hash = await bcrypt.hash(password, 10);
  const [r] = await pool.query(
    `INSERT INTO users (name, username, phone, password_hash, role, must_change_password, created_by)
     VALUES (?,?,?,?,?,1,?)`, [name, username, phone || null, hash, role, req.user.id]);
  await audit(req.user.id, 'user.create', 'user', r.insertId, { username, role });
  res.status(201).json({ id: r.insertId });
});

// Update (name, phone, role, active)
router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const { name, phone, role, is_active } = parsed.data;

  const [rows] = await pool.query('SELECT id, role, is_active FROM users WHERE id=?', [id]);
  const target = rows[0];
  if (!target) return res.status(404).json({ message: 'User not found' });

  // Safety rules: never lock yourself or the whole system out
  if (id === req.user.id && (!is_active || role !== 'admin'))
    return res.status(400).json({ message: 'You cannot disable or demote your own account' });

  const losesAdmin = target.role === 'admin' && target.is_active && (!is_active || role !== 'admin');
  if (losesAdmin) {
    const [c] = await pool.query(
      "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND is_active=1 AND id<>?", [id]);
    if (c[0].n === 0) return res.status(400).json({ message: 'At least one active admin is required' });
  }

  await pool.query('UPDATE users SET name=?, phone=?, role=?, is_active=? WHERE id=?',
    [name, phone || null, role, is_active ? 1 : 0, id]);
  await audit(req.user.id, 'user.update', 'user', id,
    { from: { role: target.role, is_active: !!target.is_active }, to: { role, is_active } });
  res.json({ message: 'Saved' });
});

// Reset password (user must change it at next login)
router.post('/:id/reset-password', async (req, res) => {
  const id = Number(req.params.id);
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);

  const hash = await bcrypt.hash(parsed.data.password, 10);
  const [r] = await pool.query(
    `UPDATE users SET password_hash=?, must_change_password=1, failed_attempts=0, locked_until=NULL
     WHERE id=?`, [hash, id]);
  if (!r.affectedRows) return res.status(404).json({ message: 'User not found' });
  await audit(req.user.id, 'user.reset_password', 'user', id);
  res.json({ message: 'Password reset' });
});

// Unlock after too many failed logins
router.post('/:id/unlock', async (req, res) => {
  const id = Number(req.params.id);
  await pool.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?', [id]);
  await audit(req.user.id, 'user.unlock', 'user', id);
  res.json({ message: 'Unlocked' });
});

export default router;