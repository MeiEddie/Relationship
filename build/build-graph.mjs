import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadData, validateData, buildGraph, graphText } from './lib.mjs';

// 版本号唯一来源：package.json，避免 build-graph 与 check 各写一份导致漂移
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = 'v' + pkg.version;
const OUT = path.join(ROOT, 'web', 'graph.js');

const data = loadData();
const { errors, warnings, stats } = validateData(data);

if (errors.length) {
  console.error('校验未通过，已中止构建：');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
for (const w of warnings) console.warn('提示  ' + w);

const builtAt = new Date().toISOString().slice(0, 16).replace('T', ' ');
const graph = buildGraph(data, VERSION, stats, builtAt);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, graphText(graph), 'utf8');

const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
console.log('');
console.log(`已生成 web/graph.js`);
console.log(`  人物 ${stats.people} · 关系 ${stats.edges} · 待核 ${stats.unverified}`);
console.log(`  文件大小 ${kb} KB`);
console.log(`  版本 ${VERSION} · ${graph.builtAt}`);
console.log(`\n直接双击 web/index.html 即可打开。`);
