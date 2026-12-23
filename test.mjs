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
 assert.ok(event.browser,event.error)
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
