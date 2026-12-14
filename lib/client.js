window.__ModuleLoader__.load({
  id: "@runfa.li/dsh-skill-curator",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    let react = require("react");
    let jsxRuntime = require("react/jsx-runtime");
    let jsx = jsxRuntime.jsx;
    let jsxs = jsxRuntime.jsxs;
    let useState = react.useState;
    let useEffect = react.useEffect;

    const NS = "skill-curator";
    const ENUM_OPTIONS = ["off", "on", "verbose"];

    // ---- 最小快照 store ----
    function createStore(init) {
      let state = init;
      const listeners = new Set();
      return {
        getSnapshot() { return state; },
        subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
        set(next) { state = next; listeners.forEach((fn) => fn()); }
      };
    }

    // ---- 字段规格 ----
    const FIELDS = [
      { key: "enabled", type: "bool" },
      { key: "skillNudgeInterval", type: "number" },
      { key: "digestTail", type: "number" },
      { key: "digestMaxChars", type: "number" },
      { key: "reviewTimeoutMs", type: "number" },
      { key: "reviewProvider", type: "text" },
      { key: "reviewModel", type: "text" },
      { key: "reviewBaseUrl", type: "text" },
      { key: "reviewApiKey", type: "text" },
      { key: "reviewRetryCount", type: "number" },
      { key: "reviewRetryDelayMs", type: "number" },
      { key: "excludedSkills", type: "text" },
      { key: "notifyMode", type: "enum" },
      { key: "staleDays", type: "number" },
      { key: "archiveDays", type: "number" },
      { key: "archiveEnabled", type: "bool" }
    ];

    const GROUPS = [
      { titleKey: "group.base", keys: ["enabled", "skillNudgeInterval", "notifyMode"] },
      { titleKey: "group.review", keys: ["reviewProvider", "reviewModel", "reviewBaseUrl", "reviewApiKey", "reviewTimeoutMs", "reviewRetryCount", "reviewRetryDelayMs"] },
      { titleKey: "group.digest", keys: ["digestTail", "digestMaxChars"] },
      { titleKey: "group.protect", keys: ["excludedSkills"] },
      { titleKey: "group.lifecycle", keys: ["staleDays", "archiveDays", "archiveEnabled"] }
    ];

    function parseFieldValue(field, raw) {
      if (field.type === "bool") return typeof raw === "boolean" ? raw : null;
      const text = String(raw == null ? "" : raw).trim();
      if (text === "") return { cleared: true };
      if (field.type === "number") {
        const n = Number(text);
        if (!Number.isFinite(n)) return { invalid: true, raw: text };
        return { value: Math.trunc(n) };
      }
      return { value: text };
    }

    // ---- 表单控制器（staging + plan + revision-fenced scope 写入）----
    function Form(scope) {
      this.scope = scope;
      this.staged = new Map();
      this.listeners = new Set();
      this.saving = false;
      this.failed = false;
      const self = this;
      this.store = createStore(this.projection());
      this.listeners.add(() => { this.store.set(this.projection()); });
    }
    Form.prototype.publish = function () { this.listeners.forEach((fn) => fn()); };
    Form.prototype.snapshotOf = function () { return this.scope.getSnapshot(); };
    Form.prototype.sectionValue = function (key) {
      const v = this.snapshotOf().value;
      return v === undefined || v === null ? undefined : v[key];
    };
    Form.prototype.userLayer = function () { return this.snapshotOf().user; };
    Form.prototype.stored = function (key) {
      const user = this.userLayer();
      return user !== undefined && user !== null && Object.prototype.hasOwnProperty.call(user, key);
    };
    Form.prototype.spec = function (key) { return FIELDS.find((f) => f.key === key); };
    Form.prototype.field = function (key) {
      const field = this.spec(key);
      const staged = this.staged.get(key);
      if (staged === undefined) {
        const value = this.sectionValue(key);
        const text = value === undefined || value === null ? "" : (Array.isArray(value) ? value.join(", ") : String(value));
        return {
          stagedText: field.type === "bool" ? undefined : text,
          stagedBool: field.type === "bool" ? value === true : undefined,
          overridden: this.stored(key),
          invalid: false
        };
      }
      if (staged.cleared) return { stagedText: "", stagedBool: false, overridden: true, invalid: false };
      return {
        stagedText: field.type === "bool" ? undefined : (staged.invalid === true ? staged.raw : String(staged.value)),
        stagedBool: field.type === "bool" ? staged.value === true : undefined,
        overridden: true,
        invalid: staged.invalid === true
      };
    };
    Form.prototype.plan = function () {
      const plan = [];
      this.staged.forEach((staged, key) => {
        if (staged.cleared) {
          if (this.stored(key)) plan.push({ key, run: () => this.scope.unset(key).then(() => !this.stored(key)) });
          return;
        }
        if (staged.invalid) { plan.push({ key, run: undefined }); return; }
        if (key === "excludedSkills") {
          const arrayValue = String(staged.value).split(",").map((s) => s.trim()).filter(Boolean);
          const section = this.sectionValue(key);
          const same = Array.isArray(section) && section.length === arrayValue.length && section.every((v, i) => String(v) === String(arrayValue[i]));
          if (same) return;
          plan.push({ key, run: () => this.scope.set(key, arrayValue).then(() => {
            const user = this.userLayer();
            return user !== undefined && user !== null && Array.isArray(user[key]) && JSON.stringify(user[key]) === JSON.stringify(arrayValue);
          }) });
          return;
        }
        if (this.spec(key).type === "bool") {
          if (this.sectionValue(key) === staged.value) return;
          plan.push({ key, run: () => this.scope.set(key, staged.value).then(() => {
            const user = this.userLayer();
            return user !== undefined && user !== null && user[key] === staged.value;
          }) });
          return;
        }
        const section = this.sectionValue(key);
        if (section === undefined || section === null) {
          if (staged.value === "") return;
        } else if (String(section) === String(staged.value)) return;
        plan.push({ key, run: () => this.scope.set(key, staged.value).then(() => {
          const user = this.userLayer();
          return user !== undefined && user !== null && user[key] === staged.value;
        }) });
      });
      return plan;
    };
    Form.prototype.shell = function () {
      const snapshot = this.snapshotOf();
      const plan = this.plan();
      return {
        available: snapshot.status === "ready",
        writable: snapshot.writable === true,
        dirty: plan.length > 0,
        invalid: plan.some((item) => item.run === undefined),
        saving: this.saving,
        failed: this.failed
      };
    };
    Form.prototype.projection = function () {
      const shell = this.shell();
      const result = { shell };
      FIELDS.forEach((f) => { result[f.key] = this.field(f.key); });
      return result;
    };
    Form.prototype.actions = function () {
      const self = this;
      return {
        edit: (key, raw) => { self.staged.set(key, parseFieldValue(self.spec(key), raw)); self.failed = false; self.publish(); },
        toggle: (key, checked) => { self.staged.set(key, { value: checked === true }); self.failed = false; self.publish(); },
        resetField: (key) => { self.staged.delete(key); self.failed = false; self.publish(); },
        discard: () => { if (self.staged.size === 0 && !self.failed) return; self.staged.clear(); self.failed = false; self.publish(); },
        save: async () => {
          const plan = self.plan();
          const runs = plan.map((item) => item.run).filter((r) => r !== undefined);
          if (plan.length === 0) { self.staged.clear(); self.failed = false; self.publish(); return; }
          if (self.saving || runs.length !== plan.length) return;
          self.saving = true; self.failed = false; self.publish();
          let landed = true;
          for (const run of runs) {
            const okRun = await run();
            if (!okRun) landed = false;
          }
          if (landed) {
            for (const item of plan) self.staged.delete(item.key);
          }
          self.saving = false; self.failed = !landed; self.publish();
        }
      };
    };

    // ---- 样式（对齐官方 plugin-card 风格与 Mem0 卡片，独立类名前缀）----
    const css = ".SCc_card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);border-radius:12px;list-style:none;transition:border-color .16s,background .16s}.SCc_card:hover{border-color:var(--dsw-alias-label-dimmed)}.SCc_cardOpen{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}.SCc_header{appearance:none;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;background:0 0;border:0;border-radius:12px;align-items:center;gap:12px;padding:14px 16px;display:flex}.SCc_header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.SCc_headText{flex-direction:column;flex:1;gap:4px;min-width:0;display:flex}.SCc_name{color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.4}.SCc_description{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.5}.SCc_pending{white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);border-radius:999px;flex:none;padding:1px 8px;font-size:11px;font-weight:500;line-height:17px}.SCc_chevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .16s}.SCc_chevronOpen{transform:rotate(180deg)}.SCc_body{border-top:1px solid var(--dsw-alias-border-l2);margin:0 16px;padding-bottom:8px}.SCc_readOnly{color:var(--dsw-alias-label-tertiary);margin:12px 0 0;font-size:12px;line-height:1.5}.SCc_groupTitle{margin:14px 0 2px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}.SCc_footer{border-top:1px solid var(--dsw-alias-border-l2);justify-content:flex-end;align-items:center;gap:8px;padding:12px 0 4px;display:flex}.SCc_failed{min-width:0;color:var(--dsw-alias-label-error);text-overflow:ellipsis;white-space:nowrap;flex:1;margin:0;font-size:12px;line-height:1.5;overflow:hidden}.SCc_discard,.SCc_save{appearance:none;font:inherit;cursor:pointer;border:1px solid #0000;border-radius:8px;padding:5px 14px;font-size:13px;line-height:1.5}.SCc_discard{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:0 0}.SCc_discard:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}.SCc_save{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}.SCc_discard:disabled,.SCc_save:disabled{opacity:.4;cursor:default}.SCc_discard:focus-visible,.SCc_save:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}.SCc_field{flex-direction:column;gap:6px;padding:12px 0;display:flex}.SCc_field+.SCc_field{border-top:1px solid var(--dsw-alias-border-l2)}.SCc_head{align-items:center;gap:8px;display:flex}.SCc_label{min-width:0;color:var(--dsw-alias-label-primary);flex:1;font-size:13px;font-weight:500;line-height:1.5}.SCc_badges{align-items:center;gap:8px;display:inline-flex}.SCc_badge{white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);border-radius:999px;padding:1px 8px;font-size:11px;font-weight:500;line-height:17px}.SCc_reset{font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;padding:0;font-size:12px;line-height:1.5}.SCc_reset:hover:not(:disabled){color:var(--dsw-alias-label-primary)}.SCc_reset:disabled{cursor:default}.SCc_reset:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.SCc_input{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);height:34px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 12px;font-size:13px;line-height:1.5;width:100%;box-sizing:border-box}.SCc_input:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none}.SCc_input:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}.SCc_inputInvalid{border:1px solid var(--dsw-alias-label-error);background:var(--dsw-alias-bg-layer-3);height:34px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 12px;font-size:13px;line-height:1.5;width:100%;box-sizing:border-box}.SCc_inputInvalid:focus-visible{outline:2px solid var(--dsw-alias-label-error);outline-offset:1px;border-color:var(--dsw-alias-label-error)}.SCc_invalid{color:var(--dsw-alias-label-error);margin:0;font-size:12px;line-height:1.5}.SCc_hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:1.5}.SCc_check{width:16px;height:16px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}.SCc_seg{display:inline-flex;gap:6px}.SCc_segBtn{appearance:none;font:inherit;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);border-radius:8px;padding:4px 12px;font-size:12px;line-height:1.5}.SCc_segBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}.SCc_segBtn:disabled{cursor:default;opacity:.5}.SCc_segActive{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-module-platform)}.SCc_h2{color:var(--dsw-alias-label-secondary);margin:12px 0 0;font-size:12px;font-weight:600;letter-spacing:.02em}.SCc_status{border-top:1px solid var(--dsw-alias-border-l2);padding:12px 0 4px}.SCc_statusTitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}.SCc_refresh{font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;margin-left:8px;font-size:12px;line-height:1.5}.SCc_statusEmpty{color:var(--dsw-alias-label-tertiary);margin:8px 0 0;font-size:12px;line-height:1.5}.SCc_statusList{margin:8px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}.SCc_statusOk{color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.5}.SCc_statusErr{color:var(--dsw-alias-label-error);font-size:12px;line-height:1.5}.SCc_lcLine{margin:10px 0 0;font-size:12px;line-height:1.6;display:flex;gap:8px}.SCc_lcKey{color:var(--dsw-alias-label-tertiary);flex:none}.SCc_lcVal{color:var(--dsw-alias-label-primary);min-width:0}.SCc_lcList{margin:6px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;max-height:220px;overflow:auto}.SCc_lcList[hidden]{display:none}.SCc_lcItem{margin:0}.SCc_lcLabel{align-items:center;gap:8px;cursor:pointer;padding:3px 0;font-size:13px;color:var(--dsw-alias-label-primary);display:flex}.SCc_lcLink{appearance:none;font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;margin-left:8px;padding:0;font-size:12px}.SCc_lcLink:hover{color:var(--dsw-alias-label-primary)}.SCc_lcNotice{min-width:0;color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;flex:1;margin:0;font-size:12px;line-height:1.5;overflow:hidden}@media (prefers-reduced-motion:reduce){.SCc_card,.SCc_header,.SCc_chevron,.SCc_chevronOpen,.SCc_discard,.SCc_save{transition:none}}.SCc_lcSec{padding:2px 0}.SCc_lcSecHead{display:flex;align-items:center;gap:8px;width:100%;padding:10px 16px;background:0 0;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer}.SCc_lcSecHead:hover{background:var(--dsw-alias-bg-module-platform)}.SCc_lcSecName{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}.SCc_lcCount{margin-left:auto;flex:none;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-module-platform);border-radius:999px;padding:1px 8px;font-variant-numeric:tabular-nums}.SCc_lcChev{width:14px;height:14px;flex:none;color:var(--dsw-alias-label-tertiary);transition:transform .16s}.SCc_lcChevOpen{transform:rotate(90deg)}.SCc_lcSecBody{padding:0 4px 8px}.SCc_lcEmpty{margin:0;padding:2px 12px 6px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}.SCc_lcDivider{height:1px;background:var(--dsw-alias-border-l2);margin:2px 16px}.SCc_lcRow{display:flex;align-items:center;gap:10px;height:30px;padding:0 10px;border-radius:7px}.SCc_lcRow:hover{background:var(--dsw-alias-bg-module-platform)}.SCc_lcName{min-width:0;font-size:13px;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.SCc_lcAge{margin-left:auto;flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}.SCc_lcActions{display:flex;align-items:center;gap:8px;justify-content:flex-end;padding:8px 12px 2px}";
    const tagId = "dsh-skill-curator/settings.css";
    if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-skill-curator";
      tag.dataset.pluginCss = tagId;
      tag.textContent = css;
      document.head.appendChild(tag);
    }

    // ---- 文案 ----
    const zh = {
      "card.title": "技能策展（Skill Curator）",
      "card.description": "每 N 轮对话后台自动评审会话，自主增删改 ~/.dsh/skills 下的 SKILL.md（写前必读、自动备份）",
      "card.statusOn": "开启",
      "card.statusOff": "关闭",
      "group.base": "基础",
      "group.review": "评审执行",
      "group.digest": "会话摘要",
      "group.protect": "保护名单",
      "group.lifecycle": "技能生命周期",
      "field.enabled": "自动评审",
      "field.skillNudgeInterval": "触发间隔（轮）",
      "field.notifyMode": "通知模式",
      "field.reviewProvider": "评审 Provider（空=跟随当前）",
      "field.reviewModel": "评审模型（空=跟随当前）",
      "field.reviewBaseUrl": "评审端点 base_url（OpenAI 兼容；空=不启用）",
      "field.reviewApiKey": "评审端点 api_key（与 base_url 成对）",
      "field.reviewTimeoutMs": "评审超时（毫秒）",
      "field.reviewRetryCount": "评审重试次数",
      "field.reviewRetryDelayMs": "重试退避基数（毫秒）",
      "field.digestTail": "保留全文的消息条数",
      "field.digestMaxChars": "摘要字符上限",
      "field.excludedSkills": "受保护的 skill（逗号分隔）",
      "field.staleDays": "多久未用标记为 stale（天）",
      "field.archiveDays": "多久未用够格归档（天）",
      "field.archiveEnabled": "允许自动归档",
      "hint.enabled": "关闭后不再自动触发后台评审",
      "hint.skillNudgeInterval": "多少轮真实对话触发一次（默认 3）",
      "hint.notifyMode": "off=静默；on=宿主日志摘要；verbose=含内容预览",
      "hint.reviewProvider": "评审子代理的 provider 覆盖，留空沿用主会话",
      "hint.reviewModel": "评审子代理的模型覆盖，与 Provider 成对使用",
      "hint.reviewBaseUrl": "自定义评审端点（如 http://host:port/v1），填了它与模型后评审走该端点；失败自动回退主模型",
      "hint.reviewApiKey": "自定义评审端点的 API Key（Bearer）；base_url 为空时忽略",
      "hint.reviewTimeoutMs": "评审子代理最长运行时间，超时自动终止（默认 15 分钟）",
      "hint.reviewRetryCount": "最终尝试因连接/端点类原因失败时的额外重试次数，0=不重试（默认 1）",
      "hint.reviewRetryDelayMs": "第 n 次重试的等待 = 基数 × n（默认 5000）",
      "hint.digestTail": "最近 N 条消息全文注入，更早的逐轮压缩",
      "hint.digestMaxChars": "注入评审子代理的摘要文本上限（默认 30000）",
      "hint.excludedSkills": "列入这里的 skill 评审绝不改动（默认空 = 库内全部可改），逗号分隔",
      "hint.staleDays": "按最后一次使用计算：skill 工具加载（含子代理），或直接读写／运行该技能目录；不是文件修改时间。",
      "hint.archiveDays": "归档 = 移到 skill-curator/archived/，可随时恢复，不会删除。",
      "hint.archiveEnabled": "默认关闭：只在评审报告里提示，不动磁盘。开启后超期技能会被移出技能库。",
      "unsaved": "有未保存修改",
      "overridden": "已覆盖",
      "reset": "重置",
      "invalid": "存在无效字段，请修正后再保存",
      "readOnly": "当前设置只读",
      "save": "保存",
      "saving": "保存中…",
      "discard": "放弃",
      "saveFailed": "保存失败，请重试",
      "status.title": "最近评审",
      "status.empty": "暂无评审记录",
      "status.error": "状态获取失败",
      "status.refresh": "刷新",
      "review.ok": "完成",
      "review.fail": "失败",
      "review.none": "无需保存",
      "review.session": "会话",
      "review.fallback": "已回退主模型",
      "lc.title": "技能生命周期",
      "lc.summary.idle": "没有够格归档的技能",
      "lc.summary.pending": "{n} 个技能够格归档",
      "lc.meta": "{total} 个技能 · 已归档 {archived}",
      "lc.summary.counts": "{d1} 天未用 {b} · {d2} 天够格 {c}",
      "lc.usage.idle": "{days} 天未用",
      "lc.usage.archive": "{days} 天够格归档",
      "lc.usage.days": "{n} 天",
      "lc.empty.archive": "暂无 —— 满 {days} 天才会出现在这里",
      "lc.usage.note": "「{s} 天未用」包含从未使用的超龄技能；「{a} 天够格」是它的子集。",
      "lc.usage.noteInverted": "注意：归档天数（{a}）小于未用天数（{s}），「够格归档」不是「未用」的子集——两组各按自己的阈值算。",
      "lc.loading": "加载中…",
      "lc.autoOff": "自动归档已关闭——下面只是建议，磁盘未动。",
      "lc.candidates": "够格归档（{n}）",
      "lc.selectAll": "全选",
      "lc.clearAll": "取消全选",
      "lc.archivePicked": "归档选中（{n}）",
      "lc.archiving": "归档中…",
      "lc.archivedN": "已归档 {n} 个",
      "lc.skippedN": "跳过 {n} 个",
      "lc.failedN": "失败 {n} 个",
      "lc.archivedNone": "没有需要归档的",
      "lc.archiveFailed": "归档失败",
      "lc.noneToArchive": "暂无够格归档的技能",
      "lc.pinned": "钉住",
      "lc.refresh": "刷新",
      "lc.lastPass": "上次检查",
      "lc.archivedGroup": "已归档",
      "lc.restorePicked": "恢复选中（{n}）",
      "lc.restoring": "恢复中…",
      "lc.restoredN": "已恢复 {n} 个",
      "lc.restoredNone": "没有需要恢复的",
      "lc.restoreFailed": "恢复失败"
    };
    const en = {
      "card.title": "Skill Curator",
      "card.description": "Background review after every N turns; edits, merges and prunes SKILL.md under ~/.dsh/skills (read-first, auto-backup)",
      "card.statusOn": "on",
      "card.statusOff": "off",
      "group.base": "Base",
      "group.review": "Review execution",
      "group.digest": "Session digest",
      "group.protect": "Protected skills",
      "group.lifecycle": "Skill lifecycle",
      "field.enabled": "Auto review",
      "field.skillNudgeInterval": "Trigger interval (turns)",
      "field.notifyMode": "Notify mode",
      "field.reviewProvider": "Review provider (empty = follow session)",
      "field.reviewModel": "Review model (empty = follow session)",
      "field.reviewBaseUrl": "Review endpoint base_url (OpenAI-compatible; empty = off)",
      "field.reviewApiKey": "Review endpoint api_key (pairs with base_url)",
      "field.reviewTimeoutMs": "Review timeout (ms)",
      "field.reviewRetryCount": "Review retry count",
      "field.reviewRetryDelayMs": "Retry backoff base (ms)",
      "field.digestTail": "Verbatim tail messages",
      "field.digestMaxChars": "Digest char cap",
      "field.excludedSkills": "Protected skills (comma separated)",
      "field.staleDays": "Mark stale after unused (days)",
      "field.archiveDays": "Archive-eligible after unused (days)",
      "field.archiveEnabled": "Allow automatic archiving",
      "hint.enabled": "Disable automatic background reviews",
      "hint.skillNudgeInterval": "Trigger a review every N real turns (default 3)",
      "hint.notifyMode": "off=quiet; on=host log summary; verbose=with content preview",
      "hint.reviewProvider": "Override review subagent provider; empty follows the main session",
      "hint.reviewModel": "Override review subagent model; pairs with provider",
      "hint.reviewBaseUrl": "Custom review endpoint (e.g. http://host:port/v1); with model set, reviews use it; falls back to the session model on failure",
      "hint.reviewApiKey": "API key (Bearer) for the custom review endpoint; ignored when base_url is empty",
      "hint.reviewTimeoutMs": "Max review subagent runtime before abort (default 15 min)",
      "hint.reviewRetryCount": "Extra retries when the final attempt dies on endpoint/connection failures; 0=off (default 1)",
      "hint.reviewRetryDelayMs": "n-th retry waits base × n ms (default 5000)",
      "hint.digestTail": "Inject the latest N messages verbatim; older turns compressed",
      "hint.digestMaxChars": "Max characters injected into the review subagent (default 30000)",
      "hint.excludedSkills": "Skills the reviewer must never touch (empty = the whole library is editable)",
      "hint.staleDays": "Counted from last use: a skill-tool load (subagents included), or reading/writing/running files inside the skill directory. Not file mtime.",
      "hint.archiveDays": "Archiving moves the skill to skill-curator/archived/; it is restorable and never deleted.",
      "hint.archiveEnabled": "Off by default: reviews only report. When on, overdue skills are moved out of the library.",
      "unsaved": "Unsaved changes",
      "overridden": "User override",
      "reset": "Reset",
      "invalid": "Some fields are invalid — fix them before saving",
      "readOnly": "Settings are read-only",
      "save": "Save",
      "saving": "Saving…",
      "discard": "Discard",
      "saveFailed": "Save failed, retry",
      "status.title": "Recent reviews",
      "status.empty": "No reviews yet",
      "status.error": "Failed to load status",
      "status.refresh": "Refresh",
      "review.ok": "done",
      "review.fail": "failed",
      "review.none": "nothing to save",
      "review.session": "session",
      "review.fallback": "fell back to session model",
      "lc.title": "Skill lifecycle",
      "lc.summary.idle": "No skills are due for archiving",
      "lc.summary.pending": "{n} skill(s) can be archived",
      "lc.meta": "{total} skills · {archived} archived",
      "lc.summary.counts": "unused {d1}d {b} · archiveable {d2}d {c}",
      "lc.usage.idle": "Unused for {days}+ days",
      "lc.usage.archive": "Archiveable at {days}+ days",
      "lc.usage.days": "{n}d",
      "lc.empty.archive": "Nothing yet — appears here at {days}+ days",
      "lc.usage.note": "\"{s}d unused\" includes never-used skills past the threshold; \"{a}d archiveable\" is its subset.",
      "lc.usage.noteInverted": "Note: archive threshold ({a}d) is below the unused threshold ({s}d), so archiveable is NOT a subset of unused — each bucket uses its own threshold.",
      "lc.loading": "loading…",
      "lc.autoOff": "Automatic archiving is off — these are suggestions only; nothing on disk moves.",
      "lc.candidates": "Due for archiving ({n})",
      "lc.selectAll": "Select all",
      "lc.clearAll": "Clear",
      "lc.archivePicked": "Archive selected ({n})",
      "lc.archiving": "Archiving…",
      "lc.archivedN": "archived {n}",
      "lc.skippedN": "skipped {n}",
      "lc.failedN": "failed {n}",
      "lc.archivedNone": "nothing to archive",
      "lc.archiveFailed": "Archive failed",
      "lc.noneToArchive": "No skills are due for archiving",
      "lc.pinned": "pinned",
      "lc.refresh": "refresh",
      "lc.lastPass": "Last checked",
      "lc.archivedGroup": "Archived",
      "lc.restorePicked": "Restore selected ({n})",
      "lc.restoring": "Restoring…",
      "lc.restoredN": "restored {n}",
      "lc.restoredNone": "nothing to restore",
      "lc.restoreFailed": "Restore failed"
    };
    const DICT = { zh, en };

    // ---- 字段行（对齐 Mem0 卡片：纵向 field + head/badge/reset + 控件 + hint）----
    function FieldRow(props) {
      const t = props.t;
      const id = "plugin-config-dsh-skill-curator-" + props.idKey;
      const head = jsxs("div", { className: "SCc_head", children: [
        jsx("label", { className: "SCc_label", htmlFor: id, children: t(props.labelKey) }),
        props.overridden ? jsxs("span", { className: "SCc_badges", children: [
          jsx("span", { className: "SCc_badge", children: t("overridden") }),
          jsx("button", { type: "button", className: "SCc_reset", disabled: props.disabled, onClick: props.onReset, children: t("reset") })
        ] }) : null
      ] });
      if (props.kind === "bool") {
        return jsxs("div", { className: "SCc_field", children: [
          head,
          jsxs("div", { className: "SCc_head", children: [
            jsx("input", { type: "checkbox", className: "SCc_check", id: id, checked: props.checked === true, disabled: props.disabled, onChange: (e) => props.onToggle(e.target.checked) }),
            jsx("p", { className: "SCc_hint", children: t(props.hintKey) })
          ] })
        ] });
      }
      if (props.kind === "enum") {
        const current = props.text || "on";
        return jsxs("div", { className: "SCc_field", children: [
          head,
          jsxs("div", { className: "SCc_head", children: [
            jsx("div", { className: "SCc_seg", children: ENUM_OPTIONS.map((v) => jsx("button", {
              type: "button",
              key: v,
              className: current === v ? "SCc_segActive" : "SCc_segBtn",
              disabled: props.disabled,
              onClick: () => props.onEdit(v),
              children: v
            })) }),
            jsx("p", { className: "SCc_hint", children: t(props.hintKey) })
          ] })
        ] });
      }
      const inputClass = props.invalid ? "SCc_inputInvalid" : "SCc_input";
      return jsxs("div", { className: "SCc_field", children: [
        head,
        jsx("input", {
          className: inputClass,
          id: id,
          type: "text",
          value: props.text || "",
          disabled: props.disabled,
          onInput: (e) => props.onEdit(e.target.value),
          onKeyDown: (e) => { if (e.key === "Enter") props.onSubmit(); }
        }),
        props.invalid ? jsx("p", { className: "SCc_invalid", children: t("invalid") }) : null,
        jsx("p", { className: "SCc_hint", children: t(props.hintKey) })
      ] });
    }

    function StatusPanel(props) {
      const t = props.t;
      const [status, setStatus] = useState(null);
      useEffect(() => {
        let alive = true;
        const load = () => {
          fetch("/api/skill-curator/status", { headers: { accept: "application/json" } })
            .then((r) => r.json())
            .then((data) => { if (alive) setStatus(data && data.ok ? data : { error: true }); })
            .catch(() => { if (alive) setStatus({ error: true }); });
        };
        load();
        const timer = setInterval(load, 30000);
        return () => { alive = false; clearInterval(timer); };
      }, []);
      const reviews = status && !status.error && status.reviews ? status.reviews : [];
      return jsxs("div", { className: "SCc_status", children: [
        jsxs("p", { children: [
          jsx("span", { className: "SCc_statusTitle", children: t("status.title") }),
          jsx("button", { type: "button", className: "SCc_refresh", onClick: () => { fetch("/api/skill-curator/status", { headers: { accept: "application/json" } }).then((r) => r.json()).then((d) => setStatus(d && d.ok ? d : { error: true })).catch(() => setStatus({ error: true })); }, children: t("status.refresh") })
        ] }),
        status && status.error ? jsx("p", { className: "SCc_statusEmpty", children: t("status.error") }) :
          reviews.length === 0 ? jsx("p", { className: "SCc_statusEmpty", children: t("status.empty") }) :
          jsx("ul", { className: "SCc_statusList", children: reviews.map((r, i) => {
            const label = r.ok ? t("review.ok") : t("review.fail");
            // 失败时展示真实原因（error/diagnostic），绝不显示「无需保存」
            const action = r.ok
              ? (r.actions && r.actions.length > 0 ? String(r.actions[0]).slice(0, 120) : t("review.none"))
              : (String(r.error || r.diagnostic || "").slice(0, 120) || t("review.fail"));
            const mark = r.fallback ? " ⚠️" + t("review.fallback") : "";
            return jsx("li", { key: i, className: r.ok ? "SCc_statusOk" : "SCc_statusErr", children: "[" + label + "]" + mark + " " + action + (r.sessionId ? " · " + t("review.session") + " " + String(r.sessionId) : "") });
          }) })
      ] });
    }

    // ---- 技能生命周期面板（独立 plugins.item 条目，不挤进设置卡）----
    // 为什么做成独立条目而不是塞进「技能策展」卡：设置卡已 5 组字段 + 评审面板，
    // 再挂一块只会越滚越长（发哥明确否掉）。plugins.item 是 **list 槽**，
    // 每个注册项各自一行、点进去是自己的详情页（plugin-manager:3725-3728 定义、
    // :3384 渲染），所以这是一个完全独立的入口。
    function LifecyclePanel(props) {
      const t = props.t;
      // __debug 只给 client-smoke 用：桩化 useState 无法驱动 fetch→setStatus 的
      // 异步回流，也点不开折叠面板，不加注入点就只能测到「折叠态标题」，
      // 删掉整块渲染也全绿（2026-10-20 踩过）。生产路径永不传该 prop。
      // 注意：取值在渲染期从 props 派生，不依赖 useState 的返回值 ——
      // smoke 的展开态夹具会改写部分 hook 的初值（首个 useState 恒 true），
      // 靠 init 注入会和真机行为对不上。
      // 只认显式握手 __smoke:true：真值判断会让别人传个 __debug:{} 就打开注入模式，
      // 面板会永久停在「加载中…」并吞掉 fetch 回来的数据。
      const debug = props.__debug && props.__debug.__smoke === true ? props.__debug : null;
      const [openState, setOpen] = useState(false);
      const open = debug ? debug.open !== false : openState;
      const [statusState, setStatus] = useState(null);
      const status = debug ? debug.status || null : statusState;
      const [selected, setSelected] = useState({});
      const [notice, setNotice] = useState(null);
      const [busy, setBusy] = useState(false);
      // 恢复区独立选中集（与「够格归档」互不干扰：两个区可以同时有勾选）
      const [restorePick, setRestorePick] = useState({});
      const [restoreBusy, setRestoreBusy] = useState(false);
      // 三组年龄视图各自的展开状态（默认收起：80+ 个名字铺开会淹掉面板）
      const [openUsage, setOpenUsage] = useState({});

      const load = () => {
        fetch("/api/skill-curator/status", { headers: { accept: "application/json" } })
          .then((r) => r.json())
          .then((data) => setStatus(data && data.ok ? data : { error: true }))
          .catch(() => setStatus({ error: true }));
      };
      useEffect(() => { load(); }, []);

      // 三组年龄数字的一句话摘要：列表页那一行与详情页标题共用。
      // 阈值来自 status.lifecycle.usage（跟随设置），文案里不写死 30/90。
      // 统一数值判定。真正要防的是 **Number() 强制转换**：它把 null/""/false 变成 0，
      // 面板会渲染成「0 天未用」。注意 Number.isFinite("14") 本来就是 false
      // （会放过字符串的是全局 isFinite），这里的 typeof 只是把「只接受 number」
      // 在代码里写显式，行为与单用 Number.isFinite 等价。
      const isNum = (v) => typeof v === "number" && Number.isFinite(v);

      const summarizeUsage = (snap) => {
        const u = snap && snap.usage;
        if (!u || !Array.isArray(u.neverUsed) || !Array.isArray(u.idle) || !Array.isArray(u.archiveable)) return null;
        // 阈值必须是数字：旧版/半旧版 status 可能只有桶没有阈值，拼出 "undefined 天未用" 比不显示更糟
        if (!isNum(u.staleDays) || !isNum(u.archiveDays)) return null;
        return t("lc.summary.counts")
          .replace("{d1}", String(u.staleDays))
          .replace("{b}", String(u.idle.length))
          .replace("{d2}", String(u.archiveDays))
          .replace("{c}", String(u.archiveable.length));
      };

      // 详情卡头部的次要信息：总技能数 + 已归档（+ 钉住）。
      const headerMeta = () => {
        if (!status) return t("lc.loading");
        if (status.error) return t("status.error");
        const total = count("active") + count("stale") + count("archived");
        const parts = [t("lc.meta").replace("{total}", String(total)).replace("{archived}", String(count("archived")))];
        if (count("pinned") > 0) parts.push(t("lc.pinned") + " " + count("pinned"));
        return parts.join(" · ");
      };

      if (props.view === "summary") {
        // 首帧/失败必须说清楚：把「还没拿到」说成「没有够格归档」等于谎报平安
        if (!status) return t("lc.loading");
        if (status.error) return t("status.error");
        const lc = status && !status.error ? status.lifecycle : null;
        const line = summarizeUsage(lc);
        if (line) return line;
        // 兼容旧版 status（没有 usage 字段）：退回「有没有够格归档」一句话。
        const n = lc && Array.isArray(lc.wouldArchive) ? lc.wouldArchive.length : 0;
        return n > 0 ? t("lc.summary.pending").replace("{n}", String(n)) : t("lc.summary.idle");
      }

      const err = !status || status.error;
      const lc = status && !status.error ? status.lifecycle : null;
      const count = (key) => (lc && Array.isArray(lc[key]) ? lc[key].length : 0);
      // 归档候选必须与「够格归档」分组**同源**：分组读 usage.archiveable（现算），
      // wouldArchive 是状态机快照（要等下一轮评审才刷新）。两处用不同数据源，
      // 就会出现「分组说 3 个 / 下面说暂无」的矛盾。usage 缺失时才退回旧字段。
      const candidates = lc && lc.usage && Array.isArray(lc.usage.archiveable)
        ? lc.usage.archiveable.map((x) => x.name)
        : (lc && Array.isArray(lc.wouldArchive) ? lc.wouldArchive : []);
      const picked = candidates.filter((n) => selected[n] === true);
      const allPicked = candidates.length > 0 && picked.length === candidates.length;

      const toggleOne = (name) => setSelected((prev) => {
        const next = Object.assign({}, prev);
        if (next[name]) delete next[name]; else next[name] = true;
        return next;
      });
      const toggleAll = () => {
        if (allPicked) { setSelected({}); return; }
        const next = {};
        for (const n of candidates) next[n] = true;
        setSelected(next);
      };

      const archivePicked = () => {
        if (busy || picked.length === 0) return;
        setBusy(true);
        setNotice(t("lc.archiving"));
        fetch("/api/skill-curator/archive", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ names: picked })
        })
          .then((r) => r.json())
          .then((res) => {
            if (res && res.ok) {
              // 人话：只说结果，不吐 JSON。
              const parts = [];
              if (res.archived && res.archived.length) parts.push(t("lc.archivedN").replace("{n}", String(res.archived.length)));
              if (res.skipped && res.skipped.length) parts.push(t("lc.skippedN").replace("{n}", String(res.skipped.length)));
              if (res.failed && res.failed.length) parts.push(t("lc.failedN").replace("{n}", String(res.failed.length)));
              setNotice(parts.join(" · ") || t("lc.archivedNone"));
              setSelected({});
              load();
            } else {
              setNotice(t("lc.archiveFailed") + "：" + String((res && res.error) || "unknown"));
            }
          })
          .catch((e) => setNotice(t("lc.archiveFailed") + "：" + String((e && e.message) || e)))
          .then(() => setBusy(false));
      };

      // 一个可折叠分区：整行可点（chevron + 名称 + 数量胶囊），名单用 hidden 控制可见性。
      // 名单节点**始终**在树里 —— 否则「删掉整块渲染」类回归只能测到标题（踩过）。
      const section = (key, titleKey, count, body, opts = {}) => {
        const open = debug && debug.openUsage
          ? debug.openUsage[key] === true
          : openUsage[key] === true;
        return jsxs("div", { className: "SCc_lcSec", children: [
          jsxs("button", {
            type: "button",
            className: "SCc_lcSecHead",
            onClick: () => setOpenUsage((prev) => Object.assign({}, prev, { [key]: !open })),
            children: [
              jsx("svg", {
                className: open ? "SCc_lcChev SCc_lcChevOpen" : "SCc_lcChev",
                viewBox: "0 0 16 16", fill: "none",
                children: jsx("path", { d: "M6 3.5 10.5 8 6 12.5", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" })
              }),
              jsx("span", { className: "SCc_lcSecName", children: t(titleKey).replace("{days}", String(opts.days === undefined ? "" : opts.days)) }),
              jsx("span", { className: "SCc_lcCount", children: String(count) })
            ]
          }),
          jsx("div", { className: "SCc_lcSecBody", children: body(open) })
        ] });
      };

      const ageLabel = (days) => t("lc.usage.days").replace("{n}", String(days));

      // 三个分区按顺序拼，之间加分隔线；旧版 status（无 usage）或缺阈值时整段不渲染。
      const sections = () => {
        const u = lc && lc.usage;
        const out = [];
        if (u && isNum(u.staleDays) && Array.isArray(u.idle)) {
          out.push(section("idle", "lc.usage.idle", u.idle.length, (open) => (
            u.idle.length === 0 ? null : jsx("ul", { className: "SCc_lcList SCc_lcUsage", hidden: !open, children: u.idle.map(rowOf) })
          ), { days: u.staleDays }));
        }
        if (u && isNum(u.archiveDays) && Array.isArray(u.archiveable)) {
          const rows = u.archiveable.map((it) => ({ name: it.name, days: it.days }));
          out.push(section("archiveable", "lc.usage.archive", rows.length, (open) => jsx("div", { children: [
            rows.length === 0
              ? jsx("p", { className: "SCc_lcEmpty", children: t("lc.empty.archive").replace("{days}", String(u.archiveDays)) })
              : jsx("ul", { className: "SCc_lcList SCc_lcUsage", hidden: !open, children: rows.map((it) => jsxs("li", { className: "SCc_lcItem SCc_lcRow", children: [
                  jsx("input", { type: "checkbox", className: "SCc_check", checked: selected[it.name] === true, disabled: busy, onChange: () => toggleOne(it.name) }),
                  jsx("span", { className: "SCc_lcName", children: it.name }),
                  jsx("span", { className: "SCc_lcAge", children: it.days > 0 ? ageLabel(it.days) : "" })
                ] }, it.name)) }),
            rows.length === 0 ? null : jsxs("div", { className: "SCc_lcActions", children: [
              jsx("button", { type: "button", className: "SCc_lcLink", onClick: toggleAll, children: allPicked ? t("lc.clearAll") : t("lc.selectAll") }),
              jsx("button", { type: "button", className: "SCc_save", disabled: busy || picked.length === 0, onClick: archivePicked, children: busy ? t("lc.archiving") : t("lc.archivePicked").replace("{n}", String(picked.length)) })
            ] })
          ] }), { days: u.archiveDays }));
        }
        if (restoreNames.length > 0) {
          out.push(section("archived", "lc.archivedGroup", restoreNames.length, (open) => jsx("div", { children: [
            jsx("ul", { className: "SCc_lcList", hidden: !open, children: restoreNames.map((name) => jsxs("li", { className: "SCc_lcItem SCc_lcRow", children: [
              jsx("input", { type: "checkbox", className: "SCc_check", checked: restorePick[name] === true, disabled: restoreBusy, onChange: () => toggleRestoreOne(name) }),
              jsx("span", { className: "SCc_lcName", children: name })
            ] }, name)) }),
            jsxs("div", { className: "SCc_lcActions", children: [
              jsx("button", { type: "button", className: "SCc_discard", disabled: restoreBusy || restorePickedList.length === 0, onClick: doRestore, children: restoreBusy ? t("lc.restoring") : t("lc.restorePicked").replace("{n}", String(restorePickedList.length)) })
            ] })
          ] })));
        }
        return out.flatMap((node, idx) => (idx === 0 ? [node] : [jsx("div", { key: "d" + idx, className: "SCc_lcDivider" }), node]));
      };
      const rowOf = (it) => jsxs("li", { className: "SCc_lcItem SCc_lcRow", children: [
        jsx("span", { className: "SCc_lcName", children: it.name }),
        jsx("span", { className: "SCc_lcAge", children: it.days > 0 ? ageLabel(it.days) : "" })
      ] }, it.name);

      // 说明文案必须与真实阈值一致：设置层 staleDays / archiveDays 各自独立
      // （min 1 / max 3650），archive < stale 的倒置是能配出来的 —— 那种配置下
      // 「M 天够格是 N 天未用的子集」是假话（会出现"够格 12 个 / 未用 0 个"）。
      const usageNote = () => {
        const u = lc && lc.usage;
        if (!u || !isNum(u.staleDays) || !isNum(u.archiveDays)) return null;
        const key = u.archiveDays >= u.staleDays ? "lc.usage.note" : "lc.usage.noteInverted";
        return jsx("p", { className: "SCc_hint", children: t(key).replace("{s}", String(u.staleDays)).replace("{a}", String(u.archiveDays)) });
      };

      const restoreNames = lc && Array.isArray(lc.archived) ? lc.archived : [];
      const restorePickedList = restoreNames.filter((n) => restorePick[n] === true);
      const toggleRestoreOne = (name) => setRestorePick((prev) => {
        const next = Object.assign({}, prev);
        if (next[name]) delete next[name]; else next[name] = true;
        return next;
      });
      const doRestore = () => {
        if (restoreBusy || restorePickedList.length === 0) return;
        setRestoreBusy(true);
        // 恢复与归档共用一条消息位：用户只关心"刚才那一拨的结果"。
        setNotice(t("lc.restoring"));
        fetch("/api/skill-curator/restore", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ names: restorePickedList })
        })
          .then((r) => r.json())
          .then((res) => {
            if (res && res.ok) {
              const parts = [];
              if (res.restored && res.restored.length) parts.push(t("lc.restoredN").replace("{n}", String(res.restored.length)));
              if (res.skipped && res.skipped.length) parts.push(t("lc.skippedN").replace("{n}", String(res.skipped.length)));
              if (res.failed && res.failed.length) parts.push(t("lc.failedN").replace("{n}", String(res.failed.length)));
              setNotice(parts.join(" · ") || t("lc.restoredNone"));
              setRestorePick({});
              load();
            } else {
              setNotice(t("lc.restoreFailed") + "：" + String((res && res.error) || "unknown"));
            }
          })
          .catch((e) => setNotice(t("lc.restoreFailed") + "：" + String((e && e.message) || e)))
          .then(() => setRestoreBusy(false));
      };

      return jsxs("div", { className: open ? "SCc_card SCc_cardOpen" : "SCc_card", children: [
        jsx("button", { type: "button", className: "SCc_header", onClick: () => setOpen(!open), children: [
          jsxs("span", { className: "SCc_headText", children: [
            jsx("span", { className: "SCc_name", children: t("lc.title") }),
            jsx("span", { className: "SCc_description", children: headerMeta() })
          ] }),
          jsx("svg", {
            width: "14", height: "14", viewBox: "0 0 14 14", fill: "none", xmlns: "http://www.w3.org/2000/svg",
            className: open ? "SCc_chevron SCc_chevronOpen" : "SCc_chevron",
            children: jsx("path", { d: "M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.58435 9.61756 6.44405 9.46883 6.25 9.29785C6.05595 9.46883 5.81172 9.46883 5.55843 9.29785C5.30273 9.13382 5.38497 9.07248 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.74023 8.24849 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.12709 8.48703 7.20124 8.42195 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z", fill: "currentColor" })
          })
        ] }),
        open ? jsxs("div", { className: "SCc_body", children: [
          // 与 header 口径一致：没拿到数据说"加载中"，拿到了但失败才说"状态获取失败"
          err ? jsx("p", { className: "SCc_statusEmpty", children: status ? t("status.error") : t("lc.loading") }) : jsxs("div", { children: [
            status && status.archiveEnabled === false
              ? jsx("p", { className: "SCc_hint", children: t("lc.autoOff") })
              : null,
            notice
              ? jsx("p", { className: busy || restoreBusy ? "SCc_hint" : "SCc_lcNotice", role: "status", children: notice })
              : null,
            sections(),
            usageNote(),
            jsxs("p", { className: "SCc_hint", children: [
              lc && lc.lastPassAt ? t("lc.lastPass") + "：" + new Date(lc.lastPassAt).toLocaleString() : "",
              jsx("button", { type: "button", className: "SCc_lcLink", onClick: load, children: t("lc.refresh") })
            ] })
          ] })
        ] }) : null
      ] });
    }

    function SkillCuratorCard(props) {
      const t = props.t;
      // slot 框架契约：注册的 hooks 键转成 use<Name> observable hook
      //（hooks: {curator: store} → props.useCurator(selector)），不是 props.hooks.curator。
      // 注意：hooks 必须在任何 return 之前无条件调用——条件早退会让两次渲染的 hook
      // 数量不同，React 直接抛 "Rendered fewer hooks than expected"（审计第六路盲区）。
      const state = props.useCurator((snapshot) => snapshot);
      const [open, setOpen] = useState(false);
      // plugins.item 是 list 槽：列表页按 view="summary" 索取一行摘要，详情页才渲染完整表单。
      if (props.view === "summary") return t("card.description");
      const shell = state.shell || {};
      const fields = {};
      for (const f of FIELDS) fields[f.key] = state[f.key] || {};
      const disabled = !shell.writable || shell.saving;
      // 对齐 Mem0 卡：未改动/无效/保存中都禁用保存（初始态按钮置灰）
      const blocked = !shell.dirty || shell.saving || shell.invalid;
      const enabledNow = fields.enabled.stagedBool !== undefined ? fields.enabled.stagedBool === true : (state.enabled ? state.enabled.stagedBool === true : false);
      return jsxs("div", { className: open ? "SCc_card SCc_cardOpen" : "SCc_card", children: [
        jsx("button", { type: "button", className: "SCc_header", onClick: () => setOpen(!open), children: [
          jsxs("span", { className: "SCc_headText", children: [
            jsx("span", { className: "SCc_name", children: t("card.title") }),
            jsx("span", { className: "SCc_description", children: (enabledNow ? t("card.statusOn") : t("card.statusOff")) + " · " + t("card.description") })
          ] }),
          shell.dirty ? jsx("span", { className: "SCc_pending", children: t("unsaved") }) : null,
          jsx("svg", {
            width: "14", height: "14", viewBox: "0 0 14 14", fill: "none", xmlns: "http://www.w3.org/2000/svg",
            className: open ? "SCc_chevron SCc_chevronOpen" : "SCc_chevron",
            children: jsx("path", { d: "M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.58435 9.61756 6.44405 9.46883 6.25 9.29785C6.05595 9.46883 5.81172 9.46883 5.55843 9.29785C5.30273 9.13382 5.38497 9.07248 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.74023 8.24849 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.12709 8.48703 7.20124 8.42195 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z", fill: "currentColor" })
          })
        ] }),
        open ? jsxs("div", { className: "SCc_body", children: [
          !shell.writable ? jsx("p", { className: "SCc_readOnly", role: "status", children: t("readOnly") }) : null,
          GROUPS.map((group) => jsxs("div", { key: group.titleKey, children: [
            jsx("p", { className: "SCc_groupTitle", children: t(group.titleKey) }),
            group.keys.map((key) => {
              const spec = FIELDS.find((f) => f.key === key);
              const field = fields[key];
              return jsx(FieldRow, {
                key: key, t: t, idKey: key, kind: spec.type,
                labelKey: "field." + key, hintKey: "hint." + key,
                text: field.stagedText, checked: field.stagedBool,
                overridden: field.overridden, invalid: field.invalid,
                disabled,
                onEdit: (raw) => props.edit(key, raw),
                onToggle: (checked) => props.toggle(key, checked),
                onReset: () => props.resetField(key),
                onSubmit: () => { if (!shell.saving) props.save(); }
              });
            })
          ] })),
          jsxs("div", { className: "SCc_footer", children: [
            shell.failed ? jsx("p", { className: "SCc_failed", role: "status", children: t("saveFailed") }) : null,
            jsx("button", { type: "button", className: "SCc_discard", disabled: !shell.dirty || shell.saving, onClick: props.discard, children: t("discard") }),
            jsx("button", { type: "button", className: "SCc_save", title: shell.invalid ? t("invalid") : undefined, disabled: blocked, onClick: props.save, children: t(shell.saving ? "saving" : "save") })
          ] }),
          jsx(StatusPanel, { t: t })
        ] }) : null
      ] });
    }

    // ---- 插件 apply ----
    // 0.1.7 契约：settingsScope 服务与 "settings.plugin.item"（keyed）槽位均已移除。
    //   - 设置作用域改由 configForms.get(ns) 提供（与旧 settingsScope 同形：
    //     getSnapshot/subscribe/set/unset，快照多出 base/revision/mode 字段）；
    //   - 卡片注册进 "plugins.item"（list 槽：需 id / order / label thunk），
    //     并包在 configForms.whileServed([NS], …) 里——宿主开始服务本命名空间
    //     （说明 Config 已导出且插件已挂载）才注册，停用时自动摘除。
    const injectServices = ["slots", "locale", "configForms"];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, DICT), "dsh-skill-curator: dictionaries");
      const t = ctx.locale.bind(NS);
      const form = new Form(ctx.configForms.get(NS));
      ctx.effect(() => form.scope.subscribe(() => form.publish()), "dsh-skill-curator: scope-follow");
      ctx.effect(
        () => ctx.configForms.whileServed([NS], () => ctx.slots.inject("plugins.item",
          () => ctx.slots.register({
            name: "plugins.item",
            id: NS,
            order: 30,
            label: () => t("card.title"),
            locale: NS,
            inject: () => ({
              hooks: { curator: form.store },
              ...form.actions()
            })
          }, SkillCuratorCard))),
        "dsh-skill-curator: card registration"
      );
      // 第二个 plugins.item 条目：技能生命周期面板（独立一行、独立详情页）。
      // 不塞进上面那张卡：设置卡已 5 组字段 + 评审面板，再挂一块只会越滚越长。
      // 同一个 whileServed 门（namespace 被服务时才出现），order 排在主卡之后。
      ctx.effect(
        () => ctx.configForms.whileServed([NS], () => ctx.slots.inject("plugins.item",
          () => ctx.slots.register({
            name: "plugins.item",
            id: NS + "-lifecycle",
            order: 31,
            label: () => t("lc.title"),
            locale: NS
          }, LifecyclePanel))),
        "dsh-skill-curator: lifecycle panel registration"
      );
    }

    exports.apply = apply;
    exports.inject = injectServices;
    return module.exports;
  }
});