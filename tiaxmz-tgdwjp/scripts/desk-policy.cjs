"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const { serve, execute } = require("./review-mcp.cjs");
const { service, describe } = require("./tia-fault.cjs");
const { json } = require("./repair-core.cjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const limit = 20;
function publish(file, data) {
  const tmp = file + "." + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
function read(file) {
  try {
    return json(file);
  } catch {
    return null;
  }
}
function approval(dir, turn, plan) {
  const id = randomUUID(),
    request = {
      id,
      turn,
      token: plan.token,
      diff: describe(plan),
      changes: plan.changes,
      project: plan.d.project,
      device: plan.p.device,
    };
  publish(path.join(dir, "approval-request.json"), request);
  return (async () => {
    try {
      for (let i = 0; i < 480; i++) {
        const active = read(path.join(dir, "turn.json"));
        if (active?.id !== turn || !active.repair) return false;
        const decision = read(path.join(dir, "decision.json"));
        if (decision?.id === id)
          return (
            decision.turn === turn &&
            decision.token === plan.token &&
            decision.allow === true
          );
        await wait(250);
      }
      return false;
    } finally {
      fs.rmSync(path.join(dir, "approval-request.json"), { force: true });
    }
  })();
}
const key = (a) => JSON.stringify([a.plc, a.id, a.n]);
function guarded(dir, cfg, run) {
  let turn = null,
    reads = 0,
    seen = new Set(),
    preview = null;
  const core = service(dir, cfg, (p) => approval(dir, turn, p), run);
  return {
    tools: core.tools,
    async dispatch(name, a) {
      const current = read(path.join(dir, "turn.json"));
      if (!current?.id) throw Error("当前轮已结束，停止调用。");
      if (turn !== current.id) {
        turn = current.id;
        reads = 0;
        seen.clear();
        preview = null;
      }
      if (name === "status") return core.call(name, a);
      if (name === "plan" || name === "apply") {
        if (!current.repair)
          throw Error("本轮仅诊断。请报告依据并等待用户选择修复模式。");
        if (name === "plan") {
          preview = null;
          if (
            !Array.isArray(a.edits) ||
            !a.edits.every((edit) => seen.has(key(edit)))
          )
            throw Error("先用 network 阅读本轮全部目标网络。");
          const result = await core.call(name, a);
          preview = result.token;
          return result;
        }
        if (!preview || preview !== a.token) throw Error("需要本轮预览和审批");
        preview = null;
        return core.call(name, a);
      }
      if (++reads > limit)
        return {
          state: "needs_input",
          message:
            "本轮读取结束。停止检索，立即输出已知、矛盾和最少的核对问题。",
        };
      const result =
        name === "trace"
          ? await core.call(name, a)
          : execute(cfg.snapshot, name, a);
      if (name === "network" && !a.offset) seen.add(key(a));
      return {
        ...result,
        remaining: limit - reads,
        ...(reads >= 10
          ? {
              checkpoint:
                "用样例计算。已能解释就立即收尾。若源码与报修矛盾，停止扩大范围，直接追问运行版本、数据源或采样依据。",
            }
          : {}),
      };
    },
    observe: core.observe,
  };
}
if (require.main === module) {
  const dir = process.argv[2],
    cfg = json(path.join(dir, "scope.json"));
  serve(cfg.snapshot, guarded(dir, cfg));
}
module.exports = { guarded, limit, publish, read, approval };
