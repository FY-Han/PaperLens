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
 const copyLogin=button('复制授权链接',()=>{show('正在生成授权链接…');update('copyLogin',false)},true)
 const manage=button('管理用量',()=>Zotero.launchURL(usage))
 const confirm=button('确认积分设置',()=>{
 if(Zotero.getMainWindow().confirm('请先在 ChatGPT 设置 → 用量中关闭允许应用使用积分，并关闭自动充值。插件无法核验这两个设置。\n确认已关闭或账户没有这些功能？确认后仅将所选文字发送到 OpenAI 云端。'))update('confirm',false)
 })
 const resume=button('恢复',()=>{if(Zotero.getMainWindow().confirm('已核实套餐额度恢复且应用仍禁止使用积分？'))update('resume',false)})
 const settings=button('设置',()=>preferences())
 const controls=[translate,stop,copy,again,copyLogin,manage,confirm,resume,settings]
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
 for(const b of [manage,settings,...(ready?[translate,stop,copy,again]:[]),...(!r.ok?[copyLogin]:[]),...(r.ok&&!r.confirmed?[confirm]:[]),...(r.blocked?[resume]:[])])b.style.display='inline-block'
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
 const action=[...waiting.values()].some(h=>h.op==='copyLogin')?'取消登录':s.ok?'退出登录':'复制授权链接'
 const options=[auto?'关闭自动翻译':'开启自动翻译（未缓存的选区将发送至云端）','刷新并选择模型','管理 ChatGPT 用量','清空本地译文缓存',action]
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
async function pdfAction(win,ids){
 if(!ids.length||pdfBusy)return
 pdfBusy=true
 try{
 const selected=ids.filter(eligiblePaper)
 if(!selected.length)return win.alert('所选文献已有 PDF 或不允许添加附件。')
 const mode={}
 if(!Services.prompt.select(win,'PaperLens · 添加 PDF','可添加 '+selected.length+' 篇，跳过 '+(ids.length-selected.length)+' 篇。在线查找会向检索服务发送文献标识或题名。',['自动查找并附加 PDF','打开 NYU 馆藏并选择下载的 PDF','从本机选择 PDF'],mode))return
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
 if(mode.value===0&&remaining.length&&!win.confirm('已添加 '+added+' 篇。另有 '+remaining.length+' 篇未能自动获取。要逐篇通过 NYU 馆藏查找吗？'))failed=remaining.length
 else for(const id of remaining){
  if(stopped||win.closed)return
  const item=eligiblePaper(id)
  if(!item){skipped++;continue}
  try{
   if(mode.value!==2){
    const link=nyuURL(item)
    if(link)Zotero.launchURL(link)
    const next={}
    if(!Services.prompt.select(win,'PaperLens · NYU',item.getField('title')+'\n\n'+(link?'在浏览器中登录 NYU，下载 PDF 后再选择文件。':'缺少检索信息，可选择本地文件。'),['选择 PDF','跳过此篇','结束'],next)||next.value===2){skipped=ids.length-added-failed;break}
    if(next.value===1){skipped++;continue}
   }
   if(await choosePDF(win,item))added++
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



