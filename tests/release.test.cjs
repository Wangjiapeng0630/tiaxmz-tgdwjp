"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { createHash } = require("node:crypto");
const { ensure } = require("../tools/io-assets.cjs");
const text = (name) =>
  fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");

test("开源介绍及发布模板保留工程师决策声明", () => {
  const principle =
    "AI 可以提出方案，但工程师保留决定权；自动化可以提高效率，但责任不能被自动化。";
  for (const file of ["README.md", "desktop/README.md", "docs/RELEASE.md"])
    assert.ok(
      text(file)
        .split(/\r?\n/)
        .slice(0, 6)
        .includes("> " + principle),
      file,
    );
});
test("桌面、安装器、MCP 和文档版本一致", () => {
  const version = require("../package.json").version;
  const label = "v" + version.replace(/\.0$/, "");
  assert.ok(
    text("desktop/LogicForge.csproj").includes(
      "<Version>" + version + "</Version>",
    ),
  );
  assert.ok(
    text("installer/Setup.cs").includes('AssemblyVersion("' + version + '.0")'),
  );
  assert.ok(
    text("tiaxmz-tgdwjp/scripts/review-engine.cjs").includes(
      'version: "' + version + '"',
    ),
  );
  for (const file of [
    "desktop/MainWindow.xaml",
    "desktop/MainWindow.xaml.cs",
    "README.md",
    "desktop/README.md",
    "docs/RELEASE.md",
  ])
    assert.ok(text(file).includes(label), file);
});
test("离线组件缺失、摘要错误或异常文件时拒绝，正确文件支持离线恢复和重复校验", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lf-assets-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dst = path.join(root, "vendor");
  fs.mkdirSync(dst);
  const name = "unit.js",
    src = path.join(root, name),
    out = path.join(dst, name);
  const list = [[name, 2, createHash("sha256").update("ok").digest("hex")]];
  await assert.rejects(ensure("verify", null, dst, list), /缺少/);
  fs.writeFileSync(src, "xx");
  await assert.rejects(ensure("restore", root, dst, list), /校验失败/);
  assert.equal(fs.existsSync(out), false);
  fs.writeFileSync(src, "ok");
  await ensure("restore", root, dst, list);
  await ensure("verify", null, dst, list);
  fs.writeFileSync(out, "xx");
  await assert.rejects(ensure("restore", root, dst, list), /校验失败/);
  assert.equal(fs.readFileSync(out, "utf8"), "xx");
});
