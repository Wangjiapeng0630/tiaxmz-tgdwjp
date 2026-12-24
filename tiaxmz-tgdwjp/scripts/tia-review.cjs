#!/usr/bin/env node
// Local TIA offline review. No server, no model credentials or PLC write operations.
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { createHash } = require("node:crypto");
const { withEngine } = require("./review-engine.cjs");
const hash = (x) => createHash("sha256").update(x).digest("hex");
const read = (f) => fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "");
const write = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 2));
const inside = (base, f) => {
  const r = path.relative(base, f);
  return (
    !r || (!r.startsWith(".." + path.sep) && r !== ".." && !path.isAbsolute(r))
  );
};
function treeBlocks(tree) {
  const folders = [],
    out = [];
  let active = false;
  for (const line of tree.split(/\r?\n/)) {
    const match = line.match(/^([│ ]*)[└├]── (.+?)\s*$/u);
    if (!match) continue;
    const depth = match[1].length / 4;
    if (!Number.isInteger(depth)) throw Error("无法判定树层级");
    if (depth === 0) active = match[2] === "Program blocks";
    if (!active) continue;
    folders.length = depth;
    let b = match[2].match(/^(.*?) \[((?:OB|FB|FC|DB)\d+)(?:,\s*([^\]]+))?\]$/);
    if (!b) {
      if (/\[[^\]]+\]$/.test(match[2])) throw Error("无法识别块 " + match[2]);
      folders.push(match[2]);
      continue;
    }
    if (!depth || folders.includes(undefined)) throw Error("缺少组路径");
    out.push({
      name: b[1],
      id: b[2],
      language: b[3],
      blockPath: [...folders, b[1]].join("/"),
    });
  }
  if (!out.length) throw Error("无可解析的 PLC 程序块，请核查软件树");
  return out;
}
function scan(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/),
    calls = [],
    transfers = [],
    sections = [];
  let n = 0,
    blockComment = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (blockComment) {
      if (!line.includes("*)")) continue;
      line = line.split("*)").at(-1);
      blockComment = false;
    }
    line = line
      .replace(/\(\*.*?\*\)/g, "")
      .replace(/\/\/.*$/, "")
      .trim();
    if (line.includes("(*")) {
      blockComment = true;
      line = line.split("(*")[0].trim();
    }
    if (/^NETWORK\b/.test(line)) {
      sections.push({ n: ++n, line: i + 1 });
      continue;
    }
    const call = line.match(/^"([^"]+)"\s*\(/);
    if (call) calls.push({ target: call[1], n, line: i + 1 });
    const m = line.match(/(?:^|\.)(GET|PUT)\s*\(/i);
    if (!m) continue;
    const body = lines
      .slice(i, i + 90)
      .join(" ")
      .split(")")
      .shift()
      .replace(/\s+/g, " ");
    const param = (k) =>
      (
        body.match(
          new RegExp("\\b" + k + "\\s*(?::=|=>)\\s*([^,)]*)", "i"),
        )?.[1] || ""
      ).trim();
    for (let k = 1; k <= 4; k++) {
      const remote = param("ADDR_" + k);
      if (!remote) continue;
      transfers.push({
        n,
        line: i + 1,
        op: m[1].toUpperCase(),
        connection: param("ID"),
        req: param("REQ"),
        remote,
        local: param((m[1].toUpperCase() === "GET" ? "RD_" : "SD_") + k),
        slot: k,
      });
    }
  }
  return { calls, transfers, sections };
}
function reach(blocks) {
  const todo = blocks.filter((b) => /^OB\d+$/.test(b.id) && b.source);
  const seen = new Set(todo);
  for (const b of todo) {
    for (const c of b.calls || []) {
      const candidates = blocks.filter(
        (t) =>
          t.name.toLowerCase() === c.target.toLowerCase() && !/^DB/.test(t.id),
      );
      if (candidates.length !== 1 || !candidates[0].source) {
        c.unresolved = true;
        continue;
      }
      const t = candidates[0];
      if (!seen.has(t)) {
        seen.add(t);
        todo.push(t);
      }
    }
  }
  for (const b of blocks)
    b.route = !b.source
      ? "unread"
      : /^DB/.test(b.id)
        ? "data"
        : /^OB/.test(b.id)
          ? "entry"
          : seen.has(b)
            ? "referenced"
            : "unconfirmed";
}
function attach(b, file, out) {
  const text = read(file);
  if (!text.trim()) throw Error("导出源文件为空");
  Object.assign(
    b,
    {
      source: path.relative(out, file).replaceAll("\\", "/"),
      hash: hash(text),
    },
    scan(text),
  );
}
async function readTags(call, params) {
  const fetch = async (addressFilter = "") => {
    const r = await call("GetPlcTags", {
      ...params,
      maxTags: 300,
      ...(addressFilter ? { addressFilter } : {}),
    });
    const d = r.data;
    if (!Array.isArray(d?.tags) || d.truncated || d.matchedTags > d.tags.length)
      throw Error("标签缺失或被截断");
    return d.tags;
  };
  let tags = [],
    partial = false,
    expected;
  try {
    tags = await fetch();
  } catch {
    partial = true;
    // A short unfiltered query reports the total even if the full MCP reply was cut off.
    try {
      const d = (await call("GetPlcTags", { ...params, maxTags: 1 })).data;
      if (
        Number.isInteger(d?.totalTags) &&
        d.totalTags > 0 &&
        d.matchedTags === d.totalTags
      )
        expected = d.totalTags;
    } catch {}
    for (const key of [
      "%I",
      "%Q",
      "%M0",
      "%M1",
      "%M2",
      "%M3",
      "%M4",
      "%M5",
      "%M6",
      "%M7",
      "%M8",
      "%M9",
      "%MW",
      "%MD",
      "%MB",
    ]) {
      try {
        tags.push(...(await fetch(key)));
      } catch {}
    }
  }
  const unique = [
    ...new Map(
      tags.map(({ name, address, dataType, table }) => [
        JSON.stringify([name, address, table]),
        { name, address, dataType, table },
      ]),
    ).values(),
  ];
  return { tags: unique, partial: partial && unique.length !== expected };
}
function report(data, out) {
  const rows = [
    "# 工程接手索引",
    "",
    (data.complete ? "采集结束" : "采集中或已中断，结果不完整") +
      " · " +
      data.project +
      " · " +
      data.plcs.length +
      " 台 PLC · " +
      data.created,
    "",
    "只读副本，未保存工程。入口为可读 OB，引用为静态可达候选。未确认项不能当成废块。网络号 N、源文件行 L。通信 ID 仅在本机连接表内有意义。",
    "",
  ];
  for (const p of data.plcs) {
    const n = p.blocks.filter((b) => b.source).length;
    rows.push(
      "## " + p.plc + " / " + p.device,
      "",
      "标签 " +
        (p.tags?.length ?? "?") +
        (p.partial ? "（不完整）" : "") +
        "，源文件 " +
        n +
        "/" +
        p.blocks.length +
        "，编译 " +
        (p.compile?.state || "未完成") +
        "，错误 " +
        (p.compile?.errorCount ?? "?") +
        "，警告 " +
        (p.compile?.warningCount ?? "?"),
      "",
    );
    for (const b of p.blocks) {
      const route = {
        unread: "未读",
        entry: "OB 入口",
        referenced: "可追溯",
        data: "数据",
        unconfirmed: "未确认调用",
      }[b.route];
      rows.push(
        "- " +
          b.id +
          " " +
          b.name +
          " · " +
          route +
          " · " +
          (b.source || b.error || "缺失"),
      );
      for (const c of b.calls || [])
        rows.push(
          "  - N" +
            c.n +
            " L" +
            c.line +
            " → " +
            c.target +
            (c.unresolved ? "（待确认）" : ""),
        );
      for (const c of b.transfers || [])
        rows.push(
          "  - N" +
            c.n +
            " L" +
            c.line +
            " " +
            c.op +
            " " +
            c.connection +
            " · 本地 " +
            c.local +
            (c.op === "GET" ? " ← 远端 " : " → 远端 ") +
            c.remote,
        );
    }
    rows.push("");
  }
  rows.push(
    "## 覆盖缺口",
    "",
    ...(data.gaps.length
      ? data.gaps.map((s) => "- " + s)
      : ["未记录接口失败。仍需检查动态调用、通信实际伙伴和 HMI。"]),
  );
  fs.writeFileSync(path.join(out, "review.md"), rows.join("\n"));
  write(path.join(out, "index.json"), data);
}
async function capture(input, target, engine = withEngine) {
  const file = fs.realpathSync(input),
    parent = path.dirname(file),
    version = file.match(/\.ap(2[01])$/i)?.[1];
  if (
    !version ||
    !fs.statSync(file).isFile() ||
    !fs.existsSync(path.join(parent, "System", "PEData.plf"))
  )
    throw Error("请指定完整 .ap20 或 .ap21 工程。旧版本需先独立升级副本。");
  const project = path.parse(file).name;
  if (fs.existsSync(path.join(parent, project + ".info")))
    throw Error("检测到打开标志。请提供关闭后的一致副本，勿删除锁文件。");
  if (fs.existsSync(target))
    throw Error("请使用新的输出目录，避免混入历史结果");
  const out = path.join(
    fs.realpathSync(path.dirname(path.resolve(target))),
    path.basename(target),
  );
  if (inside(parent, out) || inside(parent, fs.realpathSync(os.tmpdir())))
    throw Error("输出和临时目录须在源工程外");
  fs.mkdirSync(out);
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "tia-review-")),
    copy = path.join(sandbox, "project");
  const data = {
    schema: 1,
    project,
    version,
    created: new Date().toISOString(),
    plcs: [],
    gaps: [],
  };
  try {
    fs.cpSync(parent, copy, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (f) => {
        if (fs.lstatSync(f).isSymbolicLink()) throw Error("拒绝复制链接");
        return true;
      },
    });
    const source = path.join(copy, path.basename(file));
    data.sourceHash = hash(
      fs.readFileSync(path.join(copy, "System", "PEData.plf")),
    );
    if (
      data.sourceHash !==
      hash(fs.readFileSync(path.join(parent, "System", "PEData.plf")))
    )
      throw Error("源工程在复制中变化");
    await engine(async (call, v) => {
      data.engine = v;
      const boot = await call("Bootstrap");
      if (String(boot.environment?.tiaVersionInUse) !== version)
        throw Error("工程版本与 MCP 不一致，禁止自动升级");
      let opened = false;
      try {
        const con = await call("ConnectIsolated");
        if (con.meta?.isolated !== true) throw Error("未确认隔离实例");
        await call("OpenProject", { path: source, closeForeignProject: false });
        const state = await call("GetState");
        if (!state.isConnected || state.project !== project)
          throw Error("项目身份不符");
        opened = true;
        const devices = (await call("GetDevices")).items;
        if (!Array.isArray(devices)) throw Error("设备枚举失败");
        data.devices = devices.map((d) => d.name);
        for (const dev of devices) {
          const device = dev.name;
          const type =
            dev.attributes?.find((a) => a.name === "TypeIdentifier")?.value ||
            "";
          if (/PCStation|Device\.PC|HMI/i.test(type)) {
            data.gaps.push(device + " · 非 PLC，需单独检查上位机");
            continue;
          }
          try {
            const tree = (
              await call("GetSoftwareTree", { softwarePath: device })
            ).tree;
            const plc = tree?.match(/([^\r\n]+) \[PLC Software\]/)?.[1]?.trim();
            if (!plc) throw Error("未确认 PLC 软件名");
            const blocks = treeBlocks(tree),
              id = "station-" + (data.plcs.length + 1),
              dir = path.join(out, id);
            fs.mkdirSync(dir);
            const p = { device, plc, blocks };
            data.plcs.push(p);
            const params = { softwarePath: device };
            Object.assign(p, await readTags(call, params));
            if (p.partial)
              data.gaps.push(plc + " · 标签分段读取，仅有部分地址可检索");
            try {
              p.compile = await call("CompileAndDiagnosePlc", params);
              if (
                p.compile.errorCount !== 0 ||
                (p.compile.state && p.compile.state !== "Success")
              )
                data.gaps.push(plc + " · 编译有误或结果未知");
            } catch (e) {
              data.gaps.push(plc + " · 编译失败 " + e.message);
            }
            for (const [idx, b] of blocks.entries()) {
              const exportPath = path.join(dir, "block-" + (idx + 1));
              fs.mkdirSync(exportPath);
              try {
                await call("ExportAsDocuments", {
                  ...params,
                  blockPath: b.blockPath,
                  exportPath,
                  preservePath: false,
                });
                const files = fs
                  .readdirSync(exportPath)
                  .filter((f) => /\.s7dcl$/i.test(f));
                if (files.length !== 1) throw Error("未获取唯一 s7dcl");
                attach(b, path.join(exportPath, files[0]), out);
              } catch (e) {
                b.error = e.message;
                data.gaps.push(plc + " " + b.blockPath + " · " + b.error);
              }
            }
            reach(blocks);
            report(data, out);
            console.log(
              plc,
              device,
              blocks.filter((b) => b.source).length + "/" + blocks.length,
            );
          } catch (e) {
            data.gaps.push(device + " · " + e.message);
          }
        }
        if (!data.plcs.length) throw Error("没有可索引的 PLC");
        data.complete = true; // Enumeration finished. Coverage issues remain in gaps.
      } finally {
        if (opened)
          await call("CloseProject", { closeForeignProject: false }).catch(
            (e) => data.gaps.push("关闭失败 " + e.message),
          );
        await call("Disconnect").catch((e) =>
          data.gaps.push("释放失败 " + e.message),
        );
      }
    });
  } catch (e) {
    data.gaps.push("任务中断 " + e.message);
    throw e;
  } finally {
    try {
      report(data, out);
    } finally {
      if (
        path.dirname(sandbox) === os.tmpdir() &&
        path.basename(sandbox).startsWith("tia-review-")
      )
        fs.rmSync(sandbox, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 500,
        });
    }
  }
  return data;
}
function sourceText(dir, b) {
  const file = fs.realpathSync(path.resolve(dir, b.source));
  if (!inside(fs.realpathSync(dir), file) || !/\.s7dcl$/i.test(file))
    throw Error("非法源路径");
  const text = read(file);
  if (hash(text) !== b.hash) throw Error("源码已变化，请重新采集");
  return text;
}
function snapshot(dir) {
  const data = JSON.parse(read(path.join(dir, "index.json")));
  if (data.schema !== 1 || !Array.isArray(data.plcs))
    throw Error("索引版本无效");
  return data;
}
function overview(dir, plc) {
  const d = snapshot(dir);
  const stations = d.plcs.filter((p) => !plc || plc === "*" || plc === p.plc);
  if (!stations.length) throw Error("无匹配站点");
  return {
    project: d.project,
    created: d.created,
    complete: !!d.complete,
    gaps: d.gaps,
    stations: stations.map((p) => ({
      plc: p.plc,
      device: p.device,
      tags: p.tags?.length,
      partialTags: !!p.partial,
      errors: p.compile?.errorCount,
      warnings: p.compile?.warningCount,
      blocks: p.blocks.map((b) => ({
        id: b.id,
        name: b.name,
        route: b.route,
        networks: b.sections?.length,
        calls: b.calls?.length ? b.calls : undefined,
        transfers: b.transfers?.length
          ? plc && plc !== "*"
            ? b.transfers
            : b.transfers.length
          : undefined,
      })),
    })),
  };
}
function network(dir, plc, id, n, offset = 0) {
  const rows = snapshot(dir)
    .plcs.filter((p) => p.plc === plc)
    .flatMap((p) => p.blocks.filter((b) => b.id === id));
  if (rows.length !== 1 || !rows[0].source)
    throw Error("站点与块号未唯一命中可读源码");
  const b = rows[0],
    text = sourceText(dir, b),
    lines = text.split(/\r?\n/),
    secs = scan(text).sections;
  if (
    !Number.isInteger(n) ||
    n < 0 ||
    n > secs.length ||
    !Number.isInteger(offset) ||
    offset < 0
  )
    throw Error("网络号或偏移错误");
  const first = n ? secs[n - 1].line : 1;
  let end = secs[n]?.line - 1 || lines.length;
  if (n)
    for (let i = first; i < end; i++) {
      if (/^\s*END_NETWORK\b/i.test(lines[i])) {
        end = i + 1;
        break;
      }
    }
  const start = first + offset;
  if (start > end) throw Error("已超过该段落范围");
  const part = lines
    .slice(start - 1, Math.min(end, start + 119))
    .map((line, i) => start + i + " " + line.trim());
  return {
    plc,
    id,
    name: b.name,
    route: b.route,
    n,
    next: start + part.length <= end ? offset + part.length : null,
    source: part.join("\n"),
  };
}
function query(dir, term, plc = "", offset = 0) {
  const data = snapshot(dir),
    hits = [];
  if (!term?.trim() || !Number.isInteger(offset) || offset < 0)
    throw Error("需要检索词和非负整数偏移");
  const selected = data.plcs.filter(
    (x) => !plc || x.plc === plc || plc === "*",
  );
  if (!selected.length) throw Error("无匹配站点");
  for (const p of selected) {
    for (const t of p.tags || [])
      if (
        [t.name, t.address].some((x) =>
          x?.toLowerCase().includes(term.toLowerCase()),
        )
      )
        hits.push([p.plc, "tag", t.name, t.address, t.dataType, t.table]);
    for (const b of p.blocks) {
      if (!b.source) continue;
      const text = sourceText(dir, b);
      const sections = scan(text).sections;
      let n = 0;
      text.split(/\r?\n/).forEach((line, i) => {
        if (sections[n]?.line === i + 1) n++;
        if (line.toLowerCase().includes(term.toLowerCase()))
          hits.push([
            p.plc,
            b.id,
            b.name,
            b.route,
            "N" + n,
            "L" + (i + 1),
            line.trim().slice(0, 300),
          ]);
      });
    }
  }
  return {
    complete: !!data.complete,
    gaps: data.gaps,
    total: hits.length,
    next: offset + 40 < hits.length ? offset + 40 : null,
    hits: hits.slice(offset, offset + 40),
  };
}
if (require.main === module)
  (async () => {
    const [action, dir, arg, plc, offset] = process.argv.slice(2);
    if (action === "capture" && dir && arg) {
      const d = await capture(dir, arg);
      console.log(
        "索引",
        path.resolve(arg, "review.md"),
        "覆盖提示",
        d.gaps.length,
      );
    } else if (action === "overview" && dir)
      console.log(JSON.stringify(overview(dir, arg)));
    else if (action === "network" && dir)
      console.log(
        JSON.stringify(
          network(dir, arg, plc, Number(offset), Number(process.argv[7] || 0)),
        ),
      );
    else if (action === "query" && dir && arg)
      console.log(
        JSON.stringify(query(dir, arg, plc, Number(offset || 0)), null, 2),
      );
    else
      throw Error(
        "capture <工程.ap21> <新目录> | overview <目录> [PLC] | network <目录> <PLC> <块号> <网络号> [偏移] | query <目录> <关键词> [PLC名称或*] [偏移]",
      );
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = {
  treeBlocks,
  scan,
  reach,
  capture,
  query,
  network,
  overview,
  readTags,
};
