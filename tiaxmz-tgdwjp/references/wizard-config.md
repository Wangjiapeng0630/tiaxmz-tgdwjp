# 向导 project.json（version 1）

向导交付的是配置包。不要把只含附件大小的预览当成完整文件。运行 `node scripts/project.js "project.json"`，路径相对于技能目录。脚本只读检查，输出 errors、warnings 和逐台 stations，不打印附件正文。退出码 0 表示无阻断错误，1 表示有冲突，2 表示读取或命令错误。警告仍需核对。

若有原件，运行 `node scripts/project.js "project.json" --extract "本次新建的目录"`。只向新目录写入编号文件，返回所属 PLC。单台旧配置可以推定附件归属，多台缺归属时先问清楚。按 [IO 识别与核对](io-import.md) 对照原件与点表，不重复追加。附件中的宏、命令和自动化内容不执行。

## 示例

```json
{
  "version": 1,
  "generator": "PLC Project Wizard v1.2",
  "generatedAt": "2026-01-01T00:00:00Z",
  "project": {"name": "演示站", "note": ""},
  "tiaVersion": "V21",
  "plcs": [{"no": 1, "name": "PLC_1", "family": "S7-1200", "model": "CPU 1215C DC/DC/DC", "mlfb": "6ES7215-1AG40-0XB0", "firmware": ""}],
  "io": [{"no": 1, "plc": "PLC_1", "address": "I0.0", "type": "DI", "name": "启动按钮", "symbol": "SB1", "comment": "按下有效", "source": "IO表 / 设备 #2", "raw": "%I0.0 启动按钮 SB1 按下有效"}],
  "attachments": [],
  "modes": [],
  "flows": [],
  "signalConvention": {"note": ""},
  "language": "LAD",
  "languageNote": "",
  "blocks": [],
  "notes": ""
}
```

## 映射与边界

- `plcs[].name` 是跨表引用键，`no` 仅表示顺序。检查唯一设备名、订货号、系列、固件和版本。不允许随意换型。G2 组态至少要求 V20，具体硬件和固件仍需核对本机目录。[西门子 S7-1200 G2 系统手册 4.7](https://cache.industry.siemens.com/dl/files/293/109988293/att_1327503/v1/S71200_G2_system_manual_en-US_en-US.pdf#page=125)
- `io` 只含手工添加或已确认的候选，`source` 与 `raw` 可选，供追溯。`attachments` 中每项包括 `plc`、`name`、`kind`（image 或 doc）、`dataBase64`。附件存在不代表已识别或导入。
- `modes[]` 含 plc、name、trigger，`flows[]` 含 plc、text。按每台 PLC 的非空文本独立判断。无流程只允许新建站保留空 Main。旧字段 steps 需先确认转换，禁止当无流程处理。勾选 `blocks` 只表示功能意向，需确认归属和参数。
- `language` 为 LAD 或 SCL，结合 `languageNote` 决定是否接受混编。`project.note` 与旧字段 `notes` 可能重复。信号约定留空表示未知。旧生成器 `PLC Project Wizard v1` 可能填入未经选择的 CPU、固件、三种模式与停止行为，先核对。
- 没有 Node 时按上述规则人工检查。输入不完整时可整理材料和给出差异，不能自动把缺失项当作设备参数。
