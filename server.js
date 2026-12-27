'use strict';
// CRM «Бумсистем» — сервер. Запуск: node server.js
const http = require('node:http');
const path = require('node:path');
const { readBody, parseCookies, send, serveStatic, HttpError } = require('./lib/http');
const watchdog = require('./lib/watchdog');
// Часовой пояс студии — Иркутск (влияет на даты в базе, сводки и печать)
process.env.TZ = process.env.CRM_TZ || 'Asia/Irkutsk';
const { get } = require('./lib/db');
const auth = require('./lib/auth');
const { router, loadOrder, contractorLedger, statement, botHandlers } = require('./lib/api');
const print = require('./lib/print');
const tg = require('./lib/telegram');
const harmonixDownload = require('./lib/harmonix-download');
const handleInstaller = require('./lib/harmonix-installer').createInstallerAdmin({ file: harmonixDownload.previous.file, downloadUrl: harmonixDownload.previous.url, release: harmonixDownload.release51, current: harmonixDownload.current });

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const staticHandler = serveStatic(path.join(__dirname, 'public'));

// Первый запуск: создаём администратора
if (get('SELECT COUNT(*) n FROM users').n === 0) {
  const pw = process.env.ADMIN_PASSWORD || require('node:crypto').randomBytes(6).toString('base64url');
  require('./lib/db').run("INSERT INTO users(login,name,role,pass_hash) VALUES('admin','Администратор','admin',?)", auth.hashPassword(pw));
  console.log('==============================================');
  console.log(' Создан администратор:  логин admin');
  console.log(' Пароль:               ' + pw);
  console.log('==============================================');
  require('node:fs').writeFileSync(path.join(require('./lib/db').DATA_DIR, 'FIRST_ADMIN_PASSWORD.txt'), `login: admin\npassword: ${pw}\n`, { mode: 0o600 });
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-API-Key' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const isPublic = pathname.startsWith('/api/public/');
  const wd = watchdog.track(req, pathname); res.on('close', wd.end);
  try {
    if (isPublic) for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    if (req.method === 'OPTIONS') return send(res, 204, '');

    const cookies = parseCookies(req);
    const user = auth.userFromToken(cookies.sid);
    if (user) wd.set('u', user.name);
    if (user && user.renewed) res.setHeader('Set-Cookie', `sid=${cookies.sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${auth.SESSION_DAYS * 86400}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);

    // Печатные формы
    const pm = /^\/print\/order\/(\d+)\/(naryad|act|warranty|accept|estimate)$/.exec(pathname);
    if (pm) {
      if (!user) { res.writeHead(302, { Location: '/' }); return res.end(); }
      if (user.role === 'master') throw new HttpError(403, 'Недостаточно прав');
      const o = loadOrder(+pm[1]);
      return send(res, 200, print.render(o, pm[2]), { 'Content-Type': 'text/html; charset=utf-8' });
    }

    const wp = /^\/print\/warranty\/(\d+)\/(accept|supplier)$/.exec(pathname);
    if (wp) {
      if (!user) { res.writeHead(302, { Location: '/' }); return res.end(); }
      if (user.role === 'master') throw new HttpError(403, 'Недостаточно прав');
      return send(res, 200, print.warrantyClaim(require('./lib/warranty').load(+wp[1]), wp[2]), { 'Content-Type': 'text/html; charset=utf-8' });
    }

    // Выписка по операциям за период
    if (pathname === '/print/statement') {
      if (!user) { res.writeHead(302, { Location: '/' }); return res.end(); }
      if (!['admin', 'manager'].includes(user.role)) throw new HttpError(403, 'Недостаточно прав');
      return send(res, 200, print.statement(statement(Object.fromEntries(url.searchParams))), { 'Content-Type': 'text/html; charset=utf-8' });
    }
    const sv = /^\/print\/contractor\/(\d+)\/sverka$/.exec(pathname);
    if (sv) {
      if (!user) { res.writeHead(302, { Location: '/' }); return res.end(); }
      if (user.role === 'master') throw new HttpError(403, 'Недостаточно прав');
      const c = get('SELECT * FROM contractors WHERE id=?', +sv[1]);
      if (!c) throw new HttpError(404, 'Контрагент не найден');
      const n = new Date(); const today = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
      const from = url.searchParams.get('from') || today.slice(0, 8) + '01', to = url.searchParams.get('to') || today;
      const prev = new Date(from + 'T12:00:00'); prev.setDate(prev.getDate() - 1);
      const before = from > '0001' ? contractorLedger(c.id, '0000-01-01', prev.toISOString().slice(0, 10)) : [];
      return send(res, 200, print.sverka(c, before, contractorLedger(c.id, from, to), from, to), { 'Content-Type': 'text/html; charset=utf-8' });
    }

    // Installer uploads are raw streams and must bypass the generic JSON-body reader.
    if (pathname.startsWith('/api/admin/harmonix-installer') && await handleInstaller(req, res, pathname, user)) return;

    if (pathname.startsWith('/api/')) {
      const m = router.match(req.method, pathname);
      if (!m) throw new HttpError(404, 'Не найдено');
      const opts = m.handlers.find((h) => typeof h === 'object') || {};
      const fns = m.handlers.filter((h) => typeof h === 'function');
      if (!opts.public && !user) throw new HttpError(401, 'Требуется вход');
      // защита от CSRF: изменяющие запросы только с нашего сайта
      if (!opts.public && req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Запрос с чужого сайта');
      }
      const ctx = { req, res, user, token: cookies.sid, params: m.params, query: Object.fromEntries(url.searchParams), body: {} };
      if (req.method !== 'GET' && !/^\/api\/pubs\/\d+\/media$/.test(pathname)) ctx.body = await readBody(req, pathname === '/api/products/import-price' || pathname === '/api/clients/import' || pathname === '/api/bank/upload' || /^\/api\/orders\/\d+\/photos$/.test(pathname) ? 15 * 1024 * 1024 : undefined);
      if (req.method !== 'GET' && ctx.body && typeof ctx.body === 'object') { // кратко, что отправили (без паролей и файлов)
        const brief = JSON.stringify(ctx.body, (k, v) => (/pass|token|key|file|data|photo|image/i.test(k) ? undefined : typeof v === 'string' && v.length > 60 ? v.slice(0, 60) + '…' : v));
        if (brief && brief !== '{}') wd.set('b', brief.slice(0, 300));
      }
      let result;
      for (const fn of fns) { result = await fn(ctx); }
      if (result !== undefined) send(res, 200, result);
      return;
    }

    // Главная — сайт ателье (можно выключить в Настройках), CRM — /crm
    if (req.method === 'GET' && pathname === '/') {
      if (get("SELECT value FROM settings WHERE key='landing_on'")?.value === '0') { res.writeHead(302, { Location: '/crm' }); return res.end(); }
      return send(res, 200, require('./lib/landing').render({ loggedIn: !!user }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    }
    if (req.method === 'GET' && pathname.startsWith('/brand-logo/') && require('./lib/brands').serve(req, res, pathname)) return;
    if (req.method === 'GET' && pathname.startsWith('/works-media/') && require('./lib/pubs').serve(req, res, pathname)) return;
    if (harmonixDownload.serve(req, res, pathname)) return;
    // страницы сайта: каждый раздел — отдельная страница
    const SITE_PAGES = { '/uslugi': 'services', '/avtozvuk': 'sound', '/bs-harmonix': 'harmonix', '/signalizacii': 'alarms', '/raboty': 'works', '/otzyvy': 'reviews', '/kontakty': 'contacts' };
    const sp = SITE_PAGES[pathname.replace(/\/+$/, '')];
    if (req.method === 'GET' && sp) {
      if (get("SELECT value FROM settings WHERE key='landing_on'")?.value === '0') { res.writeHead(302, { Location: '/crm' }); return res.end(); }
      return send(res, 200, require('./lib/landing').render({ loggedIn: !!user, page: sp }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    }
    if (req.method === 'GET' && (pathname === '/crm' || pathname.startsWith('/crm/'))) {
      // версия в адресах скрипта и стилей — после обновления браузер (и иконка на iPhone) сразу берёт новые файлы, а не старые из кэша
      const v = require('./package.json').version;
      const html = require('node:fs').readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8').replace(/(src|href)="\/(app\.js|style\.css)"/g, `$1="/$2?v=${v}"`);
      return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    }
    if (req.method === 'GET' && pathname !== '/index.html' && staticHandler(req, res, pathname)) return;
    if (req.method === 'GET' && (pathname === '/index.html' || !path.extname(pathname))) { res.writeHead(302, { Location: '/crm' }); return res.end(); }
    throw new HttpError(404, 'Не найдено');
  } catch (e) {
    let status = e.status || 500;
    let msg = e.message;
    if (status === 500 && String(e.message).includes('FOREIGN KEY')) { status = 400; msg = 'Связанная запись не найдена или используется'; }
    else if (status === 500) { console.error(new Date().toISOString(), req.method, pathname, e); if (String(e && e.message) !== 'aborted') watchdog.log(`Ошибка 500: ${wd.e.u || 'гость'} · ${wd.e.d} · ${req.method} ${pathname}: ${String(e && e.message).slice(0, 200)}`); msg = 'Внутренняя ошибка сервера'; }
    send(res, status, { error: msg });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CRM запущена: http://${HOST}:${PORT}`);
  watchdog.start();
  require('./lib/notify').start(botHandlers);
  require('./lib/warranty').start();
  require('./lib/bank').start();
  require('./lib/saby').start();
  require('./lib/sms').start();
  require('./lib/brands').start();
  require('./lib/marketing').start();
});

const shutdown = () => { server.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
