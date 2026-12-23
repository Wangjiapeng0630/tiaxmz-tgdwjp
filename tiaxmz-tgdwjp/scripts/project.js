/* Browser and Node use exactly the same v1 checks. No connection to TIA. */
const Project = (() => {
  const io = typeof module==='object' ? require('./io.js') : IOData;
  const MODELS = [
  {family:'S7-1200', model:'CPU 1211C DC/DC/DC', mlfb:'6ES7211-1AE40-0XB0'},
  {family:'S7-1200', model:'CPU 1212C DC/DC/DC', mlfb:'6ES7212-1AE40-0XB0'},
  {family:'S7-1200', model:'CPU 1214C DC/DC/DC', mlfb:'6ES7214-1AG40-0XB0'},
  {family:'S7-1200', model:'CPU 1215C DC/DC/DC', mlfb:'6ES7215-1AG40-0XB0'},
  {family:'S7-1200', model:'CPU 1215C DC/DC/RLY', mlfb:'6ES7215-1HG40-0XB0'},
  {family:'S7-1200', model:'CPU 1215C AC/DC/RLY', mlfb:'6ES7215-1BG40-0XB0'},
  {family:'S7-1200', model:'CPU 1217C DC/DC/DC', mlfb:'6ES7217-1AG40-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1212C G2 DC/DC/DC', mlfb:'6ES7212-1AG50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1212C G2 AC/DC/Rly', mlfb:'6ES7212-1BG50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1212C G2 DC/DC/Rly', mlfb:'6ES7212-1HG50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1212FC G2 DC/DC/DC', mlfb:'6ES7212-1AF50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1214C G2 DC/DC/DC', mlfb:'6ES7214-1AH50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1214C G2 AC/DC/Rly', mlfb:'6ES7214-1BH50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1214C G2 DC/DC/Rly', mlfb:'6ES7214-1HH50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1214FC G2 DC/DC/DC', mlfb:'6ES7214-1AF50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1216C G2 Plus DC/DC/DC', mlfb:'6ES7216-1ML50-0XB0'},
  {family:'S7-1200 G2', model:'CPU 1217C G2 Plus DC/DC/DC', mlfb:'6ES7217-1MM50-0XB0'},
  {family:'S7-1500', model:'CPU 1511-1 PN', mlfb:'6ES7511-1AK02-0AB0'},
  {family:'S7-1500', model:'CPU 1513-1 PN', mlfb:'6ES7513-1AL02-0AB0'},
  {family:'S7-1500', model:'CPU 1516-3 PN/DP', mlfb:'6ES7516-3AN02-0AB0'}
];
  const text=v=>typeof v==='string'?v.trim():'';
  const obj=v=>v && typeof v==='object' && !Array.isArray(v);
  function validate(cfg) {
    const errors=[],warnings=[],stations=[];
    const result={errors,warnings,stations};
    if(!obj(cfg) || cfg.version!==1){errors.push('仅接受 version 为数字 1 的项目配置');return result;}
    if('steps' in cfg) errors.push('不支持 steps，请先确认并转换为 flows[].text');
    function records(key) {
      const a=cfg[key]===undefined?[]:cfg[key];
      if(!Array.isArray(a) || !a.every(obj)){errors.push(key+' 应为对象数组');return [];}
      return a;
    }
    const plcs=records('plcs'), rows=records('io'), modes=records('modes'), flows=records('flows'), files=records('attachments');
    if(!plcs.length) errors.push('请至少添加一台 PLC');
    const names=plcs.map(p=>text(p.name)), seen=new Set();
    if(!text(cfg.tiaVersion)) warnings.push('需确认 TIA 版本');
    else if(!['V18','V20','V21'].includes(cfg.tiaVersion)) warnings.push('请核对目标 TIA 版本的工具支持');
    if(!text(cfg.project?.name)) warnings.push('项目名待定');
    if(!text(cfg.signalConvention?.note)) warnings.push('未填写信号约定，禁止推定有效电平和停止行为');
    if(cfg.generator==='PLC Project Wizard v1') warnings.push('旧向导可能自动填入型号、模式和信号约定，需重新确认');
    if(!['LAD','SCL'].includes(cfg.language)) warnings.push('编程语言需核实');
    plcs.forEach((p,i)=>{
      const name=names[i], label=name||'第 '+(i+1)+' 台 PLC';
      if(!name || p.name!==name || seen.has(name.toLowerCase())) errors.push(label+' 设备名为空、含首尾空白或重复');
      seen.add(name.toLowerCase());
      const number=text(p.mlfb).toUpperCase();
      const model=MODELS.find(m=>m.mlfb===number);
      if(!number) errors.push(label+' 请先选择型号或填写订货号');
      else if(!model) warnings.push(label+' 自定义订货号，须核对硬件目录');
      else if((p.family && p.family!==model.family)||(p.model && p.model!==model.model)) errors.push(label+' 订货号和系列或型号不一致');
      if(!text(p.firmware)) warnings.push(label+' 固件版本待确认');
      if((model?.family||p.family)==='S7-1200 G2' && cfg.tiaVersion==='V18') errors.push(label+' 的 G2 组态需要 TIA V20 或以上版本');
      const count=list=>list.filter(t=>t.plc===name).length;
      const flowsCount=count(flows.filter(t=>text(t.text)));
      const fileCount=count(files)+ (plcs.length===1?files.filter(f=>!f.plc).length:0);
      const station={plc:name,io:count(rows),attachments:fileCount,modes:count(modes),flows:flowsCount};
      stations.push(station);
      if(!station.io && !fileCount) warnings.push(label+' 未提供 IO');
      if(fileCount) warnings.push(label+' 附件待解析核对，不能按已导入处理');
      if(!flowsCount) warnings.push(label+' 无流程，仅新项目可保留空 Main');
      else if(!station.modes) warnings.push(label+' 模式与触发方式待核对');
    });
    for(const [key,list] of Object.entries({io:rows,modes,flows,attachments:files})){
      list.forEach((r,i)=>{
        const where=key+'['+i+']';
        if(!(key==='attachments' && !r.plc && names.length===1) && !names.includes(r.plc)) errors.push(where+' 所属 PLC 未指定或不存在');
        if(key==='modes' && (!text(r.name)||!text(r.trigger))) warnings.push(where+' 模式或触发方式未填完整');
        if(key==='flows' && !text(r.text)) warnings.push(where+' 空流程不会生成动作');
        if(key==='attachments'){
          if(!text(r.name) || !['image','doc'].includes(r.kind)) errors.push(where+' 文件名或 kind 无效');
          const b=r.dataBase64;
          if(typeof b!=='string'||!b.length||b.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b))
            errors.push(where+' 附件正文缺失或无效，请使用完整 JSON');
        }
      });
    }
    io.validateIO(rows,names).forEach((issues,i)=>{
      if(issues.length) errors.push('IO 第 '+(i+1)+' 点 '+issues.join('，'));
    });
    return result;
  }
  return {MODELS,validate};
})();
if(typeof module==='object'){
  module.exports=Project;
  if(require.main===module){
    const fs=require('node:fs'),path=require('node:path'),io=require('./io.js');
    const [file,option,arg]=process.argv.slice(2);
    try{
      if(!file) throw Error('node project.js project.json [--extract 新目录] 或 node project.js IO.xlsx --plc PLC_1');
      if(option==='--plc' && arg){
        const tables=io.readTable(fs.readFileSync(file),path.basename(file));
        const rows=tables.flatMap(t=>io.candidates(t,arg));
        const issues=io.validateIO(rows,[arg]);
        console.log(JSON.stringify(rows.map((row,i)=>({...row,issues:issues[i]})),null,2));
        if(!rows.length || rows.some((row,i)=>!row.selected || issues[i].length)) process.exitCode=1;
      }else{
        if(option && (option!=='--extract'||!arg)) throw Error('请核对命令行参数');
        const cfg=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
        const result=Project.validate(cfg);
        if(result.errors.length) process.exitCode=1;
        else if(option==='--extract'){
          fs.mkdirSync(arg);
          result.files=(cfg.attachments||[]).map((a,i)=>{
            const ext=path.extname(a.name).toLowerCase();
            const suffix=/^\.(xlsx?|xlsm|docx?|pdf|png|jpe?g|webp|bmp|txt|csv|tsv)$/.test(ext)?ext:'.bin';
            const target=path.join(arg,'io-'+(i+1)+suffix);
            fs.writeFileSync(target,Buffer.from(a.dataBase64,'base64'),{flag:'wx'});
            return {file:target,plc:a.plc||cfg.plcs[0].name};
          });
        }
        console.log(JSON.stringify(result,null,2));
      }
    }catch(e){console.error(e.message);process.exitCode=2;}
  }
}
