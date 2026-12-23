const { test } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const {
  scan,
  reach,
  treeBlocks,
  capture,
  network,
  query,
  overview,
  readTags,
} = require("../tiaxmz-tgdwjp/scripts/tia-review.cjs");
const { prepare, execute } = require("../tiaxmz-tgdwjp/scripts/review-mcp.cjs");
const tree =
  "CPU_B [PLC Software]\r\n├── Program blocks\r\n│   ├── 主程序 [OB1, LAD]\r\n│   └── 子组\r\n│       └── 订单 [FC8, LAD]\r\n└── PLC tags\r\n    └── 跳过 [DB3, DB]";
test("解析层级且不混入变量表", () => {
  assert.deepEqual(
    treeBlocks(tree).map((b) => b.blockPath),
    ["Program blocks/主程序", "Program blocks/子组/订单"],
  );
  assert.throws(() => treeBlocks(""), /无可解析/);
});
test("OB 递归调用、循环、未确认旧块、读失败、注释", () => {
  const blocks = [
    ["OB1", "入口", '"甲"()\n// "旧"()\n(*\n"旧"()\n*)'],
    ["FC1", "甲", '"乙"()'],
    ["FC2", "乙", '"甲"()\n"未知"()'],
    ["FC3", "旧", ""],
    ["DB2", "数据", ""],
    ["FB1", "缺失", null],
  ].map(([id, name, s]) => ({
    id,
    name,
    source: s !== null,
    ...scan(s || ""),
  }));
  reach(blocks);
  assert.deepEqual(
    blocks.map((b) => b.route),
    ["entry", "referenced", "referenced", "unconfirmed", "data", "unread"],
  );
  assert.equal(blocks[2].calls[1].unresolved, true);
});
test("多槽 GET / PUT 区分远端与本地，忽略未绑定地址", () => {
  const x = scan(
    'NETWORK\n"读".GET(ID := W#16#100, ADDR_1 := P#M0.0 INT 1, ADDR_2 := , ADDR_3 := P#M4.0 BOOL 1, RD_1 := P#M6.0 INT 1, RD_3 := P#M8.0 BOOL 1)\nNETWORK\n"写".PUT(ADDR_1 := P#M1.0 BOOL 1, SD_1 := P#M7.0 BOOL 1)',
  );
  assert.deepEqual(
    x.transfers.map((t) => [t.n, t.slot, t.op, t.local]),
    [
      [1, 1, "GET", "P#M6.0 INT 1"],
      [1, 3, "GET", "P#M8.0 BOOL 1"],
      [2, 1, "PUT", "P#M7.0 BOOL 1"],
    ],
  );
});
test("截断的变量表标为不完整，分段结果去重", async () => {
  const result = await readTags(
    async (_, p) => ({
      data: {
        truncated: !p.addressFilter,
        tags: [{ name: "A", address: "%I0.0" }],
      },
    }),
    {},
  );
  assert.equal(result.partial, true);
  assert.equal(result.tags.length, 1);
});
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "review-test-"));
  t.after(() => fs.rmSync(temp, { force: true, recursive: true }));
  const root = path.join(temp, "工程"),
    input = path.join(root, "demo.ap21"),
    out = path.join(temp, "索引");
  fs.mkdirSync(path.join(root, "System"), { recursive: true });
  fs.writeFileSync(input, "a");
  fs.writeFileSync(path.join(root, "System/PEData.plf"), "b");
  const calls = [];
  const engine =
    (opts = {}) =>
    async (run) =>
      run(async (op, p) => {
        calls.push(op);
        switch (op) {
          case "Bootstrap":
            return { environment: { tiaVersionInUse: opts.version || 21 } };
          case "ConnectIsolated":
            return { meta: { isolated: !opts.shared } };
          case "OpenProject":
            assert.notEqual(input, p.path);
            assert.equal(p.closeForeignProject, false);
            return {};
          case "GetState":
            return {
              isConnected: true,
              project: opts.foreign ? "other" : "demo",
            };
          case "GetDevices":
            return { items: [{ name: "设备_A" }] };
          case "GetSoftwareTree":
            return { tree };
          case "GetPlcTags":
            return { data: { tags: [{ name: "信号", address: "%M0.0" }] } };
          case "CompileAndDiagnosePlc":
            return { errorCount: opts.errorCount || 0 };
          case "ExportAsDocuments":
            assert.equal(p.softwarePath, "设备_A");
            if (opts.missing && p.blockPath.endsWith("订单"))
              throw Error("已保护");
            fs.writeFileSync(
              path.join(p.exportPath, "b.s7dcl"),
              p.blockPath.endsWith("订单")
                ? 'NETWORK\nP_Contact("信号")\nEND_NETWORK\nNETWORK\nN_Contact("结束")\nEND_NETWORK'
                : 'NETWORK\n"订单"()\nEND_NETWORK',
            );
            return {};
          case "CloseProject":
          case "Disconnect":
            return {};
          default:
            throw Error("意外调用 " + op);
        }
      }, "test");
  return { root, input, out, engine, calls };
}
test("副本采集、按站网络定位、工具范围、源码变化检测", async (t) => {
  const { input, out, engine, calls } = fixture(t);
  const d = await capture(input, out, engine());
  assert.deepEqual(calls.slice(-2), ["CloseProject", "Disconnect"]);
  assert.equal(overview(out).stations[0].plc, "CPU_B");
  assert.equal(query(out, "%M0.0").total, 1);
  assert.match(network(out, "CPU_B", "FC8", 1).source, /P_Contact/);
  assert.doesNotMatch(network(out, "CPU_B", "FC8", 1).source, /N_Contact/);
  assert.equal(execute(out, "search", { term: "信号" }).total, 2);
  assert.throws(() => execute(out, "write", {}));
  assert.throws(() => network(out, "CPU_A", "FC8", 1));
  prepare(out);
  assert.throws(() => prepare(out));
  const config = JSON.parse(
    fs.readFileSync(path.join(out, "assistant/mimocode.jsonc")),
  );
  assert.equal(config.permission["*"], "deny");
  assert.equal(config.mcp["tia-portal"].enabled, false);
  fs.appendFileSync(path.join(out, d.plcs[0].blocks[1].source), "modified");
  assert.throws(() => network(out, "CPU_B", "FC8", 1), /变化/);
});
test("受保护块、编译失败不伪造完整成功", async (t) => {
  const { input, out, engine } = fixture(t);
  const d = await capture(input, out, engine({ missing: true, errorCount: 1 }));
  assert.equal(d.plcs[0].blocks[1].route, "unread");
  assert.equal(d.gaps.length, 2);
});
for (const opt of [{ shared: true }, { version: 20 }, { foreign: true }])
  test("失配中止 " + JSON.stringify(opt), async (t) => {
    const { input, out, engine, calls } = fixture(t);
    await assert.rejects(capture(input, out, engine(opt)));
    assert(!calls.includes("GetDevices"));
    if (!opt.foreign) assert(!calls.includes("OpenProject"));
    assert.throws(() => prepare(out));
  });
test("锁文件、已有目录与位于工程内的输出均不会启动引擎", async (t) => {
  const { root, input, out, engine, calls } = fixture(t);
  await assert.rejects(capture(input, path.join(root, "x"), engine()));
  await assert.rejects(capture(input, root, engine()));
  fs.writeFileSync(path.join(root, "demo.info"), "lock");
  await assert.rejects(capture(input, out, engine()));
  assert.deepEqual(calls, []);
});
test("一键入口在专用工作目录启动 MiMoCode，不拼接 shell 命令", async (t) => {
  const { input, out, engine } = fixture(t);
  const { start } = require("../tiaxmz-tgdwjp/scripts/launch-review.cjs");
  let cwd;
  const result = await start(
    input,
    out,
    (file, dir) => capture(file, dir, engine()),
    (cmd, args, opts) => {
      assert.equal(cmd, "mimo.exe");
      assert.deepEqual(args, ["--pure"]);
      assert.equal(opts.shell, false);
      cwd = opts.cwd;
      assert(fs.existsSync(path.join(cwd, "mimocode.jsonc")));
      return { status: 0 };
    },
  );
  assert.equal(cwd, path.join(result, "assistant"));
});
