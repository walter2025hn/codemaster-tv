const {app,BrowserWindow,ipcMain}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const crypto=require('node:crypto');
const si=require('systeminformation');
const identityPath=()=>path.join(app.getPath('userData'),'device-identity.json');
function getDeviceId(){const file=identityPath();try{const saved=JSON.parse(fs.readFileSync(file,'utf8'));if(saved.deviceId)return saved.deviceId;}catch{}const value={deviceId:crypto.randomUUID(),createdAt:new Date().toISOString()};fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2),{mode:0o600});return value.deviceId;}
ipcMain.handle('device:info',async()=>{let system={manufacturer:'Desconocido',model:'Desconocido'};try{system=await si.system();}catch{}return{deviceId:getDeviceId(),deviceName:os.hostname(),manufacturer:system.manufacturer||'Desconocido',model:system.model||'Desconocido',osName:os.type(),osVersion:os.release(),architecture:os.arch(),appVersion:app.getVersion()};});
function createWindow(){const win=new BrowserWindow({width:1440,height:900,minWidth:1050,minHeight:680,backgroundColor:'#080d18',title:'CodeMaster TV',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});win.loadFile(path.join(__dirname,'index.html'));}
app.whenReady().then(()=>{createWindow();app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createWindow();});});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});