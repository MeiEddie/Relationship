import { loadData } from './lib.mjs';

/*
 * 分类体系稀疏格报告（只读，不改任何文件）。
 * 用人物属性维度统计每个取值的人数，标出人数单薄的格子，
 * 作为补人时的入口：npm run gaps
 *
 * 用法：
 *   node build/gaps.mjs            默认 2 人及以下算「单薄」
 *   node build/gaps.mjs --thin=5   自定义单薄阈值
 */
const argv = process.argv.slice(2);
const thinArg = argv.find((a) => a.startsWith('--thin='));
const THIN = thinArg ? Math.max(0, parseInt(thinArg.split('=')[1], 10) || 0) : 2;

const { people, edges } = loadData();
const N = people.length;

const ATTRS = [
  { key: 'domain', label: '领域' },
  { key: 'country', label: '国家/地区' },
  { key: 'century', label: '出生世纪' },
  { key: 'occupation', label: '职业' },
  { key: 'gender', label: '性别' },
  { key: 'company', label: '公司·机构' }
];

const deg = new Map(people.map((p) => [p.id, 0]));
for (const e of edges) {
  deg.set(e.a, (deg.get(e.a) || 0) + 1);
  deg.set(e.b, (deg.get(e.b) || 0) + 1);
}

// 世纪按时间排序：公元前在前，数字按大小排
function centuryValue(label) {
  const m = /^(公元前)?(\d+)世纪$/.exec(label || '');
  if (!m) return 9999;
  const n = parseInt(m[2], 10);
  return m[1] ? -n : n;
}

function tally(list, key) {
  const map = new Map();
  for (const p of list) {
    const v = p[key] || '(缺失)';
    map.set(v, (map.get(v) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'zh-CN'));
}

const rule = (title) => console.log(`\n── ${title} ${'─'.repeat(Math.max(4, 44 - title.length * 2))}`);

console.log('\n分类体系稀疏格报告');
console.log('─'.repeat(52));
console.log(`规模  ${N} 人 · ${edges.length} 条关系`);
for (const { key, label } of ATTRS) {
  const values = new Set(people.map((p) => p[key]).filter(Boolean)).size;
  const missing = people.filter((p) => !p[key]).length;
  console.log(`${label.padEnd(5, '　')} ${String(values).padStart(3)} 个取值 · ${missing} 人未填`);
}
console.log(`说明  取值人数 ≤ ${THIN} 记作单薄；「缺失」单列，不计入取值数`);

// 1. 各维度分布
rule('各维度分布（人数降序，* 为单薄）');
for (const { key, label } of ATTRS) {
  if (key === 'company') continue;
  let list = tally(people, key);
  if (key === 'century') list = list.sort((a, b) => centuryValue(a[0]) - centuryValue(b[0]));
  const text = list
    .map(([k, v]) => `${k} ${v}${v <= THIN && k !== '(缺失)' ? '*' : ''}`)
    .join(' · ');
  console.log(`\n[${label}] ${text}`);
}
const companyFilled = people.filter((p) => p.company).length;
console.log(`\n[公司·机构] ${companyFilled} 人有标注（以商业/科技/制造企业为主，含中山大学等高校与岭南大学），${N - companyFilled} 人未填，本报告不对该字段做稀疏判定`);

// 2. 单薄格清单
rule('单薄格（可直接作为补人入口）');
const thinOf = (key, max = Infinity) =>
  tally(people, key).filter(([k, v]) => k !== '(缺失)' && v <= max);

const domains = tally(people, 'domain');
const thinDomains = domains.filter(([, v]) => v <= 10);
console.log(
  `领域 < 10 人：${thinDomains.length ? thinDomains.map(([k, v]) => `${k} ${v}`).join('、') : '无'}`
);
const thinCountries = thinOf('country', THIN);
console.log(
  `国家/地区 ≤ ${THIN} 人（${thinCountries.length} 个）：${thinCountries.map(([k, v]) => `${k} ${v}`).join('、') || '无'}`
);
const thinCenturies = thinOf('century', THIN).sort((a, b) => centuryValue(a[0]) - centuryValue(b[0]));
console.log(
  `出生世纪 ≤ ${THIN} 人（${thinCenturies.length} 个）：${thinCenturies.map(([k, v]) => `${k} ${v}`).join('、') || '无'}`
);
const thinOccs = thinOf('occupation', THIN);
console.log(
  `职业 ≤ ${THIN} 人（${thinOccs.length} 个）：${thinOccs.map(([k, v]) => `${k} ${v}`).join('、') || '无'}`
);
const missingOcc = tally(people, 'occupation').find(([k]) => k === '(缺失)');
if (missingOcc) console.log(`职业缺失：${missingOcc[1]} 人`);
const genders = tally(people, 'gender');
console.log(`性别：${genders.map(([k, v]) => `${k} ${v}（${((v / N) * 100).toFixed(1)}%）`).join(' · ')}`);

// 3. 交叉格：领域 × 世纪
rule('交叉格：领域 × 出生世纪（只看 20 世纪前的缺口）');
const centuries = tally(people, 'century')
  .map(([k]) => k)
  .filter((k) => k !== '(缺失)')
  .sort((a, b) => centuryValue(a) - centuryValue(b));
const pre20 = centuries.filter((c) => centuryValue(c) < 20);
for (const [d] of domains.sort((a, b) => a[1] - b[1])) {
  const list = people.filter((p) => p.domain === d);
  const old = list.filter((p) => centuryValue(p.century) < 20).length;
  const empty = pre20.filter((c) => !list.some((p) => p.century === c));
  console.log(
    `  ${d}：${list.length} 人，20 世纪前 ${old} 人；空缺 ${empty.length}/${pre20.length} 个：${empty.join('、')}`
  );
}

// 4. 交叉格：领域 × 国家
rule('交叉格：领域 × 国家/地区（该领域为 0 人的主要国家，全球 ≥ 3 人）');
const majorCountries = tally(people, 'country').filter(([k, v]) => k !== '(缺失)' && v >= 3);
for (const [d] of domains.sort((a, b) => a[1] - b[1])) {
  const list = people.filter((p) => p.domain === d);
  const zero = majorCountries.filter(([c]) => !list.some((p) => p.country === c));
  if (!zero.length) {
    console.log(`  ${d}：主要国家均有覆盖`);
    continue;
  }
  console.log(`  ${d}：缺 ${zero.map(([c]) => c).join('、')}`);
}

// 5. 连接质量：单薄领域里的人均度数
rule('连接质量：各领域人均度数与叶子节点（度 ≤ 1）');
for (const [d, n] of domains.sort((a, b) => a[1] - b[1])) {
  const list = people.filter((p) => p.domain === d);
  const sum = list.reduce((s, p) => s + (deg.get(p.id) || 0), 0);
  const leaves = list.filter((p) => (deg.get(p.id) || 0) <= 1).length;
  console.log(`  ${d.padEnd(4, '　')} ${String(n).padStart(3)} 人 · 人均度数 ${(sum / n).toFixed(2)} · 叶子 ${leaves} 人`);
}
const leafTotal = people.filter((p) => (deg.get(p.id) || 0) <= 1).length;
console.log(`  合计叶子 ${leafTotal} 人（${((leafTotal / N) * 100).toFixed(1)}%）`);

// 6. 一句话结论
rule('读法');
console.log('  领域人数过少 → 该领域在人物库里几乎没有可选样本；');
console.log('  国家/世纪单薄或交叉为空 → 补齐后对应筛选组合才有人可查；');
console.log('  叶子多、人均度数低 → 人加进来了但没接上，路径会变长，优先补有依据的关系边。');
