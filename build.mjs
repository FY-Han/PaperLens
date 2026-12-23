import {buildSync} from 'esbuild'
import {zipSync,unzipSync} from 'fflate'
import {readFileSync as read,writeFileSync as write,readdirSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const rev='0a36fefeb913055c8c7a1a29b63d82b96b2e841a'
if(execFileSync('git',['-C','kit','rev-parse','HEAD'],{encoding:'utf8'}).trim()!==rev)throw Error('Wrong devkit revision')
buildSync({entryPoints:['helper.mjs'],bundle:true,platform:'node',target:'node24',format:'esm',banner:{js:"import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);"},outfile:'runtime.mjs'})
const {version,applications:{zotero}}=JSON.parse(read('manifest.json','utf8'))
const out='../outputs/'
mkdirSync(out,{recursive:true})
let notices='PaperLens '+version+' | Windows x64 | Personal noncommercial development only\nOpenAI Sign in with ChatGPT DevKit '+rev+' (bundled, no source changes)\nhttps://github.com/openai/sign-in-with-chatgpt-devkit\n'+read('kit/LICENSE')+'\n'+read('kit/THIRD_PARTY_NOTICES.md')+'\nNode.js 24.24.0\n'+read('NODE-LICENSE.txt')
for(const pkg of ['jose','openai','proper-lockfile','retry','signal-exit','graceful-fs','esbuild','fflate']){
 const base='node_modules/'+pkg+'/'
 notices+='\n\n'+pkg+'\n'+read(base+readdirSync(base).find(f=>/^license/i.test(f)))
}
write(out+'THIRD_PARTY_NOTICES.txt',notices)
const files={'merge.xhtml':read('merge.xhtml'),'node.exe':read('node_modules/node-win-x64/bin/node.exe'),'runtime.mjs':read('runtime.mjs'),'manifest.json':read('manifest.json'),'NOTICE.txt':Buffer.from(notices)}
let js=read('bootstrap.js','utf8')
for(const name of ['node.exe','runtime.mjs'])js=js.replace('@'+name+'@',createHash('sha256').update(files[name]).digest('hex'))
files['bootstrap.js']=Buffer.from(js)
const xpi=zipSync(files,{level:6})
for(const [k,v] of Object.entries(unzipSync(xpi)))if(!files[k].equals(v))throw Error(k)
const filename='PaperLens-'+version+'.xpi'
write(out+filename,xpi)
const {id,strict_min_version,strict_max_version}=zotero
const update={version,update_link:'https://github.com/FY-Han/PaperLens/releases/download/v'+version+'/'+filename,
 update_hash:'sha256:'+createHash('sha256').update(xpi).digest('hex'),
 applications:{zotero:{strict_min_version,strict_max_version}}}
const feed=JSON.stringify({addons:{[id]:{updates:[update]}}},null,2)+'\n'
write(out+'updates.json',feed)
if(process.argv.includes('--publish-manifest'))write('updates.json',feed)
console.log('Verified XPI',xpi.length)
if(process.argv.includes('--source')){
const src={'updates.json':Buffer.from(feed)}
for(const f of ['bootstrap.js','merge.xhtml','manifest.json','helper.mjs','core.mjs','build.mjs','test.mjs','package.json','package-lock.json','NODE-LICENSE.txt','build.ps1'])src[f]=read(f)
for(const f of ['README.md','安装与验收.md','架构.md'])src[f]=read(f)
src['THIRD_PARTY_NOTICES.txt']=read(out+'THIRD_PARTY_NOTICES.txt')
write(out+'PaperLens-source.zip',zipSync(src))
}
