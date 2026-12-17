const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createPrinting}=require('../src/printing');
const DATA='data:image/png;base64,YQ==';
function setup({success=true,reason='',size={width:1200,height:600},hold=false,loadError=false}={}){
  const main=new EventEmitter(),windows=[],calls=[];let callback;
  class Window extends EventEmitter{
    constructor(options){super();this.options=options;this.destroyed=false;windows.push(this);this.webContents={setWindowOpenHandler(){},executeJavaScript:async script=>{this.script=script;calls.push('decode');assert.match(script,/\.decode\(/);},print:(options,done)=>{calls.push('print');this.printOptions=options;callback=done;if(!hold)done(success,reason);}};}
    setMenu(){} isDestroyed(){return this.destroyed;} destroy(){this.destroyed=true;this.emit('closed');}
    async loadURL(url){calls.push('load');this.html=decodeURIComponent(url.split(',').slice(1).join(','));if(loadError)throw Error('load failed');}
  }
  const print=createPrinting({BrowserWindow:Window,main,nativeImage:{createFromDataURL:()=>({isEmpty:()=>false,getSize:()=>size})}});
  return{print,main,windows,calls,finish:(...args)=>callback(...args)};
}
test('prints only the decoded capture image through a visible printer dialog and closes the helper',async()=>{
  const s=setup();assert.deepEqual(await s.print(DATA),{status:'printed'});
  assert.deepEqual(s.calls,['load','decode','print']);assert.equal(s.windows[0].printOptions.silent,false);assert.equal(s.windows[0].printOptions.landscape,true);
  assert.match(s.windows[0].script,new RegExp(DATA));assert.doesNotMatch(s.windows[0].html,/<script|gallery|capturePanel/);
  assert.equal(s.windows[0].options.webPreferences.nodeIntegration,false);assert.equal(s.windows[0].destroyed,true);assert.equal(s.main.listenerCount('closed'),0);
});
test('portrait captures retain portrait orientation and cancelled dialogs return without errors',async()=>{
  const s=setup({success:false,reason:'Print job canceled',size:{width:600,height:1000}});
  assert.deepEqual(await s.print(DATA),{status:'cancelled'});assert.equal(s.windows[0].printOptions.landscape,false);assert.equal(s.windows[0].destroyed,true);
});
test('rejects malformed data before creating a print window',async()=>{
  const s=setup();for(const data of [null,'javascript:alert(1)','data:image/png;base64,a" onload="x'])await assert.rejects(s.print(data),/올바르지/);assert.equal(s.windows.length,0);
});
test('prevents concurrent dialogs and closing the parent cancels a pending job',async()=>{
  const s=setup({hold:true});const job=s.print(DATA);await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(s.print(DATA),/이미 인쇄/);s.main.emit('closed');assert.deepEqual(await job,{status:'cancelled'});assert.equal(s.windows[0].destroyed,true);
});
test('reports printer and load errors, releases the busy state and permits a retry',async()=>{
  const s=setup({hold:true});const job=s.print(DATA);await new Promise(resolve=>setImmediate(resolve));s.finish(false,'Printer unavailable');await assert.rejects(job,/Printer unavailable/);assert.equal(s.windows[0].destroyed,true);
  const retry=s.print(DATA);await new Promise(resolve=>setImmediate(resolve));s.finish(true);await retry;
  const broken=setup({loadError:true});await assert.rejects(broken.print(DATA),/load failed/);assert.equal(broken.windows[0].destroyed,true);
});
