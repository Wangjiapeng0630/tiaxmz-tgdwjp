"use strict";
// Frozen, previously published bundles. The HTML client itself never downloads code.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const base =
  "https://raw.githubusercontent.com/Wangjiapeng0630/LogicForge-PLC/a15864644d96c2c6c52d674548862bd19632b6cf/wizard/vendor/";
const bundles = [
  [
    "pdf.bin.js",
    2003711,
    "520849eb487851af874eeb8a6954b8e00be89bde9480a24c6e28ec2ae0fca611",
  ],
  [
    "ocr.bin.js",
    43543859,
    "2d5614b0e7fa513f3677005214c1ba30d6c784f4a924d181a53b2ccc3878732b",
  ],
];
const vendor = path.resolve(__dirname, "../wizard/vendor");

function verify(data, [name, size, sha]) {
  if (
    data.length !== size ||
    createHash("sha256").update(data).digest("hex") !== sha
  )
    throw Error(name + " 校验失败。请先移走异常文件，检查来源，拒绝覆盖。");
}

async function download(entry) {
  const [name, size] = entry;
  const res = await fetch(base + name, {
    redirect: "error",
    signal: AbortSignal.timeout(300000),
  });
  if (!res.ok) throw Error(name + " HTTP " + res.status);
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.byteLength;
    if (total > size) throw Error(name + " 超出预期大小");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function ensure(mode, source, dest = vendor, entries = bundles) {
  if (!["verify", "restore"].includes(mode))
    throw Error("需要 verify 或 restore");
  for (const entry of entries) {
    const [name] = entry;
    const file = path.join(dest, name);
    if (!fs.existsSync(file)) {
      if (mode === "verify")
        throw Error("缺少 " + name + "，请执行 npm run assets:restore");
      const data = source
        ? fs.readFileSync(path.resolve(source, name))
        : await download(entry);
      verify(data, entry);
      // Publish only complete, verified files. Never overwrite a concurrent install.
      const tmp = file + "." + randomUUID() + ".tmp";
      try {
        fs.writeFileSync(tmp, data, { flag: "wx" });
        fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    if (!fs.lstatSync(file).isFile()) throw Error(name + " 不是普通文件");
    verify(fs.readFileSync(file), entry);
    console.log("SHA256 OK  " + name);
  }
}
if (require.main === module)
  ensure(process.argv[2], process.argv[3]).catch((err) => {
    console.error(err.message, err.cause?.message || "");
    process.exitCode = 1;
  });
module.exports = { ensure, bundles };
