'use strict';
// A single explicitly published installer, stored outside the application tree.
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { DATA_DIR } = require('./db');
const filename = build => 'BSHarmoniX-1.21.2-' + build + '-Windows-Setup.exe';
// The manifest is updated only with verified installer metadata. Activation
// markers for earlier builds survive updates and provide the rollback target.
function release(build,sha256,size) {
  return { build, sha256, size, filename: filename(build),
    file: path.join(DATA_DIR, 'downloads', filename(build)),
    url: '/downloads/' + filename(build),
    marker: path.join(DATA_DIR, 'harmonix-release', 'approved-build-' + build) };
}
const release51 = release(51, '90ebc9c9b53ef8a1f06a984791ea6b947b64cf969280f4c49ea9c81d7bbb861d', 112655325);
const release52 = release(52, '8736a5213deff5534fb4e6e2f2fa8e8fc6c85219c819fce18061825176e9ffe8', 112655641);
const release56 = release(56, '93a9e99bbd2f66e459d28a8d077bb9e8fc3eee37ff2d87187737411bd30bcdf3', 112660733);
const release58 = release(58, '0353581ba4f8d982f234f1455520525914d208815a0e500376fc273cfcd17fbf', 112663166);
const releases = [release51,release52,release56,release58];
const approved = releases[releases.length-1];
const previous = { build: 49, name: filename(49), file: path.join(DATA_DIR,'downloads',filename(49)), url: '/downloads/' + filename(49) };
function current(excludedBuild) {
  for (const r of [...releases].reverse()) {
    if (r.build === excludedBuild) continue;
    try {
      const next = fs.lstatSync(r.file);
      const st = fs.lstatSync(r.marker);
      if (next.isFile() && next.size === r.size &&
          st.isFile() && st.size <= 66 && fs.readFileSync(r.marker,'ascii').trim() === r.sha256) {
        return { build: r.build, name: r.filename, file: r.file, url: r.url };
      }
    } catch {}
  }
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
module.exports = { available, serve, release51, release52, release56, release58, approved, previous, current, get URL(){return current().url}, get FILE(){return current().file}, get BUILD(){return current().build} };
