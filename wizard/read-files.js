/* Local OCR, PDF, and Word adapters. Return rows with source positions for review. */
const IOFiles = (() => {
  const loaded = new Map();
  function load(name) {
    if (!loaded.has(name)) loaded.set(name, new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = 'vendor/' + name;
      script.onload = resolve;
      script.onerror = () => { loaded.delete(name); reject(Error('缺少 '+name+'，请使用 LogicForge-IO 完整离线包，或在源码根目录执行 npm run assets:restore 后重新打开向导')); };
      document.head.append(script);
    }));
    return loaded.get(name);
  }
  function bytes(str) {
    return Uint8Array.fromBase64 ? Uint8Array.fromBase64(str) : Uint8Array.from(atob(str), c=>c.charCodeAt(0));
  }
  const moduleURL = str => URL.createObjectURL(new Blob([bytes(str)], {type:'text/javascript'}));
  let engine, pdfEngine;
  async function initOCR() {
    await load('ocr.bin.js');
    const asset = globalThis.IO_OCR;
    const ort = await import(moduleURL(asset.ort));
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = {mjs:moduleURL(asset.runtime),wasm:URL.createObjectURL(new Blob([bytes(asset.wasm)],{type:"application/wasm"}))};
    ort.env.wasm.initTimeout = 30000;
    const pipeline = await import(moduleURL(asset.pipeline));
    const model = await pipeline.init({
      ort,
      det: {input:bytes(asset.det).buffer},
      rec: {input:bytes(asset.rec).buffer, decodeDic:new TextDecoder().decode(bytes(asset.dict)), optimize:{space:false}}
    });
    globalThis.IO_OCR = null;
    return model;
  }
  // Group by vertical center before sorting each line left to right, including parallel I/Q tables.
  function lines(items) {
    const groups = [];
    for(const cell of items.filter(c=>c.text.trim()).sort((a,b)=>a.y-b.y)) {
      let row = groups.at(-1);
      if (!row || Math.abs(cell.y-row.y) > Math.min(cell.h,row.h)*0.52) {
        row = {y:cell.y, h:cell.h, cells:[]};
        groups.push(row);
      }
      row.cells.push(cell);
    }
    return groups.map(row=>{
      const ordered=row.cells.sort((a,b)=>a.x-b.x);
      const line=ordered.map(cell=>cell.text.trim());
      line.positions=ordered.map(cell=>cell.x);
      line.scores=ordered.map(cell=>cell.score);
      return line;
    });
  }
  function canvasFor(w,h) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w);
    canvas.height = Math.ceil(h);
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    return canvas;
  }
  async function recognize(canvas, source, report) {
    report(source+' · 正在加载本地 OCR');
    engine ??= initOCR().catch(err=>{engine=null;throw err;});
    const ocr = await engine;
    report(source+' · 正在识别');
    const cells = [];
    // Keep small lettering legible without feeding a whole long screenshot to the detector.
    const tile = 1344, overlap = 96;
    for(let y=0;y<canvas.height;y+=tile) {
      const top = Math.max(0,y-overlap), bottom = Math.min(canvas.height,y+tile+overlap);
      const crop = canvasFor(canvas.width,bottom-top);
      crop.getContext('2d').drawImage(canvas,0,-top);
      const {src} = await ocr.ocr(crop);
      for (const item of src) {
        const ys=item.box.map(p=>p[1]), center=(Math.min(...ys)+Math.max(...ys))/2+top;
        if (center>=y && center<y+tile)
          cells.push({text:item.text,score:item.mean,x:Math.min(...item.box.map(p=>p[0])),y:center,h:Math.max(...ys)-Math.min(...ys)});
      }
    }
    return {source:source+' OCR', rows:lines(cells), visual:true};
  }
  async function imageTable(blob, name, report) {
    const img = await createImageBitmap(blob);
    try {
      const scale = Math.min(2,1600/img.width);
      if (img.width*img.height*scale*scale > 24e6 || img.height*scale>28000)
        throw Error('图片过长，请分段截图后识别');
      const canvas = canvasFor(img.width*scale,img.height*scale);
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
      return await recognize(canvas,name,report);
    } finally { img.close(); }
  }
  async function initPDF() {
    await load('pdf.bin.js');
    const pdf = await import(moduleURL(IO_PDF.core));
    pdf.GlobalWorkerOptions.workerSrc = moduleURL(IO_PDF.worker);
    return pdf;
  }
  async function pdfTables(file, report, forceOCR) {
    pdfEngine ??= initPDF().catch(err=>{pdfEngine=null;throw err;});
    const pdf = await pdfEngine;
    const doc = await pdf.getDocument({data:await file.arrayBuffer(),isEvalSupported:false,useSystemFonts:true}).promise;
    const tables=[];
    try {
      for(let n=1;n<=doc.numPages;n++){
        const page = await doc.getPage(n);
        const source = file.name+' p.'+n;
        report(source+' / '+doc.numPages);
        const base = page.getViewport({scale:1});
        const text = await page.getTextContent();
        const rows = lines(text.items.filter(it=>it.str).map(it=>{
          const [x,y]=base.convertToViewportPoint(it.transform[4],it.transform[5]);
          return {text:it.str,x,y,h:it.height || 10};
        }));
        if (!forceOCR && rows.some(row=>/[iqm]\s*\d+\s*[.．]\s*\d/i.test(row.join(' ')))) {
          tables.push({source,rows,visual:true});
        } else {
          const view = page.getViewport({scale:Math.min(2.5,1600/base.width,2500/base.height)});
          const canvas = canvasFor(view.width,view.height);
          await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
          tables.push(await recognize(canvas,source,report));
        }
        page.cleanup();
      }
      return tables;
    } finally { await doc.destroy(); }
  }
  async function wordTables(file, report) {
    await load('fflate.js');
    const parts=fflate.unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>
      f.name==='word/document.xml' || /^word\/media\/.*\.(?:png|jpe?g|bmp|webp)$/i.test(f.name)});
    if(!parts['word/document.xml']) throw Error('未找到 Word 正文');
    const xml = new DOMParser().parseFromString(fflate.strFromU8(parts['word/document.xml']),'application/xml');
    const all = (node, key)=>Array.from(node.getElementsByTagNameNS('*',key));
    const text = node=>all(node,'t').map(t=>t.textContent).join('').trim();
    const tables=[];
    for(const [i,t] of all(xml,'tbl').entries()){
      tables.push({source:file.name+' 表'+(i+1),rows:all(t,'tr').map(tr=>all(tr,'tc').map(text))});
    }
    const paragraphs=all(xml,'p').filter(p=>!p.closest('tc')).map(text).filter(Boolean);
    if(paragraphs.length) tables.push({source:file.name+' 正文', rows:paragraphs.map(t=>[t]),visual:true});
    for(const [name,data] of Object.entries(parts)){
      if(name!=='word/document.xml') tables.push(await imageTable(new Blob([data]),file.name+' '+name,report));
    }
    return tables;
  }
  async function read(file,report,forceOCR=false) {
    report('读取 '+file.name);
    if(/\.(xlsx?|xlsm|csv|tsv|txt)$/i.test(file.name)) return IOData.readTable(await file.arrayBuffer(),file.name);
    if(/\.docx$/i.test(file.name)) return wordTables(file,report);
    if(/\.pdf$/i.test(file.name)) return pdfTables(file,report,forceOCR);
    if(/^image\//i.test(file.type) || /\.(png|jpe?g|bmp|webp)$/i.test(file.name))
      return [await imageTable(file,file.name,report)];
    throw Error('格式暂不支持。旧版 .doc 请转为 .docx，或复制文字。');
  }
  return {read,lines};
})();
