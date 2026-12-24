"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const { withEngine } = require("./review-engine.cjs");
const { treeBlocks, scan } = require("./tia-review.cjs");
const hash = (b) => createHash("sha256").update(b).digest("hex");
const read = (f) => fs.readFileSync(f, "utf8");
const json = (f) => JSON.parse(read(f).replace(/^\uFEFF/, ""));
const save = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 2));
function requireThat(ok, reason) {
  if (!ok) throw Error(reason);
}
function within(parent, file) {
  const rel = path.relative(parent, file);
  return (
    rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel)
  );
}
function sourceDigest(file) {
  return hash(read(file).replace(/^\uFEFF/, ""));
}
function fingerprint(dir) {
  return hash(fs.readFileSync(path.join(dir, "System", "PEData.plf")));
}
function cut(text, n) {
  const lines = text.split(/\r?\n/),
    secs = scan(text).sections,
    first = secs[n - 1]?.line;
  requireThat(
    Number.isInteger(n) &&
      n > 0 &&
      first &&
      lines[first - 1].trim() === "NETWORK",
    "没有找到完整网络",
  );
  const end = lines.findIndex(
    (s, i) => i >= first && s.trim() === "END_NETWORK",
  );
  requireThat(
    end >= first && end < (secs[n]?.line ?? Infinity),
    "网络边界无效",
  );
  const body = lines.slice(first, end).join("\n");
  return {
    body,
    replace(s) {
      return [
        ...lines.slice(0, first),
        ...s
          .trim()
          .split(/\r?\n/)
          .map((x) => "        " + x.trimEnd()),
        ...lines.slice(end),
      ].join(text.includes("\r\n") ? "\r\n" : "\n");
    },
  };
}
// Parse the whole candidate. No unparsed LAD, extra calls, jumps, direct addresses or new networks.
function validate(body, tags, writes) {
  requireThat(
    typeof body === "string" && body.length < 12000 && body.trim(),
    "需要完整 RUNG 正文",
  );
  const tagNames = new Set(tags.map((t) => t.name)),
    assigned = new Set();
  let rest = body.trim(),
    rungs = 0;
  function take(re) {
    const m = rest.match(re);
    if (m) rest = rest.slice(m[0].length).trimStart();
    return m;
  }
  function need(re) {
    const m = take(re);
    requireThat(m, "不支持的统计网络语法，位置 " + rest.slice(0, 65));
    return m;
  }
  while (rest) {
    need(/^RUNG\s+wire#powerrail\b/);
    rungs++;
    let count = 0;
    while (!take(/^END_RUNG\b/)) {
      take(
        /^\{\s*S7_Templates\s*:=\s*"SrcType\s*:=\s*(?:Int|Real|DInt)"\s*(?:;\s*S7_Expression\s*:=\s*"(?:IN[1-4]|[+\-*/(). 0-9])+")?\s*;?\s*\}/,
      );
      const op = need(
        /^(GT_Contact|GE_Contact|EQ_Contact|NE_Contact|LT_Contact|LE_Contact|Calculate|Move|Mul|Add|Sub|Div)\s*\(/,
      )[1];
      const isContact = op.endsWith("_Contact");
      let outputs = 0;
      do {
        const [, key, arrow] = need(/^(in[1-4]?|out[1-4]?)\s*(:=|=>)/);
        const token = need(/^(?:"([^"\r\n]+)"|-?\d+(?:\.\d+)?)/);
        const name = token[1],
          output = key.startsWith("out");
        requireThat((arrow === "=>") === output, "参数方向不一致");
        if (output) {
          requireThat(
            !isContact && writes.includes(name),
            "不允许写入 " + name,
          );
          assigned.add(name);
          outputs++;
        } else if (name)
          requireThat(tagNames.has(name), "需要已采集的输入标签 " + name);
      } while (take(/^,/));
      need(/^\)/);
      if (!isContact) {
        requireThat(outputs, "无输出运算");
        count++;
      }
    }
    requireThat(count > 0 && rungs <= 8, "空支路或过多支路");
  }
  requireThat(
    writes.every((w) => assigned.has(w)),
    "不能遗漏授权的统计输出",
  );
}
function norm(text) {
  return (text.replace(/^\uFEFF/, "").match(/"[^"\r\n]*"|\S/g) || []).join(
    "\x1f",
  );
}
function mem(t) {
  const m = t.address?.match(/^%M([BDW]?)(\d+)(?:\.\d+)?$/i);
  if (!m) return null;
  const byte = Number(m[2]);
  return [byte, byte + ({ D: 4, W: 2 }[m[1].toUpperCase()] || 1)];
}
function checkCandidate(config, base, body) {
  const { p, body: source, missing } = base;
  validate(body, p.tags, config.writes);
  requireThat(norm(body) !== norm(source), "没有实际改动");
  if (missing.length) {
    const target = config.writes.filter((w) => !source.includes('"' + w + '"'));
    requireThat(
      target.length === 1 &&
        norm(body) ===
          norm(
            source.replaceAll('"' + missing[0] + '"', '"' + target[0] + '"'),
          ),
      "修复缺失符号时禁止其他逻辑变化",
    );
  }
}
function scope(config) {
  const { input, snapshot, plc, id, n, writes } = config,
    project = path.parse(input).name;
  const dir = path.dirname(input);
  requireThat(
    /\.ap21$/i.test(input) &&
      fs.statSync(input).isFile() &&
      !fs.existsSync(path.join(dir, project + ".info")),
    "需要已关闭的 V21 完整工程",
  );
  const d = json(path.join(snapshot, "index.json"));
  requireThat(
    d.schema === 1 &&
      d.complete &&
      d.version === "21" &&
      d.project === project &&
      fingerprint(dir) === d.sourceHash,
    "快照与当前工程不一致，请重新采集",
  );
  const candidates = d.plcs.filter((x) => x.plc === plc);
  requireThat(candidates.length === 1, "PLC 不唯一");
  const p = candidates[0],
    blocks = p.blocks.filter((x) => x.id === id);
  const b = blocks[0];
  requireThat(
    blocks.length === 1 &&
      /^FC\d+$/.test(id) &&
      b.language === "LAD" &&
      b.route === "referenced" &&
      b.source &&
      !/[\\/:*?"<>|]/.test(b.name),
    "仅允许可追溯的 LAD FC",
  );
  requireThat(
    p.compile && Number.isInteger(p.compile.errorCount) && !p.partial,
    "需要有效的编译结果与完整变量表",
  );
  requireThat(
    Array.isArray(writes) &&
      writes.length > 0 &&
      writes.length <= 4 &&
      new Set(writes).size === writes.length,
    "指定 1 至 4 个独立统计输出",
  );
  for (const name of writes) {
    const t = p.tags.filter((t) => t.name === name);
    requireThat(
      t.length === 1 &&
        /^%M[DW]\d+$/i.test(t[0].address) &&
        /^(Real|Int|DInt)$/i.test(t[0].dataType),
      "仅允许明确指定的 M 区数值统计变量",
    );
    const [start, end] = mem(t[0]);
    requireThat(
      !p.tags.some((x) => {
        const a = mem(x);
        return x !== t[0] && a && a[0] < end && a[1] > start;
      }),
      "输出与其他符号地址重叠",
    );
  }
  const f = fs.realpathSync(path.resolve(snapshot, b.source));
  requireThat(
    within(snapshot, f) && /\.s7dcl$/i.test(f) && sourceDigest(f) === b.hash,
    "导出源校验失败",
  );
  const body = cut(read(f), n).body;
  const missing = [...body.matchAll(/\bout\d*\s*=>\s*"([^"\r\n]+)"/g)]
    .map((m) => m[1])
    .filter((name) => !p.tags.some((t) => t.name === name));
  requireThat(
    missing.length <= 1 && (!missing.length || p.compile.errorCount > 0),
    "原网络含不明确写入",
  );
  validate(body, p.tags, [
    ...writes.filter((w) => body.includes('"' + w + '"')),
    ...missing,
  ]);
  for (const name of writes)
    requireThat(
      body.includes('"' + name + '"') || missing.length,
      "授权输出不在原网络",
    );
  return { p, b, body, project, dir, hash: d.sourceHash, missing };
}
function summary(d) {
  return {
    state: d.state,
    errors: d.errorCount,
    warnings: d.warningCount,
    diagnostics: [...(d.errors || []), ...(d.warnings || [])].slice(0, 12),
  };
}
async function attempt(config, folder, body, engine = withEngine) {
  const base = scope(config);
  checkCandidate(config, base, body);
  return importBatch(
    config,
    folder,
    base,
    [{ b: base.b, transform: (s) => cut(s, config.n).replace(body) }],
    engine,
  );
}
async function importBatch(config, folder, base, items, engine = withEngine) {
  const { p, dir, project, hash: digest } = base;
  requireThat(
    items.length > 0 && new Set(items.map((x) => x.b.id)).size === items.length,
    "无块或重复块",
  );
  requireThat(
    !fs.existsSync(path.join(dir, project + ".info")) &&
      fingerprint(dir) === digest,
    "基线已打开或变化",
  );
  const location = (label, b) =>
    items.length === 1
      ? path.join(folder, label)
      : path.join(folder, label, b.id);
  const copy = path.join(folder, project);
  requireThat(!within(dir, folder) && !fs.existsSync(copy), "输出目录不安全");
  fs.cpSync(dir, copy, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: (f) => {
      requireThat(!fs.lstatSync(f).isSymbolicLink(), "拒绝工程链接");
      return true;
    },
  });
  const file = path.join(copy, path.basename(config.input));
  requireThat(
    fingerprint(copy) === digest &&
      fingerprint(dir) === digest &&
      !fs.existsSync(path.join(copy, project + ".info")),
    "复制期间工程变化",
  );
  const args = { softwarePath: p.device },
    log = [];
  const events = path.join(folder, "audit.json");
  const result = await engine(async (call, version) => {
    const run = async (op, a = {}) => {
      const event = {
        op,
        time: new Date().toISOString(),
        block: a.blockPath || a.fileNameWithoutExtension,
      };
      log.push(event);
      save(events, log);
      try {
        const r = await call(op, a);
        event.ok = true;
        if (op === "CompileAndDiagnosePlc") event.compile = summary(r);
        return r;
      } catch (e) {
        event.error = e.message;
        throw e;
      } finally {
        save(events, log);
      }
    };
    const check = async () => {
      const st = await run("GetState");
      requireThat(st.isConnected && st.project === project, "会话项目失配");
      const tree = (await run("GetSoftwareTree", args)).tree;
      requireThat(
        tree
          .split(/\r?\n/)
          .some((l) => l.trim() === p.plc + " [PLC Software]") &&
          items.every(({ b }) =>
            treeBlocks(tree).some(
              (x) => x.id === b.id && x.blockPath === b.blockPath,
            ),
          ),
        "块路径或设备不一致",
      );
    };
    const exportTo = async (label, b) => {
      const exportPath = location(label, b),
        blockPath = b.blockPath;
      fs.mkdirSync(exportPath, { recursive: true });
      await run("ExportAsDocuments", {
        ...args,
        blockPath,
        exportPath,
        preservePath: false,
      });
      const f = path.join(exportPath, b.name + ".s7dcl");
      requireThat(
        fs.existsSync(f) &&
          fs.readdirSync(exportPath).filter((x) => /\.s7dcl$/i.test(x))
            .length === 1,
        "导出文件不唯一",
      );
      return f;
    };
    requireThat(
      String((await run("Bootstrap")).environment?.tiaVersionInUse) === "21",
      "TIA 版本不匹配",
    );
    const con = await run("ConnectIsolated");
    requireThat(con.meta?.isolated === true, "隔离会话未确认");
    let opened = false;
    try {
      const open = async () => {
        const info = await run("OpenProject", {
          path: file,
          closeForeignProject: false,
        });
        requireThat(info.message?.includes("'" + file + "'"), "副本路径未确认");
        opened = true;
        await check();
      };
      await open();
      const baseline = await run("CompileAndDiagnosePlc", args);
      save(path.join(folder, "baseline.json"), baseline);
      requireThat(
        baseline.errorCount === p.compile.errorCount &&
          Number.isInteger(baseline.warningCount),
        "编译基线与快照不符",
      );
      const staged = [];
      for (const { b, transform } of items) {
        const before = await exportTo("before", b);
        requireThat(sourceDigest(before) === b.hash, "目标源码与快照不同");
        const draft = location("candidate", b);
        fs.cpSync(path.dirname(before), draft, { recursive: true });
        const wanted = transform(read(before));
        fs.writeFileSync(path.join(draft, path.basename(before)), wanted);
        staged.push({ b, draft, before, wanted });
      }
      for (const { b, draft } of staged) {
        const blockPath = b.blockPath;
        await check();
        const imp = await run("ImportFromDocuments", {
          ...args,
          groupPath: blockPath.slice(0, -b.name.length - 1),
          importPath: draft,
          fileNameWithoutExtension: b.name,
          importOption: "Override",
        });
        requireThat(imp.meta?.verified === true, "导入结果未经确认");
      }
      const compiled = await run("CompileAndDiagnosePlc", args);
      save(path.join(folder, "compile.json"), compiled);
      const ok = (c) =>
        c.state === "Success" && c.errorCount === 0 && c.warningCount === 0;
      if (!ok(compiled))
        return {
          state: "retry",
          stage: "compile",
          compile: summary(compiled),
          saved: false,
        };
      const compare = async (label) => {
        const results = [];
        for (const { b, before, wanted } of staged) {
          const after = await exportTo(label, b),
            text = read(after);
          const res = (f) =>
            fs.existsSync(f) ? read(f).replace(/\r/g, "") : null;
          requireThat(
            res(before.replace(/\.s7dcl$/, ".s7res")) ===
              res(after.replace(/\.s7dcl$/, ".s7res")),
            "多语言资源发生变化",
          );
          requireThat(
            norm(text) === norm(wanted),
            "导出内容与候选稿不同，请核对 " + label,
          );
          results.push(
            config.n
              ? cut(text, config.n).body
              : { id: b.id, name: b.name, matched: true },
          );
        }
        return config.n ? results[0] : results;
      };
      await check();
      await compare("readback");
      await run("SaveProject");
      await run("CloseProject", { closeForeignProject: false });
      opened = false;
      await open();
      const reopened = await run("CompileAndDiagnosePlc", args);
      save(path.join(folder, "reopened.json"), reopened);
      requireThat(ok(reopened), "保存后重开编译失败");
      const verified = await compare("reopened");
      return {
        state: "verified",
        version,
        baseline: summary(baseline),
        compile: summary(compiled),
        reopened: summary(reopened),
        verified,
        projectFile: file,
        saved: true,
      };
    } finally {
      try {
        if (opened) await run("CloseProject", { closeForeignProject: false });
      } finally {
        await run("Disconnect");
      }
    }
  });
  requireThat(fingerprint(dir) === digest, "基线工程在测试期间变化");
  return result;
}
module.exports = {
  importBatch,
  checkCandidate,
  scope,
  attempt,
  validate,
  cut,
  norm,
  summary,
  json,
  save,
  requireThat,
  within,
};
