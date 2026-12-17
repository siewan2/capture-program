const printLayout=require('./print-layout');
function createPrinting({BrowserWindow,nativeImage,main}){
  let busy=false;
  return async function printImage(data,margins,direction='auto'){
    if(busy)throw new Error('이미 인쇄 창이 열려 있습니다.');
    if(typeof data!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data))throw new Error('인쇄할 이미지가 올바르지 않습니다.');
    const image=nativeImage.createFromDataURL(data);
    if(image.isEmpty())throw new Error('인쇄할 이미지를 읽지 못했습니다.');
    const {width,height}=image.getSize();
    const landscape=direction==='auto'?width>height:direction==='landscape';
    const layout=printLayout(landscape,margins);
    busy=true;let window;
    const close=()=>{if(window&&!window.isDestroyed())window.destroy();};
    try{
      window=new BrowserWindow({parent:main,show:false,width:800,height:600,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
      main.once('closed',close);
      window.setMenu(null);window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      const html=`<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>Capture Program</title><style>html,body{margin:0;width:100%;height:100%;background:white}body{position:relative}img{position:absolute;object-fit:contain;left:${layout.left};top:${layout.top};width:${layout.width};height:${layout.height}}</style></head><body><img alt="캡처 이미지"></body></html>`;
      await window.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
      await window.webContents.executeJavaScript(`document.images[0].src=${JSON.stringify(data)};document.images[0].decode().then(()=>true)`);
      if(window.isDestroyed())return{status:'cancelled'};
      return await new Promise((resolve,reject)=>{
        let settled=false;
        const finish=(error,result)=>{if(settled)return;settled=true;window.removeListener('closed',onClosed);if(error)reject(error);else resolve(result);};
        const onClosed=()=>finish(null,{status:'cancelled'});
        window.once('closed',onClosed);
        try{window.webContents.print({silent:false,printBackground:true,landscape,pageSize:'A4',margins:{marginType:'none'}},(success,reason)=>{
          if(success)finish(null,{status:'printed'});
          else if(/cancel/i.test(reason||''))finish(null,{status:'cancelled'});
          else finish(new Error(reason||'프린터로 인쇄 작업을 보내지 못했습니다.'));
        });}catch(error){finish(error);}
      });
    }finally{main.removeListener('closed',close);close();busy=false;}
  };
}
module.exports={createPrinting};
