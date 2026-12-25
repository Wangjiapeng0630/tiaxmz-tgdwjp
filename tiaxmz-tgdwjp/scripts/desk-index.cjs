"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { sha, references } = require("./fault-map.cjs");
const { scan } = require("./tia-review.cjs");
const { stations } = require("./investigate.cjs");
const { verifyBlocks } = require("./desk-memory.cjs");
const { read, publish } = require("./desk-policy.cjs");
const parser = sha([scan, references].map(String).join("\n"));
const fileAt = (dir, id) => path.join(dir, id + ".json");

function recent(root, exclude) {
  const folder = path.join(root, "index-v1");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((n) => /^[a-f0-9]{64}\.json$/.test(n))
    .map((n) => read(path.join(folder, n)))
    .filter(
      (r) =>
        r &&
        r.id !== exclude &&
        typeof r.input === "string" &&
        typeof r.snapshot === "string" &&
        Number.isFinite(Date.parse(r.at)) &&
        r.id === sha(JSON.stringify([r.input, r.digest])) &&
        fs.existsSync(path.join(r.snapshot, "index.json")),
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}
function resolveRecent(root, id) {
  const prev = recent(root).find((r) => r.id === id);
  if (!prev) throw Error("历史快照已不可用，请重新选择工程。");
  const raw = fs.readFileSync(path.join(prev.snapshot, "index.json"));
  if (sha(raw) !== prev.digest)
    throw Error("历史快照索引发生变化，请重新打开工程。");
  return {
    ...prev,
    data: JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, "")),
  };
}
function historyList(root, exclude) {
  return recent(root, exclude)
    .slice(0, 20)
    .map(({ id, input, version, at, created }) => ({
      id,
      input,
      version,
      at,
      created,
    }));
}
// Only cache syntax facts. PLC names, addresses, callers and writers are joined afresh.
function prepareIndex(root, project, data, verified) {
  const folder = path.join(root, "index-v1"),
    cache = path.join(folder, parser);
  fs.mkdirSync(cache, { recursive: true });
  const parsed = new Map();
  let built = 0,
    total = 0;
  for (const plc of data.plcs)
    for (const b of plc.blocks) {
      if (!b.source) continue;
      total++;
      if (parsed.has(b.hash)) continue;
      const raw = verified.get(b.hash);
      if (raw === undefined || sha(raw) !== b.hash)
        throw Error("缺少已核对的程序块");
      const file = fileAt(cache, b.hash),
        saved = read(file);
      let facts = saved?.facts;
      if (!facts || saved.check !== sha(b.hash + JSON.stringify(facts))) {
        built++;
        facts = { meta: scan(raw), refs: references(raw) };
        publish(file, { check: sha(b.hash + JSON.stringify(facts)), facts });
      }
      parsed.set(b.hash, { raw, meta: facts.meta, refs: facts.refs });
    }
  const joined = stations(project.snapshot, "", { data, parsed });
  const indexBytes = fs.readFileSync(path.join(project.snapshot, "index.json"));
  if (
    JSON.stringify(
      JSON.parse(indexBytes.toString("utf8").replace(/^\uFEFF/, "")),
    ) !== JSON.stringify(data)
  )
    throw Error("采集期间索引发生变化，请重新打开工程。");
  const digest = sha(indexBytes);
  const manifest = {
    id: sha(JSON.stringify([project.input, digest])),
    input: project.input,
    snapshot: project.snapshot,
    digest,
    created: data.created,
    version: data.sourceHash.slice(0, 10),
    at: new Date().toISOString(),
  };
  publish(fileAt(folder, manifest.id), manifest);
  function compare(id, station = "") {
    if (id === manifest.id) throw Error("不能选择自身作为对照。");
    const prev = resolveRecent(root, id),
      other = prev.data;
    const old = verifyBlocks(fs.realpathSync(prev.snapshot), other);
    const diff = changes(other, data, old, verified, station);
    return {
      ...diff,
      before: prev.version,
      after: manifest.version,
      baseline: prev.id,
      station,
    };
  }
  return {
    stations: joined,
    compare,
    info: () => ({
      total,
      built,
      reused: total - built,
      version: manifest.version,
      history: historyList(root, manifest.id),
    }),
  };
}

function keyed(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const id = row[key];
    if (!id || map.has(id))
      throw Error("存在重复或缺失的 " + key + "，无法唯一对照。");
    map.set(id, row);
  }
  return map;
}
function pairs(left, right, key, visit) {
  const a = keyed(left, key),
    b = keyed(right, key);
  for (const id of new Set([...a.keys(), ...b.keys()]))
    visit(id, a.get(id), b.get(id));
}
// Split on exported NETWORK boundaries. Declarations and code outside networks count too.
function split(raw) {
  const lines = raw.split(/\r?\n/),
    parts = new Map(),
    outside = [];
  let offset = 0;
  const sections = scan(raw).sections;
  for (const [i, sec] of sections.entries()) {
    for (let j = offset; j < sec.line - 1; j++) outside.push(lines[j]);
    let end = sec.line - 1,
      limit = (sections[i + 1]?.line ?? lines.length + 1) - 1;
    while (end < limit && !/^\s*END_NETWORK\b/.test(lines[end++])) {}
    parts.set(sec.n, lines.slice(sec.line - 1, end));
    offset = end;
  }
  parts.set(0, outside.concat(lines.slice(offset)));
  return parts;
}
function excerpt(left, right) {
  let start = 0,
    end = 0;
  while (
    start < left.length &&
    start < right.length &&
    left[start] === right[start]
  )
    start++;
  while (
    end < Math.min(left.length, right.length) - start &&
    left[left.length - 1 - end] === right[right.length - 1 - end]
  )
    end++;
  const part = (lines) => {
    const s = lines
      .slice(start, lines.length - end)
      .join("\n")
      .trim();
    return s.length > 440 ? s.slice(0, 440) + " …（截断）" : s || "（空）";
  };
  return { from: part(left), to: part(right) };
}

function changes(before, after, old, current, station) {
  const rows = [],
    contexts = [];
  let changed = 0,
    networks = 0,
    same = 0,
    missing = 0,
    count = 0,
    matched = false;
  function add(plc, where, what, details = {}, query = "") {
    count++;
    if (rows.length < 200) rows.push({ plc, where, what, ...details, query });
  }
  pairs(before.plcs, after.plcs, "plc", (plc, a, b) => {
    if (station && station !== plc) return;
    matched = true;
    if (!a || !b) {
      add(plc, plc, b ? "新增站点" : "移除站点");
      return;
    }
    if (a.device !== b.device)
      add(plc, plc, "设备名称变化", { from: a.device, to: b.device });
    pairs(a.tags, b.tags, "name", (name, x, y) => {
      const desc = (t) => (t ? [t.address, t.dataType].join(" ") : "（无）");
      if (desc(x) !== desc(y))
        add(
          plc,
          plc + " " + name,
          !x ? "新增变量" : !y ? "移除变量" : "变量定义变化",
          { from: desc(x), to: desc(y) },
          y ? name : "",
        );
    });
    pairs(a.blocks, b.blocks, "id", (id, x, y) => {
      const where = plc + " " + id;
      if (!x || !y) {
        changed++;
        add(
          plc,
          where,
          y ? "新增块" : "移除块",
          { from: x?.name, to: y?.name },
          y?.source ? id : "",
        );
        return;
      }
      const label = (t) => [t.name, t.language, t.blockPath].join(" · ");
      const moved = label(x) !== label(y);
      if (moved)
        add(
          plc,
          where,
          "块属性变化",
          { from: label(x), to: label(y) },
          y.source ? id : "",
        );
      if (!x.source || !y.source) {
        missing++;
        add(plc, where, "缺少可比源码");
        return;
      }
      if (x.hash === y.hash) {
        if (moved) changed++;
        else same++;
        return;
      }
      changed++;
      const l = split(old.get(x.hash)),
        r = split(current.get(y.hash));
      let delta = false;
      for (const n of new Set([...l.keys(), ...r.keys()])) {
        const from = l.get(n) || [],
          to = r.get(n) || [];
        if (from.join("\n") === to.join("\n")) continue;
        delta = true;
        if (n) networks++;
        const loc = where + (n ? " N" + n : "");
        add(
          plc,
          loc,
          !n
            ? "网络外源码变化"
            : !l.has(n)
              ? "新增网络"
              : !r.has(n)
                ? "移除网络"
                : "网络变化",
          excerpt(from, to),
          id + (n && r.has(n) ? " N" + n : ""),
        );
        if (contexts.length < 6 && n && to.length)
          contexts.push(
            loc +
              "\n" +
              to
                .map((s) => s.trim())
                .join("\n")
                .slice(0, 1100),
          );
      }
      if (!delta) add(plc, where, "换行符变化", {}, id);
    });
  });
  if (!matched) throw Error("对照范围中没有该站点。");
  return { rows, count, changed, networks, same, missing, contexts };
}

function reviewData(diff) {
  if (!diff.count) throw Error("没有可供复核的变更。");
  if (diff.count > 12 || diff.missing)
    throw Error("变更超过 12 处或缺少源码，请缩小范围或手动核对。");
  const summary = diff.rows.map(({ where, what, from, to }) => ({
    where,
    what,
    from,
    to,
  }));
  const data = JSON.stringify({ changes: summary, current: diff.contexts });
  if (data.length > 5200) throw Error("差异较大，请先按站点筛选。");
  return data;
}
module.exports = {
  prepareIndex,
  changes,
  reviewData,
  resolveRecent,
  historyList,
};
