# 测试与验收（0.11.0）

本文记录 `dsh-explore-together` 0.11.0 运行期注入版本的测试分层、当前覆盖、已完成验收与未验证部分。结论以实际报告为准；未执行的项记为“未验证”，不能用旧实现、旧测试或较低层级的通过结果代替。测试审计后当前 L1 为 66/66；以下 L2/L3 报告是审计前的历史证据，审计后尚未重跑。

## 当前状态

| 层级 | 状态 | 证据 |
| --- | --- | --- |
| L0 静态 | **PASS** | `node ../try-together/testkit/check_plugin.mjs .`：`PASS L0 dsh-explore-together@0.11.0` |
| L1 单元 | **PASS，66/66** | 2026-12-19 测试审计后 `npm test`（Node v24.16.0） |
| L2 真宿主契约 | **审计前 PASS，审计后未重跑** | 历史 run `20261219-040902-61250b`（构建 `9a85ad3 dirty`、当时 L1 132/132）；审计后 `memory-files.mjs`/`evidence.mjs` 有改动，当前代码未重跑 L2 |
| L3 真 DSH Web + 剧本模型 + Playwright | **审计前 PASS，8/8；审计后未重跑** | 历史 run `20261219-040902-61250b`（同一构建，当时 L1 132/132），每个场景 `pageerrors=[]`；审计后当前代码未重跑 L3 |
| L4 真实模型 | **0.11.0 未验证** | 0.10.0 曾在旧独立预设下做过一次 64,554 tokens 的有限观察；架构已改为运行期注入，不能把那次结果当作 0.11.0 的 L4 验收 |
| Desktop 实机 | 当前运行进程待重启 | profile 依赖链接本地工作树；当前进程仍可能缓存旧模块，重启后页面本轮未实机验证 |

2026-12-19 审计前的整合验收报告（历史证据，构建 `9a85ad3 dirty`、当时 L1 132/132；审计后 `memory-files.mjs`/`evidence.mjs` 有改动，L2/L3 尚未重跑）：

```text
try-together/results/runs/20261219-040902-61250b/report.json
try-together/results/runs/20261219-040902-61250b/summary.md
```

## 分层与命令

测试环境：Windows 11、Node 24、DSH 0.3.0-rc.4、testkit 自带 Node 24.22.3、Chromium。

```powershell
# dsh-explore-together 根目录
npm test                                          # L1 单元测试（node --test *.test.mjs）
node ../try-together/testkit/check_plugin.mjs .   # L0 静态检查

# try-together 根目录
python -B testkit/tt.py setup                     # 首次准备运行时和浏览器
python -B testkit/tt.py test explore-together --level L0-L3
python -B testkit/tt.py test explore-together --level L3 --case official-chat-runtime-memory
python -B testkit/tt.py test explore-together --level L4 --budget 60000   # 需明确授权预算
```

若同机有多个验收宿主占用默认端口段，可提高起始端口：

```powershell
$env:TT_HOST_FIRST_PORT='19480'
python -B testkit/tt.py test explore-together --level L0-L3
```

`tt.py` 将报告写入 `try-together/results/runs/<时间>-<编号>/`，包括 `report.json`、`summary.md`、各场景日志与截图。退出码 `0` 全部通过，`1` 有失败，`2` 有未验证项（`unverified`）。

## 当前 L1 回归套件

`npm test` 运行仓库根目录的 `*.test.mjs`，当前共 66 项。主路径回归套件：

| 套件 | 主要覆盖 |
| --- | --- |
| `memory-files.test.mjs` | 九根文件初始化、front matter 与描述上限、L1 渲染/1200 字符上限、`baseVersion` 冲突、路径保护（memory 内目录与 `profiles/<uuid>` 的符号链接/junction 均被 list/read/apply 拒绝且外部目标不变）、原子回滚与操作日志、归档、失效引用、活动事件归属 |
| `memory-remember.test.mjs` | 授权分类与凭证过滤、当前用户逐字证据、占位引用规范化、引用/依据段拒绝回归、证据幂等、活动固定栏目与回执绑定、失败零落盘 |
| `memory-context.test.mjs` | L1 不含主题正文、按路径读取、字符分页与游标绑定、本地词法（`Python`/中文/跨字段）、归档排除、相对链接与失效引用 |
| `agent-tools.test.mjs` | 三个记忆工具与 required context、无后台 `llm`/队列/自动落库、真实 `tool/result` 回执包装（含 read-together 0.3.0 成功 open 的 `{path,page}` 形状，失败/非法页码/非 open 不缓存）、synthetic/real `user/message` 与回合边界、授权隔离、`createMemoryAgent(db).attach(agent)` 行为 |
| `runtime-inject.test.mjs` | 五官方预设过滤、自定义/内部不注入；`composedPreset` 实测优先；重复 `created`/同 preset no-op；`agent-preset/selected` 同 Agent 重绑定释放/重注；`chat` 延迟到 `agent/status running` 安装 filtered root、工具可见、`cua_run_code` 被过滤、root 在插件卸载时保留而随 Agent scope 回收；卸载/HMR 清理、异常不阻断创建、配置校验、默认档案/关闭态上下文；包导出/补丁声明仅两个 Host 条目的契约 |
| `settings-new.test.mjs` | 设置路由鉴权与 4096 字节上限、跨块 UTF-8、会话绑定、文件/活动/审计投影、归档/删除/删除原话、首次自动默认“我的记忆”直接可用、改名成功/非法/非绑定目标/关闭态、初始化失败回滚与重试 |
| `profiles.test.mjs` | `ensureDefaultProfile` 空表自动创建并开启、并发/多次幂等、已有/关闭档案不改动；`renameProfile` 校验、只改名称、uuid/since/generation/selection/会话绑定/文件目录不变 |
| `evidence.test.mjs` | 现行 `toolFact` 回执校验：`writing_editor` 成功/保存/可见与动作边界；`reading_document` 接受 read-together 0.3.0 的 `{path,page}` 成功结果与旧正向封装，拒绝错误、不可见、缺失/非正整数页码、非 open 动作与不安全路径；工作区绝对路径归一化为相对回执路径（含 Windows 盘符路径分支与越界拒绝） |
| `activation.test.mjs` | 设置 Host 在默认、空白配置与自定义 `DSH_HOME` 下激活、注册路由并初始化 `profiles.sqlite`；默认档案的创建与展示由 `settings-new.test.mjs` 覆盖，本套件不断言默认档案 |

测试审计（0.11.0）删除了只覆盖已退役路径的 `memory-store`、`memory-organizer`、`inference`、`activities` 测试，以及与 `profiles`/`settings-new` 重复的 `settings`、`settings-http` 测试；旧 SQLite 整理、评分与旧活动表不再由 `npm test` 回归，`evidence.test.mjs` 只保留现行 `toolFact` 的完整回执校验。旧表“不读取、不改写”的兼容边界仍由 `memory-remember`、`memory-context`、`settings-new` 在文件记忆主路径上验证。旧入口 `memory-agent`、`memory-integration`、`personal-space`、`prompt` 与旧 `preset.test.mjs` 已随对应路径删除。

## 关键行为的回归落点

| 验收点 | 自动化落点 |
| --- | --- |
| 文件是语义记忆唯一源；L1 来自九根描述；无迁移旧表 | `memory-files`、`memory-context`、`settings-new` |
| 显式写入、授权/凭证、零后台模型、回执边界 | `memory-remember`、`agent-tools`、`p10-memory-authorization` |
| 原子拆分/移动/清理、归档、证据引用与删除后的复核 | `memory-files`、`memory-remember`、`memory-context`、`p08-file-memory-progressive-recall` |
| 活动事件固定栏目、回执绑定、跨会话接续 | `memory-remember`、`agent-tools`、`p07-activity-followup` |
| 运行期按实际 preset 注入、五官方预设矩阵、自定义隔离 | `runtime-inject`、`p06`/`p09-official-*`、M0 POC 报告 |
| 空白会话切换 preset 不泄漏旧注入 | `runtime-inject` 的 `standard→chat`、`chat→custom`、`chat→ptc` 用例；POC `poc-runtime-m0` |
| `chat` native allowlist 下工具可见、保留官方网页工具 | `runtime-inject` 的 filtered root/延迟安装/卸载测试；L3 `official-chat-runtime-memory` |
| 默认档案自动创建并可直接展示、改名只改显示 | `profiles`、`settings-new`、L3 `official-standard-memory-tools` 的 UI 步骤 |

### 已确认缺陷的回归

B1 助手事件统一读 `event.data.message`、B2 只认当前开放回合的真实用户消息、B3 授权存疑零写入且不自动回执、B4 同意/拒绝/存疑表驱动分类、B5 中英混排词法、B6 归档默认排除与显式管理搜索、B7 原话仅经 `explore_together_remember.evidence` 单路径入库。对应测试保留在 `agent-tools.test.mjs`、`memory-remember.test.mjs`（含授权/凭据分类）、`memory-context.test.mjs`、`memory-files.test.mjs`；实现仍是显式三工具，不引入后台整理或旧 `explore_together_note` 通道。

2026-12-19 测试审计新增两项边界回归：其一，`memory-files.mjs` 现在检查从插件数据目录到 `memory/` 的每一级目录，修复 `profiles/<uuid>` 为 Windows junction 时 `list`/`read` 会跟随到外部目录的缺陷，并在 memory 内目录及档案目录两处验证 `list`/`read`/`apply` 均返回 `invalid_path`（`reason: symlink`）且外部文件不变。其二，现行 `evidence.mjs` 的 `toolFact` 仍被 `agent.mjs` 回合回执缓存消费；read-together 0.3.0 的成功 `open` 只返回 `{path,page}`，现按该真实形状接受，同时继续拒绝错误结果、不可见标记、非法页码和非 `open` 动作，并由 `agent-tools.test.mjs` 验证可绑定活动、失败结果不能绑定。

## L2 与 L3 实际验收（审计前历史记录，审计后未重跑）

### L2

`explore-together/L2` 在共享假宿主上加载 `npm pack` 产物，检查包导出、最小补丁的两个 Host 行（`dsh-explore-together`、`dsh-explore-together/runtime`）、工具注册/描述、设置路由鉴权、释放；不再检查 `./agent`/`./preset`（已删除）。结果为审计前历史 run `20261219-040902-61250b`（构建 `9a85ad3 dirty`、当时 L1 132/132）的 PASS；审计后 L2/L3 尚未重跑。

### L3 场景

八个场景位于 `tests/scenarios/`，在隔离目录启动真实 DSH 0.3.0-rc.4 Web、加载打包后的插件、使用剧本模型和 Playwright Chromium。下表 8/8 PASS 均来自审计前历史 run `20261219-040902-61250b`（构建 `9a85ad3 dirty`、当时 L1 132/132）；审计后 `memory-files.mjs`/`evidence.mjs` 有改动，这些场景尚未在当前代码上重跑，不能作为审计后 L2/L3 当前状态：

| 场景 | 验证内容 | 状态 |
| --- | --- | --- |
| `p06` → `official-standard-memory-tools` | 不选预设直接用默认真实 standard：官方角色保持，33→36 工具（加三个记忆工具）；空会话只说普通话零写入；显式写入/读回 interests 与证据；设置页自动出现默认“我的记忆”及九主题；记忆管理可改名“摄影记录员”，Owner 徽标/列表即时更新，目录与绑定不变 | PASS（6 步，含 UI 截图） |
| `p07` → `explore-together-activity-followup-tools` | 显式结构化活动事件固定栏目落文件；新会话按词法检索并打开事件；设置页“我的活动”/详情显示进展、未决问题、原话日期 | PASS |
| `p08` → `explore-together-file-memory-progressive-recall` | 一次调用原子拆分根/子文件、相对链接、Python/中文搜索、归档默认排除/管理搜索保留、删除原话后读取与归档卡片标失效、设置页归档分类 | PASS |
| `official-chat-runtime-memory` | 聊天的 complete persona + `includeRuntimeContext:false` 下仍收到 required 上下文；实际请求 4 个工具 = `web_fetch` + 三记忆工具，无 `cua_run_code`，角色保持官方中文前缀；`explore_together_recall` 调用成功 | PASS |
| `official-minimal-runtime-memory` | 极简模式 complete persona 下 required 上下文与三工具可见；实际 6 工具 = 原有 3 + 三记忆工具；官方角色不变；`explore_together_recall` 成功 | PASS |
| `official-ptc-runtime-memory` | PTC 顶层仍只有 `run_code`；SDK/程序内可调用 `tools.explore_together_recall` 并成功读回 interests；required 上下文到达；角色不变 | PASS |
| `official-cordis-runtime-memory` | 创造模式顶层 36 工具 = 官方 33 + 三记忆工具；官方创造角色和 required 上下文保持；`explore_together_recall` 成功 | PASS |
| `explore-together-memory-authorization-boundaries` | 官方 standard 下“不要忘记”可写入；“不要记住”硬调返回 `refused`、真正疑问返回 `uncertain`，证据/活动零新增 | PASS |

L3 说明：

- p09 四个官方预设场景均先由默认 standard 的空白 Agent 通过 UI 切换到 chat/minimal/ptc/cordis 后再发送首条消息；覆盖了 `agent/created` 初始 standard 注入、`agent-preset/selected` 释放重绑定、chat 延迟 root 的首轮请求。
- p07/p08/p10 的 `allowed_tools` 只保留三个记忆工具聚焦断言，因此报告中这些场景的 offered 不是完整工具列表；完整工具矩阵见 p06 与 p09 四个场景和其请求快照。
- Playwright 在所有 L3 场景记录 `pageerrors=[]`；p06 截图 `05.png`（默认“我的记忆”记忆管理）、`06.png`（改名为“摄影记录员”后）已人工查看。
- L3 只证明工具链、注入时机、上下文/工具可见性与 UI 机制，不代表真实模型会稳定主动选对工具。

## 未验证项与已知限制

- **0.11.0 完整 L4 未运行**：下一轮真实模型授权后应覆盖 standard/chat 等官方模式下的主动记忆、拒绝/更正、过度更新；需要按 try-together 约定重复并单独记录模型路由、token、工具调用。
- **Desktop 重启后的实际桌面端界面未验证**：本轮已验证的是隔离真实 Web 宿主 + Playwright；当前 Desktop 运行进程可能仍缓存 0.10.0 模块。
- **自定义预设不注入的真实 L3 场景未加入正式场景文件**：M0 POC 已在真实宿主验证 `poc-custom` 不注入且 `standard→poc-custom` 不泄漏；L1 有同 Agent 重绑定/过滤测试。正式场景未搭自定义 fixture，不把 POC 说是正式 L3 通过。
- **HMR/热卸载的 live chat Agent**：代码有意不释放 chat 的 filtered root（释放会让 Agent 工具注册表不可用）；root 随 Agent scope 销毁。L1 覆盖了卸载时 root 仍可用、只清理记忆工具/上下文，真实进程的 HMR 未单测。
- **真实读写插件回执端到端**：L1 用真实形状的 `writing_editor`/`reading_document` 回执验证，L3 仍只加载 explore-together，未与真实读写插件联跑。
- **真实崩溃/高并发压力**：已有文件失败回滚、模拟操作日志恢复、哈希冲突/stale；无真实断电或多进程高并发压力注入。

## 维护与放行规则

- 提交/PR：L0、L1 必须通过；修改注入/预设/档案行为时补对应 `runtime-inject`/`agent-tools`/`profiles`/`settings-new` 的回归，不用旧 SQLite 测试代替新路径。
- L2 必须能加载 `npm pack` 产物；L3 必须验证首轮模型请求实际 `tools`/required context 与官方角色，不只是日志声称注册。
- 修改 `chat` 适配或官方默认 preset 清单时，必须重验 five-preset 矩阵、空白会话切换、plugin unload 后 chat 仍可用；不要在插件卸载时 dispose chat root。
- L4 需明确授权预算并独立记录；L3 通过不等于 L4 通过。状态只用 `pass` / `fail` / `unverified` / `na`；未执行写未验证。
- 发布前保持本文件“当前状态”与最新 `try-together/results/runs/` 报告一致；审计后修改了 `memory-files.mjs`/`evidence.mjs`，发布前必须在当前代码上重跑 L2/L3 并替换历史 run 证据。对外前检查报告/截图中的本机路径与个人信息。
