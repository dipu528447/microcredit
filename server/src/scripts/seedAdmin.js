import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';

const [username = 'admin', password = 'Admin@12345'] = process.argv.slice(2);
const hash = await bcrypt.hash(password, 10);

await pool.query(
  `INSERT INTO users (name, username, password_hash, role)
   VALUES ('System Admin', ?, ?, 'admin')
   ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash), role='admin', failed_attempts=0, locked_until=NULL`,
  [username, hash]);

console.log(`Admin ready. Username: ${username}`);
process.exit(0);