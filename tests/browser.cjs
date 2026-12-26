/* Run with Playwright and Chromium. No TIA, devices or server are used. */
const {chromium}=require('playwright');
const {strict:assert}=require('node:assert');
const {pathToFileURL}=require('node:url');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {test}=require('node:test');
const base=pathToFileURL(resolve(__dirname,'../wizard/index.html')).href;
const XLSX=require('../tiaxmz-tgdwjp/scripts/vendor/xlsx.full.min');
const zip=require('../wizard/vendor/fflate');
const asFile=(name,buffer,mimeType='application/octet-stream')=>({name,mimeType,buffer});
function spreadsheet(bookType){
  // In-memory parser fixture; second worksheet uses the same address on a different PLC.
  const book=XLSX.utils.book_new();
  for(const plc of ['PLC_1','PLC_2']){
    const rows=[['名称','PLC','地址','备注'],['启动按钮',plc,'%I0.0','按下有效'],['运行灯',plc,'Q0.1','绿色']];
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),plc);
  }
  return asFile('IO.'+bookType, Buffer.from(XLSX.write(book,{bookType,type:'array'})));
}
function word(){
  const xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>'+
    [['名称','地址'],['复位按钮','I0.2']].map(row=>'<w:tr>'+row.map(v=>'<w:tc><w:p><w:r><w:t>'+v+'</w:t></w:r></w:p></w:tc>').join('')+'</w:tr>').join('')+
    '</w:tbl><w:p><w:r><w:t>Q2.3 报警灯</w:t></w:r></w:p></w:body></w:document>';
  return asFile('表.docx',Buffer.from(zip.zipSync({'word/document.xml':zip.strToU8(xml)})));
}
test('离线向导', {timeout:150000},async t=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1400,height:960}});
  const errors=[], external=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url())) external.push(r.url());});
  page.on('dialog',d=>d.accept());
  page.setDefaultTimeout(10000);
  const goto=async(n=1)=>{
    await page.goto(base);
    await page.locator('[data-pf="modelSel"]').first().selectOption('6ES7215-1AG40-0XB0');
    if(n===2){
      await page.click('#btnAddPlc');
      await page.locator('[data-pf="modelSel"]').nth(1).selectOption('6ES7214-1AH50-0XB0');
    }
    await page.click('[data-p="io"]');
  };
  const upload=async file=>{
    await page.setInputFiles('#ioFile',file);
    await page.waitForFunction(()=>!document.getElementById('ioFile').disabled,null,{timeout:60000});
    assert.equal(await page.textContent('#readErrors'),'');
  };
  const rows=()=>page.locator('#previewBody tr').evaluateAll(nodes=>nodes.map(n=>({type:n.querySelector('.type').textContent.replace('—',''),...Object.fromEntries(
    [...n.querySelectorAll('[data-f]')].map(el=>[el.dataset.f,el.type==='checkbox'?el.checked:el.value]))})));
  const getDownload=async()=>{
    const [dl]=await Promise.all([page.waitForEvent('download'),page.click('#btnGen')]);
    return JSON.parse(readFileSync(await dl.path(),'utf8'));
  };
  await t.test('空信号约定不填默认值，手动第九点，改地址立即同步方向',async()=>{
    await goto();
    for(let i=0;i<9;i++)await page.click('#btnAddRow');
    assert.equal(await page.locator('#ioBody [data-f="address"]').last().inputValue(),'I1.0');
    await page.locator('#ioBody [data-f="address"]').first().fill('Q1.2');
    assert.equal(await page.locator('#ioBody .type').first().textContent(),'DO');
    await goto();
    await page.click('[data-p="gen"]');
    const cfg=await getDownload();
    assert.deepEqual(cfg.modes,[]);assert.equal(cfg.signalConvention.note,'');
  });
  for(const kind of ['xlsx','xlsm','xls'])await t.test(kind+' 多表、设备改名、删除保护、复制和下载附件',async()=>{
    await goto(2);await page.check('#attachOriginal');
    await upload(spreadsheet(kind));
    assert.deepEqual((await rows()).map(x=>x.plc),['PLC_1','PLC_1','PLC_2','PLC_2']);
    await page.click('[data-p="gen"]');assert.equal(await page.inputValue('#jsonOut'),'');
    await page.click('[data-p="io"]');await page.click('#btnApply');
    await page.click('[data-p="plc"]');
    await page.click('[data-pdel="0"]');assert.equal(await page.locator('.plc-block').count(),2);
    const first=page.locator('[data-pf="name"]').first();
    await first.fill('供料站');await first.press('Tab');
    await page.click('[data-p="gen"]');
    const cfg=await getDownload();assert.equal(cfg.attachments[0].plc,'供料站');
    assert.equal(cfg.io[0].name,'启动按钮');assert.equal(cfg.io[0].plc,'供料站');
    assert.equal(cfg.io[3].type,'DO');assert.ok(cfg.attachments[0].dataBase64.length>100);
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.copied=v;}}}));
    await page.click('#btnCopy');
    const copy=await page.evaluate(()=>JSON.parse(window.copied));
    assert.deepEqual(copy.attachments,cfg.attachments);assert.deepEqual(copy.io,cfg.io);
  });
  await t.test('DOCX 表格和正文只读取一次',async()=>{
    await goto();await upload(word());
    assert.deepEqual((await rows()).map(x=>x.address),['I0.2','Q2.3']);
  });
  await t.test('粘贴、重复地址拦截、修改冲突、导入点表',async()=>{
    await goto();await page.fill('#pasteIO','I0.0 启动 SB1\n%I00.0 停止 SB2\nQ0.0 运行灯');
    await page.click('#btnParse');assert.ok(await page.isDisabled('#btnApply'));
    await page.locator('#previewBody [data-f="address"]').nth(1).fill('I0.1');
    await page.click('#btnApply');assert.equal(await page.locator('#ioBody tr').count(),3);
    await page.click('[data-p="gen"]');const cfg=await getDownload();
    assert.deepEqual(cfg.io.map(x=>x.address),['I0.0','I0.1','Q0.0']);
  });
  await t.test('无需指定型号即可整理、复制和粘贴点表', async()=>{
    await page.goto(base+'?blank#io');
    await page.fill('#pasteIO','I0.0 启动按钮 SB1\nQ0.0 运行灯 HL1');
    await page.click('#btnParse');await page.click('#btnApply');
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.copied=v;}}}));
    await page.click('#btnCopyIo');
    const text=await page.evaluate(()=>window.copied);
    await page.goto(base+'?again#io');
    await page.fill('#pasteIO',text);await page.click('#btnParse');
    assert.deepEqual((await rows()).map(t=>[t.address,t.name,t.symbol]),[['I0.0','启动按钮','SB1'],['Q0.0','运行灯','HL1']]);
  });
  await t.test('批量选文件、单项失败、不漏导、禁止带未决数据导出',async()=>{
    await goto();
    await page.setInputFiles('#ioFile',[asFile('a.txt',Buffer.from('I0.1 停止')),asFile('bad.docx',Buffer.from('bad')),asFile('b.csv',Buffer.from('名称,地址\n到位,I0.2'))]);
    await page.waitForFunction(()=>!document.getElementById('ioFile').disabled);
    assert.match(await page.textContent('#readErrors'),/bad\.docx/);
    assert.deepEqual((await rows()).map(x=>x.name),['停止','到位']);
    await page.click('[data-p="gen"]');assert.equal(await page.inputValue('#jsonOut'),'');
    await page.click('[data-p="io"]');await page.click('#btnApply');
    assert.equal(await page.locator('#ioBody tr').count(),2);
  });
  const img=await browser.newPage({viewport:{width:860,height:400}});
  // Fixed samples avoid font substitution on clean CI runners.
  const png=readFileSync(resolve(__dirname,'fixtures/ocr-table.png'));
  const text=readFileSync(resolve(__dirname,'fixtures/text-table.pdf'));
  await img.setContent('<img width="800" src="data:image/png;base64,'+png.toString('base64')+'">');
  const scan=await img.pdf({width:870,height:410});
  await goto();
  for(const file of [asFile('文本.pdf',text),asFile('截图.png',png,'image/png'),asFile('扫描.pdf',scan)]){
    await t.test(file.name+' 候选与原文核对',async()=>{
      if (await page.isVisible('#btnClearBatch')) await page.click('#btnClearBatch');
      await upload(file);
      // Some Chromium/CPU combinations include the grid line in the first I.
      // Never silently coerce the ambiguous 1|0.0, which could also mean I10.0.
      const first=(await rows())[0];
      if(file.name!=='文本.pdf' && first?.address==='1|0.0'){
        assert.equal(first.selected,false);
        assert.equal(first.type,'');
        const addr=page.locator('#previewBody [data-f="address"]').first();
        await addr.fill('I0.0');
        await addr.press('Tab');
      }
      const result=await rows();
      assert.deepEqual(result.map(x=>x.address),['I0.0','I0.1','Q0.0']);
      assert.deepEqual(result.map(x=>x.name),['启动按钮','停止按钮','运行指示灯']);
      for(const row of await page.locator('#previewBody tr').all()){
        if((await row.locator('.warn').textContent()).includes('疑似')) assert.equal(await row.locator('[data-f="selected"]').isChecked(),false);
        await row.locator('[data-f="selected"]').check();
      }
      assert.equal(await page.isDisabled('#btnApply'),false);
      await page.click('#btnClearBatch');
    });
  }
  await t.test('原仓库整屏图 v1.1，不把导航栏、按钮和两台设备串到点表中',async()=>{
    if (await page.isVisible('#btnClearBatch')) await page.click('#btnClearBatch');
    // Capture parser input for the public screenshot fixture only. OCR varies across browsers.
    await page.evaluate(()=>{
      const parse=IOData.candidates;
      IOData.candidates=(table,plc)=>{
        window.fixtureRows=table.rows.map(row=>[...row,row.positions]);
        IOData.candidates=parse;
        return parse(table,plc);
      };
    });
    await upload(resolve(__dirname,'fixtures/v1-io.png'));
    const detected=(await rows()).filter(t=>t.type);
    assert.deepEqual(detected.map(t=>[t.plc,t.address,t.name]),[
      ['2站','I0.0','启动按钮'],['2站','I0.1','停止按钮'],['2站','I0.2','上料点有料'],
      ['2站','Q0.0','搬运电机使能'],['3站','I0.0','启动按钮']]);
    assert.ok(detected.every(t=>!t.comment.includes('删')),JSON.stringify([detected,await page.evaluate(()=>window.fixtureRows)]));
    assert.ok((await rows()).filter(t=>!t.type).every(t=>!t.selected));
    await page.click('[data-p="plc"]');
    await page.click('#btnAddPlc');
    const controls=page.locator('[data-pf="name"]');
    for(let i=0;i<2;i++){
      await controls.nth(i).fill((i+2)+'站');await controls.nth(i).press('Tab');
    }
    await page.locator('[data-pf="modelSel"]').nth(1).selectOption('6ES7214-1AH50-0XB0');
    await page.click('[data-p="io"]');
    for(const tr of await page.locator('#previewBody tr:visible').all()){
      if((await tr.locator('.type').textContent())!=='—') await tr.locator('[data-f="selected"]').check();
    }
    await page.click('#btnApply');
    await page.click('[data-p="gen"]');
    const result=await getDownload();
    assert.deepEqual(result.io.map(t=>t.plc),['2站','2站','2站','2站','3站']);
  });
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
});
