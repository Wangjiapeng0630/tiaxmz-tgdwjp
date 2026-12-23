#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");
const { capture } = require("./tia-review.cjs");
const { prepare } = require("./review-mcp.cjs");
function selectFile() {
  const script =
    "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);Add-Type -AssemblyName System.Windows.Forms;$d=New-Object System.Windows.Forms.OpenFileDialog;$d.Title='选择已关闭的 TIA 工程，分析将在临时副本上进行';$d.Filter='TIA Portal (*.ap20;*.ap21)|*.ap20;*.ap21';if($d.ShowDialog() -eq 'OK'){[Console]::Write($d.FileName)};$d.Dispose()";
  return execFileSync(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", script],
    { encoding: "utf8", windowsHide: true },
  ).trim();
}
async function start(input, base, run = capture, launch = spawnSync) {
  const parent = path.dirname(fs.realpathSync(input));
  const r = path.relative(parent, path.resolve(base));
  if (!(path.isAbsolute(r) || r === ".." || r.startsWith(".." + path.sep)))
    throw Error("请将快照目录放在原工程外");
  fs.mkdirSync(base, { recursive: true });
  const dir = path.join(base, "review-" + Date.now());
  console.log("正在采集离线副本，结果保留在", dir);
  const d = await run(input, dir);
  if (!d.plcs.some((p) => p.blocks.some((b) => b.source)))
    throw Error("没有可读程序块，请核对 review.md 中的缺口");
  prepare(dir);
  for (const issue of d.gaps) console.warn("需核对", issue);
  console.log("进入 MiMoCode 后可直接提问。模型会接收对话和所调用的工程片段。");
  const result = launch("mimo.exe", ["--pure"], {
    cwd: path.join(dir, "assistant"),
    stdio: "inherit",
    shell: false,
  });
  if (result.error || result.status !== 0)
    throw Error(
      "MiMoCode 未正常启动或退出。确认可运行 mimo.exe，可在上面的 assistant 目录重试 mimo --pure。",
    );
  return dir;
}
if (require.main === module)
  (async () => {
    const input = process.argv[2] || selectFile();
    if (input)
      await start(
        input,
        path.join(os.homedir(), ".local", "share", "tia-review"),
      );
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { start, selectFile };
