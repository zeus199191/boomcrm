'use strict';
// A single explicitly published installer, stored outside the application tree.
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { DATA_DIR } = require('./db');
const NAME = 'BSHarmoniX-1.21.2-49-Windows-Setup.exe';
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
module.exports = { available, serve, URL, FILE };
