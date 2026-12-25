const { test } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { batch, trace, sha } = require("../tiaxmz-tgdwjp/scripts/fault-map.cjs");
const { service, prepare } = require("../tiaxmz-tgdwjp/scripts/tia-fault.cjs");
const { importBatch } = require("../tiaxmz-tgdwjp/scripts/repair-core.cjs");
const { scan, readTags } = require("../tiaxmz-tgdwjp/scripts/tia-review.cjs");
const edits = [
  ["FC3", 1, "Add", "in2", "A", "B"],
  ["FC4", 1, "Mul", "in2", "1.0", "2.0"],
  ["FC4", 2, "Move", "in", "9.0", "0.0"],
].map(([id, n, op, pin, from, to]) => ({
  plc: "Line",
  id,
  n,
  op,
  pin,
  from,
  to,
}));
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fault-testing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const parent = path.join(dir, "demo"),
    input = path.join(parent, "demo.ap21"),
    snapshot = path.join(dir, "snapshot"),
    config = { input, snapshot };
  fs.mkdirSync(snapshot);
  fs.mkdirSync(path.join(parent, "System"), { recursive: true });
  fs.writeFileSync(input, "file");
  fs.writeFileSync(path.join(parent, "System", "PEData.plf"), "orig");
  const texts = {
    Sum: 'NETWORK\nAdd(\n in1 := "A",\n in2 := "A",\n out => "Count"\n)\nEND_NETWORK',
    Scale:
      'NETWORK\nMul(\n in1 := "Count",\n in2 := 1.0,\n out => "Output"\n)\nEND_NETWORK\nNETWORK\nMove(\n in := 9.0,\n out1 => "Output"\n)\nEND_NETWORK',
  };
  const blocks = Object.entries(texts).map(([name, text], i) => {
    const source = name + ".s7dcl";
    fs.writeFileSync(path.join(snapshot, source), text);
    return {
      id: "FC" + (i + 3),
      blockPath: "Program blocks/" + name,
      name,
      route: "referenced",
      language: "LAD",
      source,
      hash: sha(text),
      ...scan(text),
    };
  });
  const p = {
    plc: "Line",
    device: "Device",
    compile: { errorCount: 0, warningCount: 0 },
    tags: ["A", "B", "Count", "Output"].map((name, i) => ({
      name,
      dataType: "Int",
      address: "%MW" + i * 2,
    })),
    blocks,
  };
  const d = {
    plcs: [p],
    complete: true,
    schema: 1,
    version: "21",
    project: "demo",
    sourceHash: sha("orig"),
  };
  fs.writeFileSync(path.join(snapshot, "index.json"), JSON.stringify(d));
  return { dir, config, texts, p };
}
test("对符号和地址追踪同站读写", (t) => {
  const { config } = fixture(t);
  const hits = trace(config.snapshot, "%MW4").hits;
  assert.deepEqual(
    hits.map((x) => [x.id, x.mode, x.pin]),
    [
      ["FC3", "write", "out"],
      ["FC4", "read", "in1"],
    ],
  );
  assert.equal(trace(config.snapshot, "Count", "other").total, 0);
});
test("一次计划聚合三个网络，保留原行外的源码", (t) => {
  const { config, texts } = fixture(t);
  const s = batch(config, edits);
  assert.equal(s.blocks.length, 2);
  assert.equal(s.changes.length, 3);
  assert.equal(s.blocks[0].text, texts.Sum.replace('in2 := "A"', 'in2 := "B"'));
  assert.equal(
    s.blocks[1].text,
    texts.Scale.replace("1.0", "2.0").replace("9.0", "0.0"),
  );
});
test("错站、旧值漂移、输出、动作或输入重复时整组拒绝", (t) => {
  const { config } = fixture(t);
  for (const invalid of [
    { plc: "Other" },
    { from: "X" },
    { op: "PUT" },
    { pin: "out" },
    { to: "%Q0.0" },
    { to: 'A"\nCoil()' },
    { n: 22 },
  ])
    assert.throws(() => batch(config, [edits[1], { ...edits[0], ...invalid }]));
  assert.throws(() => batch(config, [...edits, edits[0]]));
});
test("预览与提交分离，拒绝过期授权，取消不启引擎", async (t) => {
  const { dir, config } = fixture(t);
  const cwd = prepare(config.input, config.snapshot, path.join(dir, "case"));
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(cwd, "mimocode.jsonc"))).mcp[
      "tia-portal"
    ].enabled,
    false,
  );
  let starts = 0;
  const s = service(
    dir,
    config,
    () => false,
    () => {
      starts++;
    },
  );
  const { token } = await s.call("plan", { reason: "scope", edits });
  await assert.rejects(s.call("apply", { token: "old" }));
  await s.call("apply", { token });
  assert.equal((await s.call("status")).state, "declined");
  assert.equal(starts, 0);
});
test("计划后篡改快照中任一块时拒绝全部写入", async (t) => {
  const { dir, config } = fixture(t);
  const s = service(dir, config, () => true);
  const { token } = await s.call("plan", { reason: "test", edits });
  fs.appendFileSync(path.join(config.snapshot, "Scale.s7dcl"), "x");
  await assert.rejects(s.call("apply", { token }), /改变/);
});
for (const failure of ["import", "compile", "drift", "none"])
  test("批量同副本逐块读回 " + failure, async (t) => {
    const { dir, config, texts } = fixture(t);
    const calls = [];
    const engine = async (run) =>
      run(async (op, a) => {
        calls.push(op);
        switch (op) {
          case "Bootstrap":
            return { environment: { tiaVersionInUse: "21" } };
          case "ConnectIsolated":
            return { meta: { isolated: true } };
          case "OpenProject":
            assert.notEqual(config.input, a.path);
            return { message: "Project '" + a.path + "' opened" };
          case "GetState":
            return { isConnected: true, project: "demo" };
          case "GetSoftwareTree":
            return {
              tree: "Line [PLC Software]\n└── Program blocks\n    ├── Sum [FC3, LAD]\n    └── Scale [FC4, LAD]",
            };
          case "ExportAsDocuments": {
            const name = path.basename(a.blockPath);
            fs.writeFileSync(
              path.join(a.exportPath, name + ".s7dcl"),
              texts[name],
            );
            return {};
          }
          case "ImportFromDocuments": {
            const name = a.fileNameWithoutExtension;
            if (name === "Scale" && failure === "import")
              throw Error("failed second import");
            texts[name] =
              fs.readFileSync(
                path.join(a.importPath, name + ".s7dcl"),
                "utf8",
              ) + (failure === "drift" && name === "Scale" ? "\nforeign" : "");
            return { meta: { verified: true } };
          }
          case "CompileAndDiagnosePlc":
            return failure === "compile" &&
              calls.includes("ImportFromDocuments")
              ? {
                  state: "Error",
                  errorCount: 1,
                  warningCount: 0,
                  errors: ["bad"],
                }
              : { state: "Success", errorCount: 0, warningCount: 0 };
          case "CloseProject":
          case "Disconnect":
          case "SaveProject":
            return {};
          default:
            throw Error(op);
        }
      }, "mock");
    const s = service(
      dir,
      config,
      () => true,
      (...args) => importBatch(...args, engine),
    );
    const { token } = await s.call("plan", { edits, reason: "test" });
    await s.call("apply", { token });
    const res = await s.call("status");
    assert.equal(res.state, failure === "none" ? "verified" : "retry");
    assert.equal(
      calls.filter((x) => x === "SaveProject").length,
      failure === "none" ? 1 : 0,
    );
    assert.equal(calls.filter((x) => x === "ImportFromDocuments").length, 2);
    assert.equal(calls.at(-1), "Disconnect");
    assert.equal(
      fs.readFileSync(path.join(dir, "demo/System/PEData.plf"), "utf8"),
      "orig",
    );
    if (failure === "none") assert.equal(res.verified.length, 2);
  });
test("标签分段查询以总计核对覆盖", async () => {
  for (const n of [1, 2]) {
    const r = await readTags(
      async (_, a) => ({
        data: {
          totalTags: n,
          matchedTags: n,
          truncated: !a.addressFilter,
          tags: [{ name: "test", address: "%MW2" }],
        },
      }),
      {},
    );
    assert.equal(r.partial, n !== 1);
  }
});
test("读取过多或重复时提醒收束，日志不存网络正文", (t) => {
  const { dir, config } = fixture(t);
  const s = service(dir, config);
  const raw = { source: "private_line" };
  assert.equal(s.observe("network", { id: "FC3", n: 1 }, raw), raw);
  assert.equal(
    s.observe("network", { id: "FC3", n: 1 }, raw).reviewProgress.repeated,
    true,
  );
  for (let i = 3; i < 16; i++) s.observe("trace", { term: String(i) }, raw);
  assert.equal(
    s.observe("search", { term: "new" }, raw).reviewProgress.reads,
    16,
  );
  assert(
    !fs
      .readFileSync(path.join(dir, "activity.jsonl"), "utf8")
      .includes("private_line"),
  );
});

const {
  guarded,
  publish,
  read,
  limit,
} = require("../tiaxmz-tgdwjp/scripts/desk-policy.cjs");
const {
  evidence,
  shouldReview,
} = require("../tiaxmz-tgdwjp/scripts/desk-review.cjs");
function desk(t, repair = true) {
  const { dir, config } = fixture(t);
  const file = (name) => path.join(dir, name + ".json");
  const turn = (id, enabled = repair) =>
    publish(file("turn"), { id, repair: enabled });
  turn("first");
  let imports = 0;
  const g = guarded(dir, config, async () => {
    imports++;
    return { state: "verified" };
  });
  const dispatch = (name, args = {}) => g.dispatch(name, args);
  const plan = async () => {
    for (const e of edits) await dispatch("network", e);
    return dispatch("plan", { edits, reason: "test" });
  };
  return { dir, config, file, turn, plan, dispatch, imports: () => imports };
}
test("桌面仅诊断模式阻止预览和执行", async (t) => {
  const d = desk(t, false);
  await assert.rejects(d.plan(), /仅诊断/);
  await assert.rejects(d.dispatch("apply", { token: "old" }), /仅诊断/);
  assert.equal(d.imports(), 0);
});
test("未读网络的预览和跨轮授权都失效", async (t) => {
  const d = desk(t);
  await assert.rejects(
    d.dispatch("plan", { edits, reason: "test" }),
    /network/,
  );
  const { token } = await d.plan();
  d.turn("next");
  await assert.rejects(d.dispatch("apply", { token }), /本轮/);
  await assert.rejects(
    d.dispatch("plan", { edits, reason: "test" }),
    /network/,
  );
  d.turn(null);
  await assert.rejects(d.dispatch("overview"), /已结束/);
});
test("检索到上限后不给新源码，补充信息后重置额度", async (t) => {
  const d = desk(t);
  for (let i = 0; i < limit; i++)
    assert.equal((await d.dispatch("overview")).remaining, limit - i - 1);
  const blocked = await d.dispatch("network", edits[0]);
  assert.equal(blocked.state, "needs_input");
  assert(!blocked.source);
  d.turn("other");
  assert.equal((await d.dispatch("overview")).remaining, limit - 1);
});
for (const mode of ["approve", "deny", "alter", "cancel"])
  test("桌面整组审批 " + mode, async (t) => {
    const d = desk(t);
    const { token } = await d.plan();
    await d.dispatch("apply", { token });
    const request = read(d.file("approval-request"));
    assert(request && request.changes.length === 3);
    assert.equal(d.imports(), 0);
    if (mode === "cancel") d.turn(null);
    else
      publish(d.file("decision"), {
        id: request.id,
        turn: request.turn,
        token: mode === "alter" ? "stale" : request.token,
        allow: mode !== "deny",
      });
    if (mode === "cancel") {
      await new Promise((r) => setTimeout(r, 400));
      d.turn("new");
    }
    const res = await d.dispatch("status");
    assert.equal(res.state, mode === "approve" ? "verified" : "declined");
    assert.equal(d.imports(), mode === "approve" ? 1 : 0);
    assert(!fs.existsSync(d.file("approval-request")));
  });
test("摘要只含本轮成功读取的页，不重复，不扩大检索", (t) => {
  const { config } = fixture(t);
  const first = { name: "network", ...edits[0] };
  const source = evidence(config.snapshot, [
    first,
    first,
    { name: "trace" },
    { name: "network", ...edits[1], state: "needs_input" },
  ]);
  assert.equal(source.match(/FC3/g).length, 1);
  assert(!source.includes("FC4"));
  assert(shouldReview(250000, 0));
  assert(shouldReview(10000, 2));
  assert(!shouldReview(500000, 2, "running"));
  assert(!shouldReview(500000, 2, "verified"));
});

const {
  localLookup,
  modelError,
  clarification,
  completePages,
} = require("../tiaxmz-tgdwjp/scripts/desk-review.cjs");
test("模糊故障与仅提供块号不能进入修复", () => {
  for (const text of [
    "生产统计的数好像不对，帮我改一下。",
    "PLC_2 FC6 显示不对，应该怎么修？",
    "实际显示 5",
  ])
    assert(clarification(text));
  assert.equal(clarification("当前是5，期望值为8"), null);
  assert.equal(clarification("实际显示 5，应该归零"), null);
});
test("本机查询展示写入网络，不启动 MiMoCode", (t) => {
  const { config } = fixture(t);
  const text = localLookup(config.snapshot, "Count");
  assert.match(text, /FC3/);
  assert.match(text, /FC4/);
  assert.match(text, /Add\(/);
  assert.match(localLookup(config.snapshot, "missing"), /0 处/);
  const result = localLookup(config.snapshot, "Count", "Line", true);
  assert.match(result.pages[0], /Add\(/);
  assert.throws(
    () => localLookup(config.snapshot, "Count", "Other", true),
    /站点/,
  );
  assert.throws(
    () => localLookup(config.snapshot, "PLC_6 Count", "Line"),
    /不同/,
  );
});
test("摘要按精确变量补齐写入页，限制一层上游和剩余额度", (t) => {
  const { config } = fixture(t);
  const events = [{ name: "trace", term: "Output" }];
  const extra = completePages(config.snapshot, events, 20);
  assert.equal(extra.length, 3);
  const missing = completePages(
    config.snapshot,
    [...events, ...extra.filter((e) => e.id !== "FC3")],
    20,
  );
  assert.deepEqual(
    missing.map((e) => e.id),
    ["FC3"],
  );
  assert(extra.some((e) => e.id === "FC3"));
  assert.equal(completePages(config.snapshot, events, 2).length, 1);
  assert.deepEqual(
    completePages(config.snapshot, [...events, ...extra], 20),
    [],
  );
  assert.deepEqual(
    completePages(config.snapshot, [{ name: "trace", term: "Out" }], 20),
    [],
  );
});
test("账户报错显示用户可操作的信息，不回显原始请求", () => {
  const msg = modelError({
    message: "Insufficient account balance",
    private: "hidden",
  });
  assert.match(msg, /余额/);
  assert(!msg.includes("hidden"));
});
test("桌面进程按 idle 串行载入、查询、追问、重置，均不依赖模型", async (t) => {
  const { config } = fixture(t);
  const events = [
    { type: "open", ...config },
    { type: "lookup", text: "Count" },
    { type: "ask", text: "统计不对，请修改", repair: true },
    { type: "new" },
  ];
  const proc = require("node:child_process").spawn(
    process.execPath,
    [require.resolve("../tiaxmz-tgdwjp/scripts/desktop.cjs")],
    {
      env: {
        ...process.env,
        USERPROFILE: path.dirname(config.snapshot),
        HOME: path.dirname(config.snapshot),
        PATH: "",
      },
      windowsHide: true,
      timeout: 8000,
    },
  );
  const exit = require("node:events").once(proc, "close");
  const replies = [];
  const send = () =>
    events.length
      ? proc.stdin.write(JSON.stringify(events.shift()) + "\n")
      : proc.stdin.end();
  send();
  for await (const line of require("node:readline").createInterface({
    input: proc.stdout,
  })) {
    const event = JSON.parse(line);
    replies.push(event);
    if (event.type === "idle") send();
  }
  assert.equal((await exit)[0], 0);
  assert.equal(replies.filter((e) => e.type === "idle").length, 4);
  assert(
    !replies.some((e) => e.type === "session" || e.type === "error"),
    JSON.stringify(replies),
  );
  assert.equal(replies.find((e) => e.type === "project").plcs.length, 1);
  assert.match(replies.find((e) => e.type === "answer").rows.join(" "), /FC3/);
  assert.match(replies.find((e) => e.type === "clarify").text, /实际/);
});

const { analyze, lead } = require("../tiaxmz-tgdwjp/scripts/investigate.cjs");
test("按变量和地址追两层上游，重复相加提示不等同故障", (t) => {
  const { config } = fixture(t);
  const view = analyze(config.snapshot, "%MW6", "Line");
  assert(view.edges.some((e) => e.depth === 1 && e.line.includes("FC3 N1")));
  assert(view.notes.some((n) => n.includes("翻倍")));
  assert.equal(view.cards.length, 3);
  assert.match(lead(config.snapshot, "现场 Output 偏低", "Line").data, /Add/);
  assert.equal(lead(config.snapshot, "没有对应的变量", "Line"), null);
});
test("查看块内指定网络和不存在的网络", (t) => {
  const { config } = fixture(t);
  const catalog = analyze(config.snapshot, "程序块");
  assert.equal(catalog.items.length, 2);
  const a = analyze(config.snapshot, "fc4 网络 2", "Line");
  assert.equal(a.cards.length, 1);
  assert.match(a.cards[0].source, /Move/);
  assert.doesNotMatch(a.cards[0].source, /Mul/);
  assert.equal(analyze(config.snapshot, "FC4 N8").cards.length, 0);
});
test("同名变量按站隔离，跨站不能拼接上游", (t) => {
  const { config } = fixture(t);
  const index = path.join(config.snapshot, "index.json"),
    d = JSON.parse(fs.readFileSync(index));
  d.plcs.push({ ...d.plcs[0], plc: "Line2", blocks: [d.plcs[0].blocks[1]] });
  fs.writeFileSync(index, JSON.stringify(d));
  const b = analyze(config.snapshot, "Output", "Line2");
  assert(!b.edges.some((e) => e.line.includes("FC3")));
  assert(b.cards.every((c) => c.where.startsWith("Line2 ")));
});
test("源码变化不能继续生成路径和提示", (t) => {
  const { config } = fixture(t);
  fs.appendFileSync(path.join(config.snapshot, "Sum.s7dcl"), "changed");
  assert.throws(() => analyze(config.snapshot, "Output"), /改变/);
});
test("静态调用顺序与 GET 地址方向，保留本地连接编号", (t) => {
  const { config } = fixture(t);
  const index = path.join(config.snapshot, "index.json"),
    d = JSON.parse(fs.readFileSync(index));
  const raw =
    'NETWORK\n"Scale"()\nEND_NETWORK\nNETWORK\n"Sum"()\nEND_NETWORK\nNETWORK\n"Link".GET(\nID := W#16#102,\nADDR_1 := P#DB1.DBX0.0 INT 1,\nRD_1 := P#DB2.DBX0.0 INT 1\n)\nEND_NETWORK';
  fs.writeFileSync(path.join(config.snapshot, "Test.s7dcl"), raw);
  d.plcs[0].blocks.push({
    name: "Main",
    id: "OB1",
    language: "LAD",
    source: "Test.s7dcl",
    hash: sha(raw),
  });
  fs.writeFileSync(index, JSON.stringify(d));
  const result = analyze(config.snapshot, "Output");
  assert(result.notes.some((s) => s.includes("OB1 N1") && s.includes("N2")));
  const links = analyze(config.snapshot, "GET/PUT");
  assert.match(links.rows[0], /W#16#102.*远端 P#DB1.*本地 P#DB2/);
  assert.equal(links.items[0].query, "OB1 N3");
});

const {
  notebook,
  reportCandidate,
  meter,
  samplePages,
} = require("../tiaxmz-tgdwjp/scripts/desk-memory.cjs");
function memoryFixture(t) {
  const { dir, config } = fixture(t);
  const index = path.join(config.snapshot, "index.json");
  const d = JSON.parse(fs.readFileSync(index));
  const book = notebook(dir, config, d);
  const item = {
    text: "Output 实际显示 4，期望 8",
    answer: "上一轮分析",
    hints: lead(config.snapshot, "Output", "Line"),
    events: [
      { name: "network", plc: "Line", id: "FC3", n: 1, token: "private" },
      { name: "apply", token: "secret" },
    ],
  };
  return { dir, config, index, d, book, item };
}
test("重启后同一工程与站点复算，历史不携带审批，修复必须重新取证", (t) => {
  const { dir, config, d, book, item } = memoryFixture(t);
  book.check();
  book.append(book.context("Line", ""), item);
  const restored = notebook(dir, config, d);
  const q = "按上次结果再算一次";
  const ctx = restored.context("Line", q, false);
  assert.equal(ctx.calc, true);
  assert.match(ctx.prior.summary, /FC3/);
  assert.match(ctx.prompt, /上一轮分析/);
  assert.doesNotMatch(JSON.stringify(restored.view()), /secret|private|apply/);
  assert.equal(restored.context("Line", q, true).calc, false);
  assert.equal(restored.context("Line", q + "深入检查", false).calc, false);
  assert.equal(restored.context("", q, false).prompt, "");
  assert.throws(() => restored.context("Other", q), /站点/);
  assert.equal(
    notebook(dir, config, { ...d, sourceHash: sha("different") }).context(
      "Line",
      q,
    ).prompt,
    "",
  );
  const other = path.join(dir, "other");
  fs.cpSync(path.dirname(config.input), other, { recursive: true });
  assert.equal(
    notebook(
      dir,
      { ...config, input: path.join(other, "demo.ap21") },
      d,
    ).context("Line", q).prompt,
    "",
  );
});
test("备注、暂停、续接、清除，旧窗口不能重新写回已删除的记忆", (t) => {
  const { dir, config, d, book, item } = memoryFixture(t);
  book.update("Line", "", "工艺要求", false);
  for (let i = 0; i < 9; i++)
    book.append(book.context("Line", ""), { ...item, answer: "第" + i + "轮" });
  assert.equal(book.view().scopes[1].items.length, 6);
  assert.equal(book.context("Line", "").recent.length, 3);
  assert.doesNotMatch(book.context("Line", "").prompt, /第5轮/);
  book.reset();
  assert.match(book.context("Line", "").prompt, /工艺要求/);
  assert.equal(book.context("Line", "").recent.length, 0);
  book.resume("Line");
  const old = book.context("Line", "");
  assert.equal(old.recent.length, 3);
  book.update("Line", old.revision, "", true);
  assert.throws(() => book.append(old, item), /更新/);
  assert.equal(notebook(dir, config, d).context("Line", "").prompt, "");
});
test("工程、程序块和索引发生变化时拒绝继续使用记忆", (t) => {
  const { book, config, index } = memoryFixture(t);
  const plf = path.join(path.dirname(config.input), "System", "PEData.plf");
  fs.writeFileSync(plf, "other");
  assert.throws(() => book.check(), /重新加载/);
  fs.writeFileSync(plf, "orig");
  book.check();
  fs.appendFileSync(path.join(config.snapshot, "Sum.s7dcl"), " ");
  assert.throws(() => book.check(), /程序块/);
  fs.appendFileSync(index, " ");
  assert.throws(() => book.check(), /索引/);
});
test("本机取证只限完整、明确读数的单站统计诊断，修复和深入排查走完整工具链", (t) => {
  const { item } = memoryFixture(t);
  const q = "Output 产量实际显示 4，期望 8";
  assert.match(samplePages(item.hints, q, "Line", false), /END_NETWORK/);
  for (const args of [
    [q, "Line", true],
    [q, "", false],
    [q + "，深入排查", "Line", false],
    ["总数不对", "Line", false],
    [q, "Line2", false],
  ])
    assert.equal(samplePages(item.hints, ...args), "");
  item.hints.pages[0].source = "NETWORK\n…";
  assert.equal(samplePages(item.hints, q, "Line", false), "");
});
test("按已完成消息去重统计，不把缓存或缺失用量算成节省", () => {
  const m = meter();
  const step = (id) => ({
    info: {
      id,
      finish: "stop",
      tokens: {
        total: 17,
        input: 5,
        output: 2,
        reasoning: 1,
        cache: { read: 9, write: 0 },
      },
    },
  });
  assert.equal(m.report(), null);
  m.observe([step("a")]);
  m.observe([step("a"), step("b")]);
  assert.deepEqual(m.report(), {
    steps: 2,
    total: 34,
    input: 10,
    output: 4,
    reasoning: 2,
    cacheRead: 18,
    cacheWrite: 0,
  });
  m.observe([{ info: { finish: "stop", id: "c" } }]);
  assert.equal(m.report(), null);
});

test("历史报修数据不选假设算例、反问或复算，重复独立诊断可回看", (t) => {
  const { book, item } = memoryFixture(t);
  assert.equal(
    reportCandidate("如果红4白7检测12，实际和期望分别是多少？"),
    false,
  );
  assert.equal(reportCandidate("假定报警实际 1，期望 2"), false);
  assert.equal(reportCandidate(item.text), true);
  const before = book.context("Line", item.text, false);
  book.append(before, item);
  assert.equal(
    book.context("Line", item.text, false).replay.reply,
    item.answer,
  );
  assert.ok(!book.context("Line", item.text, true).replay);
  assert.ok(!book.context("Line", item.text + "深入排查", false).replay);
  const previous = book.context("Line", "回看上次诊断", false);
  assert.equal(previous.replay.reply, item.answer);
  book.update("Line", previous.revision, "口径已更新", false);
  assert.ok(!book.context("Line", item.text, false).replay);
  book.reset();
  assert.ok(!book.context("Line", "回看上次诊断", false).replay);
});

const {
  prepareIndex,
  historyList,
  resolveRecent,
  reviewData,
} = require("../tiaxmz-tgdwjp/scripts/desk-index.cjs");
const { checkSource } = require("../tiaxmz-tgdwjp/scripts/desk-memory.cjs");
function makePair(t) {
  const a = fixture(t),
    b = fixture(t);
  const root = path.join(a.dir, "local");
  function register({ config }) {
    const data = JSON.parse(
      fs.readFileSync(path.join(config.snapshot, "index.json")),
    );
    return prepareIndex(root, config, data, checkSource(config, data));
  }
  const first = register(a);
  const id = historyList(root)[0].id;
  function change(fn) {
    const file = path.join(b.config.snapshot, "index.json");
    const data = JSON.parse(fs.readFileSync(file));
    fn(data.plcs[0]);
    fs.writeFileSync(file, JSON.stringify(data));
  }
  return { a, b, root, register, first, id, change };
}
test("索引在重启后复用，标签地址、镜像站点和调用关系按当前版本重新绑定", (t) => {
  const { b, register, first, id, change } = makePair(t);
  assert.equal(first.info().built, 2);
  change((p) => (p.tags[2].address = "%MW30"));
  const current = register(b);
  assert.equal(current.info().built, 0);
  for (const q of ["Count", "%MW30", "Output", "FC4 N2", "程序块", "GET/PUT"]) {
    const plain = analyze(b.config.snapshot, q, "Line");
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          analyze(b.config.snapshot, q, "Line", false, current.stations),
        ),
      ),
      JSON.parse(JSON.stringify(plain)),
    );
  }
  const diff = current.compare(id);
  assert.equal(diff.count, 1);
  assert.match(diff.rows[0].to, /%MW30/);
  assert.equal(diff.same, 2);
  assert.throws(() => current.compare(id, "Other"), /站点/);
  assert.throws(() => current.compare("../"), /不可用/);
});
test("增量解析仅重建变化块，按网络显示前后值，不把旧对话带入复核", (t) => {
  const { a, b, register, id, change } = makePair(t);
  const raw = b.texts.Scale.replace("9.0", "0.0");
  fs.writeFileSync(path.join(b.config.snapshot, "Scale.s7dcl"), raw);
  change((p) => (p.blocks[1].hash = sha(raw)));
  const current = register(b);
  assert.equal(current.info().built, 1);
  assert.equal(current.info().reused, 1);
  const diff = current.compare(id, "Line");
  assert.equal(diff.networks, 1);
  assert.equal(diff.rows[0].where, "Line FC4 N2");
  assert.match(diff.rows[0].from, /9\.0/);
  assert.match(diff.rows[0].to, /0\.0/);
  const payload = JSON.parse(reviewData(diff));
  assert.deepEqual(Object.keys(payload), ["changes", "current"]);
  assert.doesNotMatch(payload.current.join(""), /Mul/);
  assert.throws(() => reviewData({ ...diff, count: 13 }), /12/);
  assert.throws(() => reviewData({ ...diff, missing: 1 }), /缺少源码/);
  fs.appendFileSync(path.join(a.config.snapshot, "Scale.s7dcl"), " ");
  assert.throws(() => current.compare(id), /程序块/);
});
test("损坏缓存重建，历史索引被替换则拒绝恢复，对照中不遗漏移除与新增", (t) => {
  const { a, b, root, register, id, change } = makePair(t);
  const cache = path.join(root, "index-v1");
  const sub = fs.readdirSync(cache).find((n) => !n.endsWith(".json"));
  fs.writeFileSync(path.join(cache, sub, sha(a.texts.Sum) + ".json"), "bad");
  change((p) => {
    p.blocks[1].id = "FC12";
    p.tags.pop();
  });
  const current = register(b);
  assert.equal(current.info().built, 1);
  assert.deepEqual(
    current.compare(id).rows.map((r) => r.what),
    ["移除变量", "移除块", "新增块"],
  );
  assert.equal(resolveRecent(root, id).input, a.config.input);
  fs.appendFileSync(path.join(a.config.snapshot, "index.json"), " ");
  assert.throws(() => resolveRecent(root, id), /发生变化/);
  assert.throws(() => current.compare(id), /发生变化/);
});
test("基线与当前相同不发起云端复核，块号冲突不猜测配对", (t) => {
  const { b, register, id, change } = makePair(t);
  const diff = register(b).compare(id);
  assert.equal(diff.count, 0);
  assert.throws(() => reviewData(diff), /没有/);
  change((p) => p.blocks.push({ ...p.blocks[0] }));
  assert.throws(() => register(b).compare(id), /重复/);
});

const {
  auditScope,
  auditCopy,
} = require("../tiaxmz-tgdwjp/scripts/desk-audit.cjs");
function receiptFixture(t) {
  const { config, dir } = fixture(t);
  const file = path.join(config.snapshot, "index.json");
  const base = JSON.parse(fs.readFileSync(file));
  base.plcs[0].partial = false;
  base.plcs[0].compile.state = "Success";
  base.devices = ["Device"];
  base.gaps = ["HMI · 非 PLC，需单独检查上位机"];
  fs.writeFileSync(file, JSON.stringify(base));
  const plan = batch(config, [edits[0]]);
  const approval = { changes: plan.changes, token: plan.token };
  const current = checkSource(config, base);
  const next = structuredClone(base);
  function replaceBlock(i, text) {
    const b = next.plcs[0].blocks[i];
    b.hash = sha(text);
    current.set(b.hash, text);
  }
  replaceBlock(0, plan.blocks[0].text);
  const run = () => auditScope(config, approval, next, current);
  return { next, run, approval, replaceBlock, plan, dir, current, config };
}
test("审批复查逐字核对整块，识别同一网络上未经批准的第二处改动", (t) => {
  const { run, replaceBlock, plan } = receiptFixture(t);
  const ok = run();
  assert.equal(ok.ok, true);
  assert.equal(ok.matched, 1);
  assert.equal(ok.unchanged, 1);
  assert.equal(ok.excluded.length, 1);
  replaceBlock(0, plan.blocks[0].text.replace('in1 := "A"', 'in1 := "B"'));
  assert.equal(run().ok, false);
  assert.match(run().issues.join(" "), /FC3.*批准/);
});
test("未授权块、变量表变化、缺失源码和编译警告不能通过全站复查", (t) => {
  for (const modify of [
    (x) => x.replaceBlock(1, "NETWORK\nEND_NETWORK"),
    (x) => (x.next.plcs[0].tags[0].table = "extra"),
    (x) => (x.next.plcs[0].partial = true),
    (x) => x.next.plcs[0].blocks.pop(),
    (x) => delete x.next.plcs[0].blocks[1].source,
    (x) => x.next.plcs[0].compile.warningCount++,
    (x) => x.next.gaps.push("站点采集失败"),
    (x) => x.next.plcs.push({ ...x.next.plcs[0], plc: "Extra" }),
  ]) {
    const f = receiptFixture(t);
    modify(f);
    assert.equal(f.run().ok, false);
  }
});
test("只对本机验收目录读取审批记录，审批与结果身份不匹配时显示未核实", (t) => {
  const { dir, config, next, current, approval } = receiptFixture(t);
  assert.equal(auditCopy(dir, config.input, next, current), null);
  const session = path.join(dir, "case-xyz", "session-abc"),
    folder = path.join(session, "attempt-1");
  const input = path.join(folder, "demo", "demo.ap21");
  fs.mkdirSync(path.dirname(input), { recursive: true });
  fs.writeFileSync(input, "demo");
  const save = (name, obj) =>
    fs.writeFileSync(path.join(folder, name + ".json"), JSON.stringify(obj));
  const run = () => auditCopy(dir, fs.realpathSync(input), next, current);
  assert.equal(run().ok, false);
  save("../scope", config);
  save("approval", approval);
  save("result", { state: "verified", saved: true, projectFile: input });
  assert.equal(run().ok, true);
  save("approval", { ...approval, token: "wrong" });
  assert.equal(run().ok, false);
  save("approval", approval);
  save("result", { state: "verified", saved: true, projectFile: config.input });
  assert.equal(run().ok, false);
});
