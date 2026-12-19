import { pool } from '../config/db.js';

export const audit = (userId, action, entity, entityId, details = null) =>
  pool.query(
    'INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES (?,?,?,?,?)',
    [userId, action, entity, entityId, details ? JSON.stringify(details) : null]);