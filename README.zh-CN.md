# dsh-skill-curator — 自动技能策展插件

> [English](README.md) | **简体中文**

> **仓库简介**：DeepSeek Harness 自动技能策展插件——后台评审子代理定期复盘对话，自主**增删改** SKILL.md（先读后改 + 写前备份），让智能体在真实使用中持续自我进化，零侵入、不改 dsh 源码。

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 开发的自动技能策展 bundle 插件：每 N 轮真实对话（默认 **3**），后台起一个**评审子代理**阅读会话摘要，自主维护 `~/.dsh/skills/`——**改现有 skill、合并重复、删冗余、必要时新建**。把 Nous Research Hermes Agent 的「后台评审自我改进」闭环移植到 DSH，零侵入，不改 dsh 源码。

## 工作原理

```
回合结束 ──▶ agent/turn-stopping（scoped 监听，按 agent 计数）
    │ 满 3 轮？（skillNudgeInterval）
    ▼
异步 fire-and-forget（绝不阻塞回合关闭）
    ▼
构建会话摘要 ──▶ 最近 N 条全文 + 更早逐轮压缩
    ▼
起子代理（provider: spawn），注入摘要 + 评审指令
    │  toolFilter allow = 仅 skill-library-*（hermes 式白名单）
    ▼
子代理读全库 → 先做减法（合并/精简/删除），再谈新增
    │  动笔前必须先 skill-library-read 拿 sha256（写入时回传校验 = 硬性「先读后改」）
    ▼
写盘 ~/.dsh/skills/<name>/SKILL.md（正文中文、description 双语；写前自动备份原件）
    ▼
摘要写入宿主日志 + 设置卡片「最近评审」面板可见
```

手动触发：`/skill-refine [关注点]` 立即对当前会话发起一次评审。

## 关键设计（对照 hermes）

| hermes | dsh-skill-curator |
|---|---|
| turn_finalizer 计数（10 轮） | scoped `agent/turn-stopping` 计数（默认 3，可配） |
| daemon 线程 fork AIAgent | 平台子代理（ctx.subagents.start）——UI 可见、会话完全隔离 |
| 全量回放会话（吃前缀缓存） | 摘要注入（尾 N 条全文 + 更早压缩）——DSH 无缓存优势 |
| 运行时工具白名单 | toolFilter.allow 白名单 + 提示词约束 |
| 只动自有技能 | 全库可改，靠「先读后改 + 写前备份 + 保护名单」保证安全 |
| /refine | /skill-refine 命令 |

行为对照矩阵详见 [docs/COMPARISON.md](docs/COMPARISON.md)。

## 安装

```bash
# 由本仓 GitHub Actions 自动发布（作用域名；npm 上无作用域的同名包属于另一个项目）
npm install @runfa.li/dsh-skill-curator

# 或直接从检出目录安装
dsh plugin --profile web add /path/to/dsh-skill-curator
# 重启 dsh，然后在 设置 → 插件 页签 → 「技能策展（Skill Curator）」卡片 里启用
```

标准 bundle 插件，装/卸后重启生效；全程不改 dsh 源码。

## 设置项（设置页 · 插件页签 · 「技能策展」卡片）

- **enabled** 总开关（默认开）
- **skillNudgeInterval** 触发间隔（默认 3 轮）
- **notifyMode** off=静默 / on=宿主日志摘要 / verbose=含内容预览（分段按钮）
- **reviewProvider / reviewModel** 评审子代理模型覆盖（留空 = 跟随主会话当前模型）
- **reviewBaseUrl / reviewApiKey** 自定义评审端点（OpenAI 兼容 `/chat/completions`）。
  填了 base_url + 模型后，评审子代理经专用适配器路由跑在该端点（路由名 = `reviewProvider`，
  缺省 `skill-curator-review`）；端点与凭据每次请求现读设置，改动即时生效无需重启。
  仅 base_url 为空时忽略 api_key
- **最近评审记录** 持久化于 `~/.dsh/skill-curator/reviews.json`（保留最近 50 条），卸载/重装/重启不丢失
- **评审韧性（两层）**：针对端点/模型层失败（HTTP 错误 / 断网 / 鉴权失败 / 限流 / 模型缺失 / 超时）——
  ① 自定义端点失败时，自动以主会话模型**重跑一次**（回退在宿主日志、评审记录与状态面板「⚠️已回退主模型」均有标记）；
  ② 最终尝试又因连接类错误/无详情的 killed 失败时，按 `reviewRetryCount` 上限退避重试（默认 1 次），
  主模型瞬断不再直接丢失本次评审。工具层报错一律不重试
- **reviewTimeoutMs** 评审预算（默认 15 分钟，超时自动终止）
- **reviewRetryCount** 最终尝试失败后的额外重试次数（0=完全不重试；默认 1）
- **reviewRetryDelayMs** 重试退避基数：第 n 次重试等待 = 基数 × n 毫秒（默认 5000）
- **digestTail / digestMaxChars** 摘要形态
- **excludedSkills** 保护名单（逗号分隔）：列入的 skill 评审绝不改动（默认空 = 库内全部可改）
- **staleDays / archiveDays** 生命周期窗口（天，默认 30 / 90），详见[技能生命周期](#技能生命周期)
- **archiveEnabled** 允许自动归档（默认**关**：评审只提示，不动磁盘）

## 技能库工具（白名单）

评审子代理只能调这十一个工具（主会话也可直接用）：

| 工具 | 用途 |
|---|---|
| `skill-library-list` | 列技能（名称/描述/正文行数/是否受保护） |
| `skill-library-read` | 读**任意文件**（SKILL.md，或用 `filePath` 指支持文件）全文 + **该文件自己的 sha256** |
| `skill-library-tree` | 列出某技能下全部文件（行数/大小）——「自己写了什么」一眼可见 |
| `skill-library-create` | 新建类级 umbrella 技能（中文正文 + 双语描述） |
| `skill-library-patch` | 定点 `oldString→newString` 或全文替换（保留 frontmatter） |
| `skill-library-write-file` | 写支持文件；**覆盖已有文件时先备份其旧内容** |
| `skill-library-delete-file` | 删单个支持文件（先读后删，原件进备份） |
| `skill-library-delete` | 删除冗余/已合并的 skill（先读后删，整目录进备份） |
| `skill-library-adopt` | 给外部来源的 skill 盖 `author` 章（标记来源，非写入前提） |
| `skill-library-lifecycle` | `list` / `archive` / `restore` / `pin`——查看或维护技能生命周期（归档可恢复，不是删除） |
| `skill-library-git` | 技能库版本自查：**status / diff / log**（无 push、无 reset，不经 shell） |

### 四道安全网

1. **先读后改**：`patch` / `write-file` / `delete` 都必须回传 `skill-library-read` 给的 `expectedSha256`；没读就写、或读完之后文件又变了，一律拒绝。这是唯一能防住「凭印象重写别人 skill」的机制。
2. **写前备份**：任何写入/删除前，原件（删除时是整个技能目录）复制到 `~/.dsh/skill-curator/backups/`，保留最近 30 份，可手工回滚。
3. **保护名单**：`excludedSkills` 里的 skill 只读。
4. **git 兜底**：评审结束时**主线自动 commit**（message = 改动摘要 + session id）——每次评审都留下可回滚的版本点。提交失败只告警，绝不影响评审结论；技能根不是 git 工作树则跳过并记录原因。

路径全部越界校验，写盘原子（tmp + rename）。写入后若正文超过 150 行，工具返回值会带一条「下沉 references/」的提醒（不拦截）。

## 技能生命周期

每个技能按 `active → stale → archived` 跟踪，判据是**真实使用**，**不是文件 mtime**。什么算一次使用（判据唯一来源：`src/usage-scan.js`）：

- `skill` 工具加载——**主会话与普通子代理都算**（评审/TDD 族技能 62%~87% 的加载来自子代理，只算主会话会让它们永远被判「从未使用」）
- **评审子代理自己**的加载不算（判据：session header 的 `agentPreset=skill-curator-review`）——否则每轮评审都会把全库刷成「刚用过」
- 任意工具的参数里命中 `<...>/skills/<技能名>/...` 也算——覆盖 `read`、`grep`、在技能目录里跑脚本（脚本型技能的真实用法）。只刷新**已在册**的技能，避免写错路径造出永远清不掉的幽灵记录
- `skill-library-*` 维护动作一律不算（评审读写技能库每周 2000+ 次）

窗口与状态：

- `staleDays`（默认 30）/ `archiveDays`（默认 90）——两个时间窗口，面板上的数字跟着设置走
- `archiveEnabled`（默认**关**）——关着时评审只**报告**哪些技能够格，磁盘上什么都不动
- **钉住**——用 `skill-library-lifecycle` 钉住（设置项里没有对应字段），永久免疫 stale 与归档
- 归档 = 移到 `<DSH_HOME>/skill-curator/archived/<name>/`，**技能库之外**（宿主因此不会把归档技能当正常技能发现），`restore` 随时拉回来

**面板**（设置 → 技能生命周期，独立入口）给出两个可折叠分区，整行可点，数量在右侧胶囊：

- N 天未用（距最后一次使用超过 `staleDays`）——名单两列：名字 + 天数
- M 天够格归档（超过 `archiveDays`，勾选后一键归档）

两者是派生视图：`M 天够格` 是 `N 天未用` 的子集（阈值倒置时面板会换文案说明），全部**现算**。
「从未使用」不再单独成组——天数只是登记时长，没有决策价值，超龄后本来就会进 `N 天未用`。

历史使用记录（插件装上之前、以及子代理会话里的加载）可用一次性脚本重建：

```bash
node scripts/backfill-usage.mjs          # 干跑，只打印 diff
```

写入必须在 **dsh 完全退出后**执行（脚本会探活 31102 并拒绝，因为运行中的插件会把内存态整份写回，覆盖回填结果）；只增不减，写前自动备份到 `skill-curator/backups/`。

插件还会注册一个名为 `skill-curator` 的运行时技能，让模型知道这十一个 `skill-library-*` 工具怎么用。

## 评审怎么写 skill（通俗不堆砌）

评审提示词内置了形态契约，直接对抗「skill 越长越臃肿」：

- **减法优先**：优先级第 0 档就是「通读候选 skill → 删重复、合并同族、精简过期」——删一行和加一行同样是成果。
- **篇幅**：正文建议 ≤150 行、超 250 行必须下沉 `references/`；统一骨架 = 一句话结论 → 何时用 → 做法 → 坑 → 边界。
- **语言**：说人话，不写背景/前言/总结/免责声明，不复述通识，术语必带一句解释，同一事实只写一处。
- **加一节是最后手段**：能改写现有小节就不新增。

## 环境要求

```jsonc
// package.json（机器可读）
"engines": { "node": "^22.19.0 || >=24.0.0" },
"peerDependencies": {            // 宿主运行时是唯一事实来源，插件不再自带 dsh-* 实体副本
  "@deepseek-ai/dsh-llm":       ">=0.1.2-alpha.3 <0.1.8 || >=0.1.5-alpha.1 <0.1.6 || >=0.1.7-alpha.0 <0.1.8 || >=0.2.0-alpha.0 <0.3.0 || >=0.2.1-alpha.0 <0.3.0 || >=0.2.2-alpha.0 <0.3.0 || >=0.3.0-alpha.0 <0.4.0",
  "@deepseek-ai/dsh-settings":  "…same…",
  "@deepseek-ai/dsh-subagent":  "…same…",
  "@deepseek-ai/dsh-tools":     "…same…",
  "@deepseek-ai/schemastery":   "~3.18.4 || ~3.19.0 || ~3.20.0"   // .volatile() 需要 3.18.4+；0.3.0 宿主自带 3.20.0
},
"devDependencies": { …同 4 个 dsh-* 的本地副本 + schemastery… }   // 不装 @deepseek-ai/dsh 伞包：它会把整棵宿主依赖树拖进来
```

- **已验证宿主**：`@deepseek-ai/dsh-desktop-runtime 0.3.0-rc.1`（Node v24）；0.2.1-rc.2 做过真机端到端验证（`/skill-refine` 可跑）。
- **区间里的析取是承重的**：npm semver 只从「区间组自身含同 `[major,minor,patch]` 元组预发布」的组满足预发布，故单区间 `<0.2.0` 那组**覆盖不了** `0.1.5-rc.1` / `0.1.7-rc.2`，而 `0.2.0-alpha.0` 那组也**覆盖不了** `0.2.1-rc.2` / `0.2.2-rc.1`（元组更新）。`test/entry.test.mjs` 用判定表 + 反证（改回旧区间即红）+ 宿主真实 `semver.satisfies` 交叉验证钉住。
- **0.1.7 设置契约（本插件的适配要点）**：`settings.installSection` 已从 dsh-settings 移除；命名空间 = cordis 行 id，`Config` 必须从插件模块导出，可热编辑字段必须 `.volatile()`（宿主 `_commitVolatile` 原地写活引用，不重启 fiber）。因此插件页设置卡走 `configForms.get(ns)` + `plugins.item` 槽位。
- **无安装脚本、禁 gyp/原生编译**：全树纯 ESM，`test/entry.test.mjs` 守护（无 `install`/`postinstall`/`prepare`、无 `optionalDependencies`、依赖面仅 `@deepseek-ai/*`）。

## 开发

```bash
pnpm install                # 部分环境需带代理/独立 cache（默认 npm cache 可能不可写）
npm test                    # entry + 单测 + smoke + client-smoke 全量
node test/entry.test.mjs    # 入口直载、manifest、engines 区间、键集合一致性、依赖卫生
node test/smoke.mjs         # 模块/工具/白名单冒烟
node test/client-smoke.mjs  # client bundle 冒烟（真实执行组件树）
```

测试全部在一次性 `DSH_HOME` 里跑，不碰任何已部署实例。

## dsh 0.3.0-rc.1 适配结论

针对 `0.3.0-rc.1` 桌面运行时实测（四个 `dsh-*` 包与 `dsh-app-boot` 均为 `0.3.0-rc.1`，内置 schemastery `3.20.0`），调用宿主自带 `evaluatePluginCompatibility`（返回 `undefined` = PASS）：新区间在 `0.3.0-rc.1` / `0.3.0` / `0.2.2-rc.1` 下 PASS、`0.4.0` / `0.1.8` 下 REJECT；旧六段区间在 `includePrerelease` 下仍放行 `0.3.0-rc.1`，但**拒绝 `0.3.0` 正式版**，故新段是必需声明。**产品源码零改动**（`src/*`、`lib/client.js`、`cordis.patch.yml`）：`startActivation` 仍读扁平 spec（`dsh-subagent/lib/index.js:3385` 的 `spec.parent.id`），双写继续成立；`LlmAdapter` 七成员面与 `registerAdapter` / `listProviders` 不变；`agent/turn-stopping` 仍 serial 派发（`dsh-agent-loop/lib/index.js:805`）；schemastery 由 3.19.0 漂到 3.20.0（peer 扩段、dev 钉 `3.20.0`）。唯一夹具漂移：`tools.restrict()` 报错措辞 `global` → `inherited`（`dsh-tools/lib/index.js:584`），反向对照现兼容两种措辞。测试：222 例单测 + smoke + client-smoke + preset 双对照，**0 跳过**，夹具为 `0.3.0-rc.1`。仅本地证据，未做真机重启验收。详细记录见 `docs/DSH-0.3.0-ADAPTATION.md`。

## dsh 0.2.2-rc.1 适配结论

针对 DSH `0.2.2-rc.1` 桌面包做了 asar 解包 + 调用宿主自带 `evaluatePluginCompatibility` 实测。
**0.2.2 没有碰本插件依赖的任何一处契约——`src/*` 一行未改。** 证据是与 0.2.1-rc.2 的方法面 diff，
不是"测试绿了"：

- **`LlmAdapter` 方法面未变**（7 个：`providerInfo` / `providerRetryPolicy` / `imageRequestPricing` /
  `imageRequestTarget` / `listModels` / `resolveModel` / `prepareCall`）——0.2.1 那类"抽象基类新增方法"
  的 P0 不再复发，`src/custom-adapter.js` 原样成立。
- **`SubagentRuntime` 方法面未变**（20 个，含 `startActivation` / `registerProvider` / `list`；
  仍然没有 `start`）——`src/reviewer.js` 继续"按方法在不在"分叉。
- **包根导出未变**：`settleRunResult` / `attributionHeaders` / `defineTool` 仍在，
  `settleRun` 仍不在 `dsh-subagent` 包根——内联版 `src/run-settlement.js` 形状继续正确，
  run 句柄仍是 `{ result, dispose }`。
- **宿主自带 schemastery 从 3.18.4 抬到 3.19.0**（`dsh-settings` peer 为 `~3.19.0`）。
  peer 放宽为 `~3.18.4 || ~3.19.0`，devDependencies **显式 pin 3.19.0**——坑在于 pnpm 否则会
  自动装回 3.18.4 当夹具，测试就一直在测旧版本。3.19.0 下 `.volatile()` 行为不变。
- **0.2.2 段是"安装期"承重，不是"加载期"**：对上一版五段区间，宿主闸在 `0.2.2-rc.1` 下仍 PASS
  （`includePrerelease` 会放行上界邻近的预发布），但严格 semver 判 false——即 pnpm 安装期会拒。
  `test/entry.test.mjs` 同时钉住判定表与这条反证。
- **顺手修掉一条假绿守护**：`inject` 服务名核验原先解析写死的 `/usr/lib/node_modules/...`，
  该路径在 Windows 上从不存在，所以这条守护自诞生起一直在**静默跳过**。现在改为从 devDependencies
  解析 `@deepseek-ai/dsh-settings` / `dsh-tools`，并按 `super(<任意上下文变量>, "<服务名>")` 匹配
  ——0.2.2 把这个变量改名成了 `ownerContext`，写死 `super(ctx, …)` 会假报漂移。

## dsh 0.2.1-rc.2 适配结论

针对 DSH `0.2.1-rc.2` 桌面包做了 asar 解包源码比对 + 端到端验证。**0.2.1 是破坏性变更密集的一版**，光过兼容闸不够：

- **兼容闸只是入场券**：`dsh-subagent` 的包根**移除了 `settleRun` 导出**
  （只剩 `settleRunResult`，实现搬进 `lib/types/run-settlement.js` 但无 `exports` 子路径可达）。
  顶层 `import { settleRun }` 在 **ESM 链接期**抛 SyntaxError → `apply()` 从不执行 →
  插件**整个失效**，而宿主只打一行 warning。修法：内联 `settleRun`（`src/run-settlement.js`），
  与宿主语义逐条对齐。
- **`subagents.start()` 被移除**：改为 `startActivation(spec)`（spec 多一层 `request`）。
  按「方法在不在」运行时分叉，不赌版本号。注意 `startActivation` 的 `signal`
  **只覆盖 admission**，超时必须显式 `dispose()`，否则评审卡到 15 分钟自超时。
- **工具白名单从 `request` 层搬到 Agent Preset 层**：`startLocal` 只写
  `composition: { agentPreset }`，本地起的子代理拿不到 `request.toolFilter`；
  而 `dsh-tool-subagent` 对 `config.toolFilter` 直接抛错并指向 preset。
  本插件因此声明了一个内部 preset（`skill-curator-review`），内挂
  `src/preset-guard.js` 在子代理自己的 scope 上调 `tools.restrict({ allow })`。
- **preset 守卫必须等就绪标记**：
  `restrict()` 用 `view(scope).restrictableNames` 校验名字，而它**只收继承面**；
  profile 各行由 `Promise.all` 并发创建，preset 行只 inject `tools` 而本插件还要等
  `settings` → preset 抢跑，那一刻工具还没注册 → 抛错 → registry 把 `record.broken`
  **写死**（"A mount failure is final"），preset 永久 broken，而 Loader 行**照样显示 active**。
  修法：本插件注册完工具后 `ctx.provide(TOOLS_READY_SERVICE, …)`，guard 用 `inject` 等它。
- **`LlmAdapter` 基类新增 `imageRequestTarget`**：鸭子对象缺它必 TypeError
  （与 `imageRequestPricing` 同源），守护测试当场抓到。
- **闸只读 `peerDependencies`**：判定函数（`dsh-app-boot` 的
  `evaluatePluginCompatibility`）只遍历 `peerDependencies` 里 `@deepseek-ai/dsh*` 的条目，
  **从不读 `dsh.engines.dsh`**（全树 grep 零消费者）。两者必须逐字一致，测试已守护。
- **两种 semver 模式**：宿主闸用 `includePrerelease: true`，此时「预发布可见性」规则被绕过，
  于是**上界自身的预发布也被放行**（`<0.1.8` 放行 `0.1.8-rc.1`、`<0.3.0` 放行 `0.3.0-alpha.0`）；
  严格模式（pnpm 安装期）会拒绝它们。所以上界拦的是**正式版**，不是预发布。
  若要连预发布一起拒，上界须写成 `<0.3.0-0`。
- **`set_plugin` 重挂不一定生效**：若某个包的 `realDir` 变了（例如刚跑过 `pnpm install`），
  `ResolutionRouter.replace()` 抛 `ResolutionRestartRequired` → 返回
  `restart-required / restartReason: "package-moved"`。此时**必须重启 dsh**；
  而 preset 的 broken 是写死的，重挂也救不回来。

## License

MIT