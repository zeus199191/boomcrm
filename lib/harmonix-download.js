'use strict';
// A single explicitly published installer, stored outside the application tree.
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { DATA_DIR } = require('./db');
const filename = build => 'BSHarmoniX-1.21.2-' + build + '-Windows-Setup.exe';
const release51 = {
  build: 51,
  sha256: '90ebc9c9b53ef8a1f06a984791ea6b947b64cf969280f4c49ea9c81d7bbb861d',
  size: 112655325,
  filename: filename(51),
  file: path.join(DATA_DIR, 'downloads', filename(51)),
  url: '/downloads/' + filename(51),
  marker: path.join(DATA_DIR, 'harmonix-release', 'approved-build-51'),
};
const previous = { build: 49, name: filename(49), file: path.join(DATA_DIR,'downloads',filename(49)), url: '/downloads/' + filename(49) };
function current() {
  try {
    const next = fs.lstatSync(release51.file);
    const st = fs.lstatSync(release51.marker);
    if (next.isFile() && next.size === release51.size &&
        st.isFile() && st.size <= 66 && fs.readFileSync(release51.marker, 'ascii').trim() === release51.sha256) {
      return { build: 51, name: release51.filename, file: release51.file, url: release51.url };
    }
  } catch {}
  return previous;
}
function available() {
  try { const s = fs.statSync(current().file); return s.isFile() && s.size > 0; } catch { return false; }
}
function serve(req, res, pathname) {
  const {name: NAME, file: FILE, url: URL} = current();
  if (pathname !== URL || !['GET', 'HEAD'].includes(req.method)) return false;
  let fd;
  try { fd = fs.openSync(FILE, 'r'); } catch { return false; }
  let stat;
  try { stat = fs.fstatSync(fd); } catch (e) { fs.closeSync(fd); throw e; }
  if (!stat.isFile() || !stat.size) { fs.closeSync(fd); return false; }
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="' + NAME + '"',
    'Content-Length': stat.size,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, no-cache',
  });
  if (req.method === 'HEAD') { fs.closeSync(fd); res.end(); }
  else pipeline(fs.createReadStream(FILE, { fd, autoClose: true }), res, () => {});
  return true;
}
module.exports = { available, serve, release51, previous, current, get URL(){return current().url}, get FILE(){return current().file}, get BUILD(){return current().build} };
