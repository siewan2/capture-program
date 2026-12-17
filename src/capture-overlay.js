const {BrowserWindow,globalShortcut,desktopCapturer,screen,ipcMain,nativeImage}=require('electron');
const path=require('node:path');
const {listWindows,localWindows}=require('./windows-native');
const {updatePresets}=require('./presets');
const {stitchDesktop}=require('./virtual-desktop');
const {pixelRect,presetSize,restoreFixedRect}=require('./geometry');
let active=null;
function installOverlayCapture(main){
  const warm=new Map();
  function makeWindow(display){
    const window=new BrowserWindow({...display.bounds,show:false,frame:false,transparent:false,backgroundColor:'#000000',alwaysOnTop:true,skipTaskbar:true,resizable:false,movable:false,hasShadow:false,enableLargerThanScreen:true,webPreferences:{preload:path.join(__dirname,'overlay-preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
    return window;
  }
  function clearWarm(){
    for(const window of warm.values())if(!window.isDestroyed())window.destroy();
    warm.clear();
  }
  function prewarm(){
    if(active||main.isDestroyed())return;
    for(const display of screen.getAllDisplays()){
      if(warm.has(display.id))continue;
      const window=makeWindow(display);
      warm.set(display.id,window);
      window.once('closed',()=>{if(warm.get(display.id)===window)warm.delete(display.id);});
    }
  }
  main.webContents.once?.('did-finish-load',prewarm);
  main.on('closed',clearWarm);
  for(const event of ['display-added','display-removed','display-metrics-changed'])screen.on(event,clearWarm);
  ipcMain.handle('overlay-init',event=>{
    const entry=active?.windows.find(entry=>entry.window.webContents===event.sender);
    return entry?.init??entry?.pending??null;
  });
  ipcMain.handle('overlay-preset',(event,action)=>{
    const entry=active?.windows.find(entry=>entry.window.webContents===event.sender);
    if(!entry||entry.init?.mode!=='fixed')throw new Error('지정 크기 캡처에서만 프리셋을 변경할 수 있습니다.');
    const result=updatePresets(active.presets,action);active.presets=result.presets;main.webContents.send('presets-updated',result);return result;
  });
  function remember(entry,rect){
    if(entry.init?.mode!=='fixed'||!rect)return;
    const crop=pixelRect(rect,entry.init.bounds,entry.image.getSize());
    main.webContents.send('fixed-rect-updated',{x:entry.origin.x+crop.x,y:entry.origin.y+crop.y,width:crop.width,height:crop.height});
  }
  ipcMain.on('overlay-state',(event,rect)=>{const entry=active?.windows.find(entry=>entry.window.webContents===event.sender);if(entry)try{remember(entry,rect);}catch{}});
  ipcMain.on('overlay-cancel',(event,rect)=>{const entry=active?.windows.find(entry=>entry.window.webContents===event.sender);if(entry){try{remember(entry,rect);}catch{}active.finish(null);}});
  ipcMain.on('overlay-select',(event,rect)=>{
    const entry=active?.windows.find(entry=>entry.window.webContents===event.sender);
    if(!entry)return;
    try{
      if(entry.init?.mode==='window'){
        if(!entry.init.targets.some(target=>target.id===rect?.windowId))throw new Error('선택할 수 없는 창입니다.');
        const source=active.windowSources.find(source=>source.id===rect.windowId);
        if(!source||source.thumbnail.isEmpty())throw new Error('이 창을 캡처하지 못했습니다.');
        active.finish(source.thumbnail.toDataURL());return;
      }
      const crop=pixelRect(rect,entry.init.bounds,entry.image.getSize());
      remember(entry,rect);active.finish(entry.image.crop(crop).toDataURL());
    }catch(error){entry.window.webContents.send('overlay-error',error.message);}
  });
  main.on('closed',()=>active?.finish(null));
  screen.on('display-removed',()=>active?.finish(null));
  screen.on('display-metrics-changed',()=>active?.finish(null));
  return async function capture(mode,preset,options={}){
    if(active) return null;
    if(!['region','fixed','window'].includes(mode))throw new Error('잘못된 캡처 방식입니다.');
    if(mode==='fixed'&&!presetSize(preset?.width,preset?.height))throw new Error('잘못된 캡처 크기입니다.');
    let resolveResult;
    const result=new Promise(resolve=>{resolveResult=resolve;});
    const session={presets:(options.presets||[preset]).filter(p=>presetSize(p?.width,p?.height)).map(p=>({width:p.width,height:p.height})),windows:[],finish(data){
      if(active!==session)return;
      active=null;
      if(session.escape)globalShortcut.unregister('Escape');
      for(const entry of session.windows)entry.resolve?.(null);
      for(const entry of session.windows){if(!entry.window.isDestroyed())entry.window.destroy();}
      if(!main.isDestroyed()){if(main.isMinimized())main.restore();main.show();main.focus();}
      resolveResult(data);
      if(mode==='region'&&main.webContents.once)setTimeout(prewarm,250);
    }};
    active=session;
    try{
      const wasVisible=main.isVisible();
      try{session.escape=globalShortcut.register('Escape',()=>session.finish(null));}
      catch{session.escape=false;} // Local Escape still works when Windows denies registration.
      if(wasVisible)main.hide();
      // Wait for the editor hide animation to finish before taking the desktop snapshot.
      const delay=[0,30,50,100].includes(options.captureDelay)?options.captureDelay:30;
      if(wasVisible&&delay>0)await new Promise(resolve=>setTimeout(resolve,delay));
      if(active!==session)return result;
      const displays=screen.getAllDisplays();
      const thumbnailSize={width:Math.max(...displays.map(d=>Math.ceil(d.bounds.width*d.scaleFactor))),height:Math.max(...displays.map(d=>Math.ceil(d.bounds.height*d.scaleFactor)))};
      const snapshot=Promise.all([
        desktopCapturer.getSources({types:['screen'],thumbnailSize}),
        mode==='window'?desktopCapturer.getSources({types:['window'],thumbnailSize:{width:7680,height:4320}}):[],
        mode==='window'?listWindows():[]
      ]);
      const loads=[];
      function prepare(display){
        const window=mode==='region'&&warm.get(display.id)||makeWindow(display);
        if(mode==='region')warm.delete(display.id);
        const slot={window};
        slot.pending=new Promise(resolve=>{slot.resolve=resolve;});
        session.windows.push(slot);
        window.webContents.on('before-input-event',(event,input)=>{
          if(input.type==='keyDown'&&input.key==='Escape'){event.preventDefault();session.finish(null);}
        });
        window.setAlwaysOnTop(true,'screen-saver');
        window.setMenu(null);window.setMenuBarVisibility(false);
        window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        window.webContents.on('will-navigate',event=>event.preventDefault());
        window.on('closed',()=>session.finish(null));
        const load=window.loadFile(path.join(__dirname,'overlay.html'));
        load.catch(()=>session.finish(null));
        loads.push(load);
        return slot;
      }
      // Keep these windows hidden until the snapshot has been taken.
      if(mode==='region')for(const display of displays)prepare(display);
      const captured=await Promise.race([snapshot,result.then(()=>null)]);
      if(!captured||active!==session)return result;
      const [sources,windowSources,nativeWindows]=captured;
      session.windowSources=windowSources;
      if(mode==='window'&&!nativeWindows.some(w=>windowSources.some(s=>s.id.split(':')[1]===w.handle&&!s.thumbnail.isEmpty())))throw new Error('선택할 수 있는 창이 없습니다.');
      if(active!==session)return result;
      const cursorPoint=screen.getCursorScreenPoint(),cursorDisplay=screen.getDisplayNearestPoint(cursorPoint);
      const virtual=mode==='fixed'?stitchDesktop(displays,sources,screen,nativeImage):null;
      const captureDisplays=virtual?[{id:'virtual',bounds:virtual.windowBounds}]:displays;
      let sessionIndex=0;
      for(const display of captureDisplays){
        const source=virtual?{thumbnail:virtual.image}:sources.find(s=>s.display_id===String(display.id));
        if(!source||source.thumbnail.isEmpty())throw new Error('화면을 가져오지 못했습니다. 모니터 연결과 화면 캡처 권한을 확인하세요.');
        const slot=mode==='region'?session.windows[sessionIndex++]:prepare(display);
        const window=slot.window;
        if(virtual)window.setBounds(screen.screenToDipRect(window,virtual.physical));
        const nativeBounds=mode==='window'?screen.dipToScreenRect(null,display.bounds):null;
        const targets=mode==='window'?localWindows(nativeWindows,windowSources,display,nativeBounds):[];
        const physicalCursor=virtual?screen.dipToScreenPoint(cursorPoint):null;
        const entry={window,image:source.thumbnail,origin:virtual?virtual.physical:null,init:{mode,preset,initialRect:virtual?restoreFixedRect(options.lastFixedRect,virtual.physical):null,desktopOrigin:virtual?{x:virtual.physical.x,y:virtual.physical.y}:null,presets:session.presets,visibleAreas:virtual?virtual.monitors.map(m=>({x:m.physical.x-virtual.physical.x,y:m.physical.y-virtual.physical.y,width:m.physical.width,height:m.physical.height})):null,startPoint:virtual?{x:physicalCursor.x-virtual.physical.x,y:physicalCursor.y-virtual.physical.y}:null,magnifier:options?.magnifier!==false,shade:options?.shade===true,targets,bounds:virtual?{width:virtual.physical.width,height:virtual.physical.height}:{width:display.bounds.width,height:display.bounds.height},...(mode==='region'?{pixels:source.thumbnail.toBitmap()}:{image:source.thumbnail.toDataURL()}),imageSize:source.thumbnail.getSize()}};

        slot.init=entry.init;slot.image=entry.image;slot.origin=entry.origin;
        slot.resolve(slot.init);
      }
      await Promise.race([Promise.all(loads),result]);
      if(active!==session)return result;
      for(const [index,{window}] of session.windows.entries()){
        if(mode==='region'){
          window.setBounds(displays[index].bounds);
          window.setFullScreen(true);
        }
        window.showInactive();
        if(mode==='region')window.setAlwaysOnTop(true,'screen-saver');
      }
      session.windows[virtual?0:displays.findIndex(d=>d.id===cursorDisplay.id)]?.window.focus();
      return await result;
    }catch(error){if(active!==session)return result;session.finish(null);throw error;}
  };
}
module.exports={installOverlayCapture,isOverlayActive:()=>active!==null};
