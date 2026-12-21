/** 校验全量 schema.sql 可重复执行，并覆盖所有迁移中创建的表与新增列。 */
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const schema = readFileSync('schema.sql', 'utf8');
const db = new DatabaseSync(':memory:');
db.exec(schema);
db.exec(schema); // 幂等性：重复执行不应报错
const schemaTables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name).filter((name) => !name.startsWith('sqlite_')));
const missingTables = [];
const missingColumns = [];
for (const name of readdirSync('.').filter((f) => /^migration-v\d+-.*\.sql$/.test(f))) {
  const sql = readFileSync(name, 'utf8');
  for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?/gi)) {
    const table = m[1];
    if (/_new$/i.test(table)) continue; // 迁移中用于重建表的临时表，随后 RENAME 为正式表
    if (!schemaTables.has(table)) missingTables.push(`${name}: table ${table}`);
  }
  for (const m of sql.matchAll(/ALTER\s+TABLE\s+["`]?(\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?["`]?(\w+)["`]?/gi)) {
    const [, table, column] = m;
    const cols = db.prepare(`PRAGMA table_info(${JSON.stringify(table)})`).all().map((r) => r.name);
    if (!cols.includes(column)) missingColumns.push(`${name}: ${table}.${column}`);
  }
}
db.close();
if (missingTables.length || missingColumns.length) {
  console.error('schema.sql 与迁移不同步：');
  for (const line of [...missingTables, ...missingColumns]) console.error(' - ' + line);
  process.exit(1);
}
console.log(`schema.sql 校验通过：${schemaTables.size} 张表，覆盖全部迁移表/列且可重复执行`);
