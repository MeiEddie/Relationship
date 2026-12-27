import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');

// 人物对象允许的字段：基础信息 + 五个可筛选属性
export const ATTR_KEYS = ['country', 'gender', 'century', 'occupation', 'company'];
const PERSON_KEYS = ['id', 'name', 'aliases', 'desc', 'domain', ...ATTR_KEYS];
const PERSON_FIELDS = new Set(PERSON_KEYS);
const EDGE_KEYS = ['a', 'b', 'type', 'basis', 'note', 'source'];

// 距离统计：小图走全源 BFS（精确），大图才抽样；种子固定保证可复现
const METRIC_FULL_LIMIT = 1200;
const SAMPLE_SEED = 0x9e3779b9;
const DEFAULT_SAMPLE_SIZE = 200;

function readJsonDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const full = path.join(dir, f);
      try {
        const items = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (!Array.isArray(items)) throw new Error('文件内容必须是数组');
        return { file: f, items };
      } catch (err) {
        throw new Error(`${path.basename(dir)}/${f} 解析失败：${err.message}`);
      }
    });
}

// 规范化主数据：唯一权威来源；旧分片目录仅在主数据不存在时作为回退
function readCanonical(file, subdir, label) {
  const main = path.join(DATA_DIR, file);
  if (fs.existsSync(main)) {
    let items;
    try {
      items = JSON.parse(fs.readFileSync(main, 'utf8'));
      if (!Array.isArray(items)) throw new Error('文件内容必须是数组');
    } catch (err) {
      throw new Error(`data/${file} 解析失败：${err.message}`);
    }
    return { items: items.map((o) => ({ ...o, _file: file })), canonical: true };
  }
  const items = [];
  for (const f of readJsonDir(path.join(DATA_DIR, subdir))) {
    for (const o of f.items) items.push({ ...o, _file: `${subdir}/${f.file}` });
  }
  return { items, canonical: false };
}

export function loadData() {
  const types = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'types.json'), 'utf8'));
  const bases = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'bases.json'), 'utf8'));
  const pSrc = readCanonical('people.json', 'people', '人物');
  const people = pSrc.items;
  // 属性直接写在人物条目里；data/attrs.json 仅作兼容兜底：存在时只补人物自身没有的字段
  const attrsPath = path.join(DATA_DIR, 'attrs.json');
  let attrs = {};
  if (fs.existsSync(attrsPath)) {
    try {
      attrs = JSON.parse(fs.readFileSync(attrsPath, 'utf8'));
    } catch (err) {
      throw new Error(`data/attrs.json 解析失败：${err.message}`);
    }
  }
  for (const p of people) {
    const extra = attrs[p.id];
    if (!extra) continue;
    for (const [k, v] of Object.entries(extra)) {
      if (p[k] === undefined) p[k] = v;
    }
  }
  const eSrc = readCanonical('edges.json', 'edges', '关系');
  const edges = eSrc.items;
  return { types, bases, people, edges, attrs, canonical: pSrc.canonical && eSrc.canonical };
}

// 固定种子的伪随机数（mulberry32），同样的数据永远抽到同样的源点
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 距离统计。连通性在外部用完整遍历保证正确，这里只算指标。
// adj 是有向邻接表（八种关系均为双向；若某类型标 symmetric:false 则只按 a→b 走，与前端查询一致）：
// 分母是主分量内全部有序人物对，顺向走不通的对计为超过 8 步，不排除。
function distanceStats(largest, adj, opts) {
  const n = largest.length;
  if (n <= 1) {
    return { avgDist: null, diameter: 0, within6: null, within8: null, reach: null, mode: 'full', sources: 0, pairs: 0 };
  }
  const wantSample = opts.distanceMode === 'sample';
  const full = !wantSample && n <= METRIC_FULL_LIMIT;
  let sources = largest;
  if (!full) {
    const k = Math.min(opts.sampleSize || DEFAULT_SAMPLE_SIZE, n);
    const pool = largest.slice();
    const rand = mulberry32(SAMPLE_SEED);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    sources = pool.slice(0, k);
  }

  const inSet = new Set(largest);
  let sum = 0;
  let cnt = 0;
  let reachable = 0;
  let pairs = 0;
  let hits6 = 0;
  let hits8 = 0;
  let diameter = 0;
  for (const src of sources) {
    const dist = new Map([[src, 0]]);
    const queue = [src];
    for (let head = 0; head < queue.length; head++) {
      const u = queue[head];
      const du = dist.get(u);
      for (const v of adj.get(u) || []) {
        if (!inSet.has(v) || dist.has(v)) continue;
        dist.set(v, du + 1);
        queue.push(v);
      }
    }
    for (const v of largest) {
      if (v === src) continue;
      pairs++;
      const dv = dist.get(v);
      if (dv === undefined) continue; // 顺向走不通，只计入分母
      reachable++;
      sum += dv;
      cnt++;
      if (dv <= 6) hits6++;
      if (dv <= 8) hits8++;
      if (dv > diameter) diameter = dv;
    }
  }

  return {
    avgDist: cnt ? sum / cnt : null,
    diameter,
    within6: pairs ? hits6 / pairs : null,
    within8: pairs ? hits8 / pairs : null,
    reach: pairs ? reachable / pairs : null,
    mode: full ? 'full' : 'sample',
    sources: sources.length,
    pairs
  };
}

export function validateData({ types, bases, people, edges, attrs = {} }, opts = {}) {
  if (!bases || !bases.types || !bases.definitions) throw new Error('data/bases.json 缺失或格式错误');
  const errors = [];
  const warnings = [];
  const ids = new Map();

  for (const p of people) {
    const where = `${p._file}${p.id ? ' / ' + p.id : ''}`;
    if (!p.id) {
      errors.push(`${where}: 缺少 id`);
      continue;
    }
    if (!/^[a-z0-9-]+$/.test(p.id)) errors.push(`${where}: id 只能用小写字母、数字、连字符`);
    if (ids.has(p.id)) errors.push(`${where}: id 重复（另见 ${ids.get(p.id)._file}）`);
    else ids.set(p.id, p);
    if (!p.name) errors.push(`${where}: 缺少 name`);
    if (!p.desc) warnings.push(`${where}: 缺少 desc（列表里会没有说明）`);
    if (!p.domain) warnings.push(`${where}: 缺少 domain`);

    // 字段白名单：防止加人时写错字段名（如 domian / occupaton）被静默忽略
    for (const k of Object.keys(p)) {
      if (k.startsWith('_')) continue;
      if (!PERSON_FIELDS.has(k)) {
        errors.push(
          `${where}: 未知字段「${k}」（可用字段：id/name/aliases/desc/domain/country/gender/century/occupation/company）`
        );
      }
    }
    if (p.aliases !== undefined) {
      if (!Array.isArray(p.aliases) || p.aliases.some((a) => typeof a !== 'string' || !a.trim())) {
        errors.push(`${where}: aliases 必须是非空字符串数组`);
      }
    }
    if (p.gender !== undefined && !['男', '女'].includes(p.gender)) {
      errors.push(`${where}: gender 只能是「男」或「女」（当前：${JSON.stringify(p.gender)}）`);
    }
    if (p.century !== undefined && (typeof p.century !== 'string' || !/^(公元前)?\d+世纪$/.test(p.century))) {
      errors.push(`${where}: century 格式应为「20世纪」或「公元前4世纪」（当前：${JSON.stringify(p.century)}）`);
    }
    for (const k of ['country', 'occupation', 'company']) {
      if (p[k] === undefined) continue;
      if (typeof p[k] !== 'string' || !p[k].trim()) {
        errors.push(`${where}: ${k} 必须是非空字符串`);
      } else if (p[k] !== p[k].trim()) {
        errors.push(`${where}: ${k} 前后有多余空白字符（${JSON.stringify(p[k])}）`);
      }
    }
    if (!['country', 'gender', 'century', 'occupation'].some((k) => p[k] !== undefined)) {
      warnings.push(`${where}: 未填任何人物属性（country/gender/century/occupation），多维筛选里会缺失`);
    }
  }

  // data/attrs.json 若仍存在，检查有没有指向已不存在人物的失效条目
  for (const id of Object.keys(attrs || {})) {
    if (!ids.has(id)) warnings.push(`data/attrs.json: 属性条目「${id}」找不到对应人物（已失效）`);
  }

  const nameMap = new Map();
  const aliasMap = new Map();
  for (const p of people) {
    if (p.name) {
      if (!nameMap.has(p.name)) nameMap.set(p.name, []);
      nameMap.get(p.name).push(p);
    }
    for (const a of p.aliases || []) {
      if (!a || a === p.name) continue;
      if (!aliasMap.has(a)) aliasMap.set(a, []);
      aliasMap.get(a).push(p);
    }
  }
  for (const [name, list] of nameMap) {
    if (list.length > 1) {
      errors.push(`重名「${name}」出现 ${list.length} 次：${list.map((p) => p.id).join(', ')}，需人工区分`);
    }
  }
  // 别名与正式姓名冲突同样会让查询选错人，必须挡住
  for (const [alias, list] of aliasMap) {
    const owners = new Set(list.map((p) => p.id));
    for (const p of list) if (nameMap.has(p.name) && nameMap.get(p.name).length === 1) owners.add(p.id);
    if (list.length > 1) {
      const names = [...new Set(list.map((p) => p.name))];
      if (names.length > 1) {
        errors.push(`别名「${alias}」同时指向 ${names.join('、')}，查询会选错人`);
      }
    } else if (nameMap.has(alias)) {
      const nameOwner = nameMap.get(alias)[0];
      if (nameOwner && !owners.has(nameOwner.id)) {
        errors.push(`别名「${alias}」指向 ${list[0].name}，但它已是 ${nameOwner.name} 的正式姓名`);
      }
    }
  }

  const typeNames = new Set(Object.keys(types));
  const seenEdge = new Map();
  const degree = new Map(people.map((p) => [p.id, 0]));
  const typeCount = {};
  let unverified = 0;

  for (const e of edges) {
    const where = `${e._file} / ${e.a || '?'}-${e.b || '?'}`;
    if (!e.a || !e.b) {
      errors.push(`${where}: 缺少 a 或 b`);
      continue;
    }
    if (e.a === e.b) errors.push(`${where}: 自己连自己`);
    if (!ids.has(e.a)) errors.push(`${where}: 端点不存在（${e.a}）`);
    if (!ids.has(e.b)) errors.push(`${where}: 端点不存在（${e.b}）`);
    if (!typeNames.has(e.type)) errors.push(`${where}: 未知关系类型「${e.type}」`);
    const tdef = typeNames.has(e.type) ? types[e.type] : null;
    if (tdef && tdef.reverseLabel && tdef.symmetric !== true) {
      errors.push(`${where}: 类型「${e.type}」有 reverseLabel 时必须 symmetric:true，否则双向可达与反向标签矛盾`);
    }
    // 有 reverseLabel 的类型保留语义方向（师从 a=学生 b=老师；投资 a=投资方 b=被投方）；
    // 其余无向类型统一按 a<b 存储，保证同一对人物只有一种规范写法
    if (tdef && !tdef.reverseLabel && tdef.symmetric !== false && e.a > e.b) {
      errors.push(`${where}: 无向关系端点未规范化（应按 a<b 排列，当前 ${e.a} > ${e.b}）`);
    }
    if (!e.source) errors.push(`${where}: 缺少 source，每条边都要写依据`);
    if (!e.basis) {
      errors.push(`${where}: 缺少 basis（互相认识的依据类型，见 data/bases.json）`);
    } else if (!(e.basis in bases.definitions)) {
      errors.push(`${where}: 未知 basis「${e.basis}」`);
    } else if (typeNames.has(e.type) && bases.types[e.type] && !bases.types[e.type].includes(e.basis)) {
      errors.push(`${where}: 关系「${e.type}」不能使用依据「${e.basis}」（只允许 ${bases.types[e.type].join('/')}）`);
    }
    if ((e.type === '同行' || e.type === '同校') && (!e.note || e.note.trim().length < 6)) {
      errors.push(`${where}: ${e.type} 必须在 note 写清相识的具体场合或事件（至少 6 个字）`);
    }
    if (e.verified === false) unverified++;

    const key = [e.a, e.b].sort().join('|') + '#' + e.type;
    if (seenEdge.has(key)) errors.push(`${where}: 重复登记（另见 ${seenEdge.get(key)}）`);
    else seenEdge.set(key, where);

    if (degree.has(e.a)) degree.set(e.a, degree.get(e.a) + 1);
    if (degree.has(e.b)) degree.set(e.b, degree.get(e.b) + 1);
    typeCount[e.type] = (typeCount[e.type] || 0) + 1;
  }

  const adj = new Map(people.map((p) => [p.id, []]));
  // 有向邻接：与前端一致，八种关系均为双向（symmetric:false 的类型才只按 a→b 走）
  const adjDir = new Map(people.map((p) => [p.id, []]));
  for (const e of edges) {
    if (adj.has(e.a) && adj.has(e.b)) {
      adj.get(e.a).push(e.b);
      adj.get(e.b).push(e.a);
      adjDir.get(e.a).push(e.b);
      const t = types[e.type];
      if (!t || t.symmetric !== false) adjDir.get(e.b).push(e.a);
    }
  }

  // 连通性：完整遍历，绝不抽样。抽样会漏掉孤立的小圈子，这正是要防的错。
  const visited = new Set();
  const comps = [];
  for (const p of people) {
    if (visited.has(p.id)) continue;
    const stack = [p.id];
    visited.add(p.id);
    const comp = [];
    while (stack.length) {
      const u = stack.pop();
      comp.push(u);
      for (const v of adj.get(u)) {
        if (!visited.has(v)) {
          visited.add(v);
          stack.push(v);
        }
      }
    }
    comps.push(comp);
  }
  // 分量内部按 id 稳定排序：抽样指标不再受数据文件排列顺序影响
  for (const c of comps) c.sort();
  comps.sort((a, b) => b.length - a.length);
  const largest = comps[0] || [];
  const ratio = people.length ? largest.length / people.length : 1;

  // 严格「互相认识」标准下，历史人物常常没有可核实的直连边，图会天然分成多个圈子。
  // 因此孤立节点与不连通只作为质量提示，不再阻断构建；真正的错误是缺少互识依据。
  const isolates = [...degree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  const nm = new Map(people.map((p) => [p.id, p.name]));
  if (isolates.length) {
    const head = isolates.slice(0, 12).map((id) => `${nm.get(id) || '?'}(${id})`).join('、');
    warnings.push(
      `有 ${isolates.length} 人暂无已证实的互相认识关系（度为 0），不参与任何路径：${head}${isolates.length > 12 ? ' 等' : ''}`
    );
  }
  if (comps.length > 1) {
    const top = comps.slice(0, 6).map((c) => c.length).join('/');
    warnings.push(
      `图分成 ${comps.length} 个连通分量，最大分量 ${largest.length}/${people.length}（${(ratio * 100).toFixed(1)}%），分量规模前六：${top}；跨分量之间暂无已证实的相识链`
    );
  }

  // 可达性指标按前端实际走法（有向）统计，只算主分量内部有序对：
  // 顺向走不通计入分母，不排除；主分量之间本来就没有已证实的相识链，不算缺陷。
  // 前端不设步数上限，6 步/8 步只作为分布参考，不作为门槛；真正要守的是顺向可达。
  const dm = distanceStats(largest, adjDir, opts);
  if (dm.reach !== null && dm.reach < 0.8) {
    warnings.push(
      `主分量内顺向可达的比例只有 ${(dm.reach * 100).toFixed(1)}%：约 ${Math.round((1 - dm.reach) * dm.pairs)} 对有序人物顺着单向关系类型走不通（质量提示，不阻断）`
    );
  }

  const fmtPct = (x) => (x === null ? '—' : (x * 100).toFixed(1) + '%');
  const stats = {
    people: people.length,
    edges: edges.length,
    avgDegree: edges.length ? ((edges.length * 2) / people.length).toFixed(2) : '0',
    components: comps.length,
    largest: largest.length,
    coverage: (ratio * 100).toFixed(1) + '%',
    isolates: isolates.length,
    avgDist: dm.avgDist === null ? '—' : dm.avgDist.toFixed(2),
    diameter: dm.diameter,
    within6: fmtPct(dm.within6),
    within8: fmtPct(dm.within8),
    reach: fmtPct(dm.reach),
    types: typeCount,
    unverified,
    metricMode: dm.mode,
    metricSources: dm.sources,
    metricPairs: dm.pairs
  };

  return { errors, warnings, stats, adj, degree };
}

// 从数据生成可分发的图对象，check 与 build 共用，避免两份逻辑漂移
export function buildGraph(data, version, stats, builtAt) {
  const { types, people, edges } = data;
  const clean = (o) => {
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (k.startsWith('_')) continue;
      if (v === undefined || v === null || v === '') continue;
      out[k] = v;
    }
    return out;
  };
  return {
    version,
    builtAt,
    stats: { people: stats.people, edges: stats.edges, unverified: stats.unverified },
    types,
    nodes: people.map(clean),
    edges: edges.map(clean)
  };
}

// 紧凑产物编码：人物用字段位掩码 + 值数组，边用索引 + 来源/类型/依据字典。
// 文件体积比逐字段对象小约 36%；加载时由内置解码器还原成与 buildGraph 完全等价的 window.GRAPH，
// 前端 web/app.js 与所有校验脚本均无需改动。
export function graphText(graph) {
  const assertOrder = (o, keys, kind) => {
    let i = 0;
    for (const k of Object.keys(o)) {
      while (i < keys.length && keys[i] !== k) i++;
      if (i >= keys.length) throw new Error(`${kind}字段顺序不符合规范，请先规范化主数据：${k}`);
      i++;
    }
  };
  for (const n of graph.nodes) assertOrder(n, PERSON_KEYS, '人物 ' + n.id + ' ');
  for (const e of graph.edges) assertOrder(e, EDGE_KEYS, '关系 ' + e.a + '-' + e.b + ' ');

  const idxById = new Map(graph.nodes.map((n, i) => [n.id, i]));
  const typeKeys = Object.keys(graph.types);
  const basisKeys = [...new Set(graph.edges.map((e) => e.basis))].sort();
  const sourceKeys = [];
  const sourceIdx = new Map();
  const sid = (s) => {
    if (!sourceIdx.has(s)) {
      sourceIdx.set(s, sourceKeys.length);
      sourceKeys.push(s);
    }
    return sourceIdx.get(s);
  };
  const tIdx = new Map(typeKeys.map((t, i) => [t, i]));
  const bIdx = new Map(basisKeys.map((b, i) => [b, i]));

  const nodes = graph.nodes.map((n) => {
    let mask = 0;
    const vals = [];
    PERSON_KEYS.forEach((k, i) => {
      if (n[k] !== undefined) {
        mask |= 1 << i;
        vals.push(n[k]);
      }
    });
    return [mask, ...vals];
  });
  const edges = graph.edges.map((e) => [
    idxById.get(e.a),
    idxById.get(e.b),
    tIdx.get(e.type),
    bIdx.get(e.basis),
    e.note,
    sid(e.source)
  ]);

  const payload = {
    v: graph.version,
    b: graph.builtAt,
    s: graph.stats,
    t: graph.types,
    p: PERSON_KEYS,
    bk: basisKeys,
    src: sourceKeys,
    n: nodes,
    e: edges
  };
  const raw = JSON.stringify(payload).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const codec =
    `(function(){var D=${raw};` +
    'var P=D.p,B=D.bk,S=D.src,T=Object.keys(D.t),N=[];' +
    'for(var i=0;i<D.n.length;i++){var r=D.n[i],m=r[0],j=1,o={};' +
    'for(var k=0;k<P.length;k++)if(m&(1<<k))o[P[k]]=r[j++];N.push(o);}' +
    'var E=[];for(var i=0;i<D.e.length;i++){var r=D.e[i];' +
    'E.push({a:N[r[0]].id,b:N[r[1]].id,type:T[r[2]],basis:B[r[3]],note:r[4],source:S[r[5]]});}' +
    'window.GRAPH={version:D.v,builtAt:D.b,stats:D.s,types:D.t,nodes:N,edges:E};})();\n';
  return '/* 自动生成，请勿手改。数据源：data/people.json、data/edges.json */\n' + codec;
}
