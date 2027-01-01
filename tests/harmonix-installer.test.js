'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createHash, randomUUID } = require('node:crypto');

const API = '/api/admin/harmonix-installer';
const MAX_BYTES = 160 * 1024 * 1024;
const hash = (b) => createHash('sha256').update(b).digest('hex');
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function eventually(fn, message) {
  for (let n = 0; n < 100; n++) { if (await fn()) return; await wait(20); }
  throw new Error(message);
}
// Small valid PE structure, never executed by the test or server.
function installer(version) {
  const b = Buffer.alloc(1024);
  b.write('MZ', 0); b.writeUInt32LE(128, 60);
  b.writeUInt32LE(0x4550, 128); b.writeUInt16LE(0x14c, 132);
  b.writeUInt16LE(1, 134); b.writeUInt16LE(224, 148); b.writeUInt16LE(0x102, 150);
  const optional = 152;
  b.writeUInt16LE(0x10b, optional); b.writeUInt32LE(4096, optional + 16);
  b.writeUInt32LE(8192, optional + 56); b.writeUInt32LE(512, optional + 60); b.writeUInt16LE(2, optional + 68);
  const section = optional + 224;
  b.write('.text', section); b.writeUInt32LE(512, section + 8); b.writeUInt32LE(4096, section + 12);
  b.writeUInt32LE(512, section + 16); b.writeUInt32LE(512, section + 20); b.writeUInt32LE(0x60000020, section + 36);
  b.writeUInt8(version, 512);
  return b;
}

test('installer uploads through actual CRM login, transport and fixed public URL', { timeout: 25_000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crm-installer-test-'));
  const probe = http.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const password = randomUUID();
  const preload = path.join(dir,'legacy-fixture.cjs');
  await fs.writeFile(preload,`const mod=require(${JSON.stringify(path.join(__dirname,'../lib/harmonix-installer.js'))});
    const orig=mod.createInstallerAdmin;
    mod.createInstallerAdmin=o=>orig({...o,release:undefined,current:undefined});`);
  const server = spawn(process.execPath, ['--require',preload,'server.js'], { cwd: path.join(__dirname, '..'),
    env: { PATH: process.env.PATH, CRM_DATA: dir, ADMIN_PASSWORD: password, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(server, 'exit');
  let errorLog = '';
  server.stdout.resume();
  server.stderr.on('data', x => { errorLog += String(x); });
  t.after(async () => {
    server.kill();
    await exited;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const call = (url, opts = {}) => fetch(origin + url, opts);
  const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await eventually(async () => { try { return (await call(API)).status === 401; } catch { return false; } }, 'CRM startup failed: ' + errorLog);
  async function login(login) {
    const res = await call('/api/login', json({ login, password }));
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  }
  const admin = await login('admin');
  const users = [];
  for (const role of ['manager', 'master', 'senior']) {
    const opts = json({ login: role, password, name: role, role });
    opts.headers.Cookie = admin;
    assert.equal((await call('/api/users', opts)).status, 200);
    users.push(await login(role));
  }
  const old = installer(1), next = installer(2);
  const api = (opts = {}, cookie = admin) => call(API, { ...opts, headers: { Cookie: cookie, ...opts.headers } });
  const upload = (bytes, headers = {}, cookie = admin) => api({ method: 'PUT', body: bytes,
    headers: { Origin: origin, 'Content-Type': 'application/octet-stream', 'X-Installer-SHA256': hash(bytes), ...headers } }, cookie);
  const rollback = (headers = {}, cookie = admin) => call(API + '/rollback', { method: 'POST',
    headers: { Origin: origin, Cookie: cookie, 'X-Installer-Action': 'rollback', ...headers } });

  assert.equal((await call(API)).status, 401);
  assert.equal((await call(API, { method: 'PUT', body: old })).status, 401);
  for (const user of users) {
    assert.equal((await api({}, user)).status, 403);
    assert.equal((await upload(old, {}, user)).status, 403);
    assert.equal((await rollback({}, user)).status, 403);
  }
  const empty = await (await api()).json();
  assert.equal(empty.available, false);
  assert.equal(empty.maxBytes, MAX_BYTES);
  assert.equal(empty.canRollback, false);
  assert.equal((await rollback()).status, 409);
  assert.equal((await upload(old, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await upload(old, { Origin: origin.replace('http:', 'https:') })).status, 403);
  assert.equal((await upload(old, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.equal((await upload(old, { 'X-Forwarded-Proto': 'https' })).status, 403);
  assert.equal((await upload(old, { 'X-Installer-SHA256': '' })).status, 400);
  assert.equal((await upload(old, { 'Content-Type': 'application/json' })).status, 415);
  assert.equal((await upload(old, { 'Content-Encoding': 'gzip' })).status, 415);
  assert.equal((await rollback({ 'X-Installer-Action': '' })).status, 400);
  const oversized = await new Promise((resolve, reject) => {
    const r = http.request(origin + API, { method: 'PUT', headers: { Cookie: admin, Origin: origin,
      'Content-Length': MAX_BYTES + 1, 'Content-Type': 'application/octet-stream', 'X-Installer-SHA256': hash(old) } }, q => { q.resume(); resolve(q.statusCode); });
    r.on('error', reject); r.flushHeaders();
  });
  assert.equal(oversized, 413);
  assert.equal((await upload(old)).status, 200);
  assert.deepEqual(Buffer.from(await (await call(empty.downloadUrl)).arrayBuffer()), old);
  assert.equal((await upload(next, { 'X-Installer-SHA256': hash(old) })).status, 422);
  const invalid = Buffer.from(next);
  invalid.writeUInt32LE(0x00ffffff, 60);
  assert.equal((await upload(invalid)).status, 422);
  assert.deepEqual(Buffer.from(await (await call(empty.downloadUrl)).arrayBuffer()), old);

  const privateDir = path.join(dir, 'harmonix-release');
  let resolveUpload;
  const completed = new Promise(resolve => { resolveUpload = resolve; });
  const parked = http.request(origin + API, { method: 'PUT', headers: { Cookie: admin, Origin: origin,
    'Content-Type': 'application/octet-stream', 'X-Installer-SHA256': hash(next) } }, q => { q.resume(); resolveUpload(q.statusCode); });
  parked.on('error', () => resolveUpload(0));
  parked.write(next.subarray(0, 128));
  await eventually(async () => (await fs.readdir(privateDir)).some(f => f.endsWith('.tmp')), 'upload did not open a private file');
  assert.equal((await upload(next)).status, 409);
  assert.deepEqual(Buffer.from(await (await call(empty.downloadUrl)).arrayBuffer()), old);
  parked.end(next.subarray(128)); assert.equal(await completed, 200);
  const stopped = http.request(origin + API, { method: 'PUT', headers: { Cookie: admin, Origin: origin,
    'Content-Type': 'application/octet-stream', 'X-Installer-SHA256': hash(old) } });
  stopped.on('error', () => {});
  stopped.write(old.subarray(0, 128));
  await eventually(async () => (await fs.readdir(privateDir)).some(f => f.endsWith('.tmp')), 'second upload did not stage');
  stopped.destroy();
  await eventually(async () => !(await fs.readdir(privateDir)).some(f => f.endsWith('.tmp')), 'interrupted upload left a temporary file');

  const full = await (await api()).json();
  assert.equal(full.downloadUrl, empty.downloadUrl);
  assert.equal(full.size, next.length);
  assert.equal(full.available, true);
  assert.equal(full.canRollback, true);
  assert.deepEqual(Buffer.from(await (await call(empty.downloadUrl)).arrayBuffer()), next);
  assert.deepEqual(await fs.readFile(path.join(privateDir, 'previous.exe')), old);
  assert.equal((await call('/downloads/previous.exe')).status, 404);
  assert.equal((await call('/harmonix-release/previous.exe')).status, 404);
  assert.equal((await rollback({ Origin: 'http://other.invalid' })).status, 403);
  assert.equal((await rollback()).status, 200);
  assert.deepEqual(Buffer.from(await (await call(empty.downloadUrl)).arrayBuffer()), old);
  assert.deepEqual(await fs.readdir(privateDir), ['previous.exe']);
});

test('chunked stream is bounded even when Content-Length is missing', async (t) => {
  const { createInstallerAdmin } = require('../lib/harmonix-installer');
  const { send } = require('../lib/http');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crm-installer-bounded-'));
  const handler = createInstallerAdmin({ file: path.join(dir, 'downloads', 'setup.exe'), downloadUrl: '/downloads/setup.exe', maxBytes: 512 });
  const server = http.createServer(async (req, res) => {
    try { await handler(req, res, API, { role: 'admin' }); } catch (e) { send(res, e.status || 500, { error: e.message }); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const bytes = installer(1);
  const code = await new Promise((resolve, reject) => {
    const req = http.request(origin + API, { method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/octet-stream',
      'X-Installer-SHA256': hash(bytes) } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.write(bytes.subarray(0, 256)); req.end(bytes.subarray(256));
  });
  assert.equal(code, 413);
  assert.deepEqual(await fs.readdir(path.join(dir, 'harmonix-release')), []);
  assert.equal((await (await fetch(origin + API)).json()).available, false);
});

test('numbered release publishes only approved bytes via actual CRM admin, and rolls back', { timeout: 25_000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crm-installer-test-'));
  const probe = http.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const password = randomUUID();
  const old=installer(1), next=installer(2);
  const legacy=installer(0);
  const oldName='BSHarmoniX-1.21.2-52-Windows-Setup.exe';
  const nextName=oldName.replace('-52-','-58-');
  await fs.mkdir(path.join(dir,'downloads'));
  await fs.writeFile(path.join(dir,'downloads',oldName),old);
  await fs.writeFile(path.join(dir,'downloads',oldName.replace('-52-','-49-')),legacy);
  await fs.mkdir(path.join(dir,'harmonix-release'),{mode:0o700});
  await fs.writeFile(path.join(dir,'harmonix-release','approved-build-52'),hash(old));
  const preload=path.join(dir,'release-fixture.cjs');
  await fs.writeFile(preload,`const {release52:r,release58:n}=require(${JSON.stringify(path.join(__dirname,'../lib/harmonix-download.js'))});
   r.size=${old.length};r.sha256=${JSON.stringify(hash(old))};
   n.size=${next.length};n.sha256=${JSON.stringify(hash(next))};`);
  const server = spawn(process.execPath, ['--require',preload,'server.js'], { cwd: path.join(__dirname, '..'),
    env: { PATH: process.env.PATH, CRM_DATA: dir, ADMIN_PASSWORD: password, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(server, 'exit');
  let errorLog = '';
  server.stdout.resume();
  server.stderr.on('data', x => { errorLog += String(x); });
  t.after(async () => {
    server.kill();
    await exited;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const call = (url, opts = {}) => fetch(origin + url, opts);
  const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await eventually(async () => { try { return (await call(API)).status === 401; } catch { return false; } }, 'CRM startup failed: ' + errorLog);
  async function login(login) {
    const res = await call('/api/login', json({ login, password }));
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  }
  const admin = await login('admin');
  const users = [];
  for (const role of ['manager', 'master', 'senior']) {
    const opts = json({ login: role, password, name: role, role });
    opts.headers.Cookie = admin;
    assert.equal((await call('/api/users', opts)).status, 200);
    users.push(await login(role));
  }
  const api=(method='GET',body,headers={},cookie=admin)=>call(API,{method,body,headers:{Cookie:cookie,...headers}});
  const upload=(bytes,headers={},cookie=admin)=>api('PUT',bytes,{Origin:origin,'Content-Type':'application/octet-stream','X-Installer-SHA256':hash(bytes),...headers},cookie);
  const oldUrl='/downloads/'+oldName,newUrl='/downloads/'+nextName;
  const assertActive=async(build,bytes)=>{
    const info=await (await api()).json();
    const url=build===52?oldUrl:newUrl;
    assert.equal(info.downloadUrl,url);
    assert.equal(info.allowedBuild,58);
    assert.equal(info.canRollback,build===58);
    const page=await (await call('/bs-harmonix')).text();
    assert.ok(page.includes(url)); assert.ok(page.includes('сборка №'+build));
    const file=await call(url);
    assert.ok(file.headers.get('content-disposition').includes(build===52?oldName:nextName));
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
  };
  await assertActive(52,old);
  // Even a correctly sized new file does not publish without the approval marker.
  await fs.writeFile(path.join(dir,'downloads',nextName),Buffer.alloc(next.length));
  await fs.writeFile(path.join(dir,'harmonix-release','approved-build-58'),'incorrect-marker');
  await assertActive(52,old);
  assert.equal((await call(newUrl)).status,404);
  assert.equal((await call(API)).status,401);
  for(const user of users)assert.equal((await upload(next,{},user)).status,403);
  assert.equal((await upload(next,{Origin:'https://other.invalid'})).status,403);
  assert.equal((await upload(old)).status,422);
  assert.equal((await upload(old,{'X-Installer-SHA256':hash(next)})).status,422);
  await assertActive(52,old);
  assert.equal((await upload(next)).status,200);
  await assertActive(58,next);
  assert.equal((await call(oldUrl)).status,404);
  assert.deepEqual(await fs.readFile(path.join(dir,'downloads',oldName)),old);
  assert.equal((await upload(old)).status,422);
  await assertActive(58,next);
  assert.equal((await upload(next)).status,200);
  await assertActive(58,next);
  assert.equal((await call(API+'/rollback',{method:'POST',headers:{Cookie:admin,Origin:origin,'X-Installer-Action':'rollback'}})).status,200);
  await assertActive(52,old);
  assert.equal((await call(newUrl)).status,404);
  assert.equal((await upload(next)).status,200);
  await assertActive(58,next);
  assert.deepEqual(await fs.readFile(path.join(dir,'downloads',oldName.replace('-52-','-49-'))),legacy);
  assert.deepEqual(await fs.readFile(path.join(dir,'downloads',oldName)),old);
});
