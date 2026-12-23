var root, child, starting, serial=0, waiting=new Map(), current, menus=new Set(), stopped=false
const type='renderTextSelectionPopup'
const prefix='extensions.paperlens.'
const usage='https://chatgpt.com/settings/usage'
function install(){}
function uninstall(){}
function finishAll(){
 for(const {resolve} of waiting.values())resolve({error:'本地服务已退出，请重试'})
 waiting.clear()
}
async function launch(){
 const {Subprocess}=ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs')
 const dir=PathUtils.join(PathUtils.profileDir,'paperlens')
 await IOUtils.makeDirectory(dir,{ignoreExisting:true})
 const zip=Components.classes['@mozilla.org/libjar/zip-reader;1'].createInstance(Components.interfaces.nsIZipReader)
 const jar=Services.io.newURI(root).QueryInterface(Components.interfaces.nsIJARURI)
 zip.open(jar.JARFile.QueryInterface(Components.interfaces.nsIFileURL).file)
 const paths=[]
 try{
 for(const [name,hash] of Object.entries({'node.exe':'@node.exe@','runtime.mjs':'@runtime.mjs@'})){
 const file=Zotero.File.pathToFile(PathUtils.join(dir,hash.slice(0,12)+'-'+name))
 if(!file.exists())zip.extract(name,file)
 const bytes=await IOUtils.read(file.path)
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
 if(Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')!==hash)throw Error('Integrity')
 paths.push(file.path)
 }
 }finally{zip.close()}
 const env=Services.env,environment={}
 for(const key of ['SystemRoot','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP','SystemDrive','WINDIR','ProgramFiles','ComSpec','USERNAME','USERDOMAIN'])if(env.exists(key))environment[key]=env.get(key)
 const p=await Subprocess.call({command:paths[0],arguments:['--no-warnings',paths[1],dir],stderr:'pipe',environment,workdir:dir})
 if(stopped){p.kill();throw Error()}
 child=p
 void (async()=>{try{while(await p.stderr.readString()){} }catch{}})()
 pump(p)
 return p
}
function routeLogin(msg,p){
 const h=waiting.get(msg.id)
 if(!h||!['login','copyLogin'].includes(h.op))return
 try{
  const url=new URL(msg.browser)
  if(url.origin!=='https://auth.openai.com'||url.username||url.password||!url.searchParams.has('code_challenge'))throw Error()
  if(h.op==='login')Zotero.launchURL(url.href)
  else{
   Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(url.href)
   const tip='授权链接已复制。请保持 Zotero 运行，在本机目标浏览器地址栏粘贴并登录。请勿分享此链接。'
   if(h.delta)h.delta(tip)
   else Zotero.getMainWindow().alert(tip)
  }
 }catch{
  waiting.delete(msg.id)
  h.resolve({error:'无法打开或复制授权链接，请重试。'})
  p.stdin.write('{"op":"cancelLogin"}\n').catch(()=>{})
 }
}
async function pump(p){
 let buffer=''
 try{
 while(!stopped){
 const chunk=await p.stdout.readString()
 if(!chunk)break
 buffer+=chunk
 const parts=buffer.split('\n');buffer=parts.pop()
 for(const line of parts){
 const msg=JSON.parse(line)
 if(msg.browser){
 routeLogin(msg,p)
 continue
 }
 const handler=waiting.get(msg.id)
 if(!handler)continue
 if('delta' in msg){handler.delta?.(msg.delta);continue}
 waiting.delete(msg.id);handler.resolve(msg)
 }
 }
 }catch{}finally{if(child===p){child=null;finishAll()}p.kill().catch(()=>{})}
}
async function rpc(op,params={},delta,id=++serial){
 try{
 const p=child||await(starting??=launch().finally(()=>starting=null))
 const result=new Promise(resolve=>waiting.set(id,{resolve,delta,op}))
 await p.stdin.write(JSON.stringify(op==='copyLogin'?{op:'login',copy:true,id}:{op,id,...params})+'\n')
 return await result
 }catch{waiting.delete(id);return {error:'无法启动本地服务，请检查安装及 Windows 安全设置'}}
}
function cancel(){
 if(!current)return
 const c=current;current=null;clearTimeout(c.timer)
 if(c.sent&&child)child.stdin.write(JSON.stringify({op:'cancel',target:c.id})+'\n').catch(()=>{})
 c.show('已取消')
}
function popup({doc,params,append,reader}){
 const text=params?.annotation?.text
 if(!text?.trim()||reader.type&&reader.type!=='pdf')return
 cancel()
 const box=doc.createElement('div')
 box.className='paperlens-panel'
 box.style.cssText='display:block;box-sizing:border-box;width:286px;max-width:85vw;padding:8px 10px;border-top:1px solid #8884;font:13px/1.55 system-ui;text-align:left;color:inherit;white-space:normal;'
 function el(tag,value,style=''){
 const a=doc.createElement(tag);a.textContent=value;a.style.cssText=style;box.appendChild(a);return a
 }
 const label=el('div','研读 · 正在连接本地服务','font-size:11px;opacity:.8;margin-bottom:5px')
 const result=el('div','','white-space:pre-wrap;overflow:auto;overflow-wrap:anywhere;max-height:175px;user-select:text;cursor:text')
 const show=s=>{result.textContent=s}
 function button(title,fn,primary=false){
 const b=el('button',title,'display:inline-block;width:auto;height:auto;padding:4px 7px;margin:3px 3px 0 0;border:0;border-radius:5px;cursor:pointer;font:12px system-ui;'+(primary?'background:#18665c;color:white':'background:#8882;color:inherit'))
 b.addEventListener('click',e=>{if(e.isTrusted){e.stopPropagation();fn()}})
 return b
 }
 let output='',session
 function run(force=false,delay=0){
 if(!session?.confirmed||!session.model)return
 if(current?.show===show&&!force)return
 cancel();output='';show('翻译中…')
 const job=current={id:++serial,show}
 job.timer=setTimeout(async()=>{
 if(current!==job||!box.isConnected){if(current===job)cancel();return}
 job.sent=true
 const r=await rpc('translate',{text,force},d=>{if(current===job){output+=d;show(output)}},job.id)
 if(current!==job)return
 current=null
 output=r.text||''
 show(r.error||output)
 if(r.cached)label.textContent='本地缓存 · '+session.model
 if(r.blocked||r.error)await update('status',false)
 },delay)
 }
 const translate=button('翻译',()=>run(),true)
 const stop=button('取消',cancel)
 const copy=button('复制',()=>{if(output)Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(output)})
 const again=button('重译',()=>run(true))
 const login=button('Continue with ChatGPT',async()=>{
 show('请在系统浏览器中登录并允许使用 ChatGPT 套餐。完成后可重新划词。')
 await update('login',false)
 },true)
 const copyLogin=button('复制授权链接',()=>{show('正在生成授权链接…');update('copyLogin',false)})
 const manage=button('管理用量',()=>Zotero.launchURL(usage))
 const confirm=button('确认积分设置',()=>{
 if(Zotero.getMainWindow().confirm('请先在 ChatGPT 设置 → 用量中关闭允许应用使用积分，并关闭自动充值。插件无法核验这两个设置。\n确认已关闭或账户没有这些功能？确认后仅将所选文字发送到 OpenAI 云端。'))update('confirm',false)
 })
 const resume=button('恢复',()=>{if(Zotero.getMainWindow().confirm('已核实套餐额度恢复且应用仍禁止使用积分？'))update('resume',false)})
 const settings=button('设置',()=>preferences())
 const controls=[translate,stop,copy,again,login,copyLogin,manage,confirm,resume,settings]
 for(const b of controls)b.style.display='none'
 async function update(op,auto){
 let r=await rpc(op,{},op==='copyLogin'?show:undefined)
 if(r.error){show(r.error);r=await rpc('status')}
 else if(op!=='status')show('')
 if(!box.isConnected)return
 session=r
 const ready=r.ok&&r.confirmed&&r.model
 label.textContent=r.error|| (r.blocked?'用量受限 · 已暂停':r.ok?'Using ChatGPT plan · '+(r.model||'请在设置中刷新模型'):'研读 · 云端翻译需授权使用 ChatGPT 套餐')
 for(const b of controls)b.style.display='none'
 for(const b of [manage,settings,...(ready?[translate,stop,copy,again]:[]),...(!r.ok?[login,copyLogin]:[]),...(r.ok&&!r.confirmed?[confirm]:[]),...(r.blocked?[resume]:[])])b.style.display='inline-block'
 if(auto&&ready&&!r.blocked&&Services.prefs.getBoolPref(prefix+'auto',false)&&/[a-z]/i.test(text))run(false,320)
 }
 append(box)
 const watch=setInterval(()=>{
  if(stopped||!box.isConnected){clearInterval(watch);if(current?.show===show)cancel()}
 },250)
 update('status',true).then(()=>{if(session?.ok&&!session.model&&!session.blocked)return update('refresh',true)}).catch(()=>show('读取账户失败，请重新划词'))
}
async function preferences(){
 const win=Zotero.getMainWindow()
 const s=await rpc('status')
 const auto=Services.prefs.getBoolPref(prefix+'auto',false)
 const options=[auto?'关闭自动翻译':'开启自动翻译（每次划词发送至云端）','刷新并选择模型','管理 ChatGPT 用量','清空本地译文缓存','Continue with ChatGPT','退出登录','取消登录','复制授权链接']
 const choice={}
 if(!Services.prompt.select(win,'研读 · PaperLens',s.error||(s.ok?'套餐已授权 · '+(s.model||'待刷新'):'尚未授权套餐')+(s.blocked?' · 已暂停':''),options,choice))return
 let r
 switch(choice.value){
 case 0:Services.prefs.setBoolPref(prefix+'auto',!auto);break
 case 1:{
 r=await rpc('refresh')
 if(!r.models?.length){win.alert(r.error||'暂无可用模型，请检查授权及用量');return}
 const n={}
 if(Services.prompt.select(win,'选择模型','Using ChatGPT plan',r.models,n))r=await rpc('model',{model:r.models[n.value]})
 break}
 case 2:Zotero.launchURL(usage);break
 case 3:if(win.confirm('清空所有本地译文？')){cancel();r=await rpc('clear')}break
 case 4:r=await rpc('login');break
 case 5:cancel();Services.prefs.setBoolPref(prefix+'auto',false);r=await rpc('logout');break
 case 7:r=await rpc('copyLogin');break
 case 6:if(child)await child.stdin.write('{"op":"cancelLogin"}\n');break
 }
 if(r?.error)win.alert(r.error)
}
function onMainWindowLoad({window}){
 const doc=window.document,menu=doc.getElementById('menu_ToolsPopup')
 if(!menu||doc.getElementById('paperlens-settings'))return
 const item=doc.createXULElement('menuitem')
 item.id='paperlens-settings';item.setAttribute('label','研读 · PaperLens…')
 item.addEventListener('command',preferences);menu.appendChild(item);menus.add(item)
}
function onMainWindowUnload({window}){for(const m of menus)if(m.ownerDocument===window.document)menus.delete(m)}
async function startup({id,rootURI}){
 root=rootURI
 await Zotero.initializationPromise
 Zotero.Reader.registerEventListener(type,popup,id)
 for(const window of Zotero.getMainWindows())onMainWindowLoad({window})
}
async function shutdown(){
 stopped=true;cancel();Zotero.Reader.unregisterEventListener(type,popup)
 for(const m of menus)m.remove()
 for(const r of Zotero.Reader._readers||[])r._iframeWindow?.document.querySelectorAll('.paperlens-panel').forEach(b=>b.remove())
 if(child)await child.stdin.close()
 finishAll()
}



