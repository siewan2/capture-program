const {_electron:electron}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
(async()=>{
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'capture-print-'));let app;
  try{
    app=await electron.launch({executablePath:process.env.CAPTURE_TEST_EXE||require('electron'),args:[...(process.env.CAPTURE_TEST_EXE?[]:[path.resolve(__dirname,'..')]),`--user-data-dir=${profile}`],timeout:60000});
    const page=await app.firstWindow();page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.waitForFunction(()=>document.querySelector('#printImage')?.onclick);
    // Substitute only the native printer dialog; generate an actual PDF from the helper window.
    await app.evaluate(({app})=>{
      globalThis.printJobs=[];globalThis.printMode='success';
      app.on('web-contents-created',(_,contents)=>{
        contents.print=(options,callback)=>{
          (async()=>{
            const image=await contents.executeJavaScript('({data:document.images[0].src,width:document.images[0].naturalWidth,height:document.images[0].naturalHeight,images:document.images.length,left:document.images[0].getBoundingClientRect().left/innerWidth})');
            const pdf=await contents.printToPDF({landscape:options.landscape,pageSize:'A4',margins:{top:0,bottom:0,left:0,right:0},printBackground:true});
            globalThis.printJobs.push({options,image,pdf:pdf.subarray(0,5).toString(),pages:(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length});
            if(globalThis.printMode==='hold')globalThis.finishPrint=()=>callback(true);
            else if(globalThis.printMode==='cancel')callback(false,'Print job canceled');
            else if(globalThis.printMode==='error')callback(false,'Test printer unavailable');
            else callback(true);
          })().catch(error=>callback(false,error.message));
        };
      });
    });
    assert.equal(await page.isDisabled('#printImage'),true);await page.keyboard.press('Control+p');assert.equal(await app.evaluate(()=>globalThis.printJobs.length),0);
    await page.evaluate(async()=>{const c=document.createElement('canvas');c.width=800;c.height=600;const x=c.getContext('2d');x.fillStyle='#f0f0ff';x.fillRect(0,0,c.width,c.height);x.fillStyle='#ff0000';x.fillRect(20,20,120,90);await addCapture(c.toDataURL());});
    await page.click('#grayscale');const expected=await page.evaluate(()=>current.data);
    await page.locator('.capture.selected .capture-select').focus();await page.keyboard.press('Control+p');
    await page.waitForSelector('#preview[open]');
    assert.equal(await page.locator('#printPhoto').getAttribute('src'),expected);
    await page.fill('#margins input[name=left]','30');
    const offset=await page.evaluate(()=>parseFloat(document.getElementById('printPhoto').style.left));
    assert.ok(Math.abs(offset-30/297*100)<0.01);
    await page.click('#confirmPrint');
    await page.waitForFunction(()=>!printing&&document.querySelector('#status').textContent.includes('프린터로 보냈습니다'));
    let jobs=await app.evaluate(()=>globalThis.printJobs);assert.equal(jobs.length,1);assert.ok(Math.abs(jobs[0].image.left-30/297)<0.001);assert.equal(jobs[0].image.data,expected);assert.equal(jobs[0].options.silent,false);assert.equal(jobs[0].options.landscape,true);assert.equal(jobs[0].image.images,1);assert.equal(jobs[0].pdf,'%PDF-');assert.equal(jobs[0].pages,1,'capture fits on one printed page');
    await page.click('#rotate');await page.waitForFunction(()=>!loadingImage);
    await app.evaluate(()=>{globalThis.printMode='hold';});await page.click('#printImage');await page.click('#confirmPrint');
    await page.waitForFunction(()=>printing);await page.keyboard.press('Control+p');await page.keyboard.press('Control+p');
    assert.equal(await page.isDisabled('#printImage'),true);
    await app.evaluate(async()=>{for(let i=0;i<100&&!globalThis.finishPrint;i++)await new Promise(resolve=>setTimeout(resolve,50));if(!globalThis.finishPrint)throw Error('Print job did not become ready');globalThis.finishPrint();});
    await page.waitForFunction(()=>!printing);jobs=await app.evaluate(()=>globalThis.printJobs);assert.equal(jobs.length,2,'one native dialog despite repeated shortcuts');assert.equal(jobs[1].options.landscape,false);assert.equal(jobs[1].pages,1);
    await app.evaluate(()=>{globalThis.printMode='success';});
    for(const direction of ['landscape','portrait']){
      if(direction==='portrait')await page.click('#rotate');
      await page.click('#printImage');
      assert.equal(await page.inputValue('#orientation'),'auto');
      await page.selectOption('#orientation',direction);
      const paper=await page.locator('#paper').boundingBox();
      assert.equal(paper.width>paper.height,direction==='landscape');
      await page.click('#confirmPrint');
      await page.waitForFunction(()=>!printing);
      const job=await app.evaluate(()=>globalThis.printJobs.at(-1));
      assert.equal(job.options.landscape,direction==='landscape');
      assert.equal(job.pages,1);
      assert.ok(Math.abs(job.image.left-30/(job.options.landscape?297:210))<0.001);
    }
    await app.evaluate(()=>{globalThis.printMode='cancel';});await page.keyboard.press('Control+p');await page.click('#confirmPrint');await page.waitForFunction(()=>!printing&&document.querySelector('#status').textContent.includes('취소'));
    await app.evaluate(()=>{globalThis.printMode='error';});await page.click('#printImage');await page.click('#confirmPrint');await page.waitForFunction(()=>!printing&&document.querySelector('#status').textContent.includes('Test printer unavailable'));
    await page.click('#settingsTab');await page.keyboard.press('Control+p');assert.equal(await app.evaluate(()=>globalThis.printJobs.length),6);
    assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL()!==''&&w.webContents.getURL()!=='about:blank').length),1,'print windows are cleaned up after success, cancellation and failure');
    assert.deepEqual(errors,[]);console.log('PASS real Electron print IPC: Ctrl+P/button, current edited image, one-page landscape/portrait PDF, duplicate guard, cancel/error feedback and helper cleanup. Native printer dialog substituted; no physical print job sent.');
  }finally{if(app)await app.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
})().catch(error=>{console.error(error);process.exitCode=1;});
