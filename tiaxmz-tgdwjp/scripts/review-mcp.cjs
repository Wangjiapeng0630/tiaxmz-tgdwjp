#!/usr/bin/env node
// Local stdio, pinned to one pre-built snapshot. No TIA calls in this server.
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  readline = require("node:readline");
const { overview, query, network } = require("./tia-review.cjs");
const str = { type: "string", minLength: 1 },
  num = { type: "integer", minimum: 0 };
function tool(name, description, properties, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  };
}
const tools = [
  tool(
    "overview",
    "读取本次离线工程的设备与软件对应、编译结果、调用链和未覆盖项。指定 plc 软件名时附 GET/PUT 本地连接号及地址。entry=OB，referenced=静态可达，unconfirmed=未确认调用，unread=未读。",
    { plc: str },
  ),
  tool(
    "search",
    "按符号或地址查标签和源代码命中，返回 PLC、块、调用状态、网络和行。按 next 分页，命中后再读 network。",
    { term: str, plc: str, offset: num },
    ["term"],
  ),
  tool(
    "network",
    "调取单个 PLC 指定块的原始网络及行号。n 从 1 开始，0 表示声明段或无网络的文件。按 next 分页。",
    { plc: str, id: str, n: num, offset: num },
    ["plc", "id", "n"],
  ),
];
function execute(dir, name, a = {}) {
  switch (name) {
    case "overview":
      return overview(dir, a.plc);
    case "search":
      return query(dir, a.term, a.plc, a.offset);
    case "network":
      return network(dir, a.plc, a.id, a.n, a.offset);
    default:
      throw Error("该工具不可用");
  }
}
function serve(dir, extra = null) {
  const stream = readline.createInterface({ input: process.stdin });
  stream.on("line", async (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id == null) return;
    const reply = (body) =>
      process.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", id: m.id, ...body }) + "\n",
      );
    try {
      let result;
      switch (m.method) {
        case "initialize":
          result = {
            protocolVersion: [
              "2024-11-05",
              "2025-03-26",
              "2025-06-18",
              "2025-11-25",
            ].includes(m.params?.protocolVersion)
              ? m.params.protocolVersion
              : "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "tiareview", version: "1.3.0" },
          };
          break;
        case "ping":
          result = {};
          break;
        case "tools/list":
          result = { tools: extra ? [...tools, ...extra.tools] : tools };
          break;
        case "tools/call":
          {
            const { name, arguments: args = {} } = m.params;
            const value = extra?.dispatch
              ? await extra.dispatch(name, args)
              : extra?.tools.some((t) => t.name === name)
                ? await extra.call(name, args)
                : execute(dir, name, args);
            const output = extra?.observe
              ? extra.observe(name, args, value)
              : value;
            result = {
              content: [{ type: "text", text: JSON.stringify(output) }],
            };
          }
          break;
        default:
          return reply({ error: { code: -32601, message: "Unknown method" } });
      }
      reply({ result });
    } catch (e) {
      reply({
        result: { isError: true, content: [{ type: "text", text: e.message }] },
      });
    }
  });
}
function prepare(dir) {
  const root = fs.realpathSync(dir);
  if (!overview(root).complete) throw Error("快照未完成，不能建立会话");
  const folder = path.join(root, "assistant");
  fs.mkdirSync(folder);
  const config = {
    permission: {
      "*": "deny",
      skill: "allow",
      skill_search: "allow",
      mcp_tool_search: "allow",
      mcp_tool_use: "allow",
      tiareview_overview: "allow",
      tiareview_search: "allow",
      tiareview_network: "allow",
    },
    mcp: {
      "tia-portal": { enabled: false },
      nx: { enabled: false },
      tiareview: {
        type: "local",
        enabled: true,
        command: [process.execPath, __filename, "serve", root],
      },
    },
  };
  fs.writeFileSync(
    path.join(folder, "mimocode.jsonc"),
    JSON.stringify(config, null, 2),
    { flag: "wx" },
  );
  const guide = fs.readFileSync(
    path.join(__dirname, "../references/existing-project.md"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(folder, "AGENTS.md"),
    "本目录是离线审读会话。仅使用 tiareview 的三个只读工具和 tiaxmz-tgdwjp Skill。不要执行外部命令。以下为本地 Skill 阅读指引。\n\n" +
      guide,
    { flag: "wx" },
  );
  console.log("MiMoCode 审读目录", folder);
}
if (require.main === module)
  try {
    const [action, dir] = process.argv.slice(2);
    if (action === "serve") serve(fs.realpathSync(dir));
    else if (action === "prepare") prepare(dir);
    else throw Error("prepare <已完成的索引目录> 或 serve <索引目录>");
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
module.exports = { execute, prepare, serve, tool };
