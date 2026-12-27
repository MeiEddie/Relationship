import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, loadData, validateData, buildGraph, graphText } from './lib.mjs';

/*
 * 统一的本地检查入口。
 * 一次 loadData + 一次 validateData，复用同一份图完成所有检查：
 *   结构校验 → 连通性 → 距离指标 → graph.js 一致性 → 路径基线 → 覆盖率抽样
 * 连通性永远是完整遍历；只有距离指标和覆盖率在大图时才用固定种子抽样。
 */
const argv = process.argv.slice(2);
const strict = argv.includes('--strict');
const noWrite = argv.includes('--no-write');
const forceSample = argv.includes('--sample');
const sizeArg = argv.find((a) => a.startsWith('--sample-size='));
const sampleSize = sizeArg ? parseInt(sizeArg.split('=')[1], 10) || 200 : 200;

const started = Date.now();
let failed = false;
const ok = (name, cond, detail) => {
  console.log(`  ${cond ? '通过' : '失败'}  ${name}${detail ? ' —— ' + detail : ''}`);
  if (!cond) failed = true;
};

const rule = () => console.log('─'.repeat(50));

/* ---- 1. 加载 + 校验（只做一次） ---- */
let data;
try {
  data = loadData();
} catch (err) {
  console.error('\n读取数据失败：' + err.message);
  process.exit(1);
}

const report = validateData(data, {
  distanceMode: forceSample ? 'sample' : undefined,
  sampleSize
});
const { errors, warnings, stats } = report;

console.log('');
console.log('本地检查报告');
rule();
console.log(
  `数据    ${stats.people} 人 · ${stats.edges} 条关系 · 平均度数 ${stats.avgDegree}`
);
console.log(
  `结构    ${stats.components} 个分量 · 主分量 ${stats.largest} 人（${stats.coverage}） · 暂无关系 ${stats.isolates} 人`
);
console.log(
  `距离    主分量顺向平均 ${stats.avgDist} 步（可达对）· 直径 ${stats.diameter} · 顺向可达 ${stats.reach} · 6 步内 ${stats.within6} / 8 步内 ${stats.within8}（分布参考）`
);
console.log(
  `指标    ${stats.metricMode === 'full' ? `全源 ${stats.metricSources} 个起点` : `抽样 ${stats.metricSources} 个起点（固定种子）`} · ${stats.metricPairs} 对样本`
);
console.log(`关系    ${Object.entries(stats.types).map(([k, v]) => `${k}${v}`).join('  ')} · 待核 ${stats.unverified}`);
rule();

for (const w of warnings) console.log('提示  ' + w);
for (const e of errors) console.log('错误  ' + e);

if (errors.length) {
  console.log(`\n校验未通过：${errors.length} 个错误。已中止后续检查。`);
  process.exit(1);
}

/* ---- 2. 构建产物一致性 ---- */
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = 'v' + pkg.version;
const builtAt = new Date().toISOString().slice(0, 16).replace('T', ' ');
const graph = buildGraph(data, version, stats, builtAt);
const body = graphText(graph);
const graphPath = path.join(ROOT, 'web', 'graph.js');

if (!noWrite) {
  fs.mkdirSync(path.dirname(graphPath), { recursive: true });
  fs.writeFileSync(graphPath, body, 'utf8');
}

let G = null;
try {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(graphPath, 'utf8'), sandbox);
  G = sandbox.window.GRAPH;
} catch (err) {
  ok('graph.js 可加载', false, err.message);
}

if (G) {
  ok('graph.js 可加载', true);
  ok('节点数一致', G.nodes.length === data.people.length, `${G.nodes.length} vs ${data.people.length}`);
  ok('边数一致', G.edges.length === data.edges.length, `${G.edges.length} vs ${data.edges.length}`);
  ok('版本号一致', G.version === version, `${G.version} vs ${version}`);
  ok(
    '产物与数据一致',
    JSON.stringify(G.nodes) === JSON.stringify(graph.nodes) &&
      JSON.stringify(G.edges) === JSON.stringify(graph.edges) &&
      JSON.stringify(G.types) === JSON.stringify(graph.types),
    noWrite ? '如不一致，先运行 npm run build' : ''
  );
  ok('产物不含内部字段', !G.nodes.some((n) => Object.keys(n).some((k) => k.startsWith('_'))));
  ok('产物体积在预算内', fs.statSync(graphPath).size < 3 * 1024 * 1024);

  const ids = new Set(G.nodes.map((n) => n.id));
  ok('所有边端点存在', G.edges.every((e) => ids.has(e.a) && ids.has(e.b)));
  ok('所有关系类型已定义', G.edges.every((e) => G.types[e.type]));
  ok('所有人物都有名字', G.nodes.every((n) => typeof n.name === 'string' && n.name.length > 0));
  ok(
    '全部关系双向可达',
    Object.values(G.types).every((t) => t.symmetric !== false),
    `${Object.keys(G.types).length} 种关系均为对称关系，端点方向仅用于师从/投资显示反向标签`
  );
  ok('使用规范化主数据', data.canonical === true, 'data/people.json + data/edges.json');
}

/* ---- 3. 路径基线（与前端一致：八种关系全部双向，不限步数） ---- */
const adj = new Map(data.people.map((p) => [p.id, []]));
for (const e of data.edges) {
  adj.get(e.a).push(e.b);
  const t = data.types[e.type];
  if (!t || t.symmetric !== false) adj.get(e.b).push(e.a);
}
// 不设步数上限：只要顺向走得到就应返回步数，走不到才返回 -1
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

// 路径基线统一存放在 build/baselines.json，check 与 smoke 共用一份，避免两处维护漂移
const baselines = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'baselines.json'), 'utf8'));
let pathFailures = 0;
for (const { a, b, min, max } of baselines) {
  const d = depthOf(a, b);
  if (d < min || d > max) {
    pathFailures++;
    ok(`路径 ${a} → ${b}`, false, `实际 ${d} 步，期望 ${min}–${max} 步`);
  }
}
if (!pathFailures) ok(`路径基线 ${baselines.length} 项`, true, '全部在预期范围内');

/* ---- 4. 严格标准下的可达性：只看主分量内部、按顺向走法，不把跨圈无解算成缺陷 ---- */
const reach = parseFloat(stats.reach);
ok(
  '主分量顺向可达 ≥ 80%（不限步数）',
  reach >= 80,
  `实际 ${stats.reach}（主分量 ${stats.largest}/${stats.people} 人；6 步内 ${stats.within6}、8 步内 ${stats.within8} 仅作分布参考）`
);
ok('未证实关系不参与路径', G && G.edges.every((e) => e.verified !== false), `当前 ${stats.unverified} 条待核关系`);

/* ---- 5. 结论 ---- */
rule();
if (strict && warnings.length) {
  console.log(`严格模式：${warnings.length} 个提示视为失败。`);
  failed = true;
}
console.log(
  `检查完成：${failed ? '有问题' : '全部通过'} · 用时 ${Date.now() - started} ms · 版本 ${version}`
);
if (!noWrite) console.log('graph.js 已同步更新，直接双击 web/index.html 即可打开。');
process.exit(failed ? 1 : 0);
