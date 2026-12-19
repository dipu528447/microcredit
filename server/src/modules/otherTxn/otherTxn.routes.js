import { Router } from "express";
import { z } from "zod";
import { pool } from "../../config/db.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { audit } from "../../services/audit.js";
import { postJournal, CASH } from "../../services/postingService.js";
import {
  nextNo,
  createAccount,
  reverseJournal,
  assertNoOverdraw,
} from "../../services/financeService.js";

const router = Router();
router.use(requireAuth, requireRole("admin", "manager", "accounts"));
const canEdit = requireRole("admin", "manager");

router.param("id", (req, res, next, value) =>
  /^\d+$/.test(value) ? next() : next("route"),
);

const IN_KINDS = ["income", "loan_received"];
const fail = (status, message) => Object.assign(new Error(message), { status });
const bad = (res, parsed) =>
  res
    .status(400)
    .json({ message: parsed.error.issues[0]?.message || "Invalid data" });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date");
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const today = async () => (await pool.query("SELECT CURDATE() AS d"))[0][0].d;

/* ------------------------------- categories ------------------------------- */

router.get("/categories", async (req, res) => {
  const [rows] = await pool.query(
    `SELECT c.*, a.code AS account_code,
            (SELECT COUNT(*) FROM other_transactions t WHERE t.category_id=c.id) AS used
     FROM txn_categories c JOIN accounts a ON a.id=c.account_id
     ORDER BY FIELD(c.kind,'income','expense','loan_received','loan_repaid'), c.name`,
  );
  res.json(rows.map((r) => ({ ...r, is_active: !!r.is_active })));
});

const catSchema = z.object({
  name: z.string().trim().min(2, "Enter the category name").max(100),
  kind: z.enum(["income", "expense"]),
});

router.post("/categories", async (req, res) => {
  const parsed = catSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const gl = await createAccount(
      conn,
      d.kind === "income"
        ? { start: 4101, end: 4999, type: "income", name: d.name }
        : { start: 5101, end: 5999, type: "expense", name: d.name },
    );
    const [r] = await conn.query(
      "INSERT INTO txn_categories (name, kind, account_id) VALUES (?,?,?)",
      [d.name, d.kind, gl.id],
    );
    await conn.commit();
    await audit(
      req.user.id,
      "txn_category.create",
      "txn_category",
      r.insertId,
      d,
    );
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ message: "This category name already exists" });
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

router.put("/categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({ name: catSchema.shape.name, is_active: z.boolean() })
    .safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;

  const [c] = await pool.query("SELECT * FROM txn_categories WHERE id=?", [id]);
  if (!c[0]) return res.status(404).json({ message: "Category not found" });
  try {
    await pool.query(
      "UPDATE txn_categories SET name=?, is_active=? WHERE id=?",
      [d.name, d.is_active ? 1 : 0, id],
    );
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ message: "This category name already exists" });
    throw e;
  }
  // keep the ledger account name in step (not for the shared borrowed-loan account)
  if (["income", "expense"].includes(c[0].kind))
    await pool.query("UPDATE accounts SET name=? WHERE id=?", [
      d.name.slice(0, 100),
      c[0].account_id,
    ]);
  await audit(req.user.id, "txn_category.update", "txn_category", id);
  res.json({ message: "Saved" });
});
router.delete('/categories/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [c] = await pool.query('SELECT * FROM txn_categories WHERE id=?', [id]);
  if (!c[0]) return res.status(404).json({ message: 'Head not found' });
  if (!['income', 'expense'].includes(c[0].kind))
    return res.status(400).json({ message: 'System heads cannot be deleted' });
  const [u] = await pool.query('SELECT COUNT(*) AS n FROM other_transactions WHERE category_id=?', [id]);
  if (u[0].n > 0)
    return res.status(400).json({ message: 'This head already has entries. Make it inactive instead.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM txn_categories WHERE id=?', [id]);
    const [j] = await conn.query('SELECT COUNT(*) AS n FROM journal_lines WHERE account_id=?', [c[0].account_id]);
    if (j[0].n === 0) await conn.query('DELETE FROM accounts WHERE id=?', [c[0].account_id]);
    await conn.commit();
    await audit(req.user.id, 'txn_category.delete', 'txn_category', id, { name: c[0].name });
    res.json({ message: 'Deleted' });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});
/* ------------------------------ transactions ------------------------------ */

const createSchema = z.object({
  category_id: z.number().int().positive("Select a category"),
  txn_date: dateStr,
  amount: z.number().positive("Enter the amount").max(999999999),
  payment_method: z.enum(["cash", "bank"]),
  bank_account_id: z.number().int().positive().nullish(),
  party: z.string().trim().max(120).nullish(),
  reference: z.string().trim().max(60).nullish(),
  note: z.string().trim().max(255).nullish(),
});

router.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  d.amount = round2(d.amount);
  if (d.txn_date > (await today()))
    return res.status(400).json({ message: "Date cannot be in the future" });
  if (d.payment_method === "bank" && !d.bank_account_id)
    return res.status(400).json({ message: "Select the bank account" });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [c] = await conn.query(
      `SELECT c.*, a.code AS gl FROM txn_categories c JOIN accounts a ON a.id=c.account_id WHERE c.id=?`,
      [d.category_id],
    );
    const cat = c[0];
    if (!cat || !cat.is_active) throw fail(400, "Select an active category");
    const direction = IN_KINDS.includes(cat.kind) ? "in" : "out";

    let payCode = CASH,
      bankId = null;
    if (d.payment_method === "bank") {
      const [b] = await conn.query(
        `SELECT b.*, a.code AS gl FROM bank_accounts b JOIN accounts a ON a.id=b.account_id
         WHERE b.id=? FOR UPDATE OF b`,
        [d.bank_account_id],
      );
      if (!b[0] || !b[0].is_active)
        throw fail(400, "Select an active bank account");
      if (d.txn_date < b[0].opening_date)
        throw fail(400, "The date is before the bank account opening date");
      payCode = b[0].gl;
      bankId = b[0].id;
    }

    const no = await nextNo(
      conn,
      direction === "in" ? "otxn_in" : "otxn_out",
      direction === "in" ? "IN" : "EX",
    );
    const [r] = await conn.query(
      `INSERT INTO other_transactions (txn_no, txn_date, category_id, direction, amount, payment_method,
                                       bank_account_id, party, reference, note, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        no,
        d.txn_date,
        cat.id,
        direction,
        d.amount,
        d.payment_method,
        bankId,
        d.party || null,
        d.reference || null,
        d.note || null,
        req.user.id,
      ],
    );

    const lines =
      direction === "in"
        ? [
            { code: payCode, debit: d.amount },
            { code: cat.gl, credit: d.amount },
          ]
        : [
            { code: cat.gl, debit: d.amount },
            { code: payCode, credit: d.amount },
          ];
    const journalId = await postJournal(conn, {
      date: d.txn_date,
      description: `${cat.name} ${no}${d.party ? ` (${d.party})` : ""}`,
      source: "other_txn",
      sourceId: r.insertId,
      userId: req.user.id,
      lines,
    });
    await conn.query("UPDATE other_transactions SET journal_id=? WHERE id=?", [
      journalId,
      r.insertId,
    ]);
    await assertNoOverdraw(
      conn,
      lines.map((l) => l.code),
    );

    await conn.commit();
    await audit(
      req.user.id,
      "other_txn.create",
      "other_transaction",
      r.insertId,
      { no, category: cat.name, amount: d.amount },
    );
    res.status(201).json({ id: r.insertId, txn_no: no });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

router.get("/", async (req, res) => {
  const { from, to, direction, category_id, status, search } = req.query;
  const where = [],
    params = [];
  if (from) {
    where.push("t.txn_date>=?");
    params.push(from);
  }
  if (to) {
    where.push("t.txn_date<=?");
    params.push(to);
  }
  if (["in", "out"].includes(direction)) {
    where.push("t.direction=?");
    params.push(direction);
  }
  if (category_id) {
    where.push("t.category_id=?");
    params.push(Number(category_id));
  }
  if (["posted", "cancelled"].includes(status)) {
    where.push("t.status=?");
    params.push(status);
  }
  if (search) {
    where.push("(t.txn_no LIKE ? OR t.party LIKE ? OR t.reference LIKE ?)");
    const s = `%${search}%`;
    params.push(s, s, s);
  }
  const [rows] = await pool.query(
    `SELECT t.*, c.name AS category_name, c.kind, b.bank_name, b.account_no, u.name AS entered_by
     FROM other_transactions t
     JOIN txn_categories c ON c.id=t.category_id
     LEFT JOIN bank_accounts b ON b.id=t.bank_account_id
     LEFT JOIN users u ON u.id=t.created_by
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY t.txn_date DESC, t.id DESC LIMIT 500`,
    params,
  );
  res.json(rows);
});

router.post("/:id/cancel", canEdit, async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({ reason: z.string().trim().min(3, "Enter the reason").max(255) })
    .safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [t] = await conn.query(
      "SELECT * FROM other_transactions WHERE id=? FOR UPDATE",
      [id],
    );
    const txn = t[0];
    if (!txn) throw fail(404, "Transaction not found");
    if (txn.status !== "posted")
      throw fail(400, "This transaction is already cancelled");
    if (txn.bank_account_id)
      await conn.query("SELECT id FROM bank_accounts WHERE id=? FOR UPDATE", [
        txn.bank_account_id,
      ]);

    const codes = await reverseJournal(conn, {
      journalId: txn.journal_id,
      description: `Cancel ${txn.txn_no}: ${parsed.data.reason}`,
      source: "other_txn_cancel",
      sourceId: id,
      userId: req.user.id,
    });
    await assertNoOverdraw(conn, codes);
    await conn.query(
      "UPDATE other_transactions SET status='cancelled', cancelled_by=?, cancelled_at=NOW(), cancel_reason=? WHERE id=?",
      [req.user.id, parsed.data.reason, id],
    );

    await conn.commit();
    await audit(req.user.id, "other_txn.cancel", "other_transaction", id, {
      reason: parsed.data.reason,
    });
    res.json({ message: "Cancelled" });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ message: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

export default router;
