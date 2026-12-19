# 一起探索 0.11.0 · 官方预设运行期注入方案

状态：**已实施并通过隔离真实宿主 L0–L3（0.11.0，run `20261219-040902-61250b`）；0.11.0 真实模型 L4 未验证。** 下面保留方案原文，末尾“实施结果与差异”记录落地情况。基线为 `dsh-explore-together` 0.10.0 与 DeepSeek Harness 0.3.0-rc.4。

## 1. 已确认的决策

1. 不再让用户单独选择独立预设。删除旧独立预设及 `preset.mjs`。
2. 采用**方案 B：Host 插件在 Agent 创建时按实际预设运行期注入**，不改写官方预设声明，也不复制官方预设插件列表。
3. 注入目标是 DSH 自带的全部用户可选 Agent 预设：`standard`、`chat`、`ptc`、`minimal`、`cordis`（界面名“创造模式”）。不注入用户自定义预设，不注入内部 `cua-mcp` 等非默认预设。
4. 安装后**默认可用、默认开启、默认建档**：不再要求用户先选预设，也不再要求先在设置页建档；首次启用时自动创建一个已开启的默认档案。用户可在设置页修改档案名称。
5. 原有文件记忆、证据/审计、三个记忆工具、设置页与 UI 保持不变；只替换“插件如何挂到 Agent 上”和“首次档案/命名”的入口。

> “默认打开”按安装后即可直接使用理解：插件启用时自动创建并开启默认档案。用户之后关闭记忆仍被尊重，不会因重启自动重新开启。

## 2. DSH 机制与目标形态

### 2.1 为什么不覆盖官方预设

DSH rc.4 的 `@deepseek-ai/dsh-agent-preset` 没有 `extends` 或追加子插件配置；profile/bundle 覆盖 `preset-standard` 会把 `config` 整体替换，且以后不会自动合并官方列表的新变化。该方式会把刚移除的“复制标准配置”维护成本重新带回来，也影响所有使用官方预设声明的用户配置。

### 2.2 采用的扩展点

- Host 插件位于 profile 根作用域，可监听 `agent/created`。
- `agent/created` 是串行事件，监听器在创建完成前被等待；Agent 排队输入会等到监听器结束，因此在这里注册的工具和上下文能出现在第一次模型请求中。
- Agent 具有自己的作用域上下文 `agent.ctx`。通过它注册的 `tools`、`systemPrompt` 只属于该 Agent，并随 Agent 释放自动移除；插件卸载时也必须主动清理已注入的 Agent。
- 预设由 `ctx.agentPresets` 读取。用 `presetForSession(agent.session)` 读取该会话实际记录的 preset id；如新 Agent 在首轮前尚无记录，则需要用 `inspectCompositions(agent.ctx)`／Agent 绑定的实际 revision 复核。**首个 POC 必须先验证这一点**，不能只依赖 `session.header.agentPreset` 的猜测。

### 2.3 不修改官方预设声明

不覆盖 `preset-standard/preset-chat/preset-ptc/preset-minimal/preset-cordis` 的任何行；不修改 `app.asar`；不安装额外预设。DSH 升级带来官方预设的工具/角色变化时自动生效，插件只额外提供自己的三工具和记忆上下文。

## 3. 目标架构

```text
DSH profile
├─ 官方预设声明（standard/chat/ptc/minimal/cordis），原样保留
├─ dsh-explore-together（Host 设置与 API）
└─ dsh-explore-together/runtime（新增 Host 插件）
       │
       ├─ 监听 agent/created
       ├─ 读取实际 preset → 是否在官方默认预设集合
       ├─ profile：无档案则 ensureDefaultProfile()
       └─ agent.ctx.effect(...)
             ├─ systemPrompt.context（required: true）：规则 + 动态 L1
             ├─ tools.register(explore_together_recall)
             ├─ tools.register(explore_together_remember)
             └─ tools.register(explore_together_memory)
```

与 0.10.0 相比，不再存在 `dsh-explore-together/agent` 作为预设子插件的加载路径，也不再有旧预设补丁行。`agent.mjs` 的核心逻辑改造成可被 Host 运行时调用的 Agent 扩展；提示词和工具不再属于独立预设的 preset scope。

## 4. 运行期注入设计

### 4.1 目标预设集合

DSH rc.4 官方 Web 预设固定为：

| preset id | 界面 |
| --- | --- |
| `standard` | 标准模式 |
| `chat` | 聊天模式 |
| `ptc` | PTC 模式 |
| `minimal` | 极简模式 |
| `cordis` | 创造模式 |

实现中以显式允许列表为默认值（可由插件配置覆盖），并只对 `agent.ctx` 对应的 preset 生效。用户自定义预设不自动注入；`agentPresets.list()` 中带自定义 `name` 的内置覆盖、或新增的自定义声明都不在默认集合。若 DSH 升级新增官方默认预设，需要同步更新允许列表并补一条行为测试。

### 4.2 每个 Agent 注入什么

1. **三个工具**：`explore_together_recall`、`explore_together_remember`、`explore_together_memory`，沿用 0.10.0 的参数、返回、授权与错误语义，不改工具名。
2. **一个必需动态上下文**：`dsh-explore-together`，`required: true`、`interpolate: false`。内容由：
   - 记忆使用规则（当前 `guidance.md` + `usage.md` 中与模型相关的部分，不再作为 persona 变量）；
   - 当前档案的自动生成 `MEMORY.md`（L1）；
   - 未建档/关闭/打开状态。

   不再注册 `explore_together_guidance` / `explore_together_resume` 变量，不依赖某个人格前缀引用它们。**原因：**
   - `chat`、`minimal` 的官方 persona 是 `complete: true` 且 `includeRuntimeContext: false`。普通 `systemPrompt.section` 会被 complete persona 压掉，非必需 runtime context 会被 `suppressRuntimeContext()` 压掉；
   - `required: true` 的 runtime context 在 complete persona 和 runtime context 抑制下仍会保留（DSH 源码的 prompt 组装逻辑保证）。因此这是唯一能不改官方 persona 又在全部官方预设看到记忆规则与 L1 的注入形态。
   - 已实测：`chat`/`minimal` 的必需上下文确实出现在请求中，原 persona output 未改变。
3. **角色不改**：不替换 persona。`standard` 仍是官方 “You are a coding agent…”；`chat` 仍是官方 DeepSeek 角色；`ptc`、`minimal`、`cordis` 各自角色不变。只是在系统上下文中追加必需的记忆规则/L1，直到用户关闭记忆。若用户关闭记忆，上下文只为关闭说明，不注入主题正文。
4. **工具注册形态随官方预设的 root 而定**：
   - `standard` 预计 33 → 36 个工具 schema（33 官方 + 3 记忆工具）；
   - `chat` 当前只允许 `web_search`/`web_fetch` 两个官方工具。实测 `dsh-tool-registry-native` 的 allowlist 连 Agent 自有注册也过滤，因此实际实现改为首轮 `running` 时安装 Agent 作用域的过滤型 `NativeToolRegistry`（详见实施结果）；
   - `minimal`、`cordis` 同样在各自原本的工具集上追加三个记忆工具；
   - `ptc` 的工具通过 PTC root 暴露为程序中可调用的函数，不假设会额外多三个顶层 schema；PTC 场景应验证 `explore_together_recall/remember/memory` 在程序调用环境中可解析、可执行。

### 4.3 生命周期与清理

- `runtime` Host 插件在 `apply(ctx)` 中订阅 `agent/created`，维护已注入 Agent 的句柄集合（按 agent/session 去重）。
- 每个 Agent 的注册放进 `agent.ctx.effect(...)`；Agent 释放时自动清理句柄。插件自身卸载/HMR 时遍历句柄并释放所有注册，再清空集合。
- 注入失败不得让官方 Agent 创建失败：对单个 Agent 的注入错误记录诊断，不向 `agent/created` 抛出未捕获异常；若工具/上下文核心注册失败，该 Agent 本轮没有记忆能力，但普通对话继续。
- 对同一 Agent 重复触发 `agent/created` 或插件重载要幂等，不产生重复工具/上下文。
- 已经运行中的旧 Agent 不会自动重新触发 `agent/created`：安装/重载后从新 Agent/新会话生效；是否对当前活 Agent 补注入作为可选增强，不阻塞主方案。
- 空白会话在首轮前切换预设会重绑定同一个 live Agent，不再次触发 `agent/created`；实际实现额外监听 `agent-preset/selected`，按最新实际 preset 释放旧注入或重注；`agent/created` 与 `agent-preset/selected` 的重复事件均按幂等处理。

### 4.4 事件回执与当前用户消息

- 沿用 0.10.0 的真实事件规则：`tool/result` 只读 `event.data.message`；`tool/call` 只在 `reading_document`/`writing_editor` 时进入当前回合缓存；`turn/start`、`turn/end`、真实新 `user/message` 清理，synthetic `user/message` 不清除同回合回执。
- 当前用户授权只认“最近开放回合中的真实 `user/message`（`source.kind === 'user'`）”；goal/runtime-context 等自动续行不得复用上一轮授权。
- 回执缓存仍只在内存中，不自动落库；只有 `explore_together_remember.activity.receipt` 显式引用才提交。

## 5. 默认档案与重命名

### 5.1 自动建档与默认开启

- 插件启动（Host profile 激活）时，如 `profiles` 表为空则自动创建一个默认档案，名称例如 **“我的记忆”**（≤64 字符、无控制字符），并设为当前默认/`since` 已开启。默认名可在设置页修改。
- 已有任何档案时不新建、不改名；若当前默认档案存在但被用户关闭（`since` 为空），保持关闭，不因重启或升级自动打开。
- 档案由 `profiles.id/uuid` 标识；实际 Markdown 目录仍用 uuid，因此改名不重命名目录、不移动文件、不改变会话绑定。
- `profiles` 表现在如果为空，设置 API 创建/首次空间请求必须返回已初始化档案，而不再返回 onboarding 空白状态。旧 0.10.0 的既有档案与文件直接沿用，不做迁移。
- `agent` 或设置页在首次访问时也可调用 `ensureDefaultProfile()` 兜底（幂等、同一 SQLite 写事务），避免 Host 插件启动顺序早于 DB 初始化。

### 5.2 重命名功能

- `profiles.mjs` 增加 `renameProfile(db, id, name)`：与 `createProfile` 相同的名称校验（string、trim、非空、≤64、不含控制字符），只更新 `profiles.name`；返回更新后的档案行，不改 `uuid`、`since`、`generation`、会话绑定或其他字段。
- 设置 Host API 增加动作 `rename`（参数 `id` + `name`），校验档案属于当前 profile；错误返回统一 `invalid_request`/`invalid_profile`，不泄露路径/堆栈。
- 客户端“记忆管理”的档案设置区域为当前档案提供可编辑名称输入与“保存名称”按钮；保存后刷新 `space`、会话头 Owner 徽标、默认档案列表和其他显示位置。无档案时仍显示兜底表单（正常不会出现）。
- 名称只用于展示/识别；L1 `MEMORY.md` 不要求写入代号，保持索引稳定。

### 5.3 页面体验

- 安装后第一次打开“一起探索”设置页直接看到“关于我”的九类“暂无记录”与自动索引，不再看到“建立你的个人空间”作为必经步骤。
- 默认生成档案默认开启；用户仍可在记忆管理里关闭；关闭后三工具可保留但读写返回关闭提示，普通对话照常。
- 删除/归档/清空原话等功能与 0.10.0 相同；不新增“删除档案”要求，不提供历史版本回退。

## 6. 移除旧独立预设与兼容性

### 6.1 删除项

- 删除 `preset.mjs`、`preset.test.mjs` 及 `package.json` 的 `./preset` 导出。
- `cordis.patch.yml` 删除旧预设补丁行；不再引用 `@deepseek-ai/dsh-agent-preset`，也不再需要读取 `standard.patch.yml`/`@deepseek-ai/cordis-plugin-include`。
- `agent.mjs` 不再作为 `dsh-explore-together/agent` 的 preset 子插件使用；改为由 `runtime` Host 插件创建/挂载的扩展。工具名、提示规则与数据文件保持兼容。
- `guidance.md`、`README.md`、`TESTING.md`、场景与模板中删除“选择旧独立预设”“预置旧角色”“旧预设与标准工具数量差”等旧说明；`guidance.md` 内容由 runtime 的必需上下文读取。

### 6.2 旧会话与升级

- 旧独立预设移除后的兼容性只在 README 的 0.11.0 变更记录保留一句；其他设计与测试文档不展开。
- 既有 0.10.0 的档案数据不删除、不重建；默认档案自动只使用现有 `profiles`，不会复制/改名。
- 升级本身不影响自定义预设：它们仍按自己的声明运行，不会自动获得记忆工具（除非后续配置允许）。

### 6.3 标准模式隔离的取舍

这是产品决策的自然结果：安装并启用本插件后，五个官方默认预设都会有记忆工具与 L1；标准模式、聊天模式、极简模式不再是“没有个人记忆”的干净模式。需要无记忆体验时：
- 在档案设置关闭个人记忆（不再读写/注入主题内容，但工具 schema 与关闭提示可能仍存在）；
- 在插件管理中禁用本插件；
- 使用不受注入的自定义预设。

聊天/极简原本的 `complete: true` 人格不会被替换，但其系统请求会出现额外必需上下文，这是预期的行为变化。文档必须说明，不应再宣称标准/聊天模式完全无状态。

## 7. 预期改动文件

| 文件 | 改动 |
| --- | --- |
| `runtime.mjs`（新增，导出 `dsh-explore-together/runtime`） | Host 插件：监听 `agent/created`，识别实际官方 preset，`ensureDefaultProfile`，通过 `agent.ctx.effect` 注册上下文/工具并清理 |
| `agent.mjs` | 抽出可复用的 Agent 扩展注册函数；不再直接 `apply` 为 preset 子插件；规则改用 required context；移除 `explore_together_guidance/explore_together_resume` 变量注册 |
| `index.mjs` | 保持 Host 设置服务；接入自动建档；增加 `rename` 动作；不读旧表 |
| `profiles.mjs` | `renameProfile`、`ensureDefaultProfile`（及必要的事务/幂等测试） |
| `personal-space.mjs` / `client.js` | 默认档案已在时直接展示空间；档案改名输入/保存；移除 explore-together/onboarding 旧文案；其他界面保持 |
| `cordis.patch.yml` / `package.json` | 仅插入设置与 runtime 两个 Host 行；新增 `./runtime` 导出；删除 `./preset`；版本升 0.11.0（或确认的下一版本）；`engines.dsh >=0.3.0-rc.4` 保持 |
| `README.md`、`guidance.md`、`usage.md`、`TESTING.md`、`tests/scenarios/*` | 移除预设选择、旧角色/旧工具说明，更新为所有官方预设自动注入；说明默认档案/改名/旧会话兼容/标准隔离变化 |

不修改 DSH 应用文件、不覆盖官方 preset 行、不改写旧 SQLite `memory_*` 表。

## 8. 实施顺序与验证门槛

### M0 先验证宿主契约（最小 POC）

在隔离真实 DSH rc.4 Web 宿主中写最小 Host 插件：

1. `agent/created` 能读到当前 Agent 的实际 preset（覆盖新建、恢复、默认值、切换后会话）；
2. 对 `standard/chat/ptc/minimal/cordis` 分别通过 `agent.ctx.tools.register` / `systemPrompt.context({required:true})` 注入测试工具/文本，确认第一次模型请求可见；
3. 特别验证：
   - `standard`：工具 33→36，角色不变；
   - `chat`/`minimal`：`complete:true` + `includeRuntimeContext:false` 下必须上下文仍存在，三个工具可见（若任一不可行，先停下报告，不直接大规模重构）；
   - `ptc`：工具在 PTC 程序中可解析并调用，不误期望为三个顶层 schema；
   - `cordis`：与 standard 一样可见；
   - 自定义 preset 不受影响；Agent 释放/插件卸载后注册消失。

### M1 运行期注入实现

- 新增 `runtime.mjs` 与 `agent.mjs` 的重构；`cordis.patch.yml` 仅 Host 行；移除 preset 路径。
- 写必要 L1 测试：目标 preset 过滤、注入一次/幂等、工具/上下文注册、清理、异常不阻断 Agent 创建。

### M2 默认档案与重命名

- 自动创建默认已开启档案；已有档案不动；关闭状态不复活；设置 API `rename`；客户端改名 UI。
- 改掉首次无档案 onboarding 门；保留无档案异常兜底。

### M3 移除旧预设与场景重写

- 删除 `preset.mjs`/`preset.test.mjs`/导出/补丁行；更新场景与测试工具：
  - p06–p08、p10 去掉 `preset: 一起探索...` 选择，改为默认真实 standard 或按场景指定官方 preset；
  - p09 标准隔离改为“官方默认预设注入矩阵”：standard/chat/ptc/minimal/cordis 的真实工具/角色/上下文快照；
  - 增加自定义 preset 不注入的隔离测试（可用测试 fixture 自定义预设）；
  - 设置页测试：自动默认档案直接显示、改名生效、Owner 徽标与默认档案列表同步；
  - 文档与旧预设清理检查。

### M4 真实验收与发布

- L0、L1、L2、L3 全量按 TESTING 分层通过；L3 覆盖全部官方预设的真实工具/上下文/角色；Playwright 检查设置页默认空间、改名、关闭后对话与领域工具；pageerror 为空。
- 真实模型另行授权做有限观察：standard/chat 等模式下是否在用户要求时调用记忆工具、是否不过度写入、关闭记忆后的行为。未做重复 L4 时标为未验证。
- 发布说明清晰写明：删除旧独立预设、官方模式默认带记忆、重新安装/重启生效；兼容性仅在 README 0.11.0 变更记录保留一句。

## 9. 风险与待确认

1. **`agent/created` 时如何可靠获取实际 preset**：`presetForSession` 在空白/首个未记录会话可能为 null；需要在 M0 确定用 registry inspection/session header 的哪个公开信号，覆盖新建、恢复、默认和切换后会话。这是实施前最大的技术不确定性。
2. **`chat`/`minimal` 的 complete persona 与 tool registry**：required runtime context 理论保留，但真实请求与工具可见性必须用 POC 实测；若 chat/PTC 的工具可见性不能成立，需要先报告并决策是显式覆盖这些预设还是缩小注入集合，不能默默遗漏。
4. **默认开启与隐私**：安装后自动建档并启用记忆可能会让用户在没有单独确认的情况下看到/写入个人记忆。用户已选择默认打开；文档需明确，关闭开关必须立刻生效，且关闭后不注入 L1、不写入。是否在首次建档时显示一次性说明可在 UI 中处理，不改变默认开启。
5. **所有官方预设的提示/Token 影响**：每个官方模式都会多出三工具 schema 与 required 记忆上下文；聊天/极简/创造模式的提示长度和缓存前缀会变化。需在 L3/真实请求中记录工具列表与 system/context 差异，确认角色前缀与官方一致。
6. **DSH 升级**：官方新增预设 id、改变 Agent scoped APIs 或新增工具时，需要更新允许列表与契约测试；因为不复制官方列表，普通工具变化可自动跟随，这是本方案相对覆盖预设的收益。

## 10. 实施结果与差异

- **已落地。** 新增 `runtime.mjs`（包导出 `dsh-explore-together/runtime`）与 `./runtime`；`agent.mjs` 改为 `createMemoryAgent(db)`，通过 `attach(agent)` 在 `agent.ctx.effect` 内注册一个 required 上下文与三个工具；`cordis.patch.yml` 仅有 `ka-explore-together-settings -> dsh-explore-together`、`explore-together-memory-runtime -> dsh-explore-together/runtime` 两行；`preset.mjs`、`preset.test.mjs`、`./preset`、`./agent` 导出与旧预设补丁行已删除；版本 `0.11.0`。
- **实际 preset 判定**：`ctx.agentPresets.composedPreset(agent.ctx)` 优先（实测新建 Agent 即返回实际绑定），`presetForSession(agent.session)` fallback；allowlist 默认 `standard/chat/ptc/minimal/cordis`，可用 `config.presets` 覆盖，空数组合法地禁用所有注入。`agent.ctx` 没有 `agentPresets`，必须从 Host `ctx` 读取；Host `runtime` 声明 `inject=['agentPresets','tools','systemPrompt','agents']`。
- **重绑定实测/修复**：POC 证明空白会话改预设对同一 Agent 重绑定，不触发 `agent/created`，只触发 `agent-preset/selected(sessionId, preset)`。`runtime.mjs` 监听该事件并用 `ctx.agents.get(sessionId)` 取 live Agent 后重算 `composedPreset`：同 Agent 同 preset no-op，其他允许 preset 先释放旧 handle 再 attach，非目标释放（切自定义不泄漏）；`agent/status` 也做同步复查。L3 的 p09 四个场景从默认 standard 切到 chat/minimal/ptc/cordis 后首轮通过。
- **chat 特殊实现（与原文“直接 agent.ctx.tools.register 即可”不同）**：POC 实测 chat 的 `tool-registry-native allow:[web_search,web_fetch]` 会过滤 Agent 自有注册，仅注册工具不可见。最终在 `agent/status` 的 `status==='running'` 同步回调（首轮锁定就绪、首个请求前）对 chat 调用 `agent.ctx.tools.setRoot(createChatToolRoot())`：底层 `NativeToolRegistry`，wrapper 只放行 `web_search/web_fetch` + 三记忆工具，不暴露 `cua_run_code` 等。之后同一 `agent.ctx.effect` 内 attach context/工具。POC 与 L3 `official-chat-runtime-memory` 均实测首轮工具 = web_fetch + 三记忆工具，角色/系统提示不变、required 上下文到达。root 必须常驻 Agent 生命周期：**不能 dispose**，否则 Agent 工具注册表 unavailable 且不回退父 root；插件卸载只释放记忆工具/上下文，root 随 Agent scope 销毁。实现用 `globalThis` + `Symbol.for('dsh-explore-together.runtime.chat-roots')` WeakSet 避免 HMR 重复 `setRoot`。
- **实际工具矩阵**（rc.4 真宿主/剧本请求）：standard/cordis 33→36 顶层工具；minimal 原 3→6；chat 顶层 4（`web_fetch` + 三记忆工具，`web_search` 在本机 provider 下不可用但通过过滤 root）；PTC 顶层仍 1 个 `run_code`，程序内 `tools.explore_together_recall` 实测成功；五者官方 persona 前缀保持，未出现 Explore Together 角色。schema 数量会随 DSH 官方版本/可用 provider 变化，验收看“官方工具保留 + 新增三工具/程序绑定”，不是把数字写死。
- **默认档案/改名**：`profiles.mjs` 导出 `DEFAULT_PROFILE_NAME='我的记忆'`、`ensureDefaultProfile`、`renameProfile`；空表创建已开启档案与初始化九模板，已有/关闭档案零改动；`index.mjs` apply 自动 provision，极端空表兜底；HTTP `rename` 与客户端逐档案输入框/保存按钮已实现；L3 p06 实测设置页直达默认“我的记忆”、改名为“摄影记录员”后 Owner 徽标/列表刷新且绑定/文件不动。
- **已跑验收（审计前历史记录）**：2026-12-19 run `20261219-040902-61250b`（构建 `9a85ad3 dirty`）：L0 PASS、L1 132/132、L2 PASS、8 个 L3 全 PASS，`pageerrors=[]`；实际请求工具矩阵见报告请求快照。该报告是测试审计前的历史证据；审计后 `memory-files.mjs`/`evidence.mjs` 有改动，当前 L1 为 66/66，当前代码的 L2/L3 尚未重跑。L4 0.11.0 未运行。
- **仍有限制**：自定义预设不注入在 M0 POC（`poc-custom`）和 L1 覆盖，正式 L3 未加入自定义 fixture；HMR/live chat root 的长期行为只有单测/POC，未在真实进程热重载中单测；Desktop 当前进程需重启后实机验证。
