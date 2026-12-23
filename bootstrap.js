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
 if(!h||h.op!=='copyLogin')return
 try{
  const url=new URL(msg.browser)
  if(url.origin!=='https://auth.openai.com'||url.username||url.password||!url.searchParams.has('code_challenge'))throw Error()
  {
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
 box.style.cssText='display:block;box-sizing:border-box;width:100%;min-width:0;max-width:100%;overflow-wrap:anywhere;padding:6px 2px;font:13px/1.55 system-ui;text-align:left;color:inherit;white-space:normal;'
 function el(tag,value,style=''){
 const a=doc.createElement(tag);a.textContent=value;a.style.cssText=style;box.appendChild(a);return a
 }
 const label=el('div','正在连接…','font-size:11px;opacity:.75;white-space:normal;overflow-wrap:anywhere')
 const result=el('div','','white-space:pre-wrap;overflow:auto;overflow-wrap:anywhere;max-height:min(175px,30vh);word-break:break-word;user-select:text;cursor:text')
 const show=s=>{result.textContent=s;paint()}
 const bar=el('div','','display:flex;flex-wrap:wrap;align-items:center;gap:4px;width:100%;margin-top:4px')
 function button(title,fn,primary=false){
 const b=el('button',title,'display:inline-block;width:auto;height:auto;box-sizing:border-box;max-width:100%;min-width:0;white-space:normal;padding:4px 6px;margin:0;border:0;border-radius:5px;cursor:pointer;font:12px system-ui;'+(primary?'background:#18665c;color:white':'background:#8882;color:inherit'))
 bar.appendChild(b)
 b.addEventListener('click',e=>{if(e.isTrusted){e.stopPropagation();fn()}})
 return b
 }
 let output='',session
 function run(force=false,delay=0){
 if(!session?.confirmed||!session.model)return
 if(current?.show===show&&!force)return
 cancel();output='';show('翻译中…')
 const job=current={id:++serial,show};paint()
 job.timer=setTimeout(async()=>{
 if(current!==job||!box.isConnected){if(current===job)cancel();return}
 job.sent=true
 const r=await rpc('translate',{text,force},d=>{if(current===job){output+=d;show(output)}},job.id)
 if(current!==job)return
 current=null
 output=r.text||''
 show(r.error||output)
 if(r.cached)label.textContent='本地缓存'
 if(r.blocked||r.error)await update('status',false)
 },delay)
 }
 const translate=button('翻译',async()=>{
 if(!session?.ok){await preferences();return update('status',false)}
 if(!session.confirmed){if(!approveUsage())return;await update('confirm',false)}
 if(!session?.model)await update('refresh',false)
 if(session?.confirmed&&session.model)run()
 },true)
 const stop=button('取消',cancel)
 const copy=button('复制',()=>{if(output)Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(output)})
 const again=button('重译',()=>run(true))
 const settings=button('设置',async()=>{await preferences();await update('status',false)})
 const manage=button('管理用量',()=>Zotero.launchURL(usage))
 function paint(){
  const busy=current?.show===show
  const s=session||{}
  label.textContent=s.blocked?'用量受限 · 已暂停':s.ok?'':s.error||'请在设置中复制授权链接登录'
  label.title=s.model||''
  const visible=busy?[stop]:s.blocked?[manage,settings]:!s.ok?[translate,settings]:output?[copy,again]:[translate,...(!s.model?[settings]:[])]
  for(const b of [translate,stop,copy,again,manage,settings])b.style.display=visible.includes(b)?'inline-block':'none'
 }
 paint()

 async function update(op,auto){
 let r=await rpc(op,{},op==='copyLogin'?show:undefined)
 if(r.error){show(r.error);r=await rpc('status')}
 else if(op!=='status')show('')
 if(!box.isConnected)return
 session=r
 const ready=r.ok&&r.confirmed&&r.model
 paint()
 if(auto&&ready&&!r.blocked&&Services.prefs.getBoolPref(prefix+'auto',false)&&/[a-z]/i.test(text))run(false,320)
 }
 append(box)
 const parent=box.closest('.selection-popup')
 if(parent){parent.style.maxWidth='min(360px,85vw)';parent.style.width='min(320px,80vw)';parent.style.boxSizing='border-box'}
 for(let a=box.parentElement;a&&parent&&a!==parent;a=a.parentElement){a.style.minWidth='0';a.style.maxWidth='100%';a.style.boxSizing='border-box'}
 const watch=setInterval(()=>{
  if(stopped||!box.isConnected){clearInterval(watch);if(current?.show===show)cancel()}
 },250)
 update('status',true).then(()=>{if(session?.ok&&!session.model&&!session.blocked)return update('refresh',true)}).catch(()=>show('读取账户失败，请重新划词'))
}
function approveUsage(){return Zotero.getMainWindow().confirm('首次翻译将把选区发送至 OpenAI。请在 ChatGPT 用量设置中禁止应用使用积分并关闭自动充值。插件无法代查。确认已关闭或账户无此功能？')}
async function preferences(){
 const win=Zotero.getMainWindow()
 const s=await rpc('status')
 const auto=Services.prefs.getBoolPref(prefix+'auto',false)
 const action=[...waiting.values()].some(h=>h.op==='copyLogin')?'取消登录':s.ok?'退出登录':'复制授权链接'
 const options=[auto?'关闭自动翻译':'开启自动翻译（未缓存的选区将发送至云端）','刷新并选择模型','管理 ChatGPT 用量','清空本地译文缓存',action]
 if(s.ok&&!s.confirmed)options.push('确认积分设置')
 if(s.blocked)options.push('额度恢复后解除暂停')
 const choice={}
 if(!Services.prompt.select(win,'研读 · PaperLens',s.error||(s.ok?'Using ChatGPT plan · '+(s.model||'待刷新'):'尚未授权套餐')+(s.blocked?' · 已暂停':''),options,choice))return
 let r
 if(options[choice.value]==='确认积分设置'){if(approveUsage())r=await rpc('confirm')}
 else if(options[choice.value]==='额度恢复后解除暂停'){if(win.confirm('已核实套餐额度恢复且应用仍禁止使用积分？'))r=await rpc('resume')}
 else switch(choice.value){
 case 0:Services.prefs.setBoolPref(prefix+'auto',!auto);break
 case 1:{
 r=await rpc('refresh')
 if(!r.models?.length){win.alert(r.error||'暂无可用模型，请检查授权及用量');return}
 const n={}
 if(Services.prompt.select(win,'选择模型','Using ChatGPT plan',r.models,n))r=await rpc('model',{model:r.models[n.value]})
 break}
 case 2:Zotero.launchURL(usage);break
 case 3:if(win.confirm('清空所有本地译文？')){cancel();r=await rpc('clear')}break
 case 4:
 if(action==='复制授权链接')r=await rpc('copyLogin')
 else if(action==='退出登录'){cancel();Services.prefs.setBoolPref(prefix+'auto',false);r=await rpc('logout')}
 else if(child)await child.stdin.write('{"op":"cancelLogin"}\n');break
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
var pdfMenu, pdfBusy=false
function nyuURL(item){
 const doi=Zotero.Utilities.cleanDOI(item.getField('DOI')||item.getExtraField('DOI')||'')
 const pmid=String(item.getField('PMID')||item.getExtraField('PMID')||'').trim()
 const title=item.getField('title')
 const q=new URLSearchParams({url_ver:'Z39.88-2004',rfr_id:'info:sid/zotero.org:PaperLens'})
 if(doi)q.set('rft_id','info:doi/'+doi)
 else if(/^\d+$/.test(pmid))q.set('rft_id','info:pmid/'+pmid)
 else if(!title)return null
 if(!q.has('rft_id')){
  q.set('rft.title',title)
  const year=item.getField('date')?.match(/\b\d{4}\b/)
  if(year)q.set('rft.date',year[0])
 }
 return 'https://getit.library.nyu.edu/resolve?'+q.toString()
}
function selectedPapers(items){
 return [...new Set(items.filter(i=>i.isRegularItem()&&!i.deleted).map(i=>i.id))]
}
function eligiblePaper(id){
 const item=Zotero.Items.get(id)
 if(!item||item.deleted||!item.isRegularItem()||!item.isEditable()||!Zotero.Libraries.get(item.libraryID).filesEditable)return null
 return item.getAttachments().some(k=>Zotero.Items.get(k)?.isPDFAttachment())?null:item
}
async function attachPDF(id,path){
 const item=eligiblePaper(id)
 if(!item||stopped)return false
 const head=await IOUtils.read(path,{maxBytes:1024})
 if(!String.fromCharCode(...head).includes('%PDF-')||await Zotero.MIME.getMIMETypeFromFile(path)!=='application/pdf')throw Error('invalid PDF')
 if(!eligiblePaper(id)||stopped)return false
 return Zotero.Attachments.importFromFile({file:path,parentItemID:id,libraryID:item.libraryID,contentType:'application/pdf',fileBaseName:Zotero.Attachments.getFileBaseNameFromItem(item)||'Full Text'})
}
async function findPDF(item){
 const api=Zotero.Attachments
 const routes=api.getFileResolvers(item,['doi','url','oa'])
 const link=nyuURL(item)
 if(link)routes.push({pageURL:link,accessMethod:'NYU Libraries'})
 if(!routes.length)return false
 const f=Zotero.getTempDirectory().clone()
 f.append('paperlens.pdf')
 f.createUnique(Components.interfaces.nsIFile.NORMAL_FILE_TYPE,0o600)
 try{
  const found=await api.downloadFirstAvailableFile(routes,f.path,{enforceFileType:true,shouldDisplayCaptcha:false})
  return found?.url?await attachPDF(item.id,f.path):false
 }finally{await IOUtils.remove(f.path,{ignoreAbsent:true})}
}
async function choosePDF(win,item){
 const {FilePicker}=ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')
 const fp=new FilePicker()
 fp.init(win,'选择 PDF · '+item.getField('title').slice(0,90),fp.modeOpen)
 fp.appendFilter('PDF','*.pdf')
 if(await fp.show()!==fp.returnOK)return false
 if(!win.confirm('确认将下列文件附到这篇文献？\n\n'+PathUtils.filename(fp.file)+'\n\n'+item.getField('title')))return false
 return attachPDF(item.id,fp.file)
}
function athensTarget(value){
 try{
  const u=new URL(value)
  if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||/^(doi\.org|dx\.doi\.org|go\.openathens\.net|localhost|[\d.]+)$/.test(u.hostname))return null
  for(const key of [...u.searchParams.keys()])if(!/^(id|doi|articleid|arnumber|pii|sidarticle)$/i.test(key))u.searchParams.delete(key);u.hash=''
  return 'https://go.openathens.net/redirector/nyu.edu?url='+encodeURIComponent(u.href)
 }catch{return null}
}
async function publisherLink(item){
 const doi=Zotero.Utilities.cleanDOI(item.getField('DOI')||item.getExtraField('DOI')||'')
 if(doi)try{
  const r=await Zotero.HTTP.request('HEAD','https://doi.org/'+doi,{timeout:9000,errorDelayMax:0,successCodes:false})
  const link=athensTarget(r.responseURL)
  if(link)return link
 }catch{}
 return athensTarget(item.getField('url'))
}
async function downloadList(dir){
 return (await IOUtils.getChildren(dir)).filter(p=>/\.pdf$/i.test(p))
}
function newFiles(before,after){return after.filter(p=>!before.has(p))}
async function libraryPDF(win,item){
 const catalog=nyuURL(item)
 const link=await publisherLink(item)||catalog
 if(!link)return choosePDF(win,item)
 let dir,before
 try{
  const {Downloads}=ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs')
  dir=await Downloads.getSystemDownloadsDirectory()
  before=new Set(await downloadList(dir))
 }catch{}
 Zotero.launchURL(link)
 const title=item.getField('title')
 while(!stopped&&!win.closed){
  const opt={}
  if(!Services.prompt.select(win,'PaperLens · NYU',title+'\n\n请在浏览器中完成授权和下载，再识别本次新增的 PDF。',['识别新 PDF','手动选择文件','打开 NYU 馆藏','跳过此篇','结束'],opt)||opt.value===4)return 'end'
  if(opt.value===3)return false
  if(opt.value===2&&catalog){Zotero.launchURL(catalog);continue}
  if(opt.value!==0||!before)return choosePDF(win,item)
  let files=[]
  try{files=newFiles(before,await downloadList(dir))}catch{}
  if(!files.length){win.alert('尚未发现新增 PDF。请等待下载完成或手动选择文件。');continue}
  const pick={}
  if(!Services.prompt.select(win,'确认附件','请选择与这篇文献对应的 PDF，确认后将直接附加。\n\n'+title,files.map(p=>PathUtils.filename(p)),pick))continue
  return attachPDF(item.id,files[pick.value])
 }
 return 'end'
}

async function pdfAction(win,ids){
 if(!ids.length||pdfBusy)return
 pdfBusy=true
 try{
 const selected=ids.filter(eligiblePaper)
 if(!selected.length)return win.alert('所选文献已有 PDF 或不允许添加附件。')
 const mode={}
 if(!Services.prompt.select(win,'PaperLens · 添加 PDF','可添加 '+selected.length+' 篇，跳过 '+(ids.length-selected.length)+' 篇。在线查找会向检索服务发送文献标识或题名。',['自动查找并附加 PDF','NYU OpenAthens · 下载后识别新 PDF','从本机选择 PDF'],mode))return
 let added=0,failed=0,skipped=ids.length-selected.length
 const remaining=[]
 for(const id of selected){
  if(stopped||win.closed)return
  const item=eligiblePaper(id)
  if(!item){skipped++;continue}
  if(mode.value===0){
   try{if(await findPDF(item)){added++;continue}}catch{}
   remaining.push(id)
   if(selected.length>1)await Zotero.Promise.delay(1000)
  }else remaining.push(id)
 }
 if(mode.value===0&&remaining.length&&!win.confirm('已添加 '+added+' 篇。另有 '+remaining.length+' 篇未能自动获取。要逐篇通过 NYU OpenAthens 查找并识别下载目录中新增的 PDF 吗？'))failed=remaining.length
 else for(const id of remaining){
  if(stopped||win.closed)return
  const item=eligiblePaper(id)
  if(!item){skipped++;continue}
  try{
   const saved=mode.value===2?await choosePDF(win,item):await libraryPDF(win,item)
   if(saved==='end'){skipped=ids.length-added-failed;break}
   if(saved)added++
   else skipped++
  }catch{failed++;win.alert('未能附加文件，请确认文件是有效 PDF 且文库可写。\n'+item.getField('title'))}
 }
 win.alert('已添加 '+added+' 篇，跳过 '+skipped+' 篇，未成功 '+failed+' 篇。')
 }finally{pdfBusy=false}
}
function registerPDF(id){
 function show(e,c){
  c.menuElem.setAttribute('label','PaperLens · 为所选文献添加 PDF…')
  c.setVisible(selectedPapers(c.items).length>0)
  c.setEnabled(!pdfBusy)
 }
 pdfMenu=Zotero.MenuManager.registerMenu({menuID:'paperlens-add-pdf',pluginID:id,target:'main/library/item',menus:[{
  menuType:'menuitem',onShowing:show,onShown:show,onCommand:(e,c)=>{
   const win=c.menuElem.ownerGlobal||Zotero.getMainWindow()
   pdfAction(win,selectedPapers(c.items)).catch(()=>win.alert('无法完成 PDF 操作，请检查文库权限和网络。'))
  }
 }]})
}


async function startup({id,rootURI}){
 root=rootURI
 await Zotero.initializationPromise
 Zotero.Reader.registerEventListener(type,popup,id)
 registerPDF(id)
 for(const window of Zotero.getMainWindows())onMainWindowLoad({window})
}
async function shutdown(){
 if(pdfMenu)Zotero.MenuManager.unregisterMenu(pdfMenu)
 stopped=true;cancel();Zotero.Reader.unregisterEventListener(type,popup)
 for(const m of menus)m.remove()
 for(const r of Zotero.Reader._readers||[])r._iframeWindow?.document.querySelectorAll('.paperlens-panel').forEach(b=>b.remove())
 if(child)await child.stdin.close()
 finishAll()
}




