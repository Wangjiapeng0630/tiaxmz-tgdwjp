#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { spawnSync } = require("node:child_process");
const { createInterface } = require("node:readline/promises");
const { selectFile } = require("./launch-review.cjs");
const { capture, network } = require("./tia-review.cjs");
const { prepare } = require("./tia-repair.cjs");
const { scope, json, within } = require("./repair-core.cjs");

function candidates(input, snapshot, d) {
  const list = [];
  for (const p of d.plcs)
    for (const b of p.blocks) {
      if (
        b.language !== "LAD" ||
        b.route !== "referenced" ||
        !/^FC\d+$/.test(b.id) ||
        p.partial ||
        p.compile?.errorCount !== 0
      )
        continue;
      for (const section of b.sections || []) {
        const n = section.n;
        const raw = network(snapshot, p.plc, b.id, n);
        const writes = [
          ...new Set(
            [...raw.source.matchAll(/\bout\d*\s*=>\s*"([^"\r\n]+)"/g)].map(
              (m) => m[1],
            ),
          ),
        ];
        if (!writes.length || raw.next !== null) continue;
        const c = { input, snapshot, plc: p.plc, id: b.id, n, writes };
        try {
          scope(c);
        } catch {
          continue;
        }
        list.push({ ...c, name: b.name, device: p.device, source: raw.source });
      }
    }
  return list;
}

async function start(input, snapshot) {
  input = fs.realpathSync(input);
  if (!/\.ap21$/i.test(input)) throw Error("修复入口仅支持已关闭的 V21 副本");
  const base = path.join(os.homedir(), ".local", "share", "tia-repair");
  if (within(path.dirname(input), base))
    throw Error("工作区须位于工程目录之外");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, "session-"));
  console.log("本机结果目录", dir);
  if (!snapshot) {
    snapshot = path.join(dir, "snapshot");
    await capture(input, snapshot);
  }
  snapshot = fs.realpathSync(snapshot);
  const d = json(path.join(snapshot, "index.json"));
  for (const gap of d.gaps) console.warn("覆盖提示", gap);
  const list = candidates(input, snapshot, d);
  if (!list.length)
    throw Error(
      "没有符合写入约束的网络。已有编译错误时请先审读，再用 prepare 指定已确认的输出符号。",
    );
  console.log(
    "候选按语法筛选，不能自动判断控制用途。仅选择确认用于统计显示的网络。",
  );
  list.forEach((c, i) =>
    console.log(
      i + 1,
      c.plc,
      c.device,
      c.id,
      c.name,
      "网络",
      c.n,
      "写入",
      c.writes.join("、"),
    ),
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let cwd;
  try {
    const c = list[Number(await rl.question("选择网络序号，回车取消 > ")) - 1];
    if (!c) return;
    console.log(c.source);
    console.log(
      "选定网络可在新副本修改。模型可收到必要工程片段。请先核对目标变量不参与控制。",
    );
    if (
      (
        await rl.question("允许修改 " + c.writes.join("、") + " 时输入 YES > ")
      ).trim() !== "YES"
    )
      return;
    cwd = prepare(
      input,
      snapshot,
      path.join(dir, "repair"),
      c.plc,
      c.id,
      c.n,
      c.writes,
    );
  } finally {
    rl.close();
  }
  console.log(
    "在 MiMoCode 中说明排故需求和验收条件。只有 verified 状态可作为已复编的离线候选。",
  );
  const result = spawnSync("mimo.exe", ["--pure"], {
    cwd,
    stdio: "inherit",
    shell: false,
  });
  if (result.error || result.status !== 0)
    throw Error("MiMoCode 退出异常，请检查本机安装");
  const f = path.join(dir, "repair", "progress.json");
  if (fs.existsSync(f)) {
    const r = json(f);
    console.log(r.state, r.state === "verified" ? r.projectFile : "请查阅日志");
  }
}
if (require.main === module)
  (async () => {
    const f = process.argv[2] || selectFile();
    if (f) await start(f, process.argv[3]);
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { candidates };
