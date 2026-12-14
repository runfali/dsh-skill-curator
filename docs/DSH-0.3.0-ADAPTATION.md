# dsh 0.3.0-rc.1 适配记录

日期：2026-12-14
对象：桌面端 `D:\DeepSeek Harness\`，运行时包 `@deepseek-ai/dsh-desktop-runtime` **0.3.0-rc.1**
（`resources/app.asar/dsh/package.json`；exe 的 FileVersion 是 Electron 版本，不是 dsh 版本）
本仓适配基线：0.2.2-rc.3（上一轮）

## 一、结论速览

| 面 | 结论 |
|---|---|
| 兼容区间 | 4 个 dsh-* peer 与 `dsh.engines.dsh` 各追加 `|| >=0.3.0-alpha.0 <0.4.0`（逐字一致） |
| `src/*` / `lib/client.js` / `cordis.patch.yml` | **零改动** |
| schemastery | peer `~3.18.4 || ~3.19.0 || ~3.20.0`，devDep pin `3.20.0`（宿主自带 3.20.0） |
| devDependencies | 四包钉 `0.3.0-rc.1`，与宿主实装同版 |
| 真闸 | 新区间 `0.3.0-rc.1`/`0.3.0`/`0.2.2-rc.1` PASS，`0.4.0`/`0.1.8` REJECT；旧区间拒 `0.3.0` 正式版 |
| 测试 | 222 例全绿 / **0 跳过**（entry + 单测 + smoke + client-smoke + preset 双对照） |
| 唯一夹具漂移 | `tools.restrict()` 报错措辞 `global` -> `inherited`（`dsh-tools/lib/index.js:584`），反向对照正则兼容两词 |

## 二、方法面（为什么不改码）

- `startActivation` 仍读扁平 `spec.parent.id`（`dsh-subagent/lib/index.js:3385`），`src/reviewer.js` 双写继续成立；`settleRun` 仍不在包根，内联结算保留。
- `LlmAdapter` 七成员不变（含 `imageRequestTarget`）；`registerAdapter` / `listProviders` 仍在，存活探测继续成立。
- `agent/turn-stopping` 仍 serial 派发（`dsh-agent-loop/lib/index.js:805`），计数触发不变；`agent/created` 事件发射点本轮在三个入口包未定位到（插件另有补注册回填兜底）。
- `dsh-settings` 注册点仍为 `super(ownerContext, "settings")`，volatile 契约在 schemastery 3.20.0 下不变（entry 的 volatile 断言覆盖）。

夹具升级后除上述一处措辞外全绿——旧依赖下的绿不算数，新依赖下的绿才算。

## 三、判定闸实测（宿主自带 evaluatePluginCompatibility）

签名：`evaluatePluginCompatibility(manifest, exemptions = {}, runtimeVersion)`，返回 `undefined` = PASS。

| 运行时 | 新七段 | 旧六段 |
|---|---|---|
| 0.3.0-rc.1 | PASS | PASS （includePrerelease 侥幸） |
| 0.3.0 | PASS | REJECT |
| 0.4.0 | REJECT | REJECT |
| 0.2.2-rc.1 | PASS | PASS |
| 0.1.8 | REJECT | REJECT |

即便现在能侥幸加载，正式版 0.3.0 与 pnpm 严格模式都会拒——补段是必需的。

## 四、pnpm 发布冷却期

`pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 追加 **278 条** `@deepseek-ai/*@0.3.0-rc.1`（从同族 `dsh-prompt-injector` 同轮清单复制并去重）。
`@deepseek-ai/schemastery@3.20.0` 不在清单里，`pnpm install` 直接通过，无需追加。

## 五、验证命令

```powershell
cd D:\DSH\dsh-skill-curator
npm test                                                  # 222 绿 / 0 跳过
# 真闸：ELECTRON_RUN_AS_NODE=1 用 DeepSeek Harness.exe 导入 asar 内 dsh-app-boot 的
# evaluatePluginCompatibility，对新旧 manifest 各判一次（结果见第三节）。
```

## 六、未验证面（诚实缺口）

- 未重启桌面宿主做活体验收（重启是红线）；判定闸 + 夹具全绿为当前最强证据。
- `plugin_manager` 的 list 里无 skill-curator 行（宿主内置行清单），不能拿 fiberPhase 作判据；以后用组合树 / 工具表探针验收。
- `agent/created` 发射点未源码定位（见第二节），靠既有补注册回填机制兜底。
## 七、npm 独立版本与自动发布（2026-12-14）

- **npm 上的 `dsh-skill-curator` 属另一项目**（owner `charles-fin-leo-mc`，最新 0.10.2），本仓无法发同名包 ⇒ 包名改为 `@runfa.li/dsh-skill-curator`（作用域由 runfa.li 持有），与 `@runfa.li/dsh-fact-memory` 同一模式。
- **版本分轨**：`package.json` 走插件自己的稳定 semver，本轮 `0.4.0`；git tag `v0.3.0-rc.1` 仍只标「已适配的宿主版本」。带预发布后缀的版本会被 npm 默认发到 `next` 标签，因此 CI 先拒绝非稳定 semver。
- **自动发布**：`.github/workflows/publish.yml` 在 push 到 `main` 时跑 `npm install` + `npm test`，再用 registry 的 `GET /<encoded-name>/<version>` 判据——200 即跳过，否则 `npm publish`（`publishConfig.access=public`，默认 `latest`）。NPM_TOKEN 走仓库 secret。
- **联动的三处名字**：`cordis.patch.yml` 行的 `name`、桌面 profile 的依赖键与 `dsh.profile.bundles` 行、client bundle id（`lib/client.js` 的 `id`，测试断言「bundle id == 包名」）。行 id `skill-curator` 与设置命名空间不变。
- **生效面**：profile 改名后需 `pnpm install` 重建链接，并由用户重启桌面宿主才重新加载插件。
