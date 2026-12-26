# LogicForge·序匠 版本记录

## v2.1

- 当前用户安装器支持应用、全局 Skill 和桌面快捷方式，升级保留备份。保留手动安装包。
- 精简源码，将 OCR 和 PDF 模块单独随 IO 离线包分发。恢复时校验大小和 SHA-256，原有提交保留。
- GitHub Actions 执行 Windows 全量测试和 Linux 核心测试。统一入口为 `npm test`。检查工程师决策声明和版本一致性。
- 修复 Windows 短路径导致的快照边界误判。浏览器测试对歧义 OCR 输入验证人工复核流程。本次不扩大 PLC 执行权限。

## v2.0.1

- 软件更名为 LogicForge·序匠，主程序改为 LogicForge.exe，仓库现为 [LogicForge-PLC](https://github.com/Wangjiapeng0630/LogicForge-PLC)。
- 保留 MiMoCode Skill 注册名及历史工作目录。更新网页向导、安装说明、截图和离线手册。
- 启动时检查本机依赖，支持重新检测和手动测试博图 MCP。检测过程不调用云端模型。Windows 包附带运行时检查脚本。
- [环境检测与升级说明](desktop/README.md#环境检测) · [v2.0 原始实测报告](desktop/benchmark-v2.0.md)

## v2.0

- 在已有 V21 工程中新增“新建程序”。选站后由 MiMoCode 规划独立统计 DB、LAD FC、网络和调用次序。确认后只在隔离副本中导入、编译、回读和重开复编。
- 新增程序限 Int M 区标签的加减，最多 4 个无参 FC 和 8 个网络。编译错误恢复只覆盖已批准的输入引用，最多两轮。
- 全站复查支持新建程序。纳入自 v1.8 发布后开发的快照恢复、增量索引、版本比较和审批复查。
- Windows 压缩包同时包含运行目录、安装用完整 Skill 和离线图文手册。旧版使用者请解压到新目录，备份并更新 MiMoCode 技能。原始快照与会话保留在用户目录。
- [使用手册](desktop/README.md) · [两轮集成实测](desktop/benchmark-v2.0.md)

## v1.9.1 与 v1.9 开发阶段

- 增加审批后重新采集、核对完整目标源码和其他块、标签定义与各站编译状态。
- 增加按块复用的本机索引、最近快照、按站对比与只读模型复核。[版本对比实测](desktop/benchmark-v1.9.md)

## v1.8

- [桌面试用版](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/tag/v1.8) 引入工程记忆、连续追问、调用追踪和用量明细。[工程记忆实测](desktop/benchmark-v1.8.md)

## v1.4

- [离线工具和审读](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/tag/v1.4) 支持 IO 导入、工程审查与限定网络的副本修复。
