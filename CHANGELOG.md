# Changelog

## 0.4.0 — 2026-12-14

- **适配 dsh 桌面宿主 `0.3.0-rc.1`**：四个 `@deepseek-ai/dsh-*` peer 与 `dsh.engines.dsh` 追加 `>=0.3.0-alpha.0 <0.4.0` 段；schemastery peer 扩到 `~3.20.0`，devDependency 钉 `3.20.0`。产品源码零改动。
- **npm 独立版本线**：包名改为 `@runfa.li/dsh-skill-curator`（npm 上无作用域的 `dsh-skill-curator` 属另一项目），版本从 `0.4.0` 起走插件自己的稳定 semver；git tag `v0.3.0-rc.1` 只标宿主兼容版本。
- **GitHub Actions 自动发布**：push 到 `main` 时，仅当 registry 上不存在该版本才 `npm publish`（默认 `latest` 标签，不用 `next`）。
- 测试：222 例 + smoke + client-smoke + preset 双对照，0 跳过（夹具 0.3.0-rc.1）。

## 0.2.2-rc.3 — 2026-11-14

- 适配 dsh 0.2.2-rc.3：`startActivation(spec)` 的扁平字段（同时写 `request` 与顶层）。

## 0.2.2-rc.1 — 2026-11-06

- 适配 dsh 0.2.2-rc.1：宿主契约零变更，补安装期区间与 schemastery 3.19.0 段。
