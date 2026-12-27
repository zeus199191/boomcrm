'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

for(const build of [49,51]) test('build '+build+' carbon storefront serves all divisions, images, preserved pages and accepts a local CRM lead', {timeout:30000}, async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'crm-carbon-test-'));
  const installer='BSHarmoniX-1.21.2-'+build+'-Windows-Setup.exe';
  await fs.mkdir(path.join(dir,'downloads'));
  await fs.writeFile(path.join(dir,'downloads',installer),Buffer.from('synthetic test installer; not executable'));
  if(build===51){
    // Sparse fixture: model the size of the approved file without storing an EXE.
    await fs.truncate(path.join(dir,'downloads',installer),112655325);
    await fs.mkdir(path.join(dir,'harmonix-release'));
    await fs.writeFile(path.join(dir,'harmonix-release','approved-build-51'),'90ebc9c9b53ef8a1f06a984791ea6b947b64cf969280f4c49ea9c81d7bbb861d');
  }
  const probe = http.createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const server=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),env:{PATH:process.env.PATH,CRM_DATA:dir,ADMIN_PASSWORD:randomUUID(),PORT:String(port),HOST:'127.0.0.1'},stdio:['ignore','pipe','pipe']});
  const exited=once(server,'exit');
  let errorLog='';
  server.stdout.resume();
  server.stderr.on('data',x=>{errorLog+=x});
  t.after(async()=>{server.kill();await exited;await fs.rm(dir,{recursive:true,force:true})});
  const call=(url,options)=>fetch(origin+url,options);
  let ok=false;
  for(let i=0;i<100;i++){try{ok=(await call('/')).ok}catch{}if(ok)break;await new Promise(r=>setTimeout(r,25))}
  assert.ok(ok,errorLog);
  const pages={};
  for(const route of ['/','/uslugi','/avtozvuk','/signalizacii','/raboty','/otzyvy','/kontakty','/bs-harmonix']){
    const res=await call(route);assert.equal(res.status,200,route);pages[route]=await res.text();
  }
  for(const route of ['/','/uslugi']){
    assert.equal((pages[route].match(/class="carbon-card"/g)||[]).length,24);
    for(const division of ['audio','security','detailing','print'])assert.ok(pages[route].includes('id="bs-'+division+'"'));
  }
  assert.equal((pages['/avtozvuk'].match(/class="carbon-card"/g)||[]).length,7);
  assert.equal((pages['/signalizacii'].match(/class="carbon-card"/g)||[]).length,5);
  for(const route of ['/','/bs-harmonix'])assert.equal((pages[route].match(/H0[1-4]-BS-HarmoniX-[^"]+\.webp/g)||[]).length,4);
  assert.equal((pages['/kontakty'].match(/name="svc"/g)||[]).length,9);
  assert.ok(pages['/bs-harmonix'].includes(installer));
  assert.ok(pages['/bs-harmonix'].includes('сборка №'+build));
  const download=await call('/downloads/'+installer,{method:'HEAD'});assert.equal(download.status,200);assert.ok(download.headers.get('content-disposition').includes(installer));
  assert.equal((await call('/downloads/BSHarmoniX-1.21.2-Windows-Setup.exe',{method:'HEAD'})).status,404);
  const images=[...new Set(Object.values(pages).flatMap(s=>Array.from(s.matchAll(/src="(\/img\/carbon\/[^"]+\.webp)"/g),m=>m[1])))];
  assert.ok(images.length>=34,images.length);
  for(const img of images){const res=await call(img);assert.equal(res.status,200,img);assert.match(res.headers.get('content-type'),/image\/webp/);assert.ok((await res.arrayBuffer()).byteLength>1000,img)}
  assert.equal((await call('/carbon.css')).status,200);
  const body={name:'Local synthetic CRM test',phone:'+70000000000',car:'Test vehicle',services:['Защитная плёнка','Детейлинг','3D-печать'],message:'Интересует: Антигравийная плёнка',agree:true,utm_source:'test'};
  const res=await call('/api/public/site-lead',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
  assert.equal(res.status,200);
  const result=await res.json();assert.ok(result.ok&&result.id);
  const db=new DatabaseSync(path.join(dir,'crm.sqlite'),{readOnly:true});
  try{const lead=db.prepare('SELECT * FROM leads WHERE id=?').get(result.id);assert.equal(lead.name,body.name);assert.equal(lead.status,'new');assert.equal(lead.source,'Сайт · test');assert.ok(lead.message.includes(body.services.join(', ')));assert.ok(lead.message.includes(body.message));}finally{db.close()}
});
