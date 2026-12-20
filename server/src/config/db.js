import mysql from 'mysql2/promise';
import 'dotenv/config';

export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: process.env.DB_SSL === 'true' ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  dateStrings: ['DATE'],
});

// The cloud runs on UTC. Bangladesh is +06:00, so without this the dashboard,
// overdue loans and "no future date" checks would be wrong until 6 am.
pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+06:00'"));