import test from 'node:test'
import assert from 'node:assert/strict'
import {normalize,cacheKey,database,vault,limited} from './core.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
test('PDF normalization',()=>assert.equal(normalize('  trans-\nlation   5 μM\np < 0.05 [2] '),'translation 5 μM p < 0.05 [2]'))
test('cache scope',()=>{assert.equal(cacheKey('a\nb','m','p'),cacheKey('a b','m','p'));assert.notEqual(cacheKey('a','x','p'),cacheKey('a','m','p'))})
test('DPAPI',()=>{const c=vault.encrypt('测试 🔬');assert.equal(vault.decrypt(c),'测试 🔬')})
test('limit handling',()=>{assert(limited({status:429}));assert(limited({code:'subscription_sharing_usage_limit_exceeded'}));assert(!limited({status:500}))})
test('persistent cache and wipe',()=>{
 const dir=mkdtempSync('test-'),file=join(dir,'cache')
 let db=database(file);db.set('k','数据');db.close();db=database(file);assert.equal(db.get('k'),'数据');db.clear();assert.equal(db.get('k'),undefined);db.close();rmSync(dir,{recursive:true})
})
test('real SDK disconnected session and denied translation',{timeout:15000},async()=>{
 const dir=mkdtempSync('test-'),p=spawn(process.execPath,['runtime.mjs',join(process.cwd(),dir)],{stdio:['pipe','pipe','inherit']})
 const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]()
 try{for(const op of ['status','translate','clear']){
 p.stdin.write(JSON.stringify({id:1,op,text:'Test'})+'\n')
 const r=JSON.parse((await lines.next()).value)
 if(op==='translate')assert(r.error&&!r.text);else assert.equal(r.ok,false)
 }}finally{p.stdin.end();await new Promise(r=>p.exitCode===null?p.once('exit',r):r());rmSync(dir,{recursive:true})}
})

test('official DevKit OAuth request and cancellation without opening a browser',{timeout:20000},async()=>{
 const dir=mkdtempSync('test-'),p=spawn(process.execPath,['runtime.mjs',join(process.cwd(),dir)],{stdio:['pipe','pipe','inherit']})
 const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]()
 try{
 p.stdin.write('{"op":"login","id":2}\n')
 const event=JSON.parse((await lines.next()).value)
 assert.ok(event.browser,event.error);assert.equal(event.id,2)
 const url=new URL(event.browser),q=url.searchParams
 assert.equal(url.origin,'https://auth.openai.com')
 assert.equal(q.get('code_challenge_method'),'S256')
 assert.equal(new URL(q.get('redirect_uri')).hostname,'127.0.0.1')
 assert(q.get('scope').split(' ').includes('chatgpt.tokens.use.direct'))
 assert.equal(q.get('resource'),'https://api.openai.com/v1')
 p.stdin.write('{"op":"cancelLogin"}\n')
 assert(JSON.parse((await lines.next()).value).error)
 }finally{p.stdin.end();await new Promise(r=>p.exitCode===null?p.once('exit',r):r());rmSync(dir,{recursive:true})}
})
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
function authHarness(){
 const copied=[],opened=[],tips=[],cancel=[]
 const ctx=vm.createContext({URL,Zotero:{launchURL:u=>opened.push(u)},Components:{classes:{'@mozilla.org/widget/clipboardhelper;1':{getService:()=>({copyString:s=>copied.push(s)})}},interfaces:{}}})
 vm.runInContext(readFileSync('bootstrap.js','utf8'),ctx)
 const p={stdin:{write:async s=>cancel.push(s)}}
 return {copied,opened,tips,cancel,run(op,browser,id=1){
 ctx.waiting.set(1,{op,delta:t=>tips.push(t),resolve:()=>{}})
 ctx.routeLogin({id,browser},p)
 }}
}
test('clipboard route stays local and obsolete default route is ignored',()=>{
 const h=authHarness(),url='https://auth.openai.com/api/accounts/authorize?code_challenge=test'
 h.run('copyLogin',url)
 assert.deepEqual(h.copied,[url]);assert.equal(h.opened.length,0)
 assert.equal(h.tips.length,1);assert(!h.tips[0].includes(url))
 h.run('login',url);assert.deepEqual(h.opened,[]);assert.equal(h.copied.length,1)
})
test('reject untrusted or stale authorization links',()=>{
 const h=authHarness()
 h.run('copyLogin','https://example.com/?code_challenge=test')
 h.run('copyLogin','https://auth.openai.com/?code_challenge=test',99)
 assert.equal(h.cancel.length,1);assert.equal(h.copied.length+h.opened.length,0)
})
test('OpenAthens preserves article IDs but excludes secrets and unsafe schemes',()=>{
 const c=vm.createContext({URL})
 vm.runInContext(readFileSync('bootstrap.js','utf8'),c)
 const u=new URL(c.athensTarget('https://journals.plos.org/article?id=10.1/test&token=abc#hash'))
 assert.equal(u.hostname,'go.openathens.net')
 assert.equal(u.searchParams.get('url'),'https://journals.plos.org/article?id=10.1%2Ftest')
 assert.equal(c.athensTarget('http://example.org'),null)
 assert.equal(c.athensTarget('https://go.openathens.net/'),null)
})
test('download list excludes pre-existing files',()=>{
 const c=vm.createContext({URL})
 vm.runInContext(readFileSync('bootstrap.js','utf8'),c)
 assert.deepEqual(c.newFiles(new Set(['old.pdf']),['old.pdf','new.pdf']),['new.pdf'])
})

import {chunks} from './core.mjs'
test('merge long selections without losing text or breaking emoji',()=>{
 const text='a'.repeat(5999)+'📚'+'b'.repeat(7000)
 assert.equal(chunks(text).join(''),text)
 assert(chunks(text).every(x=>x.length<=6000&&!/[\uD800-\uDBFF]$/.test(x)))
})
test('merge edited fragments in order and omit blanks',()=>{
 const ctx=vm.createContext({URL})
 vm.runInContext(readFileSync('bootstrap.js','utf8'),ctx)
 assert.equal(ctx.combinedText([{text:' A '},{text:' '},{text:' B'}]),'A\n\nB')
})


test('merge only likely cross-page continuations and permit explicit overrides',()=>{
 const ctx=vm.createContext({URL})
 vm.runInContext(readFileSync('bootstrap.js','utf8'),ctx)
 const previous={text:'The signal was',documentID:1,pageIndex:4}
 const next={text:'recorded twice.',documentID:1,pageIndex:5}
 assert.equal(ctx.combinedText([previous,next]),'The signal was recorded twice.')
 assert.equal(ctx.combinedText([previous,{...next,documentID:2}]),'The signal was\n\nrecorded twice.')
 assert.equal(ctx.combinedText([previous,{...next,boundary:'paragraph'}]),'The signal was\n\nrecorded twice.')
 assert.equal(ctx.combinedText([previous,{text:'Recorded twice.',boundary:'continue'}]),'The signal was Recorded twice.')
})
