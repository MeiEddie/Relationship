# 几个人 · jige-ren

输入两个人名，看他们相隔几个人，以及具体是怎么连上的。

纯本地静态网页：**零依赖、无需安装、无需起服务器，运行时不上传任何数据**。

## 直接使用

直接双击根目录的 `index.html` 或 `web/index.html` 即可使用（仓库已包含预构建好的 `web/graph.js`）。

如果修改了 `data/` 里的数据，重新生成数据包：

```bash
npm run build
```

## 功能简介

- **最短关系链**：BFS 计算最短路径，等步数时优先走强关系（配偶/亲属/同事/师从 > 合作/投资 > 同校/同行），查询不限步数。
- **画布交互**：固定镜头下拖拽平移、滚轮或双指缩放、一键复位；悬停查看人物、关系说明和出处；支持浅色/深色主题。
- **八种双向关系**：配偶、亲属、同事、师从、合作、投资、同校、同行。其中“师从”（`a` 学生 → `b` 老师）和“投资”（`a` 出资方 → `b` 被投方）保留语义方向，反向展示为“师徒”/“获投”。
- **当前数据规模**（v0.47.0）：1834 人、2895 条关系、1 个连通分量、0 条待核关系。

## 目录结构

```text
index.html         GitHub Pages 根目录入口，自动跳转到 web/
.nojekyll          跳过 GitHub Pages 的 Jekyll 构建，直接按静态文件发布
data/
  people.json      人物主数据（含国籍、性别、世纪、职业、公司等筛选属性）
  edges.json       关系边主数据
  types.json       八种关系的强弱定义
  bases.json       “互相认识”的依据类别及与关系类型的对应规则
  audit/           数据变更审计存档
build/             Node 校验、构建与分析脚本（无第三方依赖）
web/
  index.html       页面入口
  app.js           查询与画布逻辑
  style.css        样式
  graph.js         自动生成的数据包，请勿手改
docs/
  README-full.md   完整数据规范、设计取舍与全部版本更新记录
```

## 常用命令

```bash
npm run build          # 校验数据并生成 web/graph.js
npm run verify         # 只读检查数据与 graph.js 是否一致（推荐日常使用）
npm run check:strict   # 严格检查（连质量提示也视为失败）
npm run smoke          # 运行 187 项冒烟断言
```

## 修改数据的底线规则

- 人物写入 `data/people.json`，关系写入 `data/edges.json`（每行一条记录，按 `id` 或端点排序）。
- **关系必须基于真实互识**：两人必须有实际接触（婚姻、血亲、共事、师承、合作、投资、同窗，或有公开记录的会面/同台/通信等），不能靠“同领域”“同时代”硬凑边。
- 每条边必须有匹配的 `basis` 和出处 `source`；`同行`、`同校` 还必须在 `note` 里写清具体相识场合（不少于 6 个字）。
- 无向边按 `a < b` 存储且不重复登记；详细字段约束和全部 `basis` 对照表见 [完整版说明](docs/README-full.md)。

## 部署

### GitHub Pages（从分支发布，当前使用的方式）

推送代码后在仓库设置里保持以下配置（无需选 Actions，也无需改分支目录）：

- **Settings → Pages → Source**：`Deploy from a branch`
- **Branch**：`main` / `/ (root)`，点 Save

根目录的 `index.html` 会自动跳转到 `web/` 并保留 `#from=&to=` 分享参数；`.nojekyll` 让 Pages 跳过 Jekyll 直接发布静态文件。推送后等 1 分钟左右访问 `https://<你的用户名>.github.io/<仓库名>/` 即可，也可以直接访问 `https://<你的用户名>.github.io/<仓库名>/web/`。

### Cloudflare Pages（备选）

- 构建命令：`node build/build-graph.mjs`
- 输出目录：`web`

## 完整文档

字段格式、依据分类表、设计取舍以及 v0.1.0 至今的更新记录，都保留在 [docs/README-full.md](docs/README-full.md)。
