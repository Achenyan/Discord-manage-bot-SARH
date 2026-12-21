/** FS农场网页前端语法检查：入口与全部原子模块逐个交给当前 Node 解析；附带纯排序函数回归。 */
import { readdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const files = [
  'static/FSfarm/app.js',
  ...readdirSync('static/FSfarm/js')
    .filter((name) => name.endsWith('.js'))
    .sort()
    .map((name) => join('static/FSfarm/js', name)),
];
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) failed++;
}
if (failed) {
  console.error(`FS农场前端语法检查失败：${failed}/${files.length}`);
  process.exit(1);
}
const orderSource = readFileSync('static/FSfarm/js/visit-target-order.js', 'utf8');
const { sortVisitTargets } = await import(`data:text/javascript;base64,${Buffer.from(orderSource).toString('base64')}`);
const orderInput = ['张三', '李四', '阿晨', '王五', '赵六', 'Bob', 'alice', '钱八', '123'].map((name, i) => ({ id: `p${i}`, name }));
const orderActual = sortVisitTargets(orderInput).map((p) => p.name).join('>');
const orderExpected = '赵六>张三>王五>钱八>李四>Bob>alice>阿晨>123';
if (orderActual !== orderExpected) {
  console.error(`拜访名单拼音首字母 Z→A 排序失败：期望 ${orderExpected}，实际 ${orderActual}`);
  process.exit(1);
}
console.log(`FS农场前端语法检查通过：${files.length} 个模块；拜访名单拼音 Z→A 排序通过`);
