const test=require('node:test'), assert=require('node:assert/strict');
const {address,nextInput,validateIO,fromText,candidates,readTable}=require('../tiaxmz-tgdwjp/scripts/io');
const {validate,MODELS}=require('../tiaxmz-tgdwjp/scripts/project');
const table=(rows,extra={})=>candidates({source:'测试',rows,...extra},'A');
const txt=s=>candidates(fromText(s),'A');
const config=()=>({version:1,plcs:[{name:'A',...MODELS[0]},{name:'B',...MODELS[1]}]});
const pick=list=>list.map(x=>[x.plc,x.address,x.name,x.type]);
test('规范化地址，跨字节分配，每台 PLC 独立',()=>{
  assert.deepEqual(address('％ｑ００１．７'),{address:'Q1.7',type:'DO'});
  for(const bad of ['I0.8','I2','10.0','Q1.00','IW200','M-1.0']) assert.equal(address(bad),null);
  const rows=Array.from({length:8},(_,i)=>({plc:'A',address:'%I0.'+i}));
  assert.equal(nextInput(rows,'A'),'I1.0');
  assert.equal(nextInput(rows,'B'),'I0.0');
});
test('按表头映射 TIA 列，跳过空白但保留来源行号',()=>{
  const rows=table([[],['Name','Path','Data Type','Logical Address','Comment'],[],['运行灯','默认','Bool','%Q1.3','绿色']]);
  assert.deepEqual(pick(rows),[['A','Q1.3','运行灯','DO']]);
  assert.equal(rows[0].source,'测试 #4');assert.equal(rows[0].comment,'绿色');
});
test('左右并列表与重复表头，不吞末行单边点',()=>{
  const head=['输入地址','名称','符号','输出地址','名称','符号'];
  const rows=table([head,['I0.0','启动','S1','Q0.0','灯','HL1'],head,['I0.1','停止','S2']]);
  assert.deepEqual(pick(rows),[['A','I0.0','启动','DI'],['A','Q0.0','灯','DO'],['A','I0.1','停止','DI']]);
  assert.equal(rows[1].symbol,'HL1');
});
test('文字、制表符、中文标点和一行多个信号',()=>{
  assert.deepEqual(pick(txt('I0.0 启动按钮 SB1\n停止按钮：I0.1\nQ0.0运行灯，M2.3循环')),[
    ['A','I0.0','启动按钮','DI'],['A','I0.1','停止按钮','DI'],['A','Q0.0','运行灯','DO'],['A','M2.3','循环','M']]);
  assert.deepEqual(pick(txt('PLC\t名称\t地址\nB\t到位\t%I1.2')),[['B','I1.2','到位','DI']]);
});
test('疑似 OCR 地址须手动勾选，非法地址、缺名称和未识别原文可见',()=>{
  const rows=txt('10.0 启动\n|0.1 停止\nO0.0 灯\nI0.8 非法\nQ0.1\n备注行');
  assert.equal(rows.length,6);
  assert.ok(rows.every(r=>!r.selected && r.raw));
  assert.deepEqual(rows.slice(0,3).map(r=>r.address),['I0.0','I0.1','Q0.0']);
});
test('同 PLC 地址及变量名冲突，跨 PLC 允许复用',()=>{
  const rows=txt('I0.0 启动\n%i00.0 启动');
  assert.equal(validateIO(rows,['A'])[1].length,2);
  rows[1].plc='B';
  assert.deepEqual(validateIO(rows,['A','B']),[[],[]]);
  rows[0].type='DO';assert.equal(validateIO(rows,['A','B'])[0].length,1);
});
test('原表方向冲突、隐藏表和公式均需复核',()=>{
  const head=['地址','变量名','类型'];
  for(const t of [table([head,['Q1.0','灯','DI']]),table([head,['I0.0','[公式] 启动']]),table([head,['I0.0','启动']],{hidden:true})])
    assert.equal(t[0].selected,false);
});
test('带引号 CSV、GBK 文本、UTF-16 文本',()=>{
  const csv=Buffer.from('地址,名称,备注\r\n%I0.0,输入,"a,b"');
  assert.equal(candidates(readTable(csv,'io.csv')[0],'A')[0].comment,'a,b');
  for(const buf of [Buffer.from('49302e3020c6f4b6af','hex'),Buffer.from('\ufeffI0.0 启动','utf16le')])
    assert.equal(candidates(readTable(buf,'io.txt')[0],'A')[0].name,'启动');
});
test('project.json 空流程逐台核对，禁止悬空引用和预览附件',()=>{
  const c=config();c.flows=[{plc:'A',text:'启动'},{plc:'B',text:' '}];
  const result=validate(c);
  assert.deepEqual(result.stations.map(s=>s.flows),[1,0]);assert.deepEqual(result.errors,[]);
  c.attachments=[{name:'IO.png',kind:'image',sizeKB:2}];
  assert.equal(validate(c).errors.length,2);
  c.attachments[0].plc='B';c.attachments[0].dataBase64='YWJj';assert.deepEqual(validate(c).errors,[]);
  c.modes=[{plc:'C'}];assert.ok(validate(c).errors.length);
});
test('错误版本、同名设备、空订货号和 G2 配 V18 拒绝生成',()=>{
  const c=config();
  for(const other of [{version:2},{steps:[]},{io:{}},{plcs:[{name:'A'}]},{plcs:[c.plcs[0],c.plcs[0]]},
    {tiaVersion:'V18',plcs:[{name:'g',...MODELS.find(m=>m.family==='S7-1200 G2')}]}])
    assert.ok(validate({...c,...other}).errors.length);
});
test('缺列不移位、方向不符和空 PLC 需核对',()=>{
  const header=['PLC','输入地址','名称','代号','备注'];
  const rows=table([header,['A','Q0.0','启动','SB1','常开'],['','I0.1','停止','','常闭'],['B','I0.2','复位','常开']],{visual:true});
  assert.ok(rows.every(t=>!t.selected));
  assert.equal(rows[1].symbol,'');assert.equal(rows[1].comment,'常闭');
});
test('中文自然语序，粘贴带引号的 CSV',()=>{
  const a=txt('启动按钮接在I0.0，停止按钮接在I0.1。');
  assert.deepEqual(a.map(t=>t.name),['启动按钮','停止按钮']);
  const b=txt('I0.0是启动，Q0.0控制运行灯');
  assert.deepEqual(b.map(t=>t.name),['启动','运行灯']);
  const c=txt('名称,地址,注释\n运行灯,Q0.0,"亮,灭"');
  assert.equal(c[0].name,'运行灯');assert.equal(c[0].comment,'亮,灭');
});
test('命令行只读校验、独立提取旧附件、拒绝覆盖、列出候选',t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tia-io-'));
  t.after(()=>{for(const f of ['p.json','files/io-1.txt']) fs.rmSync(path.join(dir,f),{force:true}); if(fs.existsSync(path.join(dir,'files'))) fs.rmdirSync(path.join(dir,'files')); fs.rmdirSync(dir);});
  const cli=(...args)=>spawnSync(process.execPath,[require.resolve('../tiaxmz-tgdwjp/scripts/project'),...args],{cwd:dir,encoding:'utf8'});
  const cfg=config();cfg.plcs.pop();
  const contents='I0.0 启动按钮 SB1';
  cfg.attachments=[{kind:'doc',name:'IO表.txt',dataBase64:Buffer.from(contents).toString('base64')}];
  fs.writeFileSync(path.join(dir,'p.json'),'\ufeff'+JSON.stringify(cfg));
  assert.equal(cli('p.json').status,0);
  const unpack=cli('p.json','--extract','files');
  assert.equal(unpack.status,0);
  const target=JSON.parse(unpack.stdout).files[0].file;
  assert.equal(fs.readFileSync(path.join(dir,target),'utf8'),contents);
  assert.equal(cli('p.json','--extract','files').status,2);
  const res=cli(target,'--plc','A');
  assert.equal(res.status,0);assert.equal(JSON.parse(res.stdout)[0].name,'启动按钮');
});
test('整屏 OCR 回退解析保留原文，隔离远端操作按钮，不删正常注释',()=>{
  const row=Object.assign(['2站','I0.0','DI','启动按钮','S2','1=按下','删'],{positions:[280,388,464,528,678,756,1245]});
  const [result]=table([row],{visual:true});
  assert.doesNotMatch(result.comment,/删/);
  assert.match(result.raw,/删/);
  assert.match(result.comment,/按下/);
  assert.equal(row.length,7);
  const shifted=Object.assign(['2站','V','10.2','DI','上料点有料','B3','1=有料','删'],
    {positions:[312,388,427,507,581,748,836,1374]});
  const [review]=table([shifted],{visual:true});
  assert.equal(review.comment,'1=有料');
  assert.equal(review.address,'I0.2');
  assert.equal(review.selected,false);
  assert.match(review.raw,/10\.2.*删/);
  assert.match(review.note,/疑似 10\.2/);
  const [actual]=table([['地址','名称','备注'],['I0.0','启动按钮','删除']],{visual:true});
  assert.equal(actual.comment,'删除');
});
