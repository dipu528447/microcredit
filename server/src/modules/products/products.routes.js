import { Router } from "express";
import { z } from "zod";
import { pool } from "../../config/db.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { audit } from "../../services/audit.js";

const router = Router();
router.use(requireAuth); // everyone logged in can read
const canEdit = requireRole("admin", "manager");

const TYPES = ["general", "dps", "fdr"];
const COLLECTIONS = ["daily", "weekly", "monthly", "one_time"];

const productSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,10}$/, "Code: 2 to 10 letters or numbers"),
  name: z.string().trim().min(2, "Enter the product name").max(100),
  product_type: z.enum(TYPES),
  collection_type: z.enum(COLLECTIONS),
  min_savings: z.number().min(0).nullish(),
  interest_rate: z.number().min(0).max(100).nullish(),
  allow_loan: z.boolean(),
  requires_group: z.boolean(),
  min_interest_years: z.number().int().min(1).max(30).nullish(),
  admission_fee: z.number().min(0).max(1000000).nullish(),
  passbook_fee: z.number().min(0).max(1000000).nullish(),
  share_amount: z.number().min(0).max(1000000).nullish(),
  loan_application_fee: z.number().min(0).max(1000000).nullish(),
  risk_fund_percent: z.number().min(0).max(100).nullish(),
  dropout_fee: z.number().min(0).max(1000000).nullish(),
  is_active: z.boolean().optional(),
});
const updateSchema = productSchema.omit({ code: true, product_type: true });

const bad = (res, parsed) =>
  res
    .status(400)
    .json({ message: parsed.error.issues[0]?.message || "Invalid data" });

const toBool = (r) => ({
  ...r,
  allow_loan: !!r.allow_loan,
  requires_group: !!r.requires_group,
  is_active: !!r.is_active,
});

// Each product type has its own rules. The server enforces them, not the browser.
function applyTypeRules(d) {
  const base = {
    ...d,
    min_savings: d.min_savings ?? 0,
    is_active: d.is_active ?? true,
  };

  if (d.product_type === "general") {
    if (!["daily", "weekly"].includes(d.collection_type))
      return { error: "A general product is collected daily or weekly" };
    if (d.allow_loan && !(d.interest_rate > 0))
      return { error: "Enter the loan interest rate" };
    return {
      data: {
        ...base,
        requires_group: true,
        min_interest_years: null,
        interest_rate: d.allow_loan ? d.interest_rate : 0,
      },
    };
  }
  if (d.product_type === "dps") {
    if (!["daily", "weekly", "monthly"].includes(d.collection_type))
      return { error: "DPS is collected daily, weekly or monthly" };
    if (!d.min_interest_years)
      return { error: "Enter the minimum years before interest is paid" };
    return {
      data: { ...base, allow_loan: false, interest_rate: 0, min_savings: 0 },
    };
  }
  // fdr
  return {
    data: {
      ...base,
      collection_type: "one_time",
      allow_loan: false,
      interest_rate: 0,
      min_savings: 0,
      min_interest_years: null,
    },
  };
}
// Loan fees only apply to general products that allow loans
const feeValues = (d) => {
  const loan = d.product_type === "general" && d.allow_loan;
  return [
    Number(d.admission_fee ?? 0),
    Number(d.passbook_fee ?? 0),
    Number(d.share_amount ?? 0),
    loan ? Number(d.loan_application_fee ?? 0) : 0,
    loan ? Number(d.risk_fund_percent ?? 0) : 0,
    Number(d.dropout_fee ?? 0),
  ];
};
/* ------------------------- PRODUCTS ------------------------- */

router.get("/", async (req, res) => {
  const { search = "", type, status, loan, grouped } = req.query;
  const where = [],
    params = [];
  if (search) {
    where.push("(p.name LIKE ? OR p.code LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  if (TYPES.includes(type)) {
    where.push("p.product_type=?");
    params.push(type);
  }
  if (status === "active") where.push("p.is_active=1");
  if (status === "inactive") where.push("p.is_active=0");
  if (loan === "1") where.push("p.allow_loan=1"); // used by Loan Disbursement
  if (grouped === "1") where.push("p.requires_group=1"); // used by Group Management

  const [rows] = await pool.query(
    `SELECT p.*,
            (SELECT COUNT(*) FROM client_accounts a WHERE a.product_id=p.id) AS account_count
     FROM products p
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY p.is_active DESC, p.name`,
    params,
  );
  res.json(rows.map(toBool));
});

router.post("/", canEdit, async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const ruled = applyTypeRules(parsed.data);
  if (ruled.error) return res.status(400).json({ message: ruled.error });
  const d = ruled.data;

  try {
    const [r] = await pool.query(
      `INSERT INTO products (code, name, product_type, collection_type, min_savings, allow_loan,
                             interest_rate, requires_group, min_interest_years, is_active, created_by,
                             admission_fee, passbook_fee, share_amount, loan_application_fee,
                             risk_fund_percent, dropout_fee)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        d.code,
        d.name,
        d.product_type,
        d.collection_type,
        d.min_savings,
        d.allow_loan ? 1 : 0,
        d.interest_rate ?? 0,
        d.requires_group ? 1 : 0,
        d.min_interest_years ?? null,
        d.is_active ? 1 : 0,
        req.user.id,
        ...feeValues(d),
      ],
    );
    await audit(req.user.id, "product.create", "product", r.insertId, {
      code: d.code,
      type: d.product_type,
    });
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY")
      return res.status(409).json({ message: "Product code already exists" });
    throw e;
  }
});

// Code and type cannot change after creation
router.put("/:id", canEdit, async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);

  const [rows] = await pool.query(
    `SELECT p.*, (SELECT COUNT(*) FROM client_accounts a WHERE a.product_id=p.id) AS account_count
     FROM products p WHERE p.id=?`,
    [id],
  );
  const existing = rows[0];
  if (!existing) return res.status(404).json({ message: "Product not found" });

  const ruled = applyTypeRules({
    ...parsed.data,
    code: existing.code,
    product_type: existing.product_type,
  });
  if (ruled.error) return res.status(400).json({ message: ruled.error });
  const d = ruled.data;

  if (
    existing.account_count > 0 &&
    d.collection_type !== existing.collection_type
  )
    return res.status(400).json({
      message: "Collection type cannot change after accounts are opened",
    });

  await pool.query(
    `UPDATE products SET name=?, collection_type=?, min_savings=?, allow_loan=?, interest_rate=?,
            requires_group=?, min_interest_years=?, is_active=?,
            admission_fee=?, passbook_fee=?, share_amount=?, loan_application_fee=?,
            risk_fund_percent=?, dropout_fee=? WHERE id=?`,
    [
      d.name,
      d.collection_type,
      d.min_savings,
      d.allow_loan ? 1 : 0,
      d.interest_rate ?? 0,
      d.requires_group ? 1 : 0,
      d.min_interest_years ?? null,
      d.is_active ? 1 : 0,
      ...feeValues(d),
      id,
    ],
  );
  await audit(req.user.id, "product.update", "product", id);
  res.json({ message: "Saved" });
});

/* --------------------- MATURITY TABLE (DPS / FDR) --------------------- */

const ruleSchema = z.object({
  term_months: z.number().int().min(1, "Enter the term").max(600),
  deposit_amount: z.number().positive("Enter the deposit amount"),
  maturity_amount: z.number().positive("Enter the maturity amount"),
  years: z
    .array(
      z.object({
        completed_years: z.number().int().min(1),
        interest_amount: z.number().positive("Enter the interest amount"),
      }),
    )
    .default([]),
});

const loadProduct = async (id) =>
  (await pool.query("SELECT * FROM products WHERE id=?", [id]))[0][0];

function checkRule(product, d) {
  if (product.product_type === "fdr") {
    return d.maturity_amount > d.deposit_amount
      ? null
      : "Maturity amount must be more than the deposit";
  }
  const seen = new Set();
  for (const y of d.years) {
    if (y.completed_years < product.min_interest_years)
      return `Interest is paid from ${product.min_interest_years} completed years`;
    if (y.completed_years * 12 >= d.term_months)
      return "Year rows must be shorter than the full term (the full term uses the maturity amount)";
    if (seen.has(y.completed_years))
      return `Year ${y.completed_years} is entered twice`;
    seen.add(y.completed_years);
  }
  return null;
}

async function insertYears(conn, ruleId, years) {
  if (!years.length) return;
  await conn.query(
    "INSERT INTO maturity_rule_years (rule_id, completed_years, interest_amount) VALUES ?",
    [years.map((y) => [ruleId, y.completed_years, y.interest_amount])],
  );
}

router.get("/:id/maturity-rules", async (req, res) => {
  const product = await loadProduct(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });
  if (product.product_type === "general")
    return res
      .status(400)
      .json({ message: "Only DPS and FDR products have a maturity table" });

  const [rules] = await pool.query(
    `SELECT r.*, (SELECT COUNT(*) FROM client_accounts a WHERE a.rule_id=r.id) AS used
     FROM maturity_rules r WHERE r.product_id=?
     ORDER BY r.is_active DESC, r.term_months, r.deposit_amount`,
    [product.id],
  );
  const [years] = await pool.query(
    `SELECT y.* FROM maturity_rule_years y
     JOIN maturity_rules r ON r.id=y.rule_id WHERE r.product_id=?
     ORDER BY y.completed_years`,
    [product.id],
  );

  res.json(
    rules.map((r) => ({
      ...r,
      is_active: !!r.is_active,
      years: years
        .filter((y) => y.rule_id === r.id)
        .map((y) => ({
          completed_years: y.completed_years,
          interest_amount: y.interest_amount,
        })),
    })),
  );
});

router.post("/:id/maturity-rules", canEdit, async (req, res) => {
  const product = await loadProduct(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });
  if (product.product_type === "general")
    return res
      .status(400)
      .json({ message: "Only DPS and FDR products have a maturity table" });

  const parsed = ruleSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  if (product.product_type === "fdr") d.years = [];
  const problem = checkRule(product, d);
  if (problem) return res.status(400).json({ message: problem });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      "INSERT INTO maturity_rules (product_id, term_months, deposit_amount, maturity_amount) VALUES (?,?,?,?)",
      [product.id, d.term_months, d.deposit_amount, d.maturity_amount],
    );
    await insertYears(conn, r.insertId, d.years);
    await conn.commit();
    await audit(
      req.user.id,
      "maturity_rule.create",
      "maturity_rule",
      r.insertId,
      d,
    );
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.code === "ER_DUP_ENTRY")
      return res.status(409).json({
        message: "A rule with this term and deposit amount already exists",
      });
    throw e;
  } finally {
    conn.release();
  }
});

router.put("/maturity-rules/:ruleId", canEdit, async (req, res) => {
  const ruleId = Number(req.params.ruleId);
  const [found] = await pool.query(
    `SELECT r.id, r.product_id,
            (SELECT COUNT(*) FROM client_accounts a WHERE a.rule_id=r.id) AS used
     FROM maturity_rules r WHERE r.id=?`,
    [ruleId],
  );
  const rule = found[0];
  if (!rule) return res.status(404).json({ message: "Rule not found" });
  if (rule.used > 0)
    return res.status(409).json({
      message:
        "Accounts already use this rule. Deactivate it and add a new rule instead.",
    });

  const product = await loadProduct(rule.product_id);
  const parsed = ruleSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed);
  const d = parsed.data;
  if (product.product_type === "fdr") d.years = [];
  const problem = checkRule(product, d);
  if (problem) return res.status(400).json({ message: problem });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      "UPDATE maturity_rules SET term_months=?, deposit_amount=?, maturity_amount=? WHERE id=?",
      [d.term_months, d.deposit_amount, d.maturity_amount, ruleId],
    );
    await conn.query("DELETE FROM maturity_rule_years WHERE rule_id=?", [
      ruleId,
    ]);
    await insertYears(conn, ruleId, d.years);
    await conn.commit();
    await audit(
      req.user.id,
      "maturity_rule.update",
      "maturity_rule",
      ruleId,
      d,
    );
    res.json({ message: "Saved" });
  } catch (e) {
    await conn.rollback();
    if (e.code === "ER_DUP_ENTRY")
      return res.status(409).json({
        message: "A rule with this term and deposit amount already exists",
      });
    throw e;
  } finally {
    conn.release();
  }
});

router.post("/maturity-rules/:ruleId/active", canEdit, async (req, res) => {
  const active = req.body?.is_active ? 1 : 0;
  const [r] = await pool.query(
    "UPDATE maturity_rules SET is_active=? WHERE id=?",
    [active, req.params.ruleId],
  );
  if (!r.affectedRows)
    return res.status(404).json({ message: "Rule not found" });
  await audit(
    req.user.id,
    active ? "maturity_rule.activate" : "maturity_rule.deactivate",
    "maturity_rule",
    Number(req.params.ruleId),
  );
  res.json({ message: "Saved" });
});

export default router;
