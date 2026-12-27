'use strict';
// A single explicitly published installer, stored outside the application tree.
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { DATA_DIR } = require('./db');
const filename = build => 'BSHarmoniX-1.21.2-' + build + '-Windows-Setup.exe';
// Select only a fully staged regular release on startup; keep the prior
// download and matching label if the CRM update precedes the upload.
const next = fs.lstatSync(path.join(DATA_DIR, 'downloads', filename(51)), { throwIfNoEntry: false });
const marker = path.join(DATA_DIR, 'harmonix-release', 'approved-build-51');
const expected = '90ebc9c9b53ef8a1f06a984791ea6b947b64cf969280f4c49ea9c81d7bbb861d';
function marked() {
  try {
    const st = fs.lstatSync(marker);
    return st.isFile() && st.size <= 66 && fs.readFileSync(marker, 'ascii').trim() === expected;
  } catch { return false; }
}
const BUILD = next?.isFile() && next.size === 112655325 && marked() ? 51 : 49;
const NAME = filename(BUILD);
const URL = '/downloads/' + NAME;
const FILE = path.join(DATA_DIR, 'downloads', NAME);
function available() {
  try { const s = fs.statSync(FILE); return s.isFile() && s.size > 0; } catch { return false; }
}
function serve(req, res, pathname) {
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
module.exports = { available, serve, URL, FILE, BUILD };
