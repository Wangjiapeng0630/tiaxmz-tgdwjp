#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const {
  scope,
  attempt,
  checkCandidate,
  summary,
  json,
  save,
  requireThat,
  within,
} = require("./repair-core.cjs");
const { serve, tool } = require("./review-mcp.cjs");
function prepare(input, snapshot, target, plc, id, n, writes) {
  const config = {
    input: fs.realpathSync(input),
    snapshot: fs.realpathSync(snapshot),
    plc,
    id,
    n: Number(n),
    writes,
  };
  const s = scope(config);
  const dir = path.join(
    fs.realpathSync(path.dirname(path.resolve(target))),
    path.basename(target),
  );
  requireThat(
    !within(s.dir, dir) && !within(config.snapshot, dir),
    "需要独立的工作目录",
  );
  fs.mkdirSync(dir);
  save(path.join(dir, "scope.json"), config);
  const cwd = path.join(dir, "assistant");
  fs.mkdirSync(cwd);
  const permission = {
    "*": "deny",
    skill: "allow",
    skill_search: "allow",
    mcp_tool_search: "allow",
    mcp_tool_use: "allow",
  };
  for (const name of [
    "overview",
    "search",
    "network",
    "diagnose",
    "submit",
    "status",
  ])
    permission["tiarepair_" + name] = "allow";
  save(path.join(cwd, "mimocode.jsonc"), {
    permission,
    mcp: {
      nx: { enabled: false },
      "tia-portal": { enabled: false },
      tiareview: { enabled: false },
      tiarepair: {
        type: "local",
        enabled: true,
        command: [process.execPath, __filename, "serve", dir],
      },
    },
  });
  fs.copyFileSync(
    path.join(__dirname, "../references/repair.md"),
    path.join(cwd, "AGENTS.md"),
  );
  console.log(
    "已限定离线副本",
    plc,
    id,
    "N" + n,
    "，打开 MiMoCode 工作目录",
    cwd,
  );
  return cwd;
}
function service(dir, config, run = attempt) {
  const base = scope(config);
  const { p, b, body } = base;
  const tools = [
    tool(
      "diagnose",
      "先读取博图离线编译诊断、限定范围和原始网络。其他查询始终为基线。",
      {},
    ),
    {
      ...tool(
        "submit",
        "在独立副本中导入、编译、比对、保存并重开。body 是完整 RUNG 至 END_RUNG 正文，可含多条 RUNG，无行号或 NETWORK。返回后用 status 等待真实结果。",
        { body: { type: "string" }, reason: { type: "string" } },
        ["body", "reason"],
      ),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    tool(
      "status",
      "等待本次提交最多 12 秒，running 时继续调用，retry 时按错误重写并提交。",
      {},
    ),
  ];
  const progress = path.join(dir, "progress.json");
  let job,
    examined = false;
  function state() {
    return fs.existsSync(progress)
      ? json(progress)
      : { state: "idle", attempt: 0 };
  }
  return {
    tools,
    async call(name, a) {
      if (name === "diagnose") {
        examined = true;
        return {
          plc: p.plc,
          device: p.device,
          block: b.name,
          id: b.id,
          n: config.n,
          baseline: summary(p.compile),
          body,
          current: state(),
          limit: 3,
        };
      }
      if (name === "status") {
        if (job)
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 12000);
            job.finally(() => {
              clearTimeout(t);
              resolve();
            });
          });
        const current = state();
        if (!job && current.state === "running")
          return {
            state: "interrupted",
            message:
              "请检查当前任务的 audit.json，切勿并发提交或使用未核验工程。",
          };
        return current;
      }
      requireThat(name === "submit" && examined, "先诊断再提交");
      const last = state();
      requireThat(
        !job && ["idle", "retry"].includes(last.state) && last.attempt < 3,
        "已有任务或已到上限，查看 status",
      );
      checkCandidate(config, base, a.body);
      requireThat(
        typeof a.reason === "string" && a.reason.trim(),
        "说明调整理由并给出实际改动",
      );
      const number = last.attempt + 1,
        folder = path.join(dir, "attempt-" + number);
      fs.mkdirSync(folder);
      save(path.join(folder, "submission.json"), {
        body: a.body,
        reason: a.reason,
      });
      const update = (value) => {
        const d = { ...value, attempt: number };
        save(progress, d);
        save(path.join(folder, "result.json"), d);
        return d;
      };
      const start = update({ state: "running" });
      job = Promise.resolve()
        .then(() => run(config, folder, a.body))
        .then(update)
        .catch((e) =>
          update({
            state: "retry",
            error: e.message.slice(0, 1300),
            accepted: false,
          }),
        )
        .finally(() => {
          job = null;
        });
      return start;
    },
  };
}
if (require.main === module)
  try {
    const [action, dir, snap, target, plc, id, n, ...writes] =
      process.argv.slice(2);
    if (action === "prepare" && writes.length)
      prepare(dir, snap, target, plc, id, n, writes);
    else if (action === "serve") {
      const c = json(path.join(dir, "scope.json"));
      serve(c.snapshot, service(dir, c));
    } else
      throw Error(
        "prepare <工程.ap21> <快照目录> <新目录> <PLC> <FC号> <网络序号> <允许的输出符号...>",
      );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
module.exports = { prepare, service };
