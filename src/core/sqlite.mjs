// TokenLens · SQLite 只读读取器（node:sqlite 内置，零 npm 依赖）
// 只做只读查询：不写库、不改表、不建索引。失败时由调用方标 incomplete。
import fs from 'node:fs';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  // Node < 22.5 无内置 sqlite； Enzyme 环境下 gracefully 降级
}

export const sqliteAvailable = () => !!DatabaseSync;

// 只读打开并执行单条查询，返回普通对象数组。
// table/where 由调用方（已验证的 adapter spec）提供，不接受用户输入。
export function queryRows(file, sql, params = []) {
  if (!DatabaseSync) throw Object.assign(new Error('node:sqlite unavailable'), { code: 'SQLITE_UNAVAILABLE' });
  if (!fs.existsSync(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const stmt = db.prepare(sql);
    return stmt.all(...params);
  } finally {
    db.close();
  }
}
