# Obsidian Kimi Batch

把 Obsidian 笔记作为任务载体，提交到 Kimi Batch API，并在结果可获取时自动下载、回填到原笔记。插件面向长文本设计、分析和源码审阅等异步任务，提交后可以继续写作或关闭 Obsidian，不需要一直等待。

- 源码工程名：`obsidian-kimi-batch`
- Obsidian 插件 ID：`kimi-batch`
- 插件显示名：`Kimi Batch`
- 当前版本：`0.1.0`
- 许可证：Apache-2.0
- 运行环境：Obsidian Desktop `>= 1.5.0`
- GitHub：<https://github.com/uyunsky/obsidian-kimi-batch>

## 功能

- 用预置模板创建 Batch 笔记，提示词和结果区由 HTML 标记托管。
- 提交当前笔记到 Kimi Batch API，自动写回 `batch_id`、状态和计划获取时间。
- 到达计划时间后自动查询、下载并回填结果；手动刷新随时可用。
- Obsidian 重启、窗口重新获得焦点、系统恢复联网后自动补查到期任务。
- 右侧任务控制台集中展示当前笔记、待处理任务和最近完成记录。
- 状态栏显示当前笔记状态，命令面板和 Ribbon 提供快捷入口。
- 在提示词中使用 `@` 引用本机 Markdown、HTML、源码文件、目录或 Glob。
- 上传前预览引用文件、体积、跳过项和隐私范围。
- 使用 `result_fetched_at` 做幂等标记，避免重启后重复回填。

## 安装

### 手动安装

1. 执行 `npm install && npm run build`，或在 [GitHub Release](https://github.com/uyunsky/obsidian-kimi-batch/releases) 下载发布包。
2. 在 vault 中创建目录：`.obsidian/plugins/kimi-batch/`。
3. 把 `main.js`、`manifest.json`、`styles.css` 复制到该目录。
4. 重新加载 Obsidian，在「设置 → 第三方插件」中启用 `Kimi Batch`。

### 配置 API Key

推荐使用环境变量：

```bash
export MOONSHOT_API_KEY="sk-..."
```

也可以在「设置 → 第三方插件 → Kimi Batch」中填写 API Key。环境变量存在时优先使用环境变量。插件设置中的 Key 会以明文写入插件目录的 `data.json`，不要把该文件同步到公开仓库。

默认配置：

| 项目 | 默认值 |
|------|--------|
| Base URL | `https://api.moonshot.cn/v1` |
| 模型 | `kimi-k3.1-pro` |
| 完成窗口 | `24h` |
| 到期缓冲 | 5 分钟 |
| 自动获取 | 开启 |

## 使用

### 提交任务

1. 执行命令 `Kimi Batch: 创建 Batch 笔记`。
2. 在 `<!-- kimi-prompt-start -->` 和 `<!-- kimi-prompt-end -->` 之间填写提示词。
3. 执行 `Kimi Batch: 提交当前笔记`。
4. 检查提交弹窗中的模型、完成窗口、引用文件和计划获取时间。
5. 确认后任务进入后台处理，结果只会写入 `kimi-result-start/end` 标记区。

可用命令：

- `Kimi Batch: 创建 Batch 笔记`
- `Kimi Batch: 提交当前笔记`
- `Kimi Batch: 获取当前笔记结果`
- `Kimi Batch: 打开任务控制台`
- `Kimi Batch: 查看日志`
- `Kimi Batch: 测试 Kimi 连接`

### 关机后重新打开 Obsidian

可以自动补查。插件在 `workspace.onLayoutReady()` 后扫描所有 `kimi_batch: true` 的笔记：

- 如果 `scheduled_fetch` 已到期，立即查询 Batch 状态；已完成则下载并回填。
- 如果还没到期，恢复倒计时和定时任务。
- 已有 `result_fetched_at` 的任务跳过自动回填，避免重复覆盖。
- 启动补查最多同时处理 2 个任务，其余排队。

Obsidian 关闭期间插件不会运行，因此结果不会在关机时凭空写入；下次打开 Obsidian 后会自动补查。系统休眠后重新唤醒时，插件也会在窗口获得焦点、恢复联网或可见性变化时检查到期任务。

### 结果回填与幂等

成功回填后写入：

```yaml
status: completed
output_file_id: file_xxx
result_fetched_at: 2026-11-29T12:05:00.000Z
```

自动获取看到 `result_fetched_at` 非空会跳过；手动「重新获取」仍允许覆盖结果区并更新时间。

## 引用本机文件

引用必须独占一行，默认只在桌面版生效。提交时会读取一次快照并展开到提示词中，提交后源文件变化不会影响已提交任务。

| 写法 | 含义 | 示例 |
|------|------|------|
| `@/绝对路径` | Unix 绝对路径 | `@/home/user/project/README.md` |
| `@./相对路径` | 相对于当前笔记所在目录 | `@./docs/spec.md` |
| `@~/相对路径` | 相对于用户主目录 | `@~/notes/spec.md` |
| `@C:/路径` | Windows 绝对路径 | `@C:/project/src/main.ts` |
| `@/.../目录/` | 递归引用目录 | `@/home/user/project/src/` |
| `@/.../**/*.ts` | Glob 引用 | `@/home/user/project/src/**/*.{ts,tsx}` |
| `@"带空格的路径"` | 路径含空格时使用 | `@"/home/user/My Docs/spec.md"` |

工程源码可以直接引用目录，插件会生成目录树并按稳定顺序附加文件内容：

```text
@/home/user/project/src/
```

也可以通过 Glob 只引用特定类型：

```text
@/home/user/project/src/**/*.{ts,tsx}
```

如果只想把 `@` 当普通字符，使用 `\@/path`，或把内容放进 fenced code block。代码块内的引用不会展开。

### 文件范围

- 仅读取 UTF-8 文本：Markdown、HTML、常见源码、配置和纯文本。
- 默认跳过 `.git`、`.obsidian`、`node_modules`、`dist`、`build`、`coverage`、`.next`、`.venv`、`vendor`、`target`、`__pycache__` 等目录。
- 默认遵循最近的 `.gitignore`。
- 默认跳过符号链接、二进制文件、`.env`、私钥和凭据文件。
- 目录展开即使开启「允许引用敏感文件」也不会自动包含敏感文件；单个敏感文件必须显式引用并在设置中允许。
- 显式引用的敏感文件会标记为「敏感」，即使关闭提交确认弹窗也会强制要求预览确认。
- 默认上限：100 个文件、1 MB、目录深度 6、展开后 500,000 字符。
- 超出文件数或总大小时阻止提交，不做静默截断。

> 引用内容会被发送到 Kimi API。提交前请检查预览中的文件清单，避免上传业务机密、密钥或无权外发的源码。

## 笔记格式

```yaml
---
kimi_batch: true
model: kimi-k3.1-pro
completion_window: "24h"      # 12h | 24h | 7d
batch_id: ""                  # 提交后写入
output_file_id: ""            # 完成后写入
status: ""                    # 远端 Batch 状态
scheduled_fetch: ""           # ISO 时间，计划获取时间
created_at: ""                # 提交时间
result_fetched_at: ""         # 成功回填时间，幂等标记
result_batch_id: ""           # 提交后为 __pending__，回填后为产生当前结果的 Batch ID
error: ""                     # 最近错误
---
```

正文使用四个标记定位提示词和结果：

```markdown
<!-- kimi-prompt-start -->
你的提示词
<!-- kimi-prompt-end -->

<!-- kimi-result-start -->
> 提交后，结果将自动写入此处。
<!-- kimi-result-end -->
```

插件只修改上述结果区和约定的 frontmatter 字段，不改动其他正文。

## 安全与隐私

- API 请求仅允许 HTTPS。
- 环境变量优先；设置页保存的 Key 明文存放在 `data.json` 中。
- 发送给模型的引用内容使用相对展示路径，不发送绝对路径文本；本机预览仍会显示绝对路径。
- HTML 和源码只作为文本资料读取，不执行脚本，不进行构建或安装。
- 外部文件只在提交时读取；插件不会监听、索引或自动同步外部目录。
- 日志保存在内存中，不记录 API Key，也不记录完整提示词。

## 已知限制

- 仅支持桌面版 Obsidian，因为需要读取 vault 外的本地文件。
- 当前一篇笔记每次只提交一个 Chat Completions 请求；结果 JSONL 出现多行时会报错，不会拆分为多次回填。
- 自动获取依赖 Obsidian 处于运行状态；关闭期间不会执行，下一次打开时补查。
- 不提供取消远端 Batch 的界面。
- 不支持一次选择多篇笔记批量提交。
- 目录展开只读取最近的 `.gitignore`，嵌套 `.gitignore` 尚未合并处理。
- 引用内容是提交时快照，源文件后续变化不会自动重新上传。
- 自动化测试不调用真实 Kimi API，也不启动 Obsidian UI；首次使用建议先提交一个小任务做端到端验收。

## 开发

需要 Node.js 20+。

```bash
npm install
npm run dev        # esbuild watch
npm test           # Vitest
npm run typecheck  # TypeScript
npm run build      # typecheck + production bundle
npm run check      # tests + build
```

主要模块：

| 路径 | 职责 |
|------|------|
| `src/main.ts` | 插件入口、命令、提交与获取编排 |
| `src/api.ts` | Kimi Batch HTTP API 与 JSONL 处理 |
| `src/note.ts` | frontmatter、标记区、模板与结果回填 |
| `src/references.ts` | `@` 引用解析、目录/Glob 展开与预算校验 |
| `src/scheduler.ts` | 启动恢复、到期检查、重试与并发队列 |
| `src/ui/` | 任务控制台、提交弹窗、设置页与日志 |

## 发布

GitHub Actions 包含：

- `.github/workflows/ci.yml`：推送和 PR 时运行测试、类型检查和构建。
- `.github/workflows/release.yml`：推送版本 tag 后运行验证，创建 GitHub Release 并附加 `main.js`、`manifest.json`、`styles.css` 和安装 zip。

发布前确认 `package.json` 与 `manifest.json` 的版本一致，并同步更新 `versions.json`。

## 许可证

本项目使用 [Apache License 2.0](LICENSE)。
