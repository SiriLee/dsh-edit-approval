# dsh-edit-approval

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供**先询问后执行**的审批：`write` / `edit` 落盘前弹出红绿行级 diff，`bash` 命令执行前弹出审批面板。编辑与命令两扇门各有总开关，位于侧栏「插件」面板里本插件的页面上。

> **兼容性：本项目不声明 DSH 适配范围。** 不写 `engines.dsh`，也不声明 `@deepseek-ai/dsh-*` peer 依赖，因此任何 DSH 版本都会默认准入。实际只在 **DSH `0.4.0-rc.1`** 上验证过；其他版本可能静默失效。请自行 pin 住可用的 DSH 版本，升级 DSH 后先实测再用。

## 安装

```sh
dsh plugin --profile web add dsh-edit-approval
```

装完重启 `dsh web`（`--profile web`）生效。本地 checkout 可用 `dsh plugin --profile web add /path/to/dsh-edit-approval`。

## 行为

- **编辑审批（默认开）**：拦截 `write` / `edit`，读取当前文件并按工具语义重建拟写入内容，用 jsdiff 生成与 harness 结果卡片同源的行级 diff，经 `tools/pre-execute` 返回 `{ kind: 'ask', reason }`。审批面板由浏览器半增强为红绿逐行显示，长 diff 可折叠，审批结束后焦点回到输入框。
- **命令审批（默认关）**：拦截 `bash`，面板显示 agent 的描述与原生命令行。空白归一化后的前缀命中 `bashAllow` 时放行；沙箱提权调用（带 `sandbox_permissions` + `justification`）交给沙箱自己的审批，不重复询问。
- **会话策略**：`never`（全权会话）下两扇门都经 `next()` 委托，不产生会被自动拒绝的 `ask`。
- 审批面板的 HTML 形状：客户端半依赖 `[data-approval-key]` / `[data-approval-scroll]` 与按内容定位的 headline，这**不是** DSH 的对外契约，DSH 改动 UI 时可能静默失效。
- `str_replace_editor` 默认不拦截（自 DSH 0.1.3 起不是默认工具）；加进 `editTools` 即可启用。

## 配置

本插件的配置是 profile 里的一个条目（bundle patch 插入的 `dsh-edit-approval` 行）。两个总开关是 `.volatile()` 字段，可在插件页面上实时切换；其余字段写进 profile 的 `cordis.patch.yml`，在条目加载时读取：

```yaml
# profile 的 cordis.patch.yml
- id: dsh-edit-approval
  name: dsh-edit-approval
  config:
    editEnabled: false
    bashEnabled: true
    editMinDiffLines: 2
    bashAllow:
      - git status
```

| 键 | 默认 | 位置 | 说明 |
| --- | --- | --- | --- |
| `editEnabled` | `true` | 插件页面 | 编辑审批总开关 |
| `bashEnabled` | `false` | 插件页面 | 命令审批总开关 |
| `editTools` | `['write','edit']` | profile 文件 | 被拦截的写类工具名 |
| `editMinDiffLines` | `0` | profile 文件 | 改动达到至少这么多行才询问 |
| `editIncludeCreate` | `true` | profile 文件 | 新建文件是否询问 |
| `editIncludeDelete` | `true` | profile 文件 | 清空 / 置空文件是否询问 |
| `bashTools` | `['bash']` | profile 文件 | 被拦截的命令类工具名 |
| `bashAllow` | `[]` | profile 文件 | 始终放行的命令前缀（空白归一化） |

`0.7.0` 起不再提供 `/approval-edit`、`/approval-bash` 命令——请使用插件页面的开关。

## 开发

```sh
npm install
npm run typecheck
npm test          # vitest：diff / guards / config / integration / client
npm run build     # scripts/build.mjs：lib/index.js + lib/client.js + .d.ts
npm run check     # typecheck + test + build
```

发布走 `.github/workflows/publish.yml`（npm Trusted Publishing，推送 `v<version>` tag 触发）。

## 许可

[MIT](LICENSE)
