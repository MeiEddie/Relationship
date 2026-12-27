import { loadData, validateData } from './lib.mjs';

const strict = process.argv.includes('--strict');

let data;
try {
  data = loadData();
} catch (err) {
  console.error('读取数据失败：' + err.message);
  process.exit(1);
}

const { errors, warnings, stats } = validateData(data);

console.log('');
console.log('数据校验报告');
console.log('─'.repeat(46));
console.log(`人物 ${stats.people} · 关系 ${stats.edges} · 平均度数 ${stats.avgDegree}`);
console.log(`连通分量 ${stats.components} · 最大分量 ${stats.largest} 人 · 主分量占比 ${stats.coverage} · 暂无关系 ${stats.isolates} 人`);
console.log(`主分量顺向平均 ${stats.avgDist} 步 · 直径 ${stats.diameter} 步 · 6 步内 ${stats.within6} · 8 步内 ${stats.within8} · 顺向可达 ${stats.reach}`);
console.log(`关系类型分布 ${JSON.stringify(stats.types, null, 0).replace(/"/g, '')}`);
console.log(`待核关系 ${stats.unverified} 条`);
console.log('─'.repeat(46));

for (const w of warnings) console.log('提示  ' + w);
for (const e of errors) console.log('错误  ' + e);

if (errors.length) {
  console.log(`\n校验未通过：${errors.length} 个错误、${warnings.length} 个提示。`);
  process.exit(1);
}
if (strict && warnings.length) {
  console.log(`\n严格模式下不通过：${warnings.length} 个提示。`);
  process.exit(1);
}

console.log(`\n校验通过${warnings.length ? `（${warnings.length} 个提示）` : ''}。`);
