const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const readline = require("node:readline");
const path = require("node:path");
const exec = promisify(execFile);

async function configuration() {
  const command =
    "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$file=Join-Path $env:USERPROFILE '.config/mimocode/mimocode.jsonc'; $config=Get-Content -Raw -Encoding UTF8 $file | ConvertFrom-Json; ConvertTo-Json -Compress -InputObject @($config.mcp.'tia-portal'.command)";
  let result;
  try {
    result = await exec("pwsh", ["-NoProfile", "-Command", command], {
      windowsHide: true,
      timeout: 8000,
    });
  } catch {
    // Standard Windows PowerShell can read the shipped MiMo configuration on a typical install.
    const fs = require("node:fs"),
      os = require("node:os");
    const str = fs.readFileSync(
      path.join(os.homedir(), ".config/mimocode/mimocode.jsonc"),
      "utf8",
    );
    const match = str.match(
      /"tia-portal"\s*:\s*\{[^}]*?"command"\s*:\s*(\[(?:[^"\]]|"(?:\\.|[^"\\])*")*\])/s,
    );
    if (!match) throw Error("无法读取 MiMoCode 的 tia-portal 启动配置。");
    result = { stdout: match[1] };
  }
  const argv = JSON.parse(result.stdout.trim());
  if (
    !Array.isArray(argv) ||
    !path.isAbsolute(argv[0]) ||
    path.basename(argv[0]).toLowerCase() !== "tiamcpserver.exe"
  )
    throw Error("需要配置使用本地 TiaMcpServer.exe 的 tia-portal 服务。");
  return argv;
}
async function withEngine(run) {
  const [exe, ...args] = await configuration();
  const child = spawn(exe, [...args, "--profile", "full"], {
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  const waiting = new Map();
  let seq = 0;
  function fail(error) {
    for (const cb of waiting.values())
      cb({ error: { message: error.message } });
    waiting.clear();
  }
  child.on("error", fail);
  child.on("exit", () => fail(Error("博图 MCP 已退出")));
  child.stdin.on("error", fail);
  const stream = readline.createInterface({ input: child.stdout });
  stream.on("line", (line) => {
    try {
      const msg = JSON.parse(line);
      waiting.get(msg.id)?.(msg);
    } catch {}
  });
  function request(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          waiting.delete(id);
          reject(Error("MCP 超时，请检查本机配置"));
        },
        method === "tools/call" ? 120000 : 15000,
      );
      waiting.set(id, (msg) => {
        clearTimeout(timer);
        waiting.delete(id);
        if (msg.error) reject(Error(msg.error.message));
        else resolve(msg.result);
      });
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
    });
  }
  try {
    const hello = await request("initialize", {
      protocolVersion: "2025-06-18",
      clientInfo: { name: "LogicForge", version: "2.1.0" },
      capabilities: {},
    });
    child.stdin.write(
      '{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}\n',
    );
    async function call(name, args = {}) {
      const r = await request("tools/call", { name, arguments: args });
      const raw = r.content?.map((c) => c.text).join("\n");
      let data = r.structuredContent ?? raw;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {}
      }
      if (
        name === "CompileAndDiagnosePlc" &&
        Number.isInteger(data?.errorCount)
      )
        return data;
      if (
        r.isError ||
        data?.ok === false ||
        data?.success === false ||
        data?.meta?.success === false ||
        !data
      )
        throw Error(
          String(data?.message || raw || "MCP 未返回数据").slice(0, 1600),
        );
      return data;
    }
    return await run(call, hello.serverInfo.version);
  } finally {
    stream.close();
    child.stdin.end();
    child.kill();
  }
}
module.exports = { withEngine };

if (require.main === module && process.argv[2] === "--check") {
  withEngine(async (run) => {
    const result = await run("Bootstrap");
    if (String(result.environment?.tiaVersionInUse) !== "21")
      throw Error("TIA version mismatch");
  }).catch(() => { process.exitCode = 1; });
}
