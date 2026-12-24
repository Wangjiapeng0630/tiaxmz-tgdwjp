#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  { execFile, spawnSync } = require("node:child_process");
const { batch, trace } = require("./fault-map.cjs");
const {
  save,
  json,
  within,
  importBatch,
  requireThat: check,
} = require("./repair-core.cjs");
const { serve, tool } = require("./review-mcp.cjs");
const { capture } = require("./tia-review.cjs");
const { selectFile } = require("./launch-review.cjs");
const str = { type: "string", minLength: 1 },
  num = { type: "integer", minimum: 0 };
const fields = {
  plc: str,
  id: str,
  n: { type: "integer", minimum: 1 },
  op: {
    type: "string",
    enum: ["Move", "Add", "Sub", "Mul", "Div", "Calculate"],
  },
  pin: str,
  from: str,
  to: str,
};
const tools = [
  tool(
    "trace",
    "按一个符号、地址或关键词查跨块读写、相关符号与 OB 调用网络。未指定 plc 时搜所有站，同名符号按站隔离。",
    { term: str, plc: str, offset: num },
    ["term"],
  ),
  tool(
    "plan",
    "仅预览。把同一 PLC 的所有相关网络一起提交。edits 每项为 plc、id(FC号)、n(网络号)、op(指令)、pin(如 in2)、from 和 to（原值/新值均为字符串，标签去引号，保留小数格式）。仅替换数值统计运算的输入，不允许改输出。",
    {
      reason: str,
      edits: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: {
          type: "object",
          properties: fields,
          required: Object.keys(fields),
          additionalProperties: false,
        },
      },
    },
    ["reason", "edits"],
  ),
  {
    ...tool(
      "apply",
      "对刚预览的整组改动请求本机审批，获准后自动在离线副本批量导入、编译、比对、重开。随后轮询 status。",
      { token: str },
      ["token"],
    ),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  tool(
    "status",
    "等候最多 10 秒。running 时继续调用，retry 需依据诊断重新 plan。",
    {},
  ),
];
function describe(plan) {
  return plan.changes
    .map((x) =>
      [
        x.plc,
        x.id,
        x.name,
        "N" + x.n,
        x.op + "." + x.pin,
        x.from + " → " + x.to,
        "写入 " + x.outputs.join("、"),
      ].join("  "),
    )
    .join("\n");
}
async function approve(plan) {
  const body =
    "是否允许在独立副本中应用以下整组修改？\n" +
    plan.d.project +
    " / " +
    plan.p.device +
    "\n\n" +
    describe(plan) +
    "\n\n仅授权已确认不参与控制的统计量。修改后仍需人工复核。\n" +
    plan.token.slice(0, 16);
  const script =
    "Add-Type -AssemblyName System.Windows.Forms; $answer=[Windows.Forms.MessageBox]::Show($env:TIA_REVIEW_DIFF,'TIA v1.5',4,48,256); if($answer -ne 'Yes'){exit 3}";
  try {
    await require("node:util").promisify(execFile)(
      "powershell.exe",
      ["-NoProfile", "-Sta", "-Command", script],
      {
        windowsHide: true,
        timeout: 120000,
        env: { ...process.env, TIA_REVIEW_DIFF: body },
      },
    );
    return true;
  } catch {
    return false;
  }
}
function service(dir, config, authorize = approve, run = importBatch) {
  let pending = null,
    job = null;
  const progress = path.join(dir, "progress.json");
  const state = () =>
    fs.existsSync(progress) ? json(progress) : { state: "idle", attempt: 0 };
  const probes = new Set();
  let reads = 0;
  return {
    tools,
    observe(name, a, result) {
      const isRead = ["overview", "trace", "network", "search"].includes(name);
      const key = JSON.stringify([name, a.plc, a.id, a.n, a.term, a.offset]);
      const repeated = isRead && probes.has(key);
      if (isRead) {
        reads++;
        probes.add(key);
      }
      const event = {
        at: new Date().toISOString(),
        name,
        plc: a.plc,
        id: a.id,
        n: a.n,
        term: a.term,
        offset: a.offset,
        reads,
        repeated,
        state: result.state,
      };
      fs.appendFileSync(
        path.join(dir, "activity.jsonl"),
        JSON.stringify(event) + "\n",
      );
      if (!isRead || (!repeated && (reads < 16 || reads % 4 !== 0)))
        return result;
      return {
        ...result,
        reviewProgress: {
          reads,
          unique: probes.size,
          repeated,
          reminder:
            "请向用户简述当前证据和缺口。若源码算出的结果与报修读数相反，优先列出最小现场核对清单。没有新线索就停止检索，不要猜改。",
        },
      };
    },
    async call(name, a = {}) {
      if (name === "trace")
        return trace(config.snapshot, a.term, a.plc, a.offset);
      if (name === "status") {
        if (job)
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 10000);
            job.then(
              () => {
                clearTimeout(t);
                resolve();
              },
              () => {
                clearTimeout(t);
                resolve();
              },
            );
          });
        const s = state();
        return s.state === "running" && !job
          ? { state: "interrupted", accepted: false }
          : s;
      }
      const prev = state();
      check(
        !job && ["idle", "retry"].includes(prev.state) && prev.attempt < 3,
        "不可重复执行，请查 status",
      );
      if (name === "plan") {
        pending = null;
        check(
          typeof a.reason === "string" &&
            a.reason.trim() &&
            a.reason.length <= 3000,
          "请给出故障依据和预期值",
        );
        const plan = batch(config, a.edits);
        const token = plan.token.slice(0, 16);
        pending = { token, reason: a.reason, edits: a.edits };
        save(path.join(dir, "proposal.json"), {
          ...pending,
          changes: plan.changes,
        });
        return {
          state: "preview",
          token,
          diff: describe(plan),
          blocks: plan.blocks.length,
          edits: plan.changes.length,
        };
      }
      check(
        name === "apply" && pending && pending.token === a.token,
        "必须用最新的预览 token",
      );
      const proposal = pending;
      pending = null;
      const plan = batch(config, proposal.edits);
      check(plan.token.slice(0, 16) === a.token, "计划或源码已变化");
      const attempt = prev.attempt + 1,
        folder = path.join(dir, "attempt-" + attempt);
      const update = (s) => {
        const value = { ...s, attempt };
        save(progress, value);
        save(path.join(folder, "result.json"), value);
        return value;
      };
      fs.mkdirSync(folder);
      save(path.join(folder, "proposal.json"), {
        ...proposal,
        changes: plan.changes,
      });
      const start = update({ state: "running" });
      job = Promise.resolve()
        .then(async () => {
          if ((await authorize(plan)) !== true)
            return update({ state: "declined", accepted: false });
          const { p, blocks, d } = plan;
          save(path.join(folder, "approval.json"), {
            token: plan.token,
            changes: plan.changes,
            approvedAt: new Date().toISOString(),
          });
          const result = await run(
            config,
            folder,
            {
              p,
              project: d.project,
              dir: path.dirname(config.input),
              hash: d.sourceHash,
            },
            blocks.map(({ b, text }) => ({
              b,
              transform: (raw) =>
                (raw.startsWith("\uFEFF") ? "\uFEFF" : "") + text,
            })),
          );
          return update({ ...result, changes: plan.changes });
        })
        .catch((e) =>
          update({
            state: "retry",
            accepted: false,
            error: e.message.slice(0, 1600),
          }),
        )
        .finally(() => {
          job = null;
        });
      return start;
    },
  };
}
function prepare(input, snapshot, target) {
  const config = {
    input: fs.realpathSync(input),
    snapshot: fs.realpathSync(snapshot),
  };
  const d = json(path.join(snapshot, "index.json"));
  const dir = path.join(
    fs.realpathSync(path.dirname(path.resolve(target))),
    path.basename(target),
  );
  check(
    !within(path.dirname(config.input), dir) && !within(config.snapshot, dir),
    "使用全新外部目录",
  );
  check(
    d.complete &&
      d.version === "21" &&
      d.project === path.parse(config.input).name &&
      /\.ap21$/i.test(config.input) &&
      require("node:crypto")
        .createHash("sha256")
        .update(
          fs.readFileSync(
            path.join(path.dirname(config.input), "System/PEData.plf"),
          ),
        )
        .digest("hex") === d.sourceHash,
    "快照与 V21 工程不一致",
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
  for (const k of [
    "overview",
    "search",
    "network",
    ...tools.map((t) => t.name),
  ])
    permission["tiafault_" + k] = "allow";
  save(path.join(cwd, "mimocode.jsonc"), {
    permission,
    mcp: {
      nx: { enabled: false },
      "tia-portal": { enabled: false },
      tiareview: { enabled: false },
      tiarepair: { enabled: false },
      tiafault: {
        type: "local",
        enabled: true,
        command: [process.execPath, __filename, "serve", dir],
      },
    },
  });
  fs.copyFileSync(
    path.join(__dirname, "../references/fault.md"),
    path.join(cwd, "AGENTS.md"),
  );
  return cwd;
}
async function start(input, snapshot) {
  input = fs.realpathSync(input);
  check(/\.ap21$/i.test(input), "仅支持关闭的 V21 完整工程");
  const root = path.join(os.homedir(), ".local", "share", "tia-fault");
  check(!within(path.dirname(input), root), "工作区应在工程外");
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, "case-"));
  console.log("诊断与独立副本保存在", dir);
  if (!snapshot) {
    snapshot = path.join(dir, "snapshot");
    await capture(input, snapshot);
  }
  const cwd = prepare(input, snapshot, path.join(dir, "review"));
  console.log(
    "请直接描述故障现象、实际读数和期望。云模型可收到检索到的必要工程片段。请在弹窗中核对整组改动。",
  );
  const result = spawnSync("mimo.exe", ["--pure"], {
    cwd,
    stdio: "inherit",
    shell: false,
  });
  if (result.error || result.status !== 0)
    throw Error("MiMoCode 启动或退出异常");
  const file = path.join(dir, "review", "progress.json");
  if (fs.existsSync(file)) {
    const d = json(file);
    console.log(
      d.state,
      d.state === "verified" ? d.projectFile : "未验收，禁止使用尝试目录",
    );
  }
}
if (require.main === module)
  (async () => {
    const [action, a, b, c] = process.argv.slice(2);
    if (action === "prepare") console.log(prepare(a, b, c));
    else if (action === "serve") {
      const cfg = json(path.join(a, "scope.json"));
      serve(cfg.snapshot, service(a, cfg));
    } else if (action === "start") {
      const f = a || selectFile();
      if (f) await start(f, b);
    } else
      throw Error(
        "start [工程文件.ap21] [可选快照目录] 或 prepare <工程> <快照> <新目录>",
      );
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { service, prepare, start, describe };
