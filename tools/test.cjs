"use strict";
const { spawnSync } = require("node:child_process");
const fs = require("node:fs"),
  path = require("node:path");
process.chdir(path.join(__dirname, ".."));
const flags = process.argv.slice(2);
if (flags.some((flag) => !["--full", "--windows"].includes(flag))) {
  console.error("npm test [-- --full] [-- --windows]");
  process.exit(2);
}
function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const suites = fs
  .readdirSync("tests")
  .filter((n) => n.endsWith(".test.cjs"))
  .sort()
  .map((n) => "tests/" + n);
if (!suites.length) throw Error("没有找到测试");
if (flags.includes("--full")) {
  run(process.execPath, ["tools/io-assets.cjs", "verify"]);
  if (
    !process.env.CI &&
    !process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH &&
    process.platform === "win32"
  ) {
    const edge = path.join(
      process.env["ProgramFiles(x86)"] || "",
      "Microsoft/Edge/Application/msedge.exe",
    );
    if (fs.existsSync(edge))
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = edge;
  }
  suites.push("tests/browser.cjs");
}
console.log("LogicForge · " + suites.join(" "));
run(process.execPath, ["--test", ...suites]);
if (flags.includes("--windows")) {
  if (process.platform !== "win32") throw Error("--windows 需要 Windows");
  run("pwsh", ["-NoProfile", "-File", "tools/build-windows.ps1", "-TestOnly"]);
}
