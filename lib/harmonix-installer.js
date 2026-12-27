'use strict';
// A single admin-published Windows installer and a single private rollback copy.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { HttpError, send } = require('./http');

const API = '/api/admin/harmonix-installer';
const MAX_BYTES = 160 * 1024 * 1024;

function checkMutation(req) {
  const scheme = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const fetchSite = req.headers['sec-fetch-site'];
  if (!req.headers.host || req.headers.origin !== scheme + '://' + req.headers.host ||
      (fetchSite !== undefined && fetchSite !== 'same-origin')) {
    throw new HttpError(403, 'Запрос с чужого сайта');
  }
}

async function regularStat(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) throw new HttpError(409, 'Путь установщика не является обычным файлом');
    return stat.size > 0 ? stat : null;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function validatePE(handle, size) {
  const invalid = () => new HttpError(422, 'Файл не является подходящим установщиком Windows (.exe)');
  const read = async (position, length) => {
    if (position + length > size) throw invalid();
    const b = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await handle.read(b, offset, length - offset, position + offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    return b;
  };
  const dos = await read(0, 64);
  if (dos.readUInt16LE(0) !== 0x5a4d) throw invalid();
  const peOffset = dos.readUInt32LE(60);
  if (peOffset < 64 || peOffset > 1024 * 1024) throw invalid();
  const pe = await read(peOffset, 24);
  if (pe.readUInt32LE(0) !== 0x4550) throw invalid();
  const machine = pe.readUInt16LE(4), sections = pe.readUInt16LE(6), optSize = pe.readUInt16LE(20), flags = pe.readUInt16LE(22);
  const mz32 = machine === 0x14c;
  if ((!mz32 && machine !== 0x8664 && machine !== 0xaa64) || sections < 1 || sections > 96 ||
      optSize < (mz32 ? 96 : 112) || optSize > 4096 || !(flags & 2) || (flags & 0x2000)) throw invalid();
  const opt = await read(peOffset + 24, optSize);
  if (opt.readUInt16LE(0) !== (mz32 ? 0x10b : 0x20b)) throw invalid();
  const entry = opt.readUInt32LE(16), imageSize = opt.readUInt32LE(56), headerSize = opt.readUInt32LE(60), subsystem = opt.readUInt16LE(68);
  const tableOffset = peOffset + 24 + optSize, tableSize = sections * 40;
  if ((subsystem !== 2 && subsystem !== 3) || headerSize < tableOffset + tableSize || headerSize > size || !entry || entry >= imageSize) throw invalid();
  const table = await read(tableOffset, tableSize);
  let entryFound = false;
  for (let i = 0; i < tableSize; i += 40) {
    const va = table.readUInt32LE(i + 12), rawSize = table.readUInt32LE(i + 16), raw = table.readUInt32LE(i + 20);
    const isExec = table.readUInt32LE(i + 36) & 0x20000000;
    if (rawSize && (raw < headerSize || raw + rawSize > size)) throw invalid();
    if (isExec && entry >= va && entry - va < rawSize) entryFound = true;
  }
  if (!entryFound) throw invalid();
}

function createInstallerAdmin({ file, downloadUrl, maxBytes = MAX_BYTES, release, current }) {
  // Adjacent to downloads, outside both the site's public tree and downloads.
  const privateDir = path.join(path.dirname(path.dirname(file)), 'harmonix-release');
  const rollbackFile = path.join(privateDir, 'previous.exe');
  const temp = () => path.join(privateDir, randomUUID() + '.tmp');
  let writing = false; // The CRM HTTP server runs as a single Node process.

  async function status() {
    if (release) {
      const now = current();
      const [active, previous] = await Promise.all([regularStat(now.file), regularStat(current(release.build).file)]);
      return { available: !!active, size: active?.size ?? 0, updatedAt: active?.mtime.toISOString() ?? null,
        downloadUrl: now.url, maxBytes, canRollback: now.build === release.build && !!previous,
        allowedBuild: release.build, allowedSize: release.size };
    }
    const [active, previous] = await Promise.all([regularStat(file), regularStat(rollbackFile)]);
    return { available: !!active, size: active?.size ?? 0, updatedAt: active?.mtime.toISOString() ?? null,
      downloadUrl, maxBytes, canRollback: !!previous };
  }

  async function preparePrivateDir() {
    await fs.mkdir(privateDir, { mode: 0o700, recursive: true });
    const stat = await fs.lstat(privateDir);
    if (!stat.isDirectory() || (stat.mode & 0o077)) throw new Error('Installer staging directory must be private (0700)');
  }

  async function mutate(fn) {
    if (writing) throw new HttpError(409, 'Установщик уже обновляется. Повторите после завершения.');
    writing = true;
    try {
      await preparePrivateDir();
      await fn();
      return await status();
    } catch (e) {
      if (e.code === 'ENOSPC' || e.code === 'EDQUOT') throw new HttpError(507, 'На сервере недостаточно места для обновления установщика');
      throw e;
    } finally { writing = false; }
  }

  // Keep the new bytes private until validation is complete. Hard links avoid a
  // second full copy; renaming on the same filesystem swaps the public inode.
  async function publish(staged) {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o755 });
    if (!await regularStat(file)) {
      await fs.rename(staged, file);
      return;
    }
    const displaced = temp(), prior = temp();
    let backupChanged = false;
    try {
      await fs.link(file, displaced);
      const hadRollback = !!await regularStat(rollbackFile);
      if (hadRollback) await fs.link(rollbackFile, prior);
      await fs.rename(displaced, rollbackFile);
      backupChanged = true;
      try {
        await fs.rename(staged, file);
      } catch (e) {
        if (hadRollback) await fs.rename(prior, rollbackFile);
        else await fs.rm(rollbackFile, { force: true });
        backupChanged = false;
        throw e;
      }
    } finally {
      // Preserve the saved backup on abnormal failures to restore it.
      await fs.rm(displaced, { force: true }).catch(() => {});
      if (!backupChanged || !await fs.stat(staged).then(() => true, () => false)) {
        await fs.rm(prior, { force: true }).catch(() => {});
      }
    }
  }

  async function publishRelease(staged) {
    // The verified, numbered EXE is never visible under the previous name.
    await fs.mkdir(path.dirname(release.file), { recursive: true, mode: 0o755 });
    const mk = temp();
    try {
      await fs.writeFile(mk, release.sha256+'\n', {mode:0o600, flag:'wx'});
      // A marker may already be active after a repeat upload. Both old and
      // new staged bytes are the identical approved build.
      await fs.rename(staged, release.file);
      await fs.rename(mk, release.marker);
    } finally { await fs.rm(mk,{force:true}).catch(()=>{}); }
  }

  async function upload(req, sha256) {
    if (release && sha256 !== release.sha256) throw new HttpError(422, 'Разрешена только проверенная сборка №'+release.build);

    const staged = temp();
    let handle;
    try {
      handle = await fs.open(staged, 'wx+', 0o600);
      const hash = createHash('sha256');
      let size = 0;
      // Do not destroy the HTTP request on an early size check; allow sending 413.
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if (size + chunk.length > maxBytes) throw new HttpError(413, 'Файл превышает допустимый размер');
        hash.update(chunk);
        for (let offset = 0; offset < chunk.length;) {
          const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset, size + offset);
          if (!bytesWritten) throw new Error('Short installer write');
          offset += bytesWritten;
        }
        size += chunk.length;
      }
      if (!req.complete) throw new HttpError(400, 'Загрузка установщика прервана');
      if (hash.digest('hex') !== sha256) throw new HttpError(422, 'Контрольная сумма SHA-256 не совпадает');
      if (release && size !== release.size) throw new HttpError(422, 'Размер сборки не совпадает');
      await validatePE(handle, size);
      await handle.chmod(0o644);
      await handle.sync();
      await handle.close();
      handle = null;
      if (release) await publishRelease(staged);
      else await publish(staged);
    } finally {
      if (handle) await handle.close().catch(() => {});
      await fs.rm(staged, { force: true }).catch(() => {});
    }
  }

  async function rollback() {
    if (release) {
      if (current().build !== release.build || !await regularStat(current(release.build).file)) throw new HttpError(409, 'Предыдущего установщика для восстановления нет');
      // Keep all numbered files and earlier activation markers; remove only the latest marker.
      await fs.unlink(release.marker);
      return;
    }
    if (!await regularStat(rollbackFile)) throw new HttpError(409, 'Предыдущего установщика для восстановления нет');
    const staged = temp();
    try {
      await fs.link(rollbackFile, staged);
      await publish(staged);
    } finally { await fs.rm(staged, { force: true }).catch(() => {}); }
  }

  return async function handleInstaller(req, res, pathname, user) {
    if (pathname !== API && pathname !== API + '/rollback') return false;
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') res.setHeader('Connection', 'close');
    if (!user) throw new HttpError(401, 'Требуется вход');
    if (user.role !== 'admin') throw new HttpError(403, 'Недостаточно прав');
    if (req.method === 'GET' && pathname === API) { send(res, 200, await status()); return true; }
    checkMutation(req);
    if (req.method === 'PUT' && pathname === API) {
      if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-encoding']) {
        throw new HttpError(415, 'Ожидается бинарный файл без дополнительного кодирования');
      }
      const sha256 = req.headers['x-installer-sha256'];
      if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256)) {
        throw new HttpError(400, 'Укажите контрольную сумму SHA-256 файла');
      }
      const length = req.headers['content-length'];
      if (length !== undefined && Number(length) > maxBytes) throw new HttpError(413, 'Файл превышает допустимый размер');
      send(res, 200, await mutate(() => upload(req, sha256.toLowerCase())));
      return true;
    }
    if (req.method === 'POST' && pathname === API + '/rollback') {
      if (req.headers['x-installer-action'] !== 'rollback') throw new HttpError(400, 'Подтвердите восстановление установщика');
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) > 0) throw new HttpError(400, 'Восстановление не принимает файл');
      send(res, 200, await mutate(rollback));
      return true;
    }
    throw new HttpError(405, 'Метод не поддерживается');
  };
}

module.exports = { createInstallerAdmin, MAX_BYTES };
