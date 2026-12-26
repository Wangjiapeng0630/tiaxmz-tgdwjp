# LogicForge·序匠 v2.1

> AI 可以提出方案，但工程师保留决定权；自动化可以提高效率，但责任不能被自动化。

**[安装与使用手册](https://github.com/Wangjiapeng0630/LogicForge-PLC/blob/v2.1/desktop/README.md)** · [更新记录](https://github.com/Wangjiapeng0630/LogicForge-PLC/blob/v2.1/CHANGELOG.md)

## 选择下载

- **LogicForge-v2.1-Setup.exe** 当前用户安装器，可选全局 Skill 和桌面快捷方式。升级前请关闭旧版。现有同名 Skill 会备份到技能目录之外。没有代码签名，请核对 SHA256SUMS.txt。
- **LogicForge-v2.1-Windows.zip** 适合手动安装。安装器和便携包都保留离线手册和完整 Skill。
- **LogicForge-IO-v2.1.zip** 已含 OCR 与 PDF 资源，解压后打开 wizard/index.html，全程可离线使用。
- **LogicForge-PLC-v2.1.zip** 精简源码，含构建、CI 和测试脚本。OCR 和 PDF 可通过 npm run assets:restore 恢复。
- **LogicForge-v2.1-Guide.html** 独立图文手册和 v2.0 实测报告。

本次聚焦安装、交付与测试。桌面程序仍需 .NET 8 Desktop Runtime、Node.js 22+，工程采集需本机 V21、Openness 权限和 TiaMcpServer。AI 模式需 MiMoCode 与模型额度。安装、环境检测和回归测试不发起模型请求。

支持在审批后修改隔离副本，不提供在线下载。本版没有扩大 PLC 修改权限。
