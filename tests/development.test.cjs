"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const {
  context,
  validate,
  render,
  fixInput,
  matchesDocument,
  planToken,
} = require("../tiaxmz-tgdwjp/scripts/desk-plan.cjs");
const { sha } = require("../tiaxmz-tgdwjp/scripts/fault-map.cjs");
const { auditCopy } = require("../tiaxmz-tgdwjp/scripts/desk-audit.cjs");
const original =
  'ORGANIZATION_BLOCK "Main"\r\n    // Keep  existing comments\r\nEND_ORGANIZATION_BLOCK\r\n';
const station = "Assembly";
function fixture() {
  const p = {
    plc: station,
    device: "station",
    compile: { state: "Success", errorCount: 0, warningCount: 0 },
    partial: false,
    blocks: [
      {
        id: "OB1",
        name: "Main",
        language: "LAD",
        blockPath: "Program blocks/Main",
        hash: sha(original),
        source: "Main.s7dcl",
        calls: [],
      },
    ],
    tags: ["A", "B", "C"].map((name, i) => ({
      name,
      address: "%MW" + i * 2,
      dataType: "Int",
      table: "T",
    })),
  };
  const d = {
    complete: true,
    sourceHash: sha("baseline"),
    project: "Demo",
    version: "21",
    devices: ["station"],
    plcs: [p],
  };
  const plan = {
    db: "V2_Report",
    reason: "示例",
    blocks: ["Sub", "Add"].map((op) => ({
      name: "V2_Calc" + op,
      networks: [{ left: "A", right: "B", op, field: "V2_Result" + op }],
    })),
  };
  const ctx = context(d, station);
  return { ctx, d, p, plan, docs: render(ctx, plan, original) };
}
test("显式选择健康、唯一、有 LAD OB1 的站点", () => {
  const { d, p } = fixture();
  assert.throws(() => context(d, ""));
  assert.throws(() => context({ ...d, plcs: [p, p] }, station));
  for (const patch of [
    { partial: true },
    { compile: { ...p.compile, warningCount: 1 } },
    { blocks: [{ ...p.blocks[0], language: "SCL" }] },
  ]) {
    assert.throws(() => context({ ...d, plcs: [{ ...p, ...patch }] }, station));
  }
});
test("模型计划只接受已有 Int M 区变量与独立的新字段，拒绝任意代码、重名和超范围输入", () => {
  for (const change of [
    (p) => (p.blocks[0].name = "../abc"),
    (p) => (p.blocks[1].name = "V2_CALCSub"),
    (p) => (p.blocks[0].networks[0].field = "V2_ResultAdd"),
    (p) => (p.blocks[0].networks[0].right = "%Q0.0"),
    (p) => (p.blocks[0].networks[0].op = "Move"),
    (p) => (p.blocks[0].networks[0].source = "override"),
    (p) => (p.blocks[0].networks = []),
    (p) => (p.blocks[0].networks = Array(9).fill(p.blocks[0].networks[0])),
    (p) => p.blocks.push(...p.blocks, ...p.blocks),
  ]) {
    const { plan, ctx } = fixture();
    change(plan);
    assert.throws(() => validate(ctx, plan));
  }
  const { d, p, plan } = fixture();
  p.tags.push({ ...p.tags[0], name: "a" });
  assert.throws(() => validate(context(d, station), plan));
  p.tags.pop();
  p.tags[0].address = "%QW2";
  assert.throws(() => validate(context(d, station), plan));
  p.tags[0].address = "%MW0";
  p.tags.push({ ...p.tags[0], name: "v2_report" });
  assert.throws(() => validate(context(d, station), plan));
});
test("新 DB、双 FC 和 OB1 调用顺序与批准稿一致，保持原有注释与空格", () => {
  const { docs } = fixture();
  assert.deepEqual(
    docs.map((d) => d.type),
    ["DB", "FC", "FC", "OB"],
  );
  assert.equal(docs[0].text.match(/: DInt;/g).length, 2);
  assert.ok(
    docs[3].text.startsWith(original.split("END_ORGANIZATION_BLOCK")[0]),
  );
  assert.match(docs[3].text, /"V2_CalcSub"\(\)[\s\S]*"V2_CalcAdd"\(\)/);
  assert.ok(
    !matchesDocument(
      docs[3],
      docs[3].text.replace("Keep  existing", "Keep existing"),
    ),
  );
  assert.ok(
    matchesDocument(
      docs[1],
      docs[1].text.replace(
        "            Sub(",
        "            \n            Sub(",
      ),
    ),
  );
  assert.ok(!matchesDocument(docs[1], docs[1].text.replace("Sub(", "Add(")));
});
test("自修只能恢复批准的 FC、网络、端口和符号，不接受其他有效标签或附加改动", () => {
  const { plan, docs } = fixture(),
    doc = docs[1];
  const staged = { [doc.name]: doc.text.replace('"B"', '"Missing"') };
  const fix = {
    block: doc.name,
    network: 1,
    pin: "in2",
    from: "Missing",
    to: "B",
    reason: "未定义",
  };
  assert.equal(fixInput(plan, docs, staged, fix), doc);
  for (const patch of [
    { network: 2 },
    { block: "Main" },
    { from: "C" },
    { to: "C" },
    { pin: "out" },
    { extra: "raw" },
  ])
    assert.throws(() => fixInput(plan, docs, staged, { ...fix, ...patch }));
  staged[doc.name] = staged[doc.name].replace("Sub(", "Add(");
  assert.throws(() => fixInput(plan, docs, staged, fix));
});
test("全站复查重新构建开发计划，识别未批准的调用、额外块、篡改的审批和变量", (t) => {
  const { ctx, plan, d, docs } = fixture();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "desk-build-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const session = path.join(root, "case-x", "session-y"),
    snapshot = path.join(root, "snapshot"),
    base = path.join(root, "original"),
    copy = path.join(session, "build-1", "Demo");
  for (const dir of [path.join(base, "System"), snapshot, copy])
    fs.mkdirSync(dir, { recursive: true });
  const input = path.join(base, "Demo.ap21"),
    file = path.join(copy, "Demo.ap21");
  fs.writeFileSync(input, "");
  fs.writeFileSync(file, "");
  fs.writeFileSync(path.join(base, "System", "PEData.plf"), "baseline");
  fs.writeFileSync(path.join(snapshot, "Main.s7dcl"), original);
  fs.writeFileSync(path.join(snapshot, "index.json"), JSON.stringify(d));
  const next = structuredClone(d),
    current = new Map();
  const verified = docs.map(({ name, text }, i) => ({
    name,
    hash: sha(text.replace(/\r\n/g, "\n")),
    id: ["DB4", "FC2", "FC3", "OB1"][i],
  }));
  next.plcs[0].blocks = docs.map(({ type, text, name }, i) => {
    current.set(sha(text), text);
    return {
      ...verified[i],
      hash: sha(text),
      blockPath: "Program blocks/" + name,
      source: name + ".s7dcl",
      language: type === "DB" ? "DB" : "LAD",
    };
  });
  const diff = validate(ctx, plan),
    decision = {
      id: "abc",
      turn: "xyz",
      allow: true,
      token: planToken(d, ctx, plan, diff),
    };
  const write = (name, data) =>
    fs.writeFileSync(path.join(session, name + ".json"), JSON.stringify(data));
  write("scope", { input, snapshot });
  write("decision", decision);
  write("development", {
    ...decision,
    development: true,
    plan,
    diff,
    device: ctx.p.device,
    project: d.project,
  });
  write("build", {
    state: "verified",
    development: true,
    plc: station,
    verified,
    projectFile: file,
    saved: true,
  });
  const run = () => auditCopy(root, fs.realpathSync(file), next, current);
  assert.equal(run().ok, true);
  const p = next.plcs[0];
  p.tags[0].address = "%MW8";
  assert.equal(run().ok, false);
  p.tags[0].address = "%MW0";
  p.blocks.push({ ...p.blocks[1], id: "FC8" });
  assert.equal(run().ok, false);
  p.blocks.pop();
  const ob = p.blocks.at(-1),
    text = current.get(ob.hash);
  current.set(ob.hash, text.replace("V2_CalcSub", "V2_CalcAdd"));
  assert.equal(run().ok, false);
  current.set(ob.hash, text);
  write("decision", { ...decision, allow: false });
  assert.equal(run().ok, false);
});
