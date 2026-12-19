import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';

const router = Router();
router.use(requireAuth);
const canEdit = requireRole('admin', 'manager');

const DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];

const baseFields = {
  name: z.string().trim().min(2, 'Enter the group name').max(100),
  meeting_day: z.enum(DAYS).nullish(),
  field_officer_id: z.number().int().positive().nullish(),
  area: z.string().trim().max(100).nullish(),
};
const createSchema = z.object({
  product_id: z.number().int().positive('Select a product'),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,20}$/, 'Code: letters, numbers or - (max 20)'),
  ...baseFields,
});
const updateSchema = z.object({ ...baseFields, is_active: z.boolean() });

const bad = (res, parsed) =>
  res.status(400).json({ message: parsed.error.issues[0]?.message || 'Invalid data' });

// Checks the product allows groups, the meeting day fits, and the supervisor is valid
async function checkRules(productId, d) {
  const [p] = await pool.query('SELECT * FROM products WHERE id=?', [productId]);
  const product = p[0];
  if (!product) return { error: 'Product not found' };
  if (product.product_type === 'fdr' || !product.requires_group)
    return { error: 'This product does not use groups' };

  let meeting_day = d.meeting_day ?? null;
  if (product.collection_type === 'weekly' && !meeting_day)
    return { error: 'Select the weekly meeting day' };
  if (product.collection_type !== 'weekly') meeting_day = null;

  if (d.field_officer_id) {
    const [u] = await pool.query(
      "SELECT id FROM users WHERE id=? AND role='supervisor' AND is_active=1", [d.field_officer_id]);
    if (!u[0]) return { error: 'Select an active supervisor' };
  }
  return { product, meeting_day };
}

const toRow = (r) => ({ ...r, is_active: !!r.is_active });

/* -------- supervisors for the dropdown (admin and manager) -------- */
router.get('/supervisors', canEdit, async (req, res) => {
  const [rows] = await pool.query(
    "SELECT id, name, username FROM users WHERE role='supervisor' AND is_active=1 ORDER BY name");
  res.json(rows);
});

/* ------------------------------ LIST ------------------------------ */
router.get('/', async (req, res) => {
  const { search = '', product_id, status, supervisor_id } = req.query;
  const where = ["p.product_type <> 'fdr'"], params = [];

  if (req.user.role === 'supervisor') {            // supervisors see only their own groups
    where.push('g.field_officer_id=?'); params.push(req.user.id);
  } else if (supervisor_id) {
    where.push('g.field_officer_id=?'); params.push(Number(supervisor_id));
  }
  if (product_id) { where.push('g.product_id=?'); params.push(Number(product_id)); }
  if (status === 'active') where.push('g.is_active=1');
  if (status === 'inactive') where.push('g.is_active=0');
  if (search) {
    where.push('(g.name LIKE ? OR g.code LIKE ? OR g.area LIKE ?)');
    const s = `%${search}%`; params.push(s, s, s);
  }

  const [rows] = await pool.query(
    `SELECT g.*, p.name AS product_name, p.code AS product_code, p.collection_type,
            u.name AS supervisor_name,
            (SELECT COUNT(*) FROM client_accounts a
              WHERE a.group_id=g.id AND a.status='active') AS member_count
     FROM \`groups\` g
     JOIN products p ON p.id=g.product_id
     LEFT JOIN users u ON u.id=g.field_officer_id
     WHERE ${where.join(' AND ')}
     ORDER BY g.is_active DESC, p.name, g.code`, params);
  res.json(rows.map(toRow));
});

/* ----------------------------- CREATE ----------------------------- */
router.post('/', canEdit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;

  const r = await checkRules(d.product_id, d);
  if (r.error) return res.status(400).json({ message: r.error });
  if (!r.product.is_active)
    return res.status(400).json({ message: 'The product is inactive' });

  try {
    const [ins] = await pool.query(
      `INSERT INTO \`groups\` (product_id, code, name, meeting_day, area, field_officer_id, created_by)
       VALUES (?,?,?,?,?,?,?)`,
      [d.product_id, d.code, d.name, r.meeting_day, d.area || null,
       d.field_officer_id || null, req.user.id]);
    await audit(req.user.id, 'group.create', 'group', ins.insertId,
      { product_id: d.product_id, code: d.code });
    res.status(201).json({ id: ins.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY')
      return res.status(409).json({ message: 'This group code already exists in the product' });
    throw e;
  }
});

/* ----------------------------- UPDATE ----------------------------- */
router.put('/:id', canEdit, async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;

  const [found] = await pool.query(
    `SELECT g.*, (SELECT COUNT(*) FROM client_accounts a
                   WHERE a.group_id=g.id AND a.status='active') AS member_count
     FROM \`groups\` g WHERE g.id=?`, [id]);
  const group = found[0];
  if (!group) return res.status(404).json({ message: 'Group not found' });

  if (!d.is_active && group.is_active && group.member_count > 0)
    return res.status(400).json({
      message: `This group has ${group.member_count} active members. Move or drop them before deactivating.` });

  const r = await checkRules(group.product_id, d);
  if (r.error) return res.status(400).json({ message: r.error });

  await pool.query(
    `UPDATE \`groups\` SET name=?, meeting_day=?, area=?, field_officer_id=?, is_active=? WHERE id=?`,
    [d.name, r.meeting_day, d.area || null, d.field_officer_id || null, d.is_active ? 1 : 0, id]);
  await audit(req.user.id, 'group.update', 'group', id,
    { supervisor: d.field_officer_id ?? null, meeting_day: r.meeting_day, is_active: d.is_active });
  res.json({ message: 'Saved' });
});

export default router;