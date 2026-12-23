const { _electron } = require('playwright-core');
const fs = require('node:fs'), path=require('node:path'), {spawn,execFileSync}=require('node:child_process');
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const model='qwen3.5:9b';
async function tags() {
  try { const r=await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(2500)}); return (await r.json()).models; }
  catch {return null}
}
async function until(fn,seconds){
  const t=Date.now()+seconds*1000;
  do {const v=await fn();if(v)return v;await sleep(1100)}while(Date.now()<t);
  return null;
}
async function launch() {
  const app=await _electron.launch({executablePath:process.env.GHOST_EXE, args:[],timeout:45000,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GHOST_')&&!k.startsWith("GITHUB_")&&!k.includes('TOKEN')))});
  return app;
}
async function check() {
 let app, page, downloaded=false, enabled=false;
 try {
  if(await tags()) throw Error('Not a clean host');
  try{
    app=await launch();
    page=await app.firstWindow({timeout:24000});
    await page.locator('#primary').waitFor({state:'visible',timeout:12000});
    const detected=await until(async()=>await page.locator('#primary').innerText({timeout:2000})==='Ollama 설치하기',15);
    console.log('CHECK initial_install_prompt',Boolean(detected));
    if(!detected)page=null;
  } catch(e){console.log('CHECK setup_automation_unavailable',e.name);page=null;}
  const t0=Date.now();
  const setup=process.env.OLLAMA_SETUP_FILE;
  if (setup) {
    const installer=spawn(setup,['/VERYSILENT','/NORESTART','/SUPPRESSMSGBOXES','/SP-'],{stdio:'ignore'});
    const code=await new Promise((res,rej)=>{installer.once('exit',res);installer.once('error',rej)});
    console.log('CHECK official_ollama_setup_exit',code,'seconds',(Date.now()-t0)/1000);
    fs.unlinkSync(setup);
  }
  const cli=process.env.OLLAMA_CLI_FILE||path.join(process.env.LOCALAPPDATA,'Programs','Ollama','ollama.exe');
  if(!fs.existsSync(cli))throw Error('Ollama executable missing');
  if(!await until(tags,7)){
    const daemon=spawn(cli,['serve'],{stdio:['ignore',fs.openSync('serve.log','a'),fs.openSync('serve.err','a')],detached:true});
    daemon.unref();
  }
  const installed=await until(tags,35);
  if(!installed||installed.length) throw Error('Expected healthy fresh Ollama');
  console.log('CHECK pre_pull_empty',installed.length,'FreeGB',Math.round(fs.statfsSync(process.env.USERPROFILE).bavail*fs.statfsSync(process.env.USERPROFILE).bsize/1e8)/10);
  const start=Date.now();
  if(page)try {
    await page.locator('#extra').click({timeout:6000});
    await page.getByRole('button',{name:'모델 다운로드',exact:true}).click({timeout:18000});
    console.log('CHECK clicked_app_download');
    let last=-1;
    const state=await until(async()=>{
      const button=await page.locator('#primary').innerText({timeout:5000});
      const minute=Math.floor((Date.now()-start)/30000);
      if(minute!==last){last=minute;console.log('CHECK download_elapsed_s',Math.round((Date.now()-start)/1000),button)}
      if(button==='다시 확인하기')return 'failed';
      if(button==='로컬 AI 사용하기')return 'ready';
    },720);
    downloaded=state==='ready';
  } catch(e){console.log('CHECK app_download_error',e.name)}
  if(page&&!downloaded){
    const summary=(await page.locator('body').innerText({timeout:2500})).split('\n').filter(l=>/실패|못했|디스크|부족|다시|연결|완료|받지|멈췄|중단/.test(l));
    console.log('CHECK setup_first_try',JSON.stringify(summary.slice(0,5)));
    const file=path.join(process.env.LOCALAPPDATA,'Ollama','server.log');
    const tail=fs.existsSync(file)?fs.readFileSync(file,'utf8').slice(-12000):'';
    console.log('CHECK server_diagnostics',JSON.stringify([...new Set(tail.match(/connection reset|time[d ]?out|unexpected EOF|digest mismatch|out of space|file is being used|in use by another|access is denied|invalid character|not enough|context canceled|checksum|error=[a-z_]+|maximum retries|not found|no space|broken pipe|too many requests|The process cannot|deadline exceeded/ig)||[])]));
    for(let attempt=1;attempt<=2&&!downloaded;attempt++){
      await page.getByRole('button',{name:'다시 확인하기',exact:true}).click({timeout:12000});
      let next=await until(async()=>{const t=await page.locator('#primary').innerText();return ['모델 다운로드','로컬 AI 사용하기'].includes(t)?t:null},18);
      if(next==='모델 다운로드'){
        await page.locator('#primary').click({timeout:8000});
        console.log('CHECK retry_app_pull',attempt);
        await sleep(2500);
        next=await until(async()=>{const t=await page.locator('#primary').innerText();return ['다시 확인하기','로컬 AI 사용하기'].includes(t)?t:null},320);
      }
      downloaded=next==='로컬 AI 사용하기';
      console.log('CHECK retry_result',attempt,downloaded)
    }
  }
  if(!downloaded)throw Error('Cannot finish setup in GHOST');
  const record=(await tags())?.find(m=>m.name===model);
  if(!record?.size)throw Error('model not installed');
  console.log('CHECK model_download',JSON.stringify({in_app:downloaded,digest:record.digest,name:record.name,bytes:record.size,seconds:(Date.now()-start)/1000}));
  if(page)try{
    if(!downloaded)await page.getByRole('button',{name:/다시 확인하기|이미 설치했어요|설치 상태 다시 확인/}).click({timeout:4000});
    await page.getByRole('button',{name:'로컬 AI 사용하기',exact:true}).click({timeout:10000});
    await until(()=>page.isClosed(),10);
    const file=fs.readdirSync(process.env.APPDATA).filter(n=>/ghost/i.test(n)).map(n=>path.join(process.env.APPDATA,n,'local-model.json')).find(p=>fs.existsSync(p));
    enabled=!!file&&JSON.parse(fs.readFileSync(file,'utf8')).choice===model;
    const pet=await until(()=>app.windows().find(w=>w.url().includes('pet.html')),25);
    console.log('CHECK persisted_qwen',enabled,'pet_visible',!!pet);
  }catch(e){console.log('CHECK enable_error',e.name)}
  fs.writeFileSync('setup-result.json',JSON.stringify({downloaded,enabled,model:record.name,digest:record.digest}));
 } finally {
  if(app)try{await app.close({timeout:10000})}catch{}
 }
}
check().then(()=>process.exit(0)).catch(e=>{console.error('CHECK setup_failed',e.message.slice(0,140));process.exit(1)});
