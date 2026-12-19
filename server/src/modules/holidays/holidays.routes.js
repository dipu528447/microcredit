import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const year = Number(req.query.year) || new Date().getFullYear();
  const [rows] = await pool.query(
    'SELECT id, holiday_date, name FROM holidays WHERE YEAR(holiday_date)=? ORDER BY holiday_date', [year]);
  res.json(rows);
});

const schema = z.object({
  holiday_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date'),
  name: z.string().trim().min(2, 'Enter the holiday name').max(100),
});

router.post('/', requireRole('admin'), async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
  try {
    const [r] = await pool.query('INSERT INTO holidays (holiday_date, name, created_by) VALUES (?,?,?)',
      [parsed.data.holiday_date, parsed.data.name, req.user.id]);
    await audit(req.user.id, 'holiday.create', 'holiday', r.insertId, parsed.data);
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'This date is already a holiday' });
    throw e;
  }
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  await pool.query('DELETE FROM holidays WHERE id=?', [Number(req.params.id)]);
  await audit(req.user.id, 'holiday.delete', 'holiday', Number(req.params.id));
  res.json({ message: 'Deleted' });
});

export default router;