# LogicForge·序匠 v2.1

> AI 可以提出方案，但工程师保留决定权；自动化可以提高效率，但责任不能被自动化。

在 Windows 上打开已有的博图 V21 工程，查变量、定位统计异常，或者让 MiMoCode 规划新的生产统计程序。先看清每个输入、公式和调用位置，确认后由本机在独立副本中建块、编译、保存并重开核验。

**[一键安装 Windows 版](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/LogicForge-v2.1-Setup.exe)** · [完整离线 IO 向导](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/LogicForge-IO-v2.1.zip) · [全部下载 v2.1](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/tag/v2.1)** · [安装和使用手册](desktop/README.md) · [六站实测报告](desktop/benchmark-v2.0.md) · [更新记录](CHANGELOG.md) · [MIT 许可](LICENSE)

[![持续集成](https://github.com/Wangjiapeng0630/LogicForge-PLC/actions/workflows/ci.yml/badge.svg)](https://github.com/Wangjiapeng0630/LogicForge-PLC/actions/workflows/ci.yml)

首次安装请先核对 [SHA256SUMS.txt](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/SHA256SUMS.txt)。安装器未签名，按当前 Windows 用户安装应用，默认勾选全局 Skill 和桌面快捷方式。更新前请关闭旧版。第三方运行环境需自行准备。详见[安装与回退](desktop/README.md#一键安装)。

![v2.1 实际桌面窗口，选择 PLC_6 并填写新建统计程序的需求](docs/images/lf-develop.png)

上图用虚构的包装产线快照演示操作位置，未提供编译记录，因此显示“编译结果不完整”。实际建块要求目标站编译通过。实测工程及其源码没有随包发布。

## 先选入口

| 你要做什么 | 下载和启动 | 结果 |
|---|---|---|
| 读已有程序、按现象查错，或在现有站点新增统计程序 | [Windows 便携包](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/LogicForge-v2.1-Windows.zip)，按[手册](desktop/README.md)安装依赖和随包 Skill，运行 `LogicForge.exe` | 本机查询、AI 诊断或经过审批的独立副本 |
| 让 Agent 接手工程，使用命令行入口 | [精简源码包](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/LogicForge-PLC-v2.1.zip)，安装内层 `tiaxmz-tgdwjp/` | [只读审查](#接手已有工程) · [故障排查](#按故障现象排查) · [单网络修复](#离线修复一个统计网络) |
| 从图片、Excel、PDF、Word 或文字整理 IO 点 | [IO 离线包](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/LogicForge-IO-v2.1.zip) 解压后双击 `wizard/index.html`，[试用 IO 识别](#先试-io-识别) | 浏览器离线导出 `project.json`，再交给 Agent |
| 先看软件能做什么 | [离线图文手册和报告](https://github.com/Wangjiapeng0630/LogicForge-PLC/releases/download/v2.1/LogicForge-v2.1-Guide.html)，下载后用浏览器打开 | 可离线阅读和打印 |

桌面端需 .NET 8 Desktop Runtime、Node.js 22+、TIA Portal V21、Openness 权限和本地 TiaMcpServer。AI 功能还需要已登录的 MiMoCode 与可用的模型额度。工程片段会发送到云端，先核对资料授权。项目不提供第三方软件、账号或许可证。

## 桌面端的执行边界

| 操作 | 工程师可以核对什么 | 会发生什么 |
|---|---|---|
| L0 只读 | 站点、变量、网络和调用位置 | 采集或查询快照，原工程不变 |
| L1 提议 | 输入地址、公式、修改前后差异或新增块和调用顺序 | 可拒绝提议。未批准时不会向工程导入候选稿 |
| L2 副本执行 | 确认本轮范围，检查编译、回读、重开结果和全站复查 | 本机执行器只处理隔离副本。新函数输入自动修正只可恢复批准稿 |

桌面端不提供原工程写入或在线下载。上表描述桌面流程的阶段。独立 CLI 的单网络修复按预先授权的网络工作，普通 Skill 会话的工具权限由宿主控制。网页向导仅生成配置，四个入口目前没有共用同一个审批服务。

## 从旧版升级

软件现名为 **LogicForge·序匠**，Windows 主程序为 `LogicForge.exe`。全局 Skill 仍叫 `tiaxmz-tgdwjp`，本机记忆与历史快照仍在 `tia-desk` 下。请保留这些目录，旧版快捷方式需改指向新程序。已有 Git 克隆可在仓库根目录运行以下命令。

```powershell
git remote set-url origin https://github.com/Wangjiapeng0630/LogicForge-PLC.git
```

## 第一次使用

启动时会自动检查本机依赖。点击左下角“环境检测”查看修复建议或手动测试 MCP 连接。检测不调用模型。若窗口无法启动，可先运行 Windows 包内的 `Check-Environment.cmd`。详见[环境检测说明](desktop/README.md#环境检测)。

1. 在“选择工程”里打开已关闭且目录完整的 `.ap21`。查看覆盖提示和各站编译状态。
2. 选中目标 PLC，以“本机追踪”查一个真实变量，确认站点、读写位置和数据类型。
3. 切换“新建程序”，例如输入“把合格件数与不合格件数相加，再算合格减不合格，写入独立 DB 供监视。请规划分块和调用顺序。”变量名换成你工程中的实际标签。
4. 核对审批窗口。通过后从回执点“复查全部 PLC 变更并打开副本”。保留原始工程和验收记录。

**本版范围** 新建程序面向已有 V21 站点，支持 Int M 区变量加减、独立 DInt 字段、1 个新 DB、1 至 4 个无参 LAD FC 和 OB1 末尾调用。自动修复限于纠正新 FC 的输入引用。未提供任意 FB、SCL、设备动作生成或在线下载。本机复编只验证离线材料。

[工程记忆实测](desktop/benchmark-v1.8.md) · [版本对比实测](desktop/benchmark-v1.9.md) · [程序开发实测](desktop/benchmark-v2.0.md)

## Skill 与网页向导

以下为独立的 Skill 和浏览器入口。配置向导保留 v1.2 版本号。桌面端“新建程序”的操作见[新建程序](desktop/README.md#新建程序)。

## 按故障现象排查

1. 完整安装 Skill，并按下文准备 Windows、Node.js 22+、MiMoCode、本机 tia-portal MCP 和匹配的 TIA V21。此功能只接受已关闭的完整 V21 工程。双击 [Start-Fault.cmd](tiaxmz-tgdwjp/Start-Fault.cmd) 选择 .ap21，或将文件拖到入口。准备快照需要启动隔离的博图实例。
2. 用现场语言说明现象，例如“两个产量分项都对，合计与百分比不对，按清零后百分比还有残值。请查原因，先不修改”。尽量附实际数值、期望值和发生条件。无需知道 PLC 名、块号或网络号。
3. 核对助手返回的站点、调用顺序、写入位置与上下游变量。需要修复时提出要求，核对本机确认窗口里的所有变动。不要批准未经核实的控制量。取消时不会动原工程。上位机写入、绝对地址别名、间接调用或物理接线问题可能需要额外证据。
4. 每次审批只授权预览中的整组改动。工具先核对所有源文件，再逐块导入新副本，整组编译、核对源码与文本资源、保存、重开、复编并再次核对。失败的尝试不交付。重试须重新预览、审批和复制。仅当客户端报告 verified 才使用 progress.json 所列工程进行后续人工复核。
5. 本机结果目录为 `%USERPROFILE%\.local\share\tia-fault\case-*`。保留好原工程和日志，失败时回到原工程。文件包含明文工程数据。模型收到对话与工具返回的必要片段。诊断过程中不向现场 PLC 写入。

本版支持跨站查找，写入限定在同一 PLC 的普通 LAD FC。一次最多修改 12 个统计运算输入，支持 Add、Sub、Mul、Div、Calculate 与 Move。保留原输出符号、硬件与调用序列。工具按语法校验，无法凭地址判定数值是否会参与动作控制。需要改变接线、触点、计时、通信、联锁或跨 PLC 写入时，只进行分析。原有编译错误请使用下方单网络修复入口。

## 离线修复一个统计网络

本版用本机 MiMoCode 查程序、提出修改及读取编译诊断。脚本将每次提交放在全新的 TIA V21 工程副本中。模型不直接拿到通用写入工具。

1. 安装完整 Skill 文件夹，确认下方 Windows 和博图环境。双击 [Start-Repair.cmd](tiaxmz-tgdwjp/Start-Repair.cmd) 选择已关闭的 V21 工程。入口将采集快照并列出支持的网络，审核原文和写入变量，只对已确认仅供统计的网络授权。没有候选时回到只读审查。
2. 进入 MiMoCode 后用自己的话说明问题与验收条件。比如“检查清零后比例显示是否有效，无计数时显示 0，有计数保留现有公式。改副本并复编。”工具会在本机进行编译及回读。云端模型收到对话及工具返回的工程片段。授权范围只适用于当前任务。
3. 查看控制台给出的结果目录。默认在 `%USERPROFILE%\.local\share\tia-repair`。只有 `repair/progress.json` 的状态为 `verified` 且指向的副本通过人工复核才可继续仿真，勿使用失败尝试目录。每次尝试都保留独立副本、提交原因、源码前后对照、诊断和调用日志。注意磁盘空间与源码保密。
4. 已有编译错误时，先定位错误并核准可写符号。使用下列命令将新会话限定到该处。示例命令从 Skill 文件夹运行，路径、站名、FC、网络和授权输出须换成实际值。若已有一致快照可省略采集。

```powershell
node scripts/tia-review.cjs capture "D:\Cases\Demo\Demo.ap21" "D:\Cases\snapshot"
node scripts/tia-repair.cjs prepare "D:\Cases\Demo\Demo.ap21" "D:\Cases\snapshot" "D:\Cases\repair" "Demo_PLC" FC10 2 "统计比例" "统计百分比"
Set-Location "D:\Cases\repair\assistant"
mimo --pure
```

**边界**　适用于已读到完整变量表、能追溯到 OB 的普通 LAD FC 内单个统计网络。仅接受有限比较与算术指令、显式 M 区数值标签。缺失输出符号修复仅允许替换一个符号。禁止把地址或名称当成非控制用途证明。上位机写入、绝对寻址、跨站访问仍需另查。动作、联锁、安全程序和硬件配置不在此工具的写入范围。每次最多三次实际提交，保存前后都校验目标源码，编译有错误或警告时不交付。编译正常不能替代功能测试。

## 接手已有工程

安装 `tiaxmz-tgdwjp` 到 `%USERPROFILE%\.config\mimocode\skills\` 下。保留整个同名文件夹。使用 Windows、Node.js 22+、本机 MiMoCode 和已配置的本地 tia-portal MCP。脚本读取 MiMoCode 用户配置里 TiaMcpServer.exe 的绝对路径。已在 TIA V21、TiaMcpServer 2.7.8、MiMoCode 1.3.14 上验证。V20 保留入口，仍需单独验证。旧工程请先另存升级副本。

1. 双击 [Start-Review.cmd](tiaxmz-tgdwjp/Start-Review.cmd) 选择已关闭的 .ap21 文件，或将文件拖到该入口。须保留工程完整目录。工具会在临时副本中按站编译、导出并生成快照，全程无需导出 project.json。
2. MiMoCode 打开后直接提问，例如“订单计满后会上报完成吗，哪一段真正停止上料？请给出网络号”。助手可查询设备映射与调用、地址及符号、单个网络源码。审读会话禁用原 tia-portal 和命令执行，不会把审读请求自动转成写回。普通 MiMoCode 会话也可使用 Skill 查程序或在明确授权后另做修改。
3. 快照保存在 `%USERPROFILE%\.local\share\tia-review\review-时间戳`，包含本地明文源码和变量表。云模型可接收对话与调用返回的片段，请只分析可授权的工程。用完按项目保密要求管理快照。需要再次讨论时，在快照的 `assistant` 子目录运行 `mimo --pure`。程序变更后重新采集，不要复用旧快照。
4. `review.md` 汇总调用与缺口，`index.json` 记录源文件校验值、编译结果和标签。采集结束仅代表已遍历，必须检查缺口。工具面向英文 Program blocks 软件树、S7DCL 和带引号的直接调用。上位机、动态调用、受保护块、连接伙伴、现场时序需单独核实。详见 [审读规范和命令](tiaxmz-tgdwjp/references/existing-project.md)。

## 先试 IO 识别

以下截图展示独立的离线网页向导 v1.2。

下载 IO 离线包，或在精简源码目录运行 `npm run assets:restore`。完整解压后保留 `wizard/` 和 `tiaxmz-tgdwjp/` 的相对位置。用新版桌面 Chrome 或 Edge 双击打开 [wizard/index.html](wizard/index.html)，进入 **② IO 点导入**。无需启动服务器或博图。离线识别不上传文件。

1. 选目标 PLC。只整理点表时无需先选 CPU。多台设备可在第一步添加，原表含 PLC 列时检查各行是否分到了对应设备。
2. 选择一个或多个文件，或在输入框粘贴截图。粘贴 Excel 单元格、文字后点 **识别文字**。
3. 对照原文修改地址、变量名、符号、备注或所属 PLC。图像可展开原图核对。橙色行有疑点，核实后手动勾选。红色行有冲突，需修正或取消勾选。
4. 点 **确认导入**，选中行追加到向导点表。点 **复制点表** 可直接粘贴至 Excel 或交给 Agent。要继续生成工程，再填写其他步骤。

![识别截图后，核对疑似 I 与数字 1 的混淆](docs/images/02-io.png)

| 材料 | 处理方式与边界 |
|---|---|
| Excel、CSV、TSV | 本地读取 xlsx、xlsm、xls 和分隔文本。读取多表，按表头识别列，支持常见左右并排的输入输出表。隐藏表和公式行需复核，不运行宏。 |
| 文字、TXT、粘贴内容 | 支持每行一点、常见中文描述、同一行多个地址和制表符。复杂叙述请结合原文确认。 |
| PNG、JPEG、BMP、WebP、截图 | 首次用到时加载本地中英文 OCR，对齐文字行。建议先裁去无关区域，保证小数点清晰。 |
| PDF | 每页优先提取文字，没有可识别地址时转为 OCR。图文混合页如有漏点，可勾选“PDF 全部按图片识别”后重新选文件。 |
| Word | 读取 docx 正文、表格和常见嵌图。旧 .doc 请另存为 docx 或复制文字。 |

以下四行可以直接粘贴到向导。

```text
I0.0 启动按钮 SB1 按下有效
I0.1 停止按钮 SB2 常闭
Q0.0 运行指示灯 HL1 绿色
M10.1 循环标志
```

**核对范围** 仅自动接收 I、Q、M 位地址，不猜测模拟量、字节、字、双字等数据类型。检查位号 0–7、方向、同一 PLC 地址和变量名重复。跨 PLC 可复用地址。OCR 可能漏掉整行或将字符错读为另一个合法地址，须按原表核对总数、首末行、左右栏和电平。长图、大表和多页扫描件较占内存，必要时分批导入。

## 安装和使用 Skill

复制仓库内含 `SKILL.md` 的整层 `tiaxmz-tgdwjp/` 文件夹到客户端技能目录，保留 `scripts/`、`references/` 和 `locales/`。

- MiMo Desktop / MiMoCode 全局目录 `~/.config/mimocode/skills/`，项目目录 `<project>/.mimocode/skills/`。
- Codex 用户技能目录 `~/.codex/skills/`。其他客户端按各自的技能目录安装。

新会话可直接发 IO 表并说“按 PLC 整理，列出不确定的地址，先不修改博图”。只需导入变量表时，说明目标工程、PLC 和表名。Agent 核对已有变量、增量导入并读回结果。导入向导和向博图写入变量表是两个独立步骤。

## 完整项目

| 向导步骤 | 填写和交付 |
|---|---|
| [① PLC 型号](docs/images/01-model.png) | 指定不同设备名、订货号和目标版本。固件按实物和硬件目录核实。预设清单不保证兼容。 |
| [② IO 点导入](docs/images/02-io.png) | 确认点表后再导出。默认仅携带点表和来源原文。需要 Agent 复核原件时，选文件前勾选附带原件，注意配置包也会包含原始资料。 |
| [③ 设备流程](docs/images/03-flow.png) | 分站说明模式、触发、步骤、完成条件、信号约定与故障处置。没有流程的新建站只保留空 Main，已有工程不清空。 |
| [④ 编程语言](docs/images/04-lang.png) | 选 LAD 或 SCL。混编方式按目标版本和用户要求核对。 |
| [⑤ 一键生成](docs/images/05-generate.png) | 处理阻断错误，核对缺项。下载或复制完整 `project.json`。预览省略附件正文。 |

把配置放到工作目录，对 Agent 说“按配置生成项目”。依次核对设备、导入 IO、提炼控制要求并等用户确认、搭框架、编写导入、编译和读回验证。实际更改工程需要可用的 TIA Portal、Openness 权限和支持相应操作的工具，例如原项目使用的 `tia-portal` MCP。工具不可用时只交付离线结果。版本下拉选项不代表对应导入方式已经过实测。网络接口和 IP 需另行组态。

## 验证与维护

在仓库根目录运行，推荐 Node.js 18 以上。命令行解析输出候选，不会写入 TIA。

```sh
node tiaxmz-tgdwjp/scripts/project.js "IO表.xlsx" --plc "PLC_1"
node tiaxmz-tgdwjp/scripts/project.js project.json
npm test
# 完整回归（需 Windows、PowerShell 7、.NET 8 SDK、.NET Framework 编译器及 Git 克隆）
npm ci --ignore-scripts
npm run assets:restore
npx playwright install chromium
npm test -- --full --windows
```

统一入口详见[测试与构建](desktop/README.md#从仓库构建)。浏览器测试需要 Playwright 和 Chromium，可以用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定 Chrome 可执行文件。OCR 测试使用中文字体，样例在 Microsoft YaHei 下验证。配置协议见 [wizard-config.md](tiaxmz-tgdwjp/references/wizard-config.md)，合并规则见 [io-import.md](tiaxmz-tgdwjp/references/io-import.md)。

### 离线组件

IO 离线包含全部浏览器依赖，日常使用不需要安装 npm 包。v2.1 从当前源码树移出 OCR 和 PDF 两个大型文件。旧提交仍保留它们，首次克隆建议使用 `git clone --depth 1 https://github.com/Wangjiapeng0630/LogicForge-PLC.git`。精简源码仍可处理表格和文字。图片和 PDF 请先运行 `npm run assets:restore`，从本仓库固定的历史提交获取资源并验证大小、SHA-256。断网时可运行 `npm run assets:restore -- "离线包解压目录/wizard/vendor"`。用 `npm run assets:verify` 检查。恢复操作不会覆盖校验失败的文件。`wizard/vendor/*.bin.js` 为已封装的浏览器资源，主要体积来自模型和 WebAssembly。各依赖按随附许可证分发。项目自身使用 [MIT](LICENSE)。

- 表格读取采用 [SheetJS CE 0.20.3](https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js)，保存在 `tiaxmz-tgdwjp/scripts/vendor/`，附 [许可](tiaxmz-tgdwjp/scripts/vendor/SheetJS-LICENSE.txt)。
- OCR 使用 [eSearch-OCR](https://github.com/xushengfeng/eSearch-OCR)、[PP-OCRv5 mobile 模型](https://github.com/xushengfeng/eSearch-OCR/releases/download/4.0.0/ppocr_v5_mobile.zip) 和 ONNX Runtime Web。文档解析使用 [PDF.js](https://github.com/mozilla/pdf.js) 与 [fflate](https://github.com/101arrowz/fflate)。许可见 [wizard/vendor](wizard/vendor)。

维护者需要重建浏览器组件时，在单独目录安装 `esearch-ocr@8.5.2 onnxruntime-web@1.22.0 pdfjs-dist@5.4.624 fflate@0.8.2`。将上述模型压缩包保存为该目录的 `ppocr.zip`，同时放入 [ort-license.txt](https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE) 和 [paddle-license.txt](https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/LICENSE)。从仓库根目录执行 `node tools/pack-offline.cjs "该目录"`。
