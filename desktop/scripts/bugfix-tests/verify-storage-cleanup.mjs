import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.ASTERHUB_PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=process.env.ASTERHUB_STORAGE_CLEANUP_EVIDENCE||path.join(process.env.TEMP||'.','AsterHub-storage-cleanup');
await fs.mkdir(out,{recursive:true});
const require=createRequire(path.join(root,'web/package.json'));const esbuild=require('esbuild');
await esbuild.build({stdin:{contents:`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {StorageTools} from './src/native/StorageTools.jsx';import {setLanguage} from './src/i18n/index.js';import './src/foundation/tokens.css';import './src/styles.css';import './src/foundation/ui.css';import './src/refinements.css';import './src/native/native.css';import './src/native/layout.css';import './src/native/readability.css';import './src/native/task-center.css';import './src/native/usability.css';function App(){const [reduced,setReduced]=useState(false);window.fixtureReduce=setReduced;window.fixtureLang=setLanguage;return <StorageTools deviceId="local" sample={{}} samples={[]} settings={{reduced}}/>;}createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:path.join(root,'web'),loader:'jsx'},bundle:true,external:['/fonts/*'],outfile:path.join(out,'ui.js')});
const fixture=String.raw`
 const listeners=[];window.fixture={calls:[],jobs:[],trash:[],missing:new Set(),failed:new Set(),treeLoading:0,puffs:0,frames:[]};
 const nodes=[['0',null,'C:/',true,0],['1','0','alpha',true,4e9],['2','0','beta',true,28e8],['3','0','gamma',true,16e8],['4','0','delta',true,8e8],['5','2','sub',true,15e8],['6','5','file.bin',false,15e8],['7','2','b.bin',false,13e8],['8','0','epsilon',false,2e8]];
 const base=Object.fromEntries(nodes.map(([id,parent,name,directory,bytes])=>[id,{id,parent,name,directory,bytes,kind:directory?'folder':'file',modified:'2026-11-03T00:00:00Z'}]));
 for(const node of Object.values(base))node.path=node.parent?base[node.parent].path.replace(/\/$/,'')+'/'+node.name:'C:/';
 const visible=node=>!fixture.missing.has(node.id)&&(!node.parent||visible(base[node.parent]));
 function withBytes(n){return {...n,bytes:n.directory&&Object.values(base).some(child=>child.parent===n.id)?Object.values(base).filter(child=>child.parent===n.id&&visible(child)).reduce((sum,child)=>sum+withBytes(child).bytes,0):n.bytes}}
 const inspect=()=>{const p=document.querySelector('.storage-tile[data-tile="3"]');if(p){const r=p.getBoundingClientRect();fixture.frames.push([performance.now(),r.x,r.y,r.width,r.height])}if(fixture.frames.length>1500)fixture.frames.shift();requestAnimationFrame(inspect)};requestAnimationFrame(inspect);
 new MutationObserver(()=>{if(document.querySelector('.storage-tree-loading')&&fixture.track)fixture.treeLoading++;if(document.querySelector('.storage-dash'))fixture.puffs++}).observe(document.body,{subtree:true,childList:true,attributes:true});
 window.chrome={webview:{addEventListener(t,fn){listeners.push(fn)},removeEventListener(){},postMessage(m){
  fixture.calls.push(m);let result={},delay=5;
  const sid='scan-local';
  if(m.method==='storage.status')result={deviceId:'local',isLocal:true,snapshot:{id:sid,root:'C:/',partial:true,entryLimitReached:true,accessDenied:2,skipped:3,bytes:withBytes(base[0]).bytes,count:8,created:'2026-11-03T00:00:00Z'}};
  if(m.method==='storage.query'){
   const n=base[m.params.nodeId],node=withBytes(n),children=Object.values(base).filter(child=>child.parent===node.id&&visible(child)).map(withBytes),crumbs=[];
   for(let x=node;x;x=x.parent?base[x.parent]:null)crumbs.unshift(withBytes(x));
   result={snapshotId:sid,node,crumbs,items:children,total:children.length,bytes:children.reduce((sum,child)=>sum+child.bytes,0),offset:0}; delay=fixture.track?130:5;
  }
  if(m.method==='storage.cleanup.jobs')result=JSON.parse(JSON.stringify(fixture.jobs));
  if(m.method==='storage.trash.list')result=fixture.trash.slice();
  if(m.method==='storage.trash.delete'){
   const job={id:'job-'+fixture.jobs.length,deviceId:'local',action:'delete',status:'running',targets:m.params.ids,total:m.params.ids.length,done:0,succeeded:0,failures:[],phase:'checking'};
   fixture.jobs.push(job);result={...job};
  }
  if(m.method==='storage.trash'||m.method==='storage.trash.restore'){
   const move=m.method==='storage.trash',ids=m.params.ids,job={id:'job-'+fixture.jobs.length,deviceId:'local',action:move?'move':'restore',snapshot:move?sid:null,status:'running',targets:ids,succeeded:0,failures:[]};
   fixture.jobs.push(job);result={...job};setTimeout(()=>{
    for(const id of ids){
     if(move&&fixture.failed.has(id)){job.failures.push({id,name:base[id].name,error:'test IPC failure'});fixture.failed.delete(id);continue;}
     if(move){fixture.missing.add(id);fixture.trash.push({...withBytes(base[id]),id:'held-'+id});}
     else{fixture.missing.delete(id.replace(/^held-/,''));fixture.trash=fixture.trash.filter(n=>n.id!==id);}
     job.succeeded++;
    }
    job.status=job.failures.length?(job.succeeded?'partial':'failed'):'completed';
   },160);
  }
  setTimeout(()=>listeners.forEach(fn=>fn({data:{id:m.id,ok:true,result}})),delay);
 }}};
`;
const html=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/ui.css"><style>:root{--bg:#171b23;--surface:#1b202a;--line:#3b4351;--text:#e8edf5;--muted:#9aa8b9;--accent:#83b6ff}body{font:14px 'Microsoft YaHei';color:var(--text);background:var(--bg)}</style><div id="root"></div><script>${fixture}</script><script src="/ui.js"></script>`;
const server=http.createServer(async(req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html)}try{res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':req.url.endsWith('.woff2')?'font/woff2':'text/javascript');res.end(await fs.readFile(path.join(req.url.startsWith('/fonts/')?path.join(root,'web/public'):out,req.url.slice(1))))}catch{res.statusCode=404;res.end()}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1180,height:840}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.getByRole('tab',{name:'空间分析'}).click();
 const tile=id=>page.locator(`.storage-map-content.settled > [data-tile="${id}"]`),tree=page.locator('.storage-folder-list');
 await tile('1').waitFor();await tree.getByRole('button',{name:'展开 beta'}).click();await tree.getByRole('button',{name:'展开 sub'}).click();await tree.getByRole('button',{name:'文件 file.bin'}).waitFor();
 await page.evaluate(()=>{fixture.track=true;fixture.frames.length=0});
 const move=async id=>{await tile(id).click({button:'right',force:true});await page.getByRole('menuitem',{name:'移入回收区'}).click();};
 await move('1');await tile('1').waitFor({state:'detached'});await page.waitForFunction(()=>document.querySelector('.storage-tile')?.getAnimations().length>0||[...document.querySelectorAll('.storage-tile')].some(el=>el.getAnimations().length));
 await move('4');await tile('4').waitFor({state:'detached'});await page.waitForFunction(()=>fixture.jobs.length===2&&fixture.jobs.every(job=>job.status==='completed'));
 await page.waitForTimeout(850);
 assert.equal(await tree.getByRole('button',{name:'文件 file.bin'}).isVisible(),true);
 const movement=await page.evaluate(()=>({loading:fixture.treeLoading,puffs:fixture.puffs,samples:new Set(fixture.frames.map(([_,...r])=>r.map(x=>x.toFixed(1)).join(','))).size}));
 assert.equal(movement.loading,0);assert(movement.puffs>0);assert(movement.samples>4);
 await page.evaluate(()=>fixture.failed.add('8'));await move('8');await tile('8').waitFor({state:'detached'});await tile('8').waitFor();
 await page.getByRole('button',{name:'回收区',exact:true}).click();const recycle=page.getByRole('dialog',{name:'AsterHub 回收区'});
 await recycle.getByRole('checkbox',{name:'选择 alpha'}).check();assert.match(await recycle.locator('.storage-recycle-selection').innerText(),/4\.0 GB/);
 await recycle.getByRole('checkbox',{name:'选择 delta'}).check();assert.match(await recycle.locator('.storage-recycle-selection').innerText(),/4\.8 GB/);
 await recycle.getByRole('button',{name:'恢复所选'}).click();await tile('1').waitFor();await tile('4').waitFor();
 await page.evaluate(()=>{fixtureReduce(true);fixture.puffs=0});await move('1');await tile('1').waitFor({state:'detached'});await page.waitForTimeout(450);assert.equal(await page.locator('.storage-dash').count(),0);
 await page.waitForFunction(()=>fixture.jobs.at(-1).status==='completed');
 await page.getByRole('button',{name:'回收区',exact:true}).click();await recycle.getByRole('checkbox',{name:'选择 alpha'}).check();
 await recycle.getByRole('button',{name:'删除所选'}).click();await page.getByRole('dialog',{name:'永久删除所选项目？'}).getByRole('button',{name:'永久删除',exact:true}).click();
 const progress=recycle.getByRole('progressbar');await progress.waitFor();assert.equal(await progress.getAttribute('aria-valuenow'),null);
 await page.waitForFunction(()=>fixture.jobs.at(-1).action==='delete');
 await page.evaluate(()=>Object.assign(fixture.jobs.at(-1),{phase:'deleting',innerTotal:10,innerDone:6}));
 await page.waitForFunction(()=>document.querySelector('.storage-recycle-progress [role="progressbar"]')?.getAttribute('aria-valuenow')==='60');
 await page.evaluate(()=>{const job=fixture.jobs.at(-1);Object.assign(job,{status:'completed',done:1,succeeded:1});fixture.trash=fixture.trash.filter(n=>!job.targets.includes(n.id));});
 await recycle.getByText('回收区为空').waitFor();await recycle.getByRole('button',{name:'完成',exact:true}).click();
 // A nested deletion changes all visible ancestors. A delayed pre-mutation
 // reply must not resurrect the item or put the expanded tree into loading.
 const treeButton=(name)=>tree.getByRole('button',{name,exact:true});
 const rowBytes=(name)=>treeButton(name).locator('small').innerText();
 await treeButton('文件夹 sub').click();await tile('6').waitFor();
 const drive=await tree.locator('[data-tree-node="0"] .storage-tree-folder').getAttribute('aria-label');
 assert.equal(await rowBytes('文件夹 sub'),'1.5 GB');assert.equal(await rowBytes('文件夹 beta'),'2.8 GB');
 const before=await rowBytes(drive);
 const scroll=await tree.evaluate(el=>{el.style.maxHeight='120px';el.scrollTop=38;return el.scrollTop});assert(scroll>0);
 await page.evaluate(()=>{fixture.treeLoading=0;fixture.track=true});
 await move('6');await tile('6').waitFor({state:'detached'});await page.waitForFunction(()=>fixture.jobs.at(-1).status==='completed');
 await page.waitForFunction(()=>document.querySelector('[data-tree-node="5"] small')?.innerText==='0 KB');
 assert.equal(await rowBytes('文件夹 beta'),'1.3 GB');assert.notEqual(await rowBytes(drive),before);
 assert.equal(await tree.evaluate(el=>el.scrollTop),scroll);
 assert.equal(await page.evaluate(()=>fixture.treeLoading),0);
 assert.equal(await tree.getByRole('button',{name:'收起 beta',exact:true}).getAttribute('aria-expanded'),'true');
 // Restore the same entry and verify byte totals from the authoritative page.
 await page.getByRole('button',{name:'回收区',exact:true}).click();await recycle.getByRole('checkbox',{name:'选择 file.bin'}).check();await recycle.getByRole('button',{name:'恢复所选'}).click();
 await tile('6').waitFor();assert.equal(await rowBytes('文件夹 beta'),'2.8 GB');assert.equal(await rowBytes(drive),before);
 await page.getByRole('tab',{name:'大文件清理'}).click();const notes=page.getByRole('button',{name:'扫描说明'});await notes.waitFor();await notes.press('Enter');const scan=page.getByRole('dialog',{name:'扫描说明'});assert.equal(await scan.getByRole('listitem').count(),3);await scan.getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(()=>fixtureLang('en'));await page.setViewportSize({width:625,height:820});await page.evaluate(()=>document.body.style.zoom='1.25');
 const footer=await page.locator('.storage-pagination').evaluate(el=>({height:el.offsetHeight,client:el.clientWidth,scroll:el.scrollWidth,children:[...el.children].map(child=>{const r=child.getBoundingClientRect();return r.top+r.height/2})}));
 assert(footer.scroll<=footer.client);assert(Math.max(...footer.children)-Math.min(...footer.children)<1);assert.deepEqual(errors,[]);
 await page.screenshot({path:path.join(out,'storage-cleanup-footer.png')});await fs.writeFile(path.join(out,'result.json'),JSON.stringify({movement,footer,pageErrors:errors},null,2));console.log('PASS storage cleanup movement, no tree reload, failed recovery, selected bytes, restore, reduced motion, actual deletion progress, compact scan notes');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
