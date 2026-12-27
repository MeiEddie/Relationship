import { loadData } from './lib.mjs';

const { people, edges } = loadData();
const adj = new Map(people.map((p) => [p.id, new Set()]));
for (const e of edges) {
  if (adj.has(e.a) && adj.has(e.b)) {
    adj.get(e.a).add(e.b);
    adj.get(e.b).add(e.a);
  }
}
const name = new Map(people.map((p) => [p.id, p.name]));
const all = people.map((p) => p.id);

function bfs(src) {
  const d = new Map([[src, 0]]);
  const q = [src];
  for (let i = 0; i < q.length; i++) {
    for (const v of adj.get(q[i])) {
      if (!d.has(v)) {
        d.set(v, d.get(q[i]) + 1);
        q.push(v);
      }
    }
  }
  return d;
}

const pairs = [];
for (const s of all) {
  const d = bfs(s);
  for (const [t, dv] of d) if (s < t) pairs.push([dv, s, t]);
}
pairs.sort((a, b) => b[0] - a[0]);

const deg = [...adj.entries()].map(([id, s]) => [id, s.size]).sort((a, b) => a[1] - b[1]);

console.log(`最远 ${Math.min(12, pairs.length)} 对：`);
for (const [dist, s, t] of pairs.slice(0, 12)) console.log(`  ${dist} 步  ${name.get(s)} — ${name.get(t)}`);

const hist = {};
for (const [dv] of pairs) hist[dv] = (hist[dv] || 0) + 1;
const total = pairs.length;
console.log('\n距离分布：');
for (const k of Object.keys(hist).sort((a, b) => a - b)) {
  const bar = '#'.repeat(Math.max(1, Math.round((hist[k] / total) * 80)));
  console.log(`  ${String(k).padStart(2)} 步 ${String(hist[k]).padStart(5)} 对 ${bar}`);
}

console.log('\n度数最低的 15 人：');
for (const [id, d] of deg.slice(0, 15)) console.log(`  ${d}  ${name.get(id)}`);
