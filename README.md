<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/explore-together/main/icons/icon.png" width="112" height="112" alt="一起试试 图标"></p>

<h1 align="center">一起试试 · Try Together</h1>

<p align="center"><strong>把兴趣、尝试和下一步留在自己的掌控中。</strong></p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Try Together</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

---

## 插件简介

为 Harness 的「一起试试 · Try Together」会话提供可管理的个人记忆、活动回顾和跨会话接续。设置页是当前档案的个人空间，用来看见已经形成的认识、做过的事情、记忆变化及其依据。

## 安装

在 DeepSeek Harness Web profile 中运行：

    dsh plugin --profile web add github:ChosenEcho/explore-together

也可把仓库地址交给有本机 profile 访问权限的 AI 助手，要求先检查 Harness 与 Node.js 版本、确认 profile 路径、备份配置，再按官方流程安装，并在重启后确认插件加载。执行前查看计划修改的文件。升级前备份 profile。卸载运行 dsh plugin --profile web remove dsh-explore，不会删除工作区作品。

## 对话示例

- “我想试着拍一部关于旧街的短纪录片。”
- “上次采访还留下哪些问题？”
- “这条先别记下来。”

## 主要能力

- 「关于我」把覆盖不同方面的已有整理结果放在一起，并标出入口所引用的记忆，不另外生成一段判断。
- 「我的活动」展示每项活动最近的进展、决定、文件引用和未决问题，也可以回看完整历程与相关活动。
- 「记忆历程」按时间合并整理后的记忆和活动进展；「记忆管理」保留开关、档案切换、归档、删除和原话分页。
- 用户表达探索或接续的意向时，可以基于当前需要和已有上下文提出具体、可拒绝的尝试，也可以考虑陌生方向；拒绝后不重复同一建议。
- 搜索覆盖当前档案的全部整理记忆、活动和原话，归档记忆仍可搜到。搜索和记忆详情都只显示当前档案的数据。
- 记忆详情显示每条原话对当前认识的作用、时间、来源标识，以及纠正、结束和恢复关系所依据的原话。
- 可以选择「一起试试 · Try Together」使用通用工具和已安装的领域插件。旧会话沿用 explore 标识。
- 在对话中记录亲自完成的进展、决定和未解决的问题，即使没有文件，也能在新会话中按活动查找原话。
- 继续同一项活动时保留历史进展，相关活动可以分别记录并注明联系。
- 在设置中关闭个人记忆后，对话、工具和当前工作区仍可使用；已有内容不会从对话中撤回。

## 兼容性与限制

需要 Harness Web profile、Node.js 24+ 及包所需运行时能力。保存的记忆按档案跨工作区共享。关闭记忆会停止后续读写，但无法撤回已发送给模型的内容。请勿输入凭据或敏感材料。离线测试不证明真实模型提取和整体理解质量。

所有插件包声明 DeepSeek Harness >=0.3.0-rc.3 和 Node.js >=24。桌面端与所有 Harness 版本的兼容性不由此声明保证。

## 构建与测试

    node --test *.test.mjs

活动处理说明见 [usage.md](usage.md)，引导词见 [guidance.md](guidance.md)。后台分析请求可能产生模型用量。

离线测试和构建用于检查工程行为，不能单独证明所有模型、宿主版本或设备上的表现。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤和脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。第三方许可信息见仓库中的对应文件。

## 0.5.1

Fix settings activation when DSH_HOME is unset or blank. Default to ~/.dsh and preserve existing databases. Declare the packaged PNG icon and add an activation regression test. Offline tests passed. Desktop UI after restart remains unverified.

## 0.5.2

Fix profile settings requests through Desktop forwarding, which removes Origin and Sec-Fetch-Site after validating the application origin. Retain Host authentication and the custom request header. Explicit foreign origins and cross-site requests remain rejected. Added HTTP regression coverage using temporary synthetic profiles.
