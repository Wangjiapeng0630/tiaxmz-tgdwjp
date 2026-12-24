"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const { json, cut, within, requireThat: check } = require("./repair-core.cjs");
const sha = (data) => createHash("sha256").update(data).digest("hex");
function source(dir, b) {
  const file = fs.realpathSync(path.resolve(dir, b.source));
  check(
    within(fs.realpathSync(dir), file) && /\.s7dcl$/i.test(file),
    "非法源路径",
  );
  const raw = fs.readFileSync(file, "utf8"),
    text = raw.replace(/^\uFEFF/, "");
  check(sha(text) === b.hash, "快照源码已改变 " + b.name);
  return text;
}
function references(text) {
  const lines = text.split(/\r?\n/),
    rows = [];
  let n = 0,
    op = "",
    comment = false;
  for (const [i, raw] of lines.entries()) {
    let s = raw.trim();
    if (comment) {
      if (!s.includes("*)")) continue;
      s = s.split("*)").at(-1);
      comment = false;
    }
    s = s
      .replace(/\(\*.*?\*\)/g, "")
      .replace(/\/\/.*$/, "")
      .trim();
    if (s.includes("(*")) {
      comment = true;
      s = s.split("(*")[0];
    }
    if (/^NETWORK\b/.test(s)) {
      n++;
      op = "";
      continue;
    }
    if (!n || /^S7_|^\{/.test(s)) continue;
    const call = s.match(/^(?:"[^"]+"\.)?(\w+)\s*\(/);
    if (call) op = call[1];
    for (const m of s.matchAll(/"([^"]+)"(?:\.("[^"]+"|[\p{L}\d_]+))?/gu)) {
      const pre = s.slice(0, m.index),
        after = s.slice(m.index + m[0].length);
      if (/^\s*\(/.test(after)) continue;
      const pin = pre.match(/(\w+)\s*(:=|=>)\s*$/);
      const mode =
        pin?.[2] === "=>" ||
        /^(S_|R_)?Coil$/i.test(op) ||
        (/^GET$/i.test(op) && /^RD_/i.test(pin?.[1]))
          ? "write"
          : pin || /Contact$/i.test(op)
            ? "read"
            : "unknown";
      rows.push({
        symbol: m[1] + (m[2] ? "." + m[2].replaceAll('"', "") : ""),
        n,
        line: i + 1,
        op,
        pin: pin?.[1],
        mode,
      });
    }
    if (/\)\s*$/.test(s)) op = "";
  }
  return rows;
}
function trace(dir, term, plc, offset = 0) {
  check(
    typeof term === "string" &&
      term.trim() &&
      Number.isSafeInteger(offset) &&
      offset >= 0,
    "需要检索词和非负偏移",
  );
  const d = json(path.join(dir, "index.json")),
    hits = [];
  const q = term.trim().toLowerCase().replace(/^%/, "");
  const match = (s) => s?.toLowerCase().replace(/^%/, "").includes(q);
  for (const p of d.plcs.filter((p) => !plc || plc === "*" || p.plc === plc)) {
    const tags = new Map(p.tags.map((t) => [t.name, t]));
    const calls = new Map();
    for (const b of p.blocks)
      for (const c of b.calls || []) {
        const arr = calls.get(c.target) || [];
        arr.push(b.id + " N" + c.n);
        calls.set(c.target, arr);
      }
    for (const b of p.blocks) {
      if (!b.source) continue;
      const refs = references(source(dir, b));
      for (const x of refs) {
        const tag = tags.get(x.symbol);
        if (!match(x.symbol) && !match(tag?.address)) continue;
        hits.push({
          plc: p.plc,
          id: b.id,
          name: b.name,
          route: b.route,
          callers: calls.get(b.name),
          ...x,
          address: tag?.address,
          type: tag?.dataType,
          related: [
            ...new Set(
              refs
                .filter((y) => y.n === x.n && y.symbol !== x.symbol)
                .map((y) => y.symbol),
            ),
          ].slice(0, 12),
        });
      }
    }
  }
  return {
    total: hits.length,
    next: offset + 32 < hits.length ? offset + 32 : null,
    hits: hits.slice(offset, offset + 32),
    gaps: d.gaps,
    limits:
      "直接引用候选，须回读网络。未合并绝对寻址、外部写入或跨站同名变量。",
  };
}
function numeric(t) {
  return (
    t && /^(Int|DInt|Real)$/i.test(t.dataType) && /^%M[WD]\d+$/i.test(t.address)
  );
}
function patch(text, p, b, e) {
  const { n, op, pin, from, to } = e;
  check(
    ["Add", "Sub", "Mul", "Div", "Calculate", "Move"].includes(op) &&
      /^in[1-4]?$/.test(pin),
    "只允许统计运算的输入参数",
  );
  check(
    [from, to].every(
      (v) =>
        typeof v === "string" &&
        v.length > 0 &&
        v.length <= 128 &&
        !/["\r\n]/.test(v),
    ) && from !== to,
    "from 和 to 应为不同的原始标签名或数值字符串，不带引号",
  );
  const part = cut(text, n),
    lines = part.body.split(/\r?\n/);
  check(!/\(\*|\*\)|\/\//.test(part.body), "含注释网络需人工核验");
  check(
    e.op !== "Div" || pin !== "in2" || !/^[-+]?0+(\.0+)?$/.test(to),
    "除数不能改为零",
  );
  const tags = (name) => {
    const ts = p.tags.filter((t) => t.name === name);
    check(ts.length === 1 && numeric(ts[0]), "需要唯一的 M 区数值标签 " + name);
    return ts[0];
  };
  const targets = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== op + "(") continue;
    const pins = [],
      outputs = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j].trim();
      if (line === ")") break;
      const m = line.match(/^(\w+)\s*(:=|=>)\s*(.+?)\s*,?$/);
      check(m, "不支持复合参数");
      if (m[2] === "=>") {
        check(
          /^out[1-4]?$/.test(m[1]) && /^"[^"]+"$/.test(m[3]),
          "禁止 DB、IO 或间接写入",
        );
        outputs.push(tags(m[3].slice(1, -1)));
      } else if (m[1] === pin) pins.push({ index: j, old: m[3] });
    }
    if (pins.length && outputs.length) targets.push({ ...pins[0], outputs });
  }
  check(targets.length === 1, "网络中该指令和引脚不唯一或未命中");
  const hit = targets[0],
    literal = /^-?\d+(?:\.\d+)?$/;
  let replacement;
  if (hit.old.startsWith('"')) {
    check(hit.old === '"' + from + '"', "原输入与源文件不符");
    check(tags(from).dataType === tags(to).dataType, "禁止隐式改变输入类型");
    replacement = '"' + to + '"';
  } else {
    check(
      hit.old === from &&
        literal.test(from) &&
        literal.test(to) &&
        from.includes(".") === to.includes(".") &&
        Number.isFinite(Number(to)),
      "仅允许同类数值常量替换",
    );
    replacement = to;
  }
  for (const output of hit.outputs) {
    const span = (t) => {
      const m = t.address?.match(/^%M([BDW]?)(\d+)/i);
      return m
        ? [+m[2], +m[2] + ({ W: 2, D: 4 }[m[1].toUpperCase()] || 1)]
        : null;
    };
    const [lo, hi] = span(output);
    check(
      !p.tags.some((t) => {
        const x = span(t);
        return x && t !== output && x[0] < hi && x[1] > lo;
      }),
      "目标地址存在重叠",
    );
  }
  const index = hit.index,
    at = lines[index].indexOf(hit.old, lines[index].indexOf(":=") + 2);
  check(at >= 0, "输入定位失败");
  lines[index] =
    lines[index].slice(0, at) +
    replacement +
    lines[index].slice(at + hit.old.length);
  const line = b.sections[n - 1].line + index + 1;
  const all = text.split(/\r?\n/);
  check(
    all[line - 1] === part.body.split("\n")[index],
    "网络行号与源文件不一致",
  );
  all[line - 1] = lines[index];
  return {
    text: all.join(text.includes("\r\n") ? "\r\n" : "\n"),
    outputs: hit.outputs.map((t) => t.name + " " + t.address),
    line,
  };
}
function batch(config, edits) {
  const { snapshot, input } = config,
    d = json(path.join(snapshot, "index.json"));
  check(
    Array.isArray(edits) && edits.length >= 1 && edits.length <= 12,
    "需要 1 到 12 处输入修改",
  );
  check(
    d.complete &&
      d.schema === 1 &&
      d.version === "21" &&
      path.parse(input).name === d.project &&
      /\.ap21$/i.test(input),
    "必须使用对应 V21 快照",
  );
  const ps = d.plcs.filter((p) => p.plc === edits[0].plc);
  check(ps.length === 1, "需要唯一的 PLC 软件名");
  const p = ps[0],
    blocks = new Map(),
    changes = [],
    seen = new Set();
  check(
    !p.partial && p.compile?.errorCount === 0 && p.compile?.warningCount === 0,
    "需要完整变量表与零错误零警告基线",
  );
  for (const e of edits) {
    check(
      e.plc === p.plc &&
        /^FC\d+$/.test(e.id) &&
        Number.isInteger(e.n) &&
        e.n > 0,
      "单次只处理同一 PLC 的 FC 网络",
    );
    const matches = p.blocks.filter((b) => b.id === e.id),
      b = matches[0];
    check(
      matches.length === 1 &&
        b.route === "referenced" &&
        b.language === "LAD" &&
        !/[\\/:*?"<>|]/.test(b.name),
      "需要可追溯的 LAD FC",
    );
    const key = JSON.stringify([b.id, e.n, e.op, e.pin]);
    check(!seen.has(key), "同一引脚重复修改");
    seen.add(key);
    const current = blocks.get(b.id) || { b, text: source(snapshot, b) };
    check(b.sections?.[e.n - 1]?.line > 0, "索引缺少网络");
    const result = patch(current.text, p, b, e);
    blocks.set(b.id, { b, text: result.text });
    changes.push({
      plc: e.plc,
      id: e.id,
      name: b.name,
      n: e.n,
      line: result.line,
      op: e.op,
      pin: e.pin,
      from: e.from,
      to: e.to,
      outputs: result.outputs,
    });
  }
  const token = sha(
    JSON.stringify([
      d.sourceHash,
      p.device,
      changes,
      ...Array.from(blocks.values(), (r) => [r.b.hash, sha(r.text)]),
    ]),
  );
  return { p, blocks: [...blocks.values()], changes, token, d };
}
module.exports = { batch, patch, references, trace, source, sha };
