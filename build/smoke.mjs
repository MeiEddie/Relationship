import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, loadData, validateData } from './lib.mjs';

let pass = 0;
const fails = [];

function ok(name, cond, detail) {
  if (cond) {
    pass++;
  } else {
    fails.push(name + (detail ? ' —— ' + detail : ''));
  }
}

/* ---- 1. 数据校验必须无错误 ---- */
const data = loadData();
const report = validateData(data);
ok('数据校验无错误', report.errors.length === 0, report.errors.slice(0, 3).join(' / '));

/* ---- 2. graph.js 必须存在且能被解析 ---- */
const graphPath = path.join(ROOT, 'web', 'graph.js');
ok('web/graph.js 存在', fs.existsSync(graphPath));

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(graphPath, 'utf8'), sandbox);
const G = sandbox.window.GRAPH;

ok('graph 可加载', !!(G && Array.isArray(G.nodes) && Array.isArray(G.edges)));
ok('节点数一致', G.nodes.length === data.people.length, `${G.nodes.length} vs ${data.people.length}`);
ok('边数一致', G.edges.length === data.edges.length, `${G.edges.length} vs ${data.edges.length}`);
ok('构建产物不含内部字段', !G.nodes.some((n) => Object.keys(n).some((k) => k.startsWith('_'))));
ok('文件体积在预算内', fs.statSync(graphPath).size < 3 * 1024 * 1024);

/* ---- 3. 结构完整性 ---- */
const ids = new Set(G.nodes.map((n) => n.id));
ok('所有边端点存在', G.edges.every((e) => ids.has(e.a) && ids.has(e.b)));
ok('所有关系类型已定义', G.edges.every((e) => G.types[e.type]));
ok('所有人物都有名字', G.nodes.every((n) => typeof n.name === 'string' && n.name.length > 0));
ok('没有自环', G.edges.every((e) => e.a !== e.b));

const dupKey = new Set();
let dup = false;
for (const e of G.edges) {
  const k = [e.a, e.b].sort().join('|') + '#' + e.type;
  if (dupKey.has(k)) dup = true;
  dupKey.add(k);
}
ok('没有重复登记的关系', !dup);

ok('所有边都有互相认识的依据 basis', G.edges.every((e) => typeof e.basis === 'string' && e.basis.length > 0));

/* ---- 3.5 方向约定：八种关系均为双向（师从逆向显示师徒，投资逆向显示获投） ---- */
ok('所有关系类型均为双向', Object.values(G.types).every((t) => t && t.symmetric === true));
ok('师从/投资逆向有显示标签', G.types['师从'].reverseLabel === '师徒' && G.types['投资'].reverseLabel === '获投');

/* ---- 4. 路径查询基线（与前端一致：八种关系全部双向） ---- */
const adj = new Map(G.nodes.map((n) => [n.id, []]));
for (const e of G.edges) {
  adj.get(e.a).push(e.b);
  const t = G.types[e.type];
  if (!t || t.symmetric !== false) adj.get(e.b).push(e.a);
}

function depthOf(a, b) {
  if (!adj.has(a) || !adj.has(b)) return -1;
  const d = new Map([[a, 0]]);
  const q = [a];
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    if (u === b) return d.get(u);
    for (const v of adj.get(u)) {
      if (!d.has(v)) {
        d.set(v, d.get(u) + 1);
        q.push(v);
      }
    }
  }
  return d.has(b) ? d.get(b) : -1;
}

// 路径基线与 check 共用 build/baselines.json，加人后只需改这一处
const baselines = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'baselines.json'), 'utf8'));
for (const { a, b, min, max } of baselines) {
  const d = depthOf(a, b);
  ok(`路径 ${a} → ${b}`, d >= min && d <= max, `实际 ${d} 步，期望 ${min}–${max} 步`);
}

/* ---- 5. 严格标准下的可达性（顺向，不限步数） ---- */
const stats = report.stats;
ok('主分量顺向可达 ≥ 80%（不限步数）', parseFloat(stats.reach) >= 80, `实际 ${stats.reach}`);
ok('未证实关系不参与路径', G.edges.every((e) => e.verified !== false));

/* ---- 输出 ---- */
console.log('');
console.log('冒烟测试');
console.log('─'.repeat(46));
console.log(`通过 ${pass} 项，失败 ${fails.length} 项`);
console.log(`图规模：${G.nodes.length} 人 / ${G.edges.length} 条关系`);
console.log(`主分量 ${stats.largest} 人，顺向可达 ${stats.reach} · 暂无关系 ${stats.isolates} 人 · ${stats.components} 个分量`);
if (fails.length) {
  console.log('');
  for (const f of fails) console.log('  失败  ' + f);
  process.exit(1);
}
console.log('\n全部通过。');
