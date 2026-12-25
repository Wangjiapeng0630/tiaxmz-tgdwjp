"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { batch, sha } = require("./fault-map.cjs");
const { json } = require("./repair-core.cjs");
const { checkSource } = require("./desk-memory.cjs");

// Rebuild the expected whole-block text from the approved edits. A network-level
// diff alone could miss an unrelated edit on a second pin of the same instruction.
function auditScope(config, approval, after, current) {
  const plan = batch(config, approval.changes);
  if (approval.token !== plan.token)
    throw Error("审批与基线、目标块或修改内容不匹配");
  return compareScope(config, plan, after, current);
}

function auditDevelopment(config, approval, decision, result, after, current) {
  const {
    context,
    render,
    validate,
    matchesDocument,
    planToken,
  } = require("./desk-plan.cjs");
  const d = json(path.join(config.snapshot, "index.json"));
  const ctx = context(d, result.plc),
    verified = checkSource(config, d);
  const plan = approval.plan,
    diff = validate(ctx, plan);
  if (
    !result.development ||
    !approval.development ||
    approval.device !== ctx.p.device ||
    approval.project !== d.project ||
    decision.allow !== true ||
    !approval.id ||
    !approval.turn ||
    ["turn", "id", "token"].some((k) => approval[k] !== decision[k]) ||
    diff !== approval.diff ||
    planToken(d, ctx, plan, diff) !== approval.token
  )
    throw Error("开发审批与工程或执行记录不符");
  const docs = render(ctx, plan, verified.get(ctx.ob.hash));
  const blocks = docs.map((doc) => {
    const record = result.verified.find((x) => x.name === doc.name);
    const b = after.plcs
      .find((x) => x.plc === ctx.p.plc)
      ?.blocks.find((x) => x.id === record?.id);
    const text = current.get(b?.hash);
    if (
      !b?.source ||
      !text ||
      !b.id.startsWith(doc.type) ||
      b.name !== doc.name ||
      b.blockPath !== "Program blocks/" + doc.name ||
      b.language !== (doc.type === "DB" ? "DB" : "LAD") ||
      (doc.type === "OB"
        ? b.id !== ctx.ob.id
        : ctx.p.blocks.some((old) => old.id === b.id)) ||
      !matchesDocument(doc, text) ||
      sha(text.replace(/\r\n/g, "\n")) !== record.hash
    )
      throw Error("开发副本与批准稿不符 " + doc.name);
    return { b, text };
  });
  return {
    ...compareScope(
      config,
      {
        d,
        p: ctx.p,
        blocks,
        changes: [],
        added: blocks.slice(0, -1).map((x) => x.b),
      },
      after,
      current,
    ),
    diff,
  };
}

function compareScope(config, plan, after, current) {
  const before = plan.d;
  checkSource(config, before);
  if (
    before.project !== after.project ||
    before.version !== after.version ||
    !after.complete
  )
    throw Error("工程身份不符或快照不完整");
  const issues = [];
  const signature = (items) =>
    JSON.stringify(items.map((x) => JSON.stringify(x)).sort());
  const flags = (d) =>
    (d.gaps || []).filter((s) => !s.endsWith(" · 非 PLC，需单独检查上位机"));
  if (flags(before).length || flags(after).length)
    issues.push("存在未解决的采集或编译提示");
  if (
    !before.devices?.length ||
    signature(before.devices) !== signature(after.devices || [])
  )
    issues.push("设备清单缺失或变化");
  const expected = new Map(plan.blocks.map(({ b, text }) => [b.id, sha(text)]));
  const lines = [];
  let tags = 0,
    blocks = 0,
    matched = 0,
    unchanged = 0;
  function unique(list, field) {
    const m = new Map();
    for (const x of list) {
      if (!x[field] || m.has(x[field])) throw Error("无法唯一核对 " + field);
      m.set(x[field], x);
    }
    return m;
  }
  const prior = unique(before.plcs, "plc"),
    found = unique(after.plcs, "plc");
  if (
    !prior.size ||
    signature([...prior.keys()]) !== signature([...found.keys()])
  )
    issues.push("PLC 站点清单缺失或变化");
  const defs = (p) =>
    signature(p.tags.map((t) => [t.table, t.name, t.address, t.dataType]));
  for (const [plc, a] of prior) {
    const b = found.get(plc);
    if (!b) {
      issues.push(plc + " 未找到");
      continue;
    }
    if (a.device !== b.device) issues.push(plc + " 设备名称变化");
    if (
      a.partial !== false ||
      b.partial !== false ||
      !Array.isArray(a.tags) ||
      !Array.isArray(b.tags) ||
      defs(a) !== defs(b)
    )
      issues.push(plc + " 变量表不完整或定义有变化");
    if (
      [a, b].some(
        (p) =>
          p.compile?.state !== "Success" ||
          p.compile.errorCount !== 0 ||
          p.compile.warningCount !== 0,
      )
    )
      issues.push(plc + " 编译结果未知或存在错误、警告");
    const expectedBlocks =
      plc === plan.p.plc && plan.added
        ? [...a.blocks, ...plan.added]
        : a.blocks;
    const oldBlocks = unique(expectedBlocks, "id"),
      newBlocks = unique(b.blocks, "id");
    if (
      !oldBlocks.size ||
      signature([...oldBlocks.keys()]) !== signature([...newBlocks.keys()])
    )
      issues.push(plc + " 块清单缺失或变化");
    const start = issues.length;
    for (const [id, x] of oldBlocks) {
      const y = newBlocks.get(id);
      const approved = plc === plan.p.plc && expected.has(id);
      const target = approved ? expected.get(id) : x.hash;
      if (
        !x.source ||
        !y?.source ||
        ["name", "language", "blockPath"].some((k) => x[k] !== y[k]) ||
        !current.has(y.hash) ||
        sha(current.get(y.hash)) !== target
      ) {
        issues.push(
          plc +
            " " +
            id +
            (approved
              ? " 与批准后的完整源码不符"
              : " 未授权变化或缺少可比源码"),
        );
      } else if (approved) matched++;
      else unchanged++;
    }
    blocks += b.blocks.length;
    tags += b.tags?.length || 0;
    lines.push({
      plc,
      blocks: b.blocks.length,
      tags: b.tags?.length || 0,
      sourceIssues: issues.length - start,
      errors: b.compile?.errorCount,
      warnings: b.compile?.warningCount,
    });
  }
  if (matched !== expected.size) issues.push("未核实所有目标块");
  return {
    ok: !issues.length,
    issues,
    lines,
    blocks,
    tags,
    matched,
    unchanged,
    changes: plan.changes,
    before: before.sourceHash,
    after: after.sourceHash,
    excluded: (after.gaps || []).filter((s) =>
      s.endsWith(" · 非 PLC，需单独检查上位机"),
    ),
  };
}

// Only inspect receipts created by this desktop's isolated attempt directory.
function auditCopy(root, input, data, current) {
  const relative = path.relative(root, input).split(path.sep);
  if (
    relative.length !== 5 ||
    !/^case-[\w-]+$/.test(relative[0]) ||
    !/^session-[\w-]+$/.test(relative[1]) ||
    !/^(?:attempt-\d+|build-1)$/.test(relative[2])
  )
    return null;
  try {
    const folder = path.dirname(path.dirname(input)),
      session = path.dirname(folder);
    const isBuild = relative[2] === "build-1";
    const result = json(
      isBuild
        ? path.join(session, "build.json")
        : path.join(folder, "result.json"),
    );
    if (
      result.state !== "verified" ||
      !result.saved ||
      fs.realpathSync(result.projectFile) !== input
    )
      throw Error("该副本缺少匹配的保存和重开核验记录");
    if (isBuild)
      return auditDevelopment(
        json(path.join(session, "scope.json")),
        json(path.join(session, "development.json")),
        json(path.join(session, "decision.json")),
        result,
        data,
        current,
      );
    return auditScope(
      json(path.join(session, "scope.json")),
      json(path.join(folder, "approval.json")),
      data,
      current,
    );
  } catch (e) {
    return {
      ok: false,
      issues: ["无法完成审批复查 · " + e.message],
      lines: [],
      changes: [],
    };
  }
}
module.exports = { auditScope, auditCopy };
