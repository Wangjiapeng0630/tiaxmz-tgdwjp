const { test } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const {
  validate,
  attempt,
  scope,
  cut,
  norm,
} = require("../tiaxmz-tgdwjp/scripts/repair-core.cjs");
const { service, prepare } = require("../tiaxmz-tgdwjp/scripts/tia-repair.cjs");
const orig = 'RUNG wire#powerrail\nMove(in := 0.0, out1 => "统计")\nEND_RUNG';
const body = orig.replace("0.0", "1.0");
const tag = { name: "统计", dataType: "Real", address: "%MD90" };
const digest = (s) => createHash("sha256").update(s).digest("hex");
const code =
  'FUNCTION "统计显示" : Void\r\n NETWORK\r\n' +
  orig +
  "\r\n END_NETWORK\r\n NETWORK\r\n END_NETWORK\r\nEND_FUNCTION";
test("仅替换目标正文并保留其他网络和符号内空白", () => {
  const c = cut(code, 1);
  assert.equal(c.body, orig);
  assert.equal(cut(c.replace(body), 2).body, "");
  assert.throws(() => cut(code, 0));
  assert.throws(() => cut(code, 3));
  assert.notEqual(norm('"A B"'), norm('"AB"'));
});
test("限定读写和语法，拒绝控制指令、任意调用和越界", () => {
  validate(body, [tag], ["统计"]);
  for (const s of [
    body.replace("统计", "电机"),
    body.replace("1.0", "%Q0.0"),
    body.replace("1.0", '"未知"'),
    body.replace("Move", "S_Coil"),
    body + "\nEND_NETWORK",
    body + "//x",
    body.replace("1.0", '"运行"()'),
    body.replace("out1 =>", "out1 :="),
    body.replace("Move", '"DB".PUT'),
  ])
    assert.throws(() => validate(s, [tag], ["统计"]));
});
function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "tia14-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "Input"),
    snapshot = path.join(base, "snapshot"),
    folder = path.join(base, "test");
  fs.mkdirSync(path.join(root, "System"), { recursive: true });
  fs.mkdirSync(snapshot);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(root, "System/PEData.plf"), "original");
  fs.writeFileSync(path.join(root, "Demo.ap21"), "demo");
  fs.writeFileSync(path.join(snapshot, "a.s7dcl"), code);
  const p = {
    plc: "PLC_A",
    device: "Station 2",
    tags: [tag],
    compile: { state: "Success", errorCount: 0, warningCount: 0 },
    blocks: [
      {
        id: "FC1",
        name: "统计显示",
        language: "LAD",
        blockPath: "Program blocks/统计显示",
        source: "a.s7dcl",
        hash: digest(code),
        route: "referenced",
      },
    ],
  };
  const data = {
    schema: 1,
    complete: true,
    project: "Demo",
    version: "21",
    sourceHash: digest("original"),
    plcs: [p],
  };
  const write = () =>
    fs.writeFileSync(path.join(snapshot, "index.json"), JSON.stringify(data));
  write();
  const config = {
    input: path.join(root, "Demo.ap21"),
    snapshot,
    plc: p.plc,
    id: "FC1",
    n: 1,
    writes: ["统计"],
  };
  const calls = [];
  const engine =
    (opt = {}) =>
    async (run) => {
      let current = code,
        compiled = 0;
      return run(async (op, a) => {
        calls.push(op);
        switch (op) {
          case "Bootstrap":
            return { environment: { tiaVersionInUse: 21 } };
          case "ConnectIsolated":
            return { meta: { isolated: true } };
          case "OpenProject":
            assert.notEqual(config.input, a.path);
            assert.equal(a.closeForeignProject, false);
            return {
              message:
                "Project '" +
                (opt.foreign ? config.input : a.path) +
                "' opened",
            };
          case "GetState":
            return { isConnected: true, project: "Demo" };
          case "GetSoftwareTree":
            return {
              tree: "PLC_A [PLC Software]\n└── Program blocks\n    └── 统计显示 [FC1, LAD]",
            };
          case "CompileAndDiagnosePlc":
            compiled++;
            return compiled === 2 && opt.error
              ? {
                  state: "Error",
                  errorCount: 1,
                  warningCount: 0,
                  errors: ["unknown tag"],
                }
              : { state: "Success", errorCount: 0, warningCount: 0 };
          case "ExportAsDocuments":
            fs.writeFileSync(
              path.join(a.exportPath, "统计显示.s7dcl"),
              current,
            );
            return {};
          case "ImportFromDocuments":
            assert.equal(a.groupPath, "Program blocks");
            assert.equal(a.importOption, "Override");
            current =
              fs.readFileSync(
                path.join(a.importPath, "统计显示.s7dcl"),
                "utf8",
              ) + (opt.drift ? "changed" : "");
            return { meta: { verified: true } };
          case "CloseProject":
          case "Disconnect":
          case "SaveProject":
            return {};
          default:
            throw Error(op);
        }
      }, "mock");
    };
  return { config, p, base, folder, write, calls, engine };
}
test("副本独立导入与保存重开，只保留核验结果", async (t) => {
  const { config, folder, engine, calls } = setup(t);
  const r = await attempt(config, folder, body, engine());
  assert.equal(r.state, "verified");
  assert.equal(calls.filter((x) => x === "CompileAndDiagnosePlc").length, 3);
  assert.equal(calls.filter((x) => x === "OpenProject").length, 2);
  assert.equal(calls.filter((x) => x === "SaveProject").length, 1);
  assert.equal(
    fs.readFileSync(path.join(config.snapshot, "a.s7dcl"), "utf8"),
    code,
  );
});
test("编译失败返回真实诊断，不保存", async (t) => {
  const { config, folder, engine, calls } = setup(t);
  const r = await attempt(config, folder, body, engine({ error: true }));
  assert.equal(r.state, "retry");
  assert.deepEqual(r.compile.diagnostics, ["unknown tag"]);
  assert(!calls.includes("SaveProject"));
  assert.equal(calls.at(-1), "Disconnect");
});
for (const reason of ["foreign", "drift"])
  test("错项目或非目标变化禁止保存 " + reason, async (t) => {
    const { config, folder, engine, calls } = setup(t);
    await assert.rejects(
      attempt(config, folder, body, engine({ [reason]: true })),
    );
    assert(!calls.includes("SaveProject"));
  });
test("输出地址、覆盖与身份检查", (t) => {
  const { config, p, write } = setup(t);
  scope(config);
  assert.throws(() => scope({ ...config, id: "FC2" }));
  assert.throws(() => scope({ ...config, writes: ["未知"] }));
  p.partial = true;
  write();
  assert.throws(() => scope(config));
  p.partial = false;
  p.tags[0] = { ...tag, address: "%QW2" };
  write();
  assert.throws(() => scope(config));
  p.tags = [tag];
  write();
  fs.appendFileSync(path.join(config.snapshot, "a.s7dcl"), " ");
  assert.throws(() => scope(config));
});
test("必须先诊断，失败可重试，成功后禁止再提交", async (t) => {
  const { config, base } = setup(t),
    dir = path.join(base, "repair");
  const cwd = prepare(
    config.input,
    config.snapshot,
    dir,
    config.plc,
    config.id,
    1,
    config.writes,
  );
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(cwd, "mimocode.jsonc"))).mcp[
      "tia-portal"
    ].enabled,
    false,
  );
  let count = 0;
  const s = service(dir, config, async () => ({
    state: ++count === 1 ? "retry" : "verified",
  }));
  const submit = () => s.call("submit", { body, reason: "test" });
  await assert.rejects(submit());
  await s.call("diagnose", {});
  await submit();
  assert.equal((await s.call("status")).state, "retry");
  await submit();
  assert.equal((await s.call("status")).state, "verified");
  await assert.rejects(submit());
});
test("已知 M 区地址重叠和过期工程不可写", (t) => {
  const { config, p, write } = setup(t);
  p.tags.push({ name: "另一用途", dataType: "Bool", address: "%M93.0" });
  write();
  assert.throws(() => scope(config), /重叠/);
  p.tags.pop();
  write();
  fs.appendFileSync(
    path.join(path.dirname(config.input), "System/PEData.plf"),
    "drift",
  );
  assert.throws(() => scope(config), /快照/);
});
test("故障修复只能修正缺失的输出符号", (t) => {
  const { config, p, write } = setup(t);
  const bad = code.replace('统计"', 'Missing"');
  p.blocks[0].hash = digest(bad);
  p.compile.errorCount = 1;
  write();
  fs.writeFileSync(path.join(config.snapshot, "a.s7dcl"), bad);
  const {
    checkCandidate,
  } = require("../tiaxmz-tgdwjp/scripts/repair-core.cjs");
  const base = scope(config);
  checkCandidate(config, base, orig);
  assert.throws(() => checkCandidate(config, base, body), /禁止其他/);
});
test("候选入口按设备、网络和输出列举", (t) => {
  const { config, p, write } = setup(t);
  p.blocks[0].sections = [
    { n: 1, line: 2 },
    { n: 2, line: 6 },
  ];
  write();
  const { candidates } = require("../tiaxmz-tgdwjp/scripts/launch-repair.cjs");
  const rows = candidates(config.input, config.snapshot, { plcs: [p] });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].writes, ["统计"]);
  assert.equal(rows[0].n, 1);
});
