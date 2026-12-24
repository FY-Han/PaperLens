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
var mergeWin, mergeChrome, mergeState, fragments=[]
function collecting(){return !!mergeWin&&!mergeWin.closed}
function continuesParagraph(previous,row){
 if(!previous)return false
 if(row.boundary==='paragraph')return false
 if(row.boundary==='continue')return true
 const adjacent=previous.documentID!=null&&previous.documentID===row.documentID
  &&Number.isInteger(previous.pageIndex)&&row.pageIndex===previous.pageIndex+1
 return adjacent&&/[a-z\d,;–-]$/i.test(previous.text.trim())&&/^[a-z]/.test(row.text.trim())
}
function combinedText(rows){
 let text='',previous
 for(const row of rows){
  const value=row.text.trim()
  if(!value)continue
  if(previous)text+=continuesParagraph(previous,row)?' ':'\n\n'
  text+=value
  previous=row
 }
 return text
}
function openMerge(part,owner=Zotero.getMainWindow()){
 if(part&&current?.merge){mergeWin?.focus();mergeWin?.alert('请先取消当前合并翻译，再添加片段。');return}
 if(current&&!current.merge)cancel()
 const last=fragments.at(-1)
 const repeated=part&&last&&last.text===part.text&&last.source===part.source
 if(part&&!repeated)fragments.push(part)
 if(collecting()){
  mergeWin.focus()
  if(part)mergeState?.refresh(repeated)
  return
 }
 const win=mergeWin=owner.openDialog('chrome://paperlens/content/merge.xhtml','_blank','chrome,dialog=no,resizable,centerscreen,width=540,height=680,minimizable')
 win.addEventListener('load',()=>{
  const doc=win.document,$=id=>doc.getElementById(id)
  const status=$('status'),answer=$('answer'),list=$('list')
  let running=false,valid=true
  const update=()=>{
   const value=combinedText(fragments)
   $('count').textContent=fragments.length+' 段 · '+value.length+' 字符'
   $('go').disabled=running||!value||value.length>48000
   $('stop').hidden=!running
   $('copy').disabled=!answer.textContent
   if(value.length>48000)status.textContent='超过 48,000 字符，请拆开翻译。'
  }
  function changed(){
   if(current?.merge)cancel()
   answer.textContent='';status.textContent='已编辑 · 尚未发送';update()
  }
  function render(){
   list.replaceChildren()
   fragments.forEach((row,i)=>{
    const el=(tag,p)=>{const x=doc.createElementNS('http://www.w3.org/1999/xhtml',tag);p.appendChild(x);return x}
    const card=el('article',list),nav=el('nav',card)
    nav.textContent=(i+1)+'   ·   '+row.source
    const act=(title,fn)=>{const b=el('button',nav);b.textContent=title;b.onclick=()=>{fn();changed();render()};return b}
    const move=j=>{[fragments[i],fragments[j]]=[fragments[j],fragments[i]]}
    const up=act('上移',()=>move(i-1));up.className='push';up.disabled=!i
    act('下移',()=>move(i+1)).disabled=i===fragments.length-1
    act('删除',()=>fragments.splice(i,1))
    if(i>0){
     const boundary=el('select',nav)
     boundary.setAttribute('aria-label','片段 '+(i+1)+' 与上段的关系')
     for(const [value,label] of [['auto','自动分段'],['paragraph','另起一段'],['continue','接续上段']]){
      const opt=el('option',boundary);opt.value=value;opt.textContent=label
     }
     boundary.value=row.boundary||'auto'
     boundary.onchange=()=>{row.boundary=boundary.value;changed()}
    }
    const field=el('textarea',card)
    field.rows=3;field.spellcheck=false;field.value=row.text
    field.setAttribute('aria-label','片段 '+(i+1))
    field.oninput=()=>{row.text=field.value;changed()}
   })
   update()
  }
  mergeState={refresh(duplicate){
   if(duplicate){status.textContent='上一段已经添加';return}
   changed();render();list.scrollTop=list.scrollHeight
  }}
  $('add').onclick=()=>{fragments.push({text:'',source:'手动输入'});mergeState.refresh();list.lastElementChild.lastElementChild.focus()}
  $('clear').onclick=()=>{if(fragments.length&&win.confirm('清空所有片段和窗口中的译文？')){fragments=[];changed();render()}}
  $('copy').onclick=()=>{Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(answer.textContent);status.textContent='译文已复制'}
  $('stop').onclick=()=>{if(current?.merge)cancel()}
  $('go').onclick=async()=>{
   const text=combinedText(fragments)
   if(!text||running)return
   cancel()
   const finish=msg=>{if(!valid)return;running=false;status.textContent=msg;update()}
   const job=current={merge:true,id:++serial,show:finish}
   running=true;answer.textContent='';status.textContent='正在检查套餐授权…';update()
   try{
    let s=await rpc('status')
    if(current!==job)return
    if(!s.ok||s.blocked)return finish(s.error||'请在工具 → PaperLens → 划词翻译中检查登录、用量和模型。')
    if(!s.model)s=await rpc('refresh')
    if(current!==job)return
    if(!s.model)return finish(s.error||'请在研读设置中确认套餐权限及模型')
    status.textContent='正在合并翻译 · '+s.model
    job.sent=true
    const r=await rpc('translate',{text,merge:true},d=>{if(current===job)answer.textContent+=d},job.id)
    if(current!==job)return
    if(r.text)answer.textContent=r.text
    finish(r.error|| (r.cached?'本地缓存':'合并翻译完成'))
   }finally{if(current===job)current=null}
  }
  render()
  win.addEventListener('unload',()=>{
   valid=false
   if(mergeWin===win){if(current?.merge)cancel();mergeState=null;mergeWin=null}
  },{once:true})
 },{once:true})
}


function popup({doc,params,append,reader}){
 const text=params?.annotation?.text
 if(!text?.trim()||reader.type&&reader.type!=='pdf')return
 if(!current?.merge)cancel()
 const box=doc.createElement('div')
 box.className='paperlens-panel'
 box.style.cssText='display:block;box-sizing:border-box;width:100%;min-width:0;max-width:100%;padding:5px 5px 3px;font:13px/1.55 system-ui;text-align:left;color:inherit;white-space:normal;overflow-wrap:anywhere'
 function el(tag,target,css){
  const a=doc.createElement(tag);a.style.cssText=css;target.appendChild(a);return a
 }
 const head=el('div',box,'display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0')
 const tabs=el('div',head,'display:flex;gap:2px;padding:2px;background:color-mix(in srgb,currentColor 7%,transparent);border-radius:8px')
 const label=el('span',head,'font-size:11px;opacity:.75;flex:1;min-width:0;text-align:center')
 label.setAttribute('role','status')
 const bar=el('div',head,'display:flex;gap:2px;align-items:center;flex-wrap:wrap;margin-inline-start:auto')
 const result=el('div',box,'box-sizing:border-box;white-space:pre-wrap;overflow:auto;overflow-wrap:anywhere;line-break:strict;overscroll-behavior:contain;scrollbar-width:thin;user-select:text;cursor:text;font:15px/26px "Segoe UI","Microsoft YaHei UI",system-ui;letter-spacing:.01em;padding-inline:2px 6px;margin-top:10px;tab-size:2')
 result.tabIndex=0
 result.addEventListener('wheel',e=>e.stopPropagation())
 const foot=el('div',box,'font-size:11px;line-height:18px;opacity:.69;text-align:center;margin-top:6px')
 const paths={
  copy:'M9 9h11v12H9z M15 6V3H4v12h2',
  again:'M20 10a8 8 0 1 0-.7 6 M20 4v6h-6',
  expand:'M9 4H4v5 M15 4h5v5 M4 15v5h5 M15 20h5v-5',
  shrink:'M4 9h5V4 M20 9h-5V4 M9 20v-5H4 M15 20v-5h5',
  done:'M4 12l5 5L20 6'
 }
 function icon(b,key,title){
  b.replaceChildren();b.title=title;b.setAttribute('aria-label',title)
  const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=doc.createElementNS(svg.namespaceURI,'path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.style.cssText='height:17px;width:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none'
  path.setAttribute('d',paths[key]);svg.appendChild(path);b.appendChild(svg)
 }
 function button(title,fn,primary=false,target=bar){
  const b=el('button',target,'display:inline-flex;align-items:center;justify-content:center;width:auto;height:28px;box-sizing:border-box;min-width:28px;padding:0 7px;margin:0;border:0;border-radius:6px;cursor:pointer;white-space:nowrap;font:500 12px system-ui;'+(primary?'background:#14695e;color:white':'background:transparent;color:inherit'))
  b.textContent=title;b.title=title
  b.addEventListener('mouseenter',()=>{b.style.boxShadow='inset 0 0 0 24px #8882'})
  b.addEventListener('mouseleave',()=>{b.style.boxShadow='none'})
  b.addEventListener('click',e=>{if(e.isTrusted){e.stopPropagation();fn()}})
  return b
 }
 let original=false,wide=false,message='',copied=false,cached=false,resetCopy,frame,parent
 const positions=[0,0]
 function switchView(value){
  if(original===value)return
  positions[+original]=result.scrollTop;original=value;copied=false;paint()
  result.scrollTop=positions[+original];layout()
 }
 const targetTab=button('译文',()=>switchView(false),false,tabs)
 const sourceTab=button('原文',()=>switchView(true),false,tabs)
 let anchor=null,drag=null
 const grip=el('button',head,'display:inline-flex;align-items:center;justify-content:center;width:24px;min-width:24px;height:30px;cursor:grab;touch-action:none;user-select:none;background:transparent;color:inherit;opacity:.65;padding:0;border:0;border-radius:5px')
 head.insertBefore(grip,tabs)
 grip.className='paperlens-grip'
 grip.type='button'
 grip.title='拖动窗口 · 双击回到选区'
 grip.setAttribute('aria-label','移动翻译框，方向键移动，回车复位')
 el('span',grip,'pointer-events:none;width:12px;height:18px;background:radial-gradient(circle,currentColor 1.35px,transparent 1.5px) 0 0/6px 6px')
 grip.addEventListener('mouseenter',()=>grip.style.background='#8882')
 grip.addEventListener('mouseleave',()=>grip.style.background='transparent')
 function resetPosition(){anchor=null;layout()}
 function moveTo(left,top){
  const v=parent.parentElement.getBoundingClientRect()
  anchor={x:left-v.left,y:top-v.top}
  layout()
 }
 grip.addEventListener('pointerdown',e=>{
  if(e.button!==0||drag||!parent)return
  e.preventDefault();e.stopPropagation()
  const r=parent.getBoundingClientRect()
  drag={id:e.pointerId,x:e.clientX-r.left,y:e.clientY-r.top}
  grip.style.cursor='grabbing'
  try{grip.setPointerCapture(e.pointerId)}catch{}
 })
 grip.addEventListener('pointermove',e=>{
  if(drag?.id!==e.pointerId)return
  e.preventDefault();e.stopPropagation()
  moveTo(e.clientX-drag.x,e.clientY-drag.y)
 })
 for(const name of ['pointerup','pointercancel','lostpointercapture']){
  grip.addEventListener(name,e=>{
   if(drag?.id!==e.pointerId)return
   e.stopPropagation();drag=null;grip.style.cursor='grab'
   if(grip.hasPointerCapture(e.pointerId))grip.releasePointerCapture(e.pointerId)
  })
 }
 grip.addEventListener('click',e=>e.stopPropagation())
 grip.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();resetPosition()})
 grip.addEventListener('keydown',e=>{
  const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
  if(!dir&&e.key!=='Enter'&&e.key!==' ')return
  e.preventDefault();e.stopPropagation()
  if(!dir)return resetPosition()
  const r=parent.getBoundingClientRect(),step=e.shiftKey?32:8
  moveTo(r.left+dir[0]*step,r.top+dir[1]*step)
 })

 function layout(){
  if(frame||!parent)return
  frame=setTimeout(()=>{
   frame=null
   if(!box.isConnected||!parent.parentElement)return
   const view=parent.parentElement.getBoundingClientRect()
   const w=Math.max(160,Math.min(view.width-24,wide?680:text.length>220?464:text.length>55?392:324))
   parent.style.width=w+'px'
   const lines=Math.max(2,Math.min(wide?24:12,Math.floor((view.height-234)/26)))
   result.style.maxHeight=lines*26+'px'
   const scroll=result.scrollHeight>result.clientHeight+1
   foot.style.display=scroll?'block':'none'
   const bottom=result.scrollTop+result.clientHeight>=result.scrollHeight-2
   foot.textContent=bottom?'已读至末尾':('向下滚动 · '+Math.min(99,Math.round(100*(result.scrollTop+result.clientHeight)/Math.max(1,result.scrollHeight)))+'%')
   parent.style.translate='none'
   const rect=parent.getBoundingClientRect()
   const x=Math.max(view.left+8,Math.min(anchor?view.left+anchor.x:rect.left,view.right-rect.width-8))-rect.left
   const y=Math.max(view.top+8,Math.min(anchor?view.top+anchor.y:rect.top,view.bottom-rect.height-8))-rect.top
   parent.style.translate=Math.round(x)+'px '+Math.round(y)+'px'
  },16)
 }
 result.addEventListener('scroll',layout)
 const show=s=>{message=s;paint()}

 let output='',session
 function run(force=false,delay=0){
 if(current?.merge){mergeWin?.focus();return}
 if(!session?.ok||!session.model)return
 if(current?.show===show&&!force)return
 cancel();original=false;cached=false;copied=false;positions[0]=0;result.scrollTop=0;output='';show('')
 const job=current={id:++serial,show};paint()
 job.timer=setTimeout(async()=>{
 if(current!==job||!box.isConnected){if(current===job)cancel();return}
 job.sent=true
 const r=await rpc('translate',{text,force},d=>{if(current===job){output+=d;show(output)}},job.id)
 if(current!==job)return
 current=null
 output=r.text||''
 cached=!!r.cached;show(r.error||output)
 if(r.blocked||r.error)await update('status',false)
 },delay)
 }
 const translate=button('翻译',async()=>{
 if(!session?.ok){await preferences();return update('status',false)}
 if(!session?.model)await update('refresh',false)
 if(session?.ok&&session.model)run()
 },true)
 const stop=button('取消',cancel)
 const copy=button('复制',()=>{const value=original?text:output;if(!value)return;Components.classes['@mozilla.org/widget/clipboardhelper;1'].getService(Components.interfaces.nsIClipboardHelper).copyString(value);copied=true;paint();clearTimeout(resetCopy);resetCopy=setTimeout(()=>{copied=false;if(box.isConnected)paint()},1400)})
 const again=button('重译',()=>run(true))
 const settings=button('设置',async()=>{await preferences();await update('status',false)})
 const manage=button('管理用量',()=>Zotero.launchURL(usage))
 const addPart=button('＋ 片段',()=>{
  const a=params.annotation,index=a.position?.pageIndex
  const page=a.pageLabel||(Number.isInteger(index)?index+1:'')
  openMerge({text,pageIndex:index,documentID:reader.itemID,source:page?'第 '+page+' 页':'PDF 选区'})
 })
 addPart.title='添加到独立合并翻译窗口'
 const resize=button('展开阅读',()=>{wide=!wide;paint()})
 icon(again,'again','重新翻译（消耗套餐用量）')
 function paint(){
  const busy=current?.show===show
  const s=session||{}
  const value=original?text:message
  if(result.textContent!==value){
   const pos=result.scrollTop
   result.textContent=value;result.scrollTop=pos
  }
  result.style.display=value?'block':'none'
  for(const [b,on] of [[targetTab,!original],[sourceTab,original]]){
   b.setAttribute('aria-pressed',String(on))
   b.style.background=on?'#14695e':'transparent'
   b.style.color=on?'white':'inherit'
  }
  label.textContent=copied?'已复制':s.blocked?'用量受限':busy?'翻译中':!session?'连接中':!s.ok?(s.unavailable?'暂时无法读取授权':s.reconnect?'授权需要重新连接':'请先登录'):cached&&!original?'本地缓存':''
  label.title=s.model||''
  result.setAttribute('aria-label',original?'英文原文':'中文译文')
  icon(copy,copied?'done':'copy',original?'复制原文':'复制译文')
  icon(resize,wide?'shrink':'expand',wide?'收起':'展开阅读')
  const visible=busy?[stop]:s.blocked?[manage,settings]:!s.ok?[settings]:output?[again]:[translate,...(!s.model?[settings]:[])]
  if(original||output&&!busy)visible.push(copy)
  if(value||wide)visible.push(resize)
  for(const b of [translate,stop,copy,again,manage,settings,resize])b.style.display=visible.includes(b)?'inline-flex':'none'
  layout()
 }
 paint()

 async function update(op,auto){
 let r=await rpc(op,{},op==='copyLogin'?show:undefined)
 if(r.error){show(r.error);r=await rpc('status')}
 else if(op!=='status')show('')
 if(!box.isConnected)return
 session=r
 const ready=r.ok&&r.model
 paint()
 if(!collecting()&&auto&&ready&&!r.blocked&&Services.prefs.getBoolPref(prefix+'autoTranslate',true)&&/[a-z]/i.test(text))run(false,320)
 }
 append(box)
 parent=box.closest('.selection-popup')
 if(parent){parent.style.maxWidth='96vw';parent.style.width='min(392px,90vw)';parent.style.boxSizing='border-box';parent.style.borderRadius='12px';layout()}
 for(let a=box.parentElement;a&&parent&&a!==parent;a=a.parentElement){a.style.minWidth='0';a.style.maxWidth='100%';a.style.boxSizing='border-box'}
 let lastSize=''
 const watch=setInterval(()=>{
  if(box.isConnected&&parent){const size=parent.parentElement?.clientWidth+'x'+parent.parentElement?.clientHeight;if(size!==lastSize){lastSize=size;layout()}}
  if(stopped||!box.isConnected){clearInterval(watch);if(current?.show===show)cancel()}
 },250)
 update('status',true).then(()=>{if(session?.ok&&!session.model&&!session.blocked)return update('refresh',true)}).catch(()=>show('读取账户失败，请重新划词'))
}
async function preferences(){
 const win=Zotero.getMainWindow()
 const s=await rpc('status')
 const auto=Services.prefs.getBoolPref(prefix+'autoTranslate',true)
 const action=s.unavailable?'重新读取授权':[...waiting.values()].some(h=>h.op==='copyLogin')?'取消登录':s.ok?'退出登录':'复制授权链接'
 const options=[auto?'关闭自动翻译':'开启自动翻译（未缓存的选区将发送至云端）','刷新并选择模型','管理 ChatGPT 用量','清空本地译文缓存',action]
 if(s.blocked)options.push('额度恢复后解除暂停')
 const choice={}
 if(!Services.prompt.select(win,'研读 · PaperLens',s.error||(s.ok?'Using ChatGPT plan · '+(s.model||'待刷新'):'尚未授权套餐')+(s.blocked?' · 已暂停':''),options,choice))return
 let r
 if(options[choice.value]==='额度恢复后解除暂停'){r=await rpc('resume')}
 else switch(choice.value){
 case 0:Services.prefs.setBoolPref(prefix+'autoTranslate',!auto);break
 case 1:{
 r=await rpc('refresh')
 if(!r.models?.length){win.alert(r.error||'暂无可用模型，请检查授权及用量');return}
 const n={}
 const weights={'gpt-6-luna':1,'gpt-5.6-luna':2.35,'gpt-6-sol':20,'gpt-6.1-sol':20,'gpt-6.2-sol':20,'gpt-5.6-sol':58.82,'gpt-6.1-terra':10,'gpt-5.6-terra':23.53,'gpt-6-astra':100,'gpt-6.2-astra':80,'gpt-6.3-astra':80}
 const labels=r.models.map(id=>(id===r.model?'✓ ':'')+id+(id==='gpt-6-luna'?'（默认）':'')+' · '+(weights[id]===undefined?'暂无估算':'约 '+weights[id]+'×'))
 if(Services.prompt.select(win,'选择模型','',labels,n))r=await rpc('model',{model:r.models[n.value]})
 break}
 case 2:Zotero.launchURL(usage);break
 case 3:if(win.confirm('清空所有本地译文？')){cancel();r=await rpc('clear')}break
 case 4:
 if(action==='重新读取授权')return preferences()
 if(action==='复制授权链接')r=await rpc('copyLogin')
 else if(action==='退出登录'){cancel();r=await rpc('logout')}
 else if(child)await child.stdin.write('{"op":"cancelLogin"}\n');break
 }
 if(r?.error)win.alert(r.error)
}
function onMainWindowLoad({window}){
 const doc=window.document,menu=doc.getElementById('menu_ToolsPopup')
 if(!menu||doc.getElementById('paperlens-settings'))return
 const submenu=doc.createXULElement('menu')
 submenu.id='paperlens-settings'
 submenu.setAttribute('label','PaperLens')
 const popup=doc.createXULElement('menupopup')
 for(const [label,command] of [['划词翻译',()=>preferences()],['独立翻译',()=>openMerge(null,window)]]){
  const entry=doc.createXULElement('menuitem')
  entry.setAttribute('label',label)
  entry.addEventListener('command',command)
  popup.appendChild(entry)
 }
 submenu.appendChild(popup)
 menu.appendChild(submenu)
 menus.add(submenu)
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
function eligiblePaper(id, supplement=false){
 const item=Zotero.Items.get(id)
 if(!item||item.deleted||!item.isRegularItem()||!item.isEditable()||!Zotero.Libraries.get(item.libraryID).filesEditable)return null
 if(supplement)return item
 return item.getAttachments().some(k=>Zotero.Items.get(k)?.isPDFAttachment())?null:item
}
async function attachPDF(id,path,supplement=false){
 const item=eligiblePaper(id,supplement)
 if(!item||stopped)return false
 const head=await IOUtils.read(path,{maxBytes:1024})
 if(!String.fromCharCode(...head).includes('%PDF-')||await Zotero.MIME.getMIMETypeFromFile(path)!=='application/pdf')throw Error('invalid PDF')
 if(!eligiblePaper(id,supplement)||stopped)return false
 return Zotero.Attachments.importFromFile({file:path,parentItemID:id,libraryID:item.libraryID,contentType:'application/pdf',...(supplement?{title:'补充材料 · '+PathUtils.filename(path)}:{fileBaseName:Zotero.Attachments.getFileBaseNameFromItem(item)||'Full Text'})})
}
async function findPDF(item){
 const api=Zotero.Attachments
 const routes=api.getFileResolvers(item,['doi','url','oa'])
 if(!routes.length)return false
 const f=Zotero.getTempDirectory().clone()
 f.append('paperlens.pdf')
 f.createUnique(Components.interfaces.nsIFile.NORMAL_FILE_TYPE,0o600)
 let timer,expired=false
 const timeout=new Promise(resolve=>{timer=setTimeout(()=>{expired=true;resolve(null)},12000)})
 const download=Promise.resolve().then(()=>api.downloadFirstAvailableFile(routes,f.path,{
  enforceFileType:true,shouldDisplayCaptcha:false,errorDelayMax:0,noRetryOnThrottle:true,
  onBeforeRequest(){if(expired||stopped)throw Error('PDF search ended')}
 })).catch(()=>null)
 const cleanup=()=>IOUtils.remove(f.path,{ignoreAbsent:true}).catch(()=>{})
 try{
  const found=await Promise.race([download,timeout])
  if(expired||stopped||!found?.url)return false
  return await attachPDF(item.id,f.path)
 }finally{
  clearTimeout(timer)
  if(expired){void download.then(cleanup)}
  else await cleanup()
 }
}
async function choosePDF(win,item,supplement=false){
 const {FilePicker}=ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')
 const fp=new FilePicker()
 fp.init(win,(supplement?'选择补充材料 PDF · ':'选择 PDF · ')+item.getField('title').slice(0,90),fp.modeOpen)
 fp.appendFilter('PDF','*.pdf')
 if(await fp.show()!==fp.returnOK)return false
 if(!win.confirm('确认将下列文件附到这篇文献？\n\n'+PathUtils.filename(fp.file)+'\n\n'+item.getField('title')))return false
 return attachPDF(item.id,fp.file,supplement)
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
 const direct=athensTarget(item.getField('url'))
 if(direct)return direct
 const doi=Zotero.Utilities.cleanDOI(item.getField('DOI')||item.getExtraField('DOI')||'')
 if(doi)try{
  const r=await Zotero.HTTP.request('HEAD','https://doi.org/'+doi,{timeout:2500,errorDelayMax:0,successCodes:false})
  const link=athensTarget(r.responseURL)
  if(link)return link
 }catch{}
 return null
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
 if(!ids.some(id=>eligiblePaper(id,true)))return win.alert('所选文献所在文库不允许添加附件。')
 const mode={}
 if(!Services.prompt.select(win,'PaperLens · 添加 PDF','已有正文 PDF 的条目可选择添加补充材料。在线查找会向检索服务发送文献标识或题名。',['自动查找并附加 PDF','NYU OpenAthens · 下载后识别新 PDF','从本机选择正文 PDF','从本机添加补充材料 PDF'],mode))return
 const supplement=mode.value===3
 const selected=ids.filter(id=>eligiblePaper(id,supplement))
 if(!selected.length)return win.alert('没有可添加正文 PDF 的条目。如需添加 SI，请选择补充材料。')
 let added=0,failed=0,skipped=ids.length-selected.length
 const remaining=[]
 for(const id of selected){
  if(stopped||win.closed)return
  const item=eligiblePaper(id,supplement)
  if(!item){skipped++;continue}
  if(mode.value===0){
   try{if(await findPDF(item)){added++;continue}}catch{}
   remaining.push(id)
  }else remaining.push(id)
 }
 if(mode.value===0&&remaining.length&&!win.confirm('已添加 '+added+' 篇。另有 '+remaining.length+' 篇未能自动获取。要逐篇通过 NYU OpenAthens 查找并识别下载目录中新增的 PDF 吗？'))failed=remaining.length
 else for(const id of remaining){
  if(stopped||win.closed)return
  const item=eligiblePaper(id,supplement)
  if(!item){skipped++;continue}
  try{
   const saved=mode.value>=2?await choosePDF(win,item,supplement):await libraryPDF(win,item)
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
 mergeChrome=Components.classes['@mozilla.org/addons/addon-manager-startup;1'].getService(Components.interfaces.amIAddonManagerStartup).registerChrome(Services.io.newURI(root+'manifest.json'),[['content','paperlens',root]])
 await Zotero.initializationPromise
 Zotero.Reader.registerEventListener(type,popup,id)
 registerPDF(id)
 for(const window of Zotero.getMainWindows())onMainWindowLoad({window})
}
async function shutdown(){
 if(collecting())mergeWin.close()
 mergeChrome?.destruct()
 if(pdfMenu)Zotero.MenuManager.unregisterMenu(pdfMenu)
 stopped=true;cancel();Zotero.Reader.unregisterEventListener(type,popup)
 for(const m of menus)m.remove()
 for(const r of Zotero.Reader._readers||[])r._iframeWindow?.document.querySelectorAll('.paperlens-panel').forEach(b=>b.remove())
 if(child)await child.stdin.close()
 finishAll()
}




