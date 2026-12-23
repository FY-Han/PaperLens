import {createChatGPT,ChatGPTError} from './kit/packages/local/src/index.ts'
import {chunks,normalize,cacheKey,database,limited,vault,prompt} from './core.mjs'
import {createInterface} from 'node:readline'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
const dir=process.argv[2]
mkdirSync(dir,{recursive:true})
const db=database(join(dir,'translations.sqlite'))
const send=x=>process.stdout.write(JSON.stringify(x)+'\n')
let loginId
const ai=createChatGPT({appId:'paperlens-reader',appName:'PaperLens',redirectPort:0,storageDir:join(dir,'account'),credentialEncryption:vault,
 openBrowser(url){if(new URL(url).origin!=='https://auth.openai.com')throw Error();send({browser:url,id:loginId})}})
let models=[], active, accountBusy=false
const locked=()=>db.flag('blocked')==='yes'
async function status(refresh=false){
 const s=await ai.getSession()
 const ok=s.status==='connected'&&s.sharing
 if(!ok)models=[]
 if(refresh&&ok&&!locked())models=(await ai.listModels({signal:AbortSignal.timeout(30000)})).map(x=>x.slug)
 const preferred=models.find(x=>x==='gpt-6-luna')||models.find(x=>/mini|nano/i.test(x))||models[0]
 return {ok,state:s.status,models,model:models.includes(db.flag('model'))?db.flag('model'):preferred,blocked:locked(),confirmed:ok&&db.flag('consent')===s.profileId,profile:s.profileId,reconnect:s.status==='reauth_required'&&!!s.profileId,unavailable:s.status==='reauth_required'&&!s.profileId}
}
async function dispatch(m){
 const {id,op}=m
 const reply=data=>send({id,...data})
 if(op==='cancel'){if(active?.id===m.target)active.ctrl.abort();return}
 if(op==='cancelLogin'){ai.cancelSignIn();return}
 if(accountBusy)return reply({error:'请先完成或取消登录'})
 try{
 if(['login','logout','refresh','resume','confirm','clear','model'].includes(op)){
  accountBusy=true
  active?.ctrl.abort()
  try{
   if(op==='login'||op==='logout'){
    if(op==='logout')db.mark('consent','')
    models=[]
    if(op==='login'){
     loginId=id
     try{
      const s=await ai.getSession()
      if(s.status==='connected'&&s.sharing)return reply((await status()))
      if(s.status==='reauth_required'&&!s.profileId)throw new ChatGPTError('storage_unavailable','Could not read saved session')
      await ai.signIn({reconsent:s.status==='connected'&&!s.sharing,newProfile:m.copy===true&&!!s.profileId&&s.status==='disconnected'})
     }finally{loginId=undefined}
    }
    else await ai.disconnect()
   }
   if(op==='resume')db.mark('blocked','no')
   if(op==='clear')db.clear()
   if(op==='model'&&models.includes(m.model))db.mark('model',m.model)
   if(op==='confirm'){const s=await status();if(s.ok&&s.profile)db.mark('consent',s.profile)}
   const {profile,...safe}=await status(['login','refresh','resume'].includes(op))
   return reply(safe)
  }finally{accountBusy=false}
 }
 const {profile,...s}=await status()
 if(op==='status')return reply(s)
 if(op!=='translate'||!s.ok||!s.confirmed||!s.model)return reply({error:'请先连接、确认积分设置并选择模型'})
 const source=m.merge?m.text.split(/\n\s*\n/).map(normalize).filter(Boolean).join('\n\n'):normalize(m.text)
 const limit=m.merge?48000:8000
 if(!source||source.length>limit)return reply({error:'请选择 1–'+limit+' 个字符'})
 const parts=m.merge?chunks(source):[source]
 const key=cacheKey(m.merge?'merge-v1:'+JSON.stringify(parts):source,s.model,profile)
 const hit=db.get(key)
 if(hit&&!m.force)return reply({text:hit,cached:true})
 if(locked())return reply({error:'已暂停，请管理用量',blocked:true})
 if(active&&!active.ctrl.signal.aborted&&active.key===key){active.ids.add(id);return}
 active?.ctrl.abort()
 const task=active={id,key,ctrl:new AbortController(),ids:new Set([id])}
 const broadcast=data=>{for(const i of task.ids)send({id:i,...data})}
 try{
 let text=''
 for(const part of parts){
  task.ctrl.signal.throwIfAborted()
  if(locked())throw Error()
  if(text){text+='\n\n';broadcast({delta:'\n\n'})}
  const signal=AbortSignal.any([task.ctrl.signal,AbortSignal.timeout(120000)])
  const response=await ai.streamResponse({model:s.model,input:[{role:'user',content:JSON.stringify({source:part})}],instructions:m.merge?prompt+' Preserve paragraph breaks. Do not invent missing text at page boundaries.':prompt,signal,onDelta:delta=>{if(!signal.aborted)broadcast({delta})}})
  signal.throwIfAborted()
  if(!response.text.trim())throw Error()
  text+=response.text
 }

 db.set(key,text);broadcast({text})
 }catch(e){for(const i of task.ids)failure(i,e,task.ctrl.signal.aborted)}
 finally{if(active===task)active=null}
 }catch(e){failure(id,e,false)}
}
function failure(id,e,cancelled){
 if(limited(e))db.mark('blocked','yes')
 const code=e instanceof ChatGPTError?e.code:'local_error'
 send({id,blocked:locked(),error:locked()?'用量受限，已暂停。请管理用量':cancelled?'已取消':['refresh_not_ready','network_error','storage_unavailable'].includes(code)?'暂时无法读取或续期授权，稍后重试 · '+code:/token|grant|sign_in|auth/.test(code)?'无法使用当前授权，请在设置中查看连接状态':('请求失败，请重试 · '+code)})
}
const lines=createInterface({input:process.stdin})
lines.on('line',line=>{try{dispatch(JSON.parse(line)).catch(()=>process.exit(1))}catch{process.exit(1)}})
lines.on('close',()=>{active?.ctrl.abort();ai.cancelSignIn();db.close();process.exit(0)})

