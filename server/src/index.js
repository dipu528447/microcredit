import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { pool } from './config/db.js';
import authRoutes from './modules/auth/auth.routes.js';
import userRoutes from './modules/users/users.routes.js';
import productRoutes from './modules/products/products.routes.js';
import groupRoutes from './modules/groups/groups.routes.js';
import clientRoutes from './modules/clients/clients.routes.js';
import voucherRoutes from './modules/vouchers/vouchers.routes.js';
import holidayRoutes from './modules/holidays/holidays.routes.js';
import loanRoutes from './modules/loans/loans.routes.js';
import returnRoutes from './modules/returns/returns.routes.js';
import bankRoutes from './modules/banks/banks.routes.js';
import otherTxnRoutes from './modules/otherTxn/otherTxn.routes.js';
import reportRoutes from './modules/reports/reports.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';

const app = express();

// Render sits behind a proxy. Without this, the login rate limiter
// sees every user as one person and can block everybody.
app.set('trust proxy', 1);

app.use(helmet());
const origins = (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim());
app.use(cors({ origin: origins }));
app.use(express.json());
app.use(morgan('dev'));

app.get('/api/health', async (req, res) => {
  const [rows] = await pool.query('SELECT 1 AS ok');
  res.json({ status: 'running', db: rows[0].ok === 1 });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/products', productRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/vouchers', voucherRoutes);
app.use('/api/holidays', holidayRoutes);
app.use('/api/loans', loanRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/banks', bankRoutes);
app.use('/api/other-txn', otherTxnRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/dashboard', dashboardRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || (err.name === 'MulterError' ? 400 : 500);
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 8 MB)' : err.message || 'Server error';
  res.status(status).json({ message });
});

const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`API running on http://localhost:${port}`));