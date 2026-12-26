/* Table readers and IO checks shared by the local wizard and the skill CLI. */
const IOData = (() => {
  const tidy = v=>String(v ?? '').trim();
  const norm = v=>tidy(v).normalize('NFKC').replace(/。/g,'.');
  function address(value) {
    const hit = norm(value).toUpperCase().match(/^%?\s*([IQM])\s*(\d+)\s*\.\s*([0-7])$/);
    if(!hit) return null;
    return {address:hit[1]+hit[2].replace(/^0+(?=\d)/,'')+'.'+hit[3],type:{I:'DI',Q:'DO',M:'M'}[hit[1]]};
  }
  function nextInput(io,plc) {
    const used=new Set(io.filter(t=>t.plc===plc).map(t=>address(t.address)?.address));
    for(let n=0;;n++){
      const tag='I'+Math.floor(n/8)+'.'+(n%8);
      if(!used.has(tag)) return tag;
    }
  }
  function validateIO(rows,plcs) {
    const tags = new Map(), names = new Map();
    const errors = rows.map(()=>[]);
    rows.forEach((t,i)=>{
      const a=address(t.address), name=tidy(t.name);
      if(!plcs.includes(t.plc)) errors[i].push('PLC 不存在');
      if(!a) errors[i].push('仅支持 I、Q、M 位地址，位号 0–7');
      else if(t.type!==a.type) errors[i].push('地址对应 '+a.type+'，请核对类型');
      if(typeof t.name!=='string'||!name) errors[i].push('缺变量名');
      if(/\s/.test(name)) errors[i].push('变量名含空白，请核对');
      function unique(map,val,label) {
        if(!val) return;
        const key=JSON.stringify([t.plc,val]);
        if(map.has(key)) errors[i].push(label+'与第 '+(map.get(key)+1)+' 点重复');
        else map.set(key,i);
      }
      unique(tags,a?.address,'地址');
      unique(names,name.toLowerCase(),'变量名');
    });
    return errors;
  }
  function readTable(data,filename) {
    const lib=typeof module==='object' ? require('./vendor/xlsx.full.min.js') : XLSX;
    const text=/\.(csv|tsv|txt)$/i.test(filename);
    let input=data;
    if(text){
      const buf=new Uint8Array(data);
      const encoding=buf[0]===255&&buf[1]===254?'utf-16le':buf[0]===254&&buf[1]===255?'utf-16be':'utf-8';
      try { input=new TextDecoder(encoding,{fatal:true}).decode(buf); }
      catch { input=new TextDecoder('gb18030',{fatal:true}).decode(buf); }
      if(/\.txt$/i.test(filename)) return [fromText(input,filename)];
    }
    const book=lib.read(input,{type:text?'string':'array',raw:true,cellHTML:false,cellFormula:true});
    return book.SheetNames.map((name,index)=>{
      const sheet=book.Sheets[name];
      const source=filename+' / '+name+(book.Workbook?.Sheets?.[index]?.Hidden?'（隐藏表）':'');
      const rows=[];
      // Sparse cells keep actual row numbers and avoid expanding formatting-only ranges.
      for(const key of Object.keys(sheet)){
        if(!/^[A-Z]+\d+$/.test(key)) continue;
        const {r,c}=lib.utils.decode_cell(key), cell=sheet[key];
        const value=cell.f ? '[公式] '+(cell.w??cell.v??cell.f) : cell.w??cell.v;
        if(tidy(value)) (rows[r]??=[])[c]=tidy(value);
      }
      return {source,rows,hidden:!!book.Workbook?.Sheets?.[index]?.Hidden};
    });
  }
  function fromText(text,source='粘贴') {
    const lines=text.split(/\r\n?|\n/);
    const rows=lines.map(s=>s.split('\t'));
    if(!text.includes('\t') && lines.some(s=>s.includes(',') && groups(s.split(','))))
      return readTable(new TextEncoder().encode(text),source+'.csv')[0];
    return {source,rows,visual:true,tabular:text.includes('\t')};
  }
  // Match purpose, never the physical column number. Repeated headers create parallel groups.
  const fields = {
    plc:/^(?:plc|设备名|所属plc|plc名称|控制器)$/,
    address:/^(?:(?:输入|输出|存储|io|i\/o|di|do|plc|逻辑|绝对|输入点|输出点|点位|变量|信号|输入端|输出端|软元件|plc输入|plc输出)?地址(?:号)?|输入点|输出点|点位|址|address|logicaladdress|addr|i|q|di|do)$/,
    name:/^(?:(?:输入|输出|中文|变量|信号|输入点|输出点|元件|功能|设备|点位|按钮|标签|符号|io|i\/o)?名(?:称)?|变星名|中文变量名|输入变量名|输出变量名|信号描述|点名|变量|name|tag(?:name)?|输入信号|输出信号|功能|用途|信号)$/,
    symbol:/^(?:符号|代号|编号|输入符号|输出符号|电气符号|元件符号|元件代号|文字符号|设备代号|位号|图纸代号|symbol|code)$/,
    comment:/^(?:说明|注释|备注|描述|功能描述|地址说明|信号说明|功能说明|状态说明|comment(?:\[.*\])?|description|remark)$/,
    type:/^(?:类型|方向|type|io类型|i\/o类型|数据类型|datatype)$/
  };
  function header(v) {
    const h=norm(v).toLowerCase().replace(/\s+/g,'').replace(/\(.*?\)/g,'');
    return Object.keys(fields).find(k=>fields[k].test(h));
  }
  function groups(cells) {
    const keys=cells.map(header), anchors=[];
    keys.forEach((key,i)=>{if(key==='address') anchors.push(i);});
    if(!anchors.length || !keys.some(k=>['name','symbol','comment'].includes(k))) return null;
    const start=keys.findIndex(k=>!!k && k!=='plc');
    return anchors.map((col,i)=>{
      const left=col-(anchors[0]-start), right=i+1<anchors.length?anchors[i+1]-(anchors[0]-start):keys.length;
      const map={address:col,plc:keys.indexOf('plc')};
      for(let j=Math.max(0,left);j<right;j++) if(keys[j] && keys[j]!=='address') map[keys[j]]=j;
      const heading=norm(cells[col]).toLowerCase();
      const direction=/输入|^di$|^i$/.test(heading)?'DI':/输出|^do$|^q$/.test(heading)?'DO':'';
      return {map,direction};
    });
  }
  function getCandidate(fields,meta) {
    const rawAddress=norm(fields.address).toUpperCase().replace(/\s/g,'');
    const parsed=address(rawAddress);
    const suggestion=(!parsed && meta.visual) ? address(rawAddress
      .replace(/^%?[1L|!](?=[0-9O]+\.)/,'I').replace(/^%?[O0](?=[0-9O]+\.)/,'Q')
      .replace(/[Oo]/g,'0').replace(/[|Ll]/g,'1')) : null;
    const actual=norm(fields.type).toUpperCase();
    const hint=({I:'DI',Q:'DO','输入':'DI','输出':'DO','数字量输入':'DI','数字量输出':'DO'})[actual]||actual;
    const type=parsed?.type||suggestion?.type||'';
    const issues=[];
    if(!parsed) issues.push(suggestion?'疑似 '+rawAddress+' → '+suggestion.address+'，请核对':'地址待核对');
    if(hint && !['BOOL','布尔','BOOL型',type].includes(hint)) issues.push('原表类型 '+hint+' 与位地址不符');
    if(!fields.name || /^\d+$/.test(fields.name)) issues.push('名称待核对');
    if(fields.direction && fields.direction!==type) issues.push('与表头方向 '+fields.direction+' 不符');
    if(fields.plc==='' && fields.hasPlc) issues.push('表中 PLC 为空，请确认归属');
    if(meta.raw.includes('[公式]')) issues.push('核实公式结果');
    if(meta.hidden) issues.push('隐藏表');
    if(meta.uncertain) issues.push('OCR 有低置信度字符，请对照原图');
    return {...meta,plc:fields.plc||meta.plc,address:parsed?.address||suggestion?.address||tidy(fields.address),
      type,name:tidy(fields.name),symbol:tidy(fields.symbol),comment:tidy(fields.comment),
      note:issues.join('，'), selected:!issues.length};
  }
  function structured(cells,maps,meta) {
    const out=[];
    for(const {map,direction} of maps){
      const f={direction,hasPlc:map.plc>=0};
      for(const k in map) f[k]=tidy(cells[map[k]]);
      if(![f.address,f.name,f.comment,f.symbol].some(Boolean)) continue;
      if(!('name' in f)) f.name=f.comment||f.symbol;
      out.push(getCandidate(f,meta));
    }
    return out;
  }
  function freeform(cells,meta) {
    const text=norm(cells.join('  '));
    const matches=[...text.matchAll(/(?<![a-z0-9])%?\s*(?:[iqm]|[1l|!o0](?=\s*[\do]))\s*[\do]+\s*[.]\s*[\do|l]+(?!\d)/gi)];
    if(!matches.length) return [getCandidate({},meta)];
    const clean=s=>s.trim().replace(/^[\s,，:：;；、=→-]+|[\s,，:：;；、=→.。-]+$/g,'');
    const before=clean(text.slice(0,matches[0].index)).replace(/^\d+[.)、\s]+/,'');
    const last=matches.at(-1);
    const isSuffix=!!before && !clean(text.slice(last.index+last[0].length));
    return matches.map((m,i)=>{
      const tail=clean(text.slice(m.index+m[0].length,matches[i+1]?.index));
      const prev=matches[i-1];
      const prefix=prev?clean(text.slice(prev.index+prev[0].length,m.index)):before;
      const body=isSuffix ? prefix.replace(/(?:的地址是|地址为|对应|接在|接到|是|为)$/,'')
        : tail.replace(/^(?:对应|表示|控制|是|为)(?=.{2})/,'');
      const tokens=body.split(/[\s,，;；:：、→]+/).filter(Boolean);
      const marker=tokens.findIndex(x=>/^(?:DI|DO|BOOL|输入|输出)$/i.test(x));
      const type=marker<0?'':tokens.splice(marker,1)[0];
      const sym=tokens.findIndex(x=>/^[a-z]{1,6}[-_]?\d+$/i.test(x));
      const symbol=sym>=0 && tokens.length>1 ? tokens.splice(sym,1)[0] : '';
      const hasPrefix=before && !/^(?:\d+|输入|输出|地址|[IQ]|DI|DO|M)$/i.test(before);
      const plc=cells.find(v=>/^(?:plc[_-]?\d+|第?\d+号?(?:站|工位)|[\u4e00-\u9fff]{1,6}站)$/i.test(v));
      const candidate=getCandidate({plc,address:m[0],type,name:tokens.shift()||'',symbol,comment:tokens.join(' ')},meta);
      if(hasPrefix && !isSuffix){
        candidate.note=[candidate.note,'地址前有内容，请核对名称'].filter(Boolean).join('，');
        candidate.selected=false;
      }
      return candidate;
    });
  }
  // OCR/PDF cells have no placeholders for missing columns. Rebuild the row using
  // the header x-coordinates. Keep out-of-table labels in raw only.
  function alignCells(row,positions) {
    const cells=Array(positions.length).fill('');
    const scores=[];
    let shifted=false;
    row.forEach((value,i)=>{
      const x=row.positions[i];
      const col=positions.reduce((n,left,j)=>Math.abs(left-x)<Math.abs(positions[n]-x)?j:n,0);
      const spacing=Math.min(positions[col]-(positions[col-1]??-Infinity),
        (positions[col+1]??Infinity)-positions[col]);
      if(Math.abs(positions[col]-x)>spacing*0.8){
        if(address(value)) shifted=true;
        return;
      }
      if(cells[col]) shifted=true;
      cells[col]=tidy(cells[col]+' '+value);
      scores.push(row.scores?.[i]);
    });
    return {cells,scores,shifted};
  }
  function candidates(table,plc) {
    let maps=null, width, positions;
    const list=[];
    table.rows.forEach((row,i)=>{
      const original=row.map(tidy),raw=original.join('  ').trim();
      if(!raw) return;
      const head=groups(original);
      if(head && !original.some(v=>address(v))) {
        maps=head; width=original.length; positions=row.positions; return;
      }
      const {cells,scores,shifted}=positions && row.positions ? alignCells(row,positions) :
        {cells:original,scores:row.scores||[],shifted:false};
      const meta={plc,source:table.source+' #'+(i+1),raw,hidden:!!table.hidden,visual:!!table.visual,
        uncertain:scores.some(score=>score<0.85)};
      // OCR and PDF extraction can omit blank cells. Never shift remaining columns blindly.
      const flexible=maps && (shifted || (table.visual && !table.tabular && cells.length!==width) ||
        cells.some((v,c)=>address(v) && !maps.some(m=>m.map.address===c)));
      // A separate UI button can follow an OCR row. Only trim it in freeform
      // fallback. Keep mapped comments intact, and preserve raw for review.
      const x=row.positions;
      const detached=table.visual && x?.length>=4 && /^(?:删|删除)$/.test(original.at(-1)) &&
        x.at(-1)-x.at(-2)>(x.at(-2)-x[0])*.55;
      const rows=maps && !flexible ? structured(cells,maps,meta) :
        freeform(detached ? original.slice(0,-1) : original,meta);
      if(detached && (!maps || flexible)) for(const r of rows){
        r.note=[r.note,'疑似操作按钮，请核对原文'].filter(Boolean).join('，');
        r.selected=false;
      }
      if(flexible) for(const row of rows){
        row.note=[row.note,'列数或位置变化，请核对'].filter(Boolean).join('，');
        row.selected=false;
      }
      if(!rows.length) rows.push(getCandidate({},meta));
      for(const r of rows){
        if(!r.type && !/[IQM0-9|]\s*[\dO]+\s*[.．]\s*\w/i.test(raw) && !/[%IQM]\s*[BWD]?\s*\d/i.test(raw)){
          r.unmatched=true; r.selected=false;
        }
        list.push(r);
      }
    });
    return list;
  }
  return {address,nextInput,validateIO,readTable,fromText,candidates};
})();
if(typeof module==='object') module.exports=IOData;
