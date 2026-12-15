// Локальний сервер гри "Рейд на Боса".
// 1) Роздає сторінки з папки public (гра-оверлей і панель керування).
// 2) Підключається до TikTok Live (tiktok-live-connector) АБО до TikFinity (ws://localhost:21213).
// 3) Пересилає нормалізовані події в гру через WebSocket (/ws).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const { TikTokLiveConnection, WebcastEvent, ControlEvent } = require('tiktok-live-connector');
const { startTelegram } = require('./telegram');

const PORT = Number(process.env.PORT) || 8787;
const PUBLIC = path.join(__dirname, 'public');
const CONFIG_FILE = path.join(__dirname, 'config.json');

let config = { username: '', source: 'tiktok', eulerApiKey: '' };
try { config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch {}
const saveConfig = () => { try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2)); } catch (e) { console.error('config.json:', e.message); } };

// Налаштування зі змінних середовища (для хмари: Render, Railway, VPS)
const ENV = process.env;
if (ENV.TIKTOK_USERNAME && !config.username) config.username = ENV.TIKTOK_USERNAME.replace(/^@/, '').trim();
if (ENV.EULER_API_KEY) config.eulerApiKey = ENV.EULER_API_KEY.trim();
if (ENV.TMDB_KEY && !config.tmdbKey) config.tmdbKey = ENV.TMDB_KEY.trim();
if (ENV.TELEGRAM_TOKEN) {
  config.telegram = config.telegram || {};
  if (config.telegram.token !== ENV.TELEGRAM_TOKEN.trim()) { config.telegram.token = ENV.TELEGRAM_TOKEN.trim(); config.telegram.allowed = []; }
}
if (ENV.BOT_PASSWORD) { config.telegram = config.telegram || {}; config.telegram.password = ENV.BOT_PASSWORD; }
// Ключ доступу до керування (/ws?key=...). Без ключа клієнт лише отримує події гри.
const ACCESS_KEY = String(ENV.ACCESS_KEY || ENV.BOT_PASSWORD || config.accessKey || '');
const PUBLIC_URL = String(ENV.PUBLIC_URL || ENV.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
function keyOk(k) {
  if (!ACCESS_KEY) return true;
  const a = Buffer.from(String(k || '')), b = Buffer.from(ACCESS_KEY);
  return a.length === b.length && require('crypto').timingSafeEqual(a, b);
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (bot && bot.webhookPath && url === bot.webhookPath && req.method === 'POST') return bot.handleWebhook(req, res);
  if (url === '/') url = '/control.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});

// ---------- WebSocket to pages ----------
const wss = new WebSocket.Server({ server, path: '/ws' });
let status = { state: 'idle', text: 'Не підключено', username: config.username, source: config.source };

function broadcast(msg) {
  const s = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(s);
}
function setStatus(state, text) {
  status = { state, text, username: config.username, source: config.source };
  console.log(`[статус] ${state}: ${text}`);
  broadcast({ type: 'status', ...status });
  if (bot) bot.onStatus(status);
}
function emitGame(ev) { broadcast({ type: 'event', ev }); }
let bot = null;

wss.on('connection', (ws, req) => {
  let trusted = false;
  try { trusted = keyOk(new URL(req.url, 'http://x').searchParams.get('key')); } catch {}
  ws.send(JSON.stringify({ type: 'auth', trusted, needKey: !!ACCESS_KEY }));
  ws.send(JSON.stringify({ type: 'status', ...status }));
  ws.send(JSON.stringify({ type: 'config', config: { username: config.username, source: config.source, hasKey: !!config.eulerApiKey, hasTmdb: !!config.tmdbKey } }));
  ws.send(JSON.stringify({ type: 'tmdbStatus', ...tmdbState }));
  if (config.kino) ws.send(JSON.stringify({ type: 'kinoConfig', kino: config.kino }));
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'ping') return;
    if (!trusted) return; // без ключа — лише перегляд
    if (m.type === 'connect') {
      config.username = cleanUsername(m.username || config.username);
      config.source = m.source === 'tikfinity' ? 'tikfinity' : 'tiktok';
      if (typeof m.eulerApiKey === 'string' && m.eulerApiKey.trim()) config.eulerApiKey = m.eulerApiKey.trim();
      saveConfig();
      connect();
    } else if (m.type === 'disconnect') {
      disconnectAll(); setStatus('idle', 'Відключено');
    } else if (m.type === 'simulate' && m.ev) {
      emitGame({ ...m.ev, simulated: true });
    } else if (m.type === 'kinoConfig' && m.kino && Array.isArray(m.kino.rounds)) {
      // Налаштування Кінобитви: пари фільмів, тривалість раунду, автоперехід
      config.kino = {
        rounds: m.kino.rounds.slice(0, 50).map(r => ({ a: String(r.a || '').slice(0, 60), b: String(r.b || '').slice(0, 60), aImg: String(r.aImg || ''), bImg: String(r.bImg || '') })).filter(r => r.a && r.b)
          .map(r => ({ ...r, aInfo: tmdbCache[r.a.trim().toLowerCase()], bInfo: tmdbCache[r.b.trim().toLowerCase()] })),
        duration: Math.max(15, Math.min(600, Number(m.kino.duration) || 60)),
        autoNext: !!m.kino.autoNext,
      };
      saveConfig();
      broadcast({ type: 'kinoConfig', kino: config.kino });
      resolveKino();
    } else if (m.type === 'tmdbKey' && typeof m.key === 'string') {
      config.tmdbKey = m.key.trim(); saveConfig();
      testTmdb().then(resolveKino);
    } else if (m.type === 'command') {
      broadcast({ type: 'command', cmd: m.cmd });
    } else if (m.type === 'kinoResult' && bot) {
      // Результат раунду з плагіна Cinema King → сповіщення в Telegram
      const t = s => String(s || '').replace(/[&<>]/g, '').slice(0, 80);
      bot.notify(m.win ? `👑 Раунд ${Number(m.round) || ''}: переміг <b>${t(m.win)}</b> (${Number(m.pw) || 0} : ${Number(m.pl) || 0})${m.mvp ? `\nMVP: ${t(m.mvp)}` : ''}`
        : `🤝 Раунд ${Number(m.round) || ''}: нічия — ${t(m.a)} = ${t(m.b)}`);
    }
  });
});

// ---------- TMDb: постери, рік, рейтинг ----------
// Запити до TMDb іде лише сервер. Ключ (v3 API key або v4 Read Access Token) зберігається в config.json.
const TMDB_BASE = process.env.TMDB_BASE || 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const CACHE_FILE = path.join(__dirname, 'tmdb-cache.json');
let tmdbCache = {};
try { tmdbCache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch {}
let tmdbState = { state: config.tmdbKey ? 'unknown' : 'nokey', text: config.tmdbKey ? 'Ключ TMDb збережено' : 'Ключ TMDb не вказано — будуть заглушки замість постерів' };
function setTmdb(state, text) { tmdbState = { state, text }; console.log(`[tmdb] ${text}`); broadcast({ type: 'tmdbStatus', ...tmdbState }); }

async function tmdbGet(pathname, params = {}) {
  const key = config.tmdbKey;
  const u = new URL(TMDB_BASE + pathname);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
  const headers = { accept: 'application/json' };
  if (/^eyJ/.test(key)) headers.authorization = 'Bearer ' + key; else u.searchParams.set('api_key', key);
  const r = await fetch(u, { headers, signal: AbortSignal.timeout(8000) });
  if (r.status === 401) throw Object.assign(new Error('TMDb відхилив ключ (401)'), { auth: true });
  if (!r.ok) throw new Error('TMDb HTTP ' + r.status);
  return r.json();
}

// "Інтерстеллар" або "Початок (2010)" -> { id, title, year, rating, poster, backdrop }
async function tmdbLookup(raw) {
  const ck = raw.trim().toLowerCase();
  if (tmdbCache[ck]) return tmdbCache[ck];
  const m = raw.match(/^(.*?)\s*\((\d{4})\)\s*$/);
  const query = (m ? m[1] : raw).trim(), year = m ? m[2] : '';
  let res = (await tmdbGet('/search/movie', { query, language: 'uk-UA', include_adult: 'false', primary_release_year: year })).results || [];
  if (!res.length) res = (await tmdbGet('/search/movie', { query, language: 'en-US', include_adult: 'false', primary_release_year: year })).results || [];
  if (!res.length) return null;
  const q = query.toLowerCase();
  const exact = res.filter(x => [x.title, x.original_title].some(t => String(t || '').toLowerCase() === q));
  const best = (exact.length ? exact : res.slice(0, 3)).sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
  let poster = best.poster_path, backdrop = best.backdrop_path;
  if (!poster || !backdrop) { // fallback на англійську версію
    try { const en = await tmdbGet('/movie/' + best.id, { language: 'en-US' }); poster = poster || en.poster_path; backdrop = backdrop || en.backdrop_path; } catch {}
  }
  const info = {
    id: best.id, title: best.title || best.original_title, year: (best.release_date || '').slice(0, 4),
    rating: best.vote_average ? Math.round(best.vote_average * 10) / 10 : null,
    poster: poster ? IMG + 'w500' + poster : '', backdrop: backdrop ? IMG + 'w1280' + backdrop : '',
  };
  tmdbCache[ck] = info;
  try { fs.writeFileSync(CACHE_FILE, JSON.stringify(tmdbCache, null, 1)); } catch {}
  return info;
}

async function testTmdb() {
  if (!config.tmdbKey) return setTmdb('nokey', 'Ключ TMDb не вказано — будуть заглушки замість постерів');
  setTmdb('checking', 'Перевіряю ключ TMDb...');
  try { await tmdbGet('/configuration'); setTmdb('ok', 'TMDb підключено ✔'); }
  catch (e) { setTmdb('error', e.auth ? 'Ключ TMDb невірний (401). Перевірте, що скопіювали API Key або Read Access Token' : 'TMDb недоступний: ' + e.message); }
}

let resolving = null;
async function resolveKino() {
  if (!config.kino || !config.tmdbKey) return;
  if (resolving) return resolving.then(resolveKino);
  resolving = (async () => {
    let found = 0, missed = [];
    for (const r of config.kino.rounds) {
      for (const side of ['a', 'b']) {
        try { const info = await tmdbLookup(r[side]); if (info) { r[side + 'Info'] = info; found++; } else { delete r[side + 'Info']; missed.push(r[side]); } }
        catch (e) { if (e.auth) { setTmdb('error', e.message); return; } missed.push(r[side]); }
      }
    }
    saveConfig();
    broadcast({ type: 'kinoConfig', kino: config.kino });
    setTmdb('ok', `TMDb: знайдено ${found} постерів` + (missed.length ? ` · не знайдено: ${missed.slice(0, 4).join(', ')}` : ''));
  })();
  try { await resolving; } finally { resolving = null; }
}

// Приймає "@nick", "nick", "https://www.tiktok.com/@nick/live" тощо.
function cleanUsername(input) {
  let s = String(input || '').trim();
  const m = s.match(/tiktok\.com\/@([^/?#\s]+)/i);
  if (m) s = m[1];
  return s.replace(/^@/, '').replace(/[/?#].*$/, '').trim();
}

// ---------- Нормалізація подій ----------
function pickAvatar(u) {
  if (!u) return '';
  return u.profilePictureUrl
    || u.profilePicture?.url?.[0] || u.profilePicture?.urls?.[0]
    || u.avatarThumb?.urlList?.[0] || u.avatarThumb?.url_list?.[0]
    || u.avatarMedium?.urlList?.[0] || '';
}
function normUser(d) {
  const u = d.user || d; // v2: d.user; TikFinity (v1-формат): поля на верхньому рівні
  const id = String(u.uniqueId || u.displayId || u.userId || u.id || d.uniqueId || d.userId || 'viewer');
  return { id, name: u.nickname || d.nickname || id, avatar: pickAvatar(u) || d.profilePictureUrl || '' };
}

// Комбо-подарунки приходять серіями (repeatCount росте 1,2,3...). Рахуємо лише приріст.
const giftStreaks = new Map();
function handleGift(d) {
  const user = normUser(d);
  const g = d.gift || {};
  const ext = d.extendedGiftInfo || {};
  const giftId = String(d.giftId || g.id || ext.id || '0');
  const name = d.giftName || g.name || ext.name || 'Подарунок';
  const diamonds = Number(d.diamondCount || g.diamondCount || ext.diamond_count || ext.diamondCount || 1) || 1;
  const repeat = Math.max(1, Number(d.repeatCount || d.comboCount || 1));
  const giftType = Number(d.giftType ?? g.type ?? ext.type ?? 1);
  let delta;
  if (giftType !== 1) {
    delta = repeat; // не комбо-подарунок: приходить одним повідомленням
  } else {
    const key = `${user.id}|${giftId}|${d.groupId || ''}`;
    const now = Date.now();
    const prev = giftStreaks.get(key);
    const prevCount = prev && now - prev.t < 20000 ? prev.n : 0;
    // repeat > prev: серія продовжується; repeat == prev: дубль (часто фінальне repeatEnd); repeat < prev: нова серія
    delta = repeat > prevCount ? repeat - prevCount : (repeat === prevCount ? 0 : repeat);
    if (d.repeatEnd) giftStreaks.delete(key); else giftStreaks.set(key, { n: repeat, t: now });
    if (giftStreaks.size > 2000) giftStreaks.clear();
  }
  if (delta <= 0) return;
  const image = d.giftPictureUrl || g.image?.urlList?.[0] || g.icon?.urlList?.[0] || ext.image?.url_list?.[0] || '';
  emitGame({ kind: 'gift', user, gift: { id: giftId, name, diamonds, count: delta, image } });
}

const recent = new Map(); // захист від дублів follow/share (social + окрема подія)
function once(kind, user, ms = 4000) {
  const k = kind + '|' + user.id, now = Date.now();
  if (recent.has(k) && now - recent.get(k) < ms) return false;
  recent.set(k, now);
  if (recent.size > 5000) recent.clear();
  return true;
}

function dispatch(type, d) {
  try {
    switch (type) {
      case 'chat': {
        const user = normUser(d);
        emitGame({ kind: 'comment', user, text: String(d.comment || d.content || '').slice(0, 120) });
        break;
      }
      case 'like': {
        const user = normUser(d);
        emitGame({ kind: 'like', user, count: Math.max(1, Number(d.likeCount || d.count || 1)) });
        break;
      }
      case 'gift': handleGift(d); break;
      case 'follow': { const user = normUser(d); if (once('follow', user)) emitGame({ kind: 'follow', user }); break; }
      case 'share': { const user = normUser(d); if (once('share', user)) emitGame({ kind: 'share', user }); break; }
      case 'social': {
        const t = String(d.displayType || d.common?.displayText?.key || d.action || '');
        const user = normUser(d);
        if (/follow/i.test(t)) { if (once('follow', user)) emitGame({ kind: 'follow', user }); }
        else if (/share/i.test(t)) { if (once('share', user)) emitGame({ kind: 'share', user }); }
        break;
      }
      case 'subscribe': case 'subNotify': case 'superFan':
        emitGame({ kind: 'subscribe', user: normUser(d) }); break;
      case 'member': emitGame({ kind: 'join', user: normUser(d) }); break;
      case 'roomUser': emitGame({ kind: 'viewers', count: Number(d.viewerCount || d.totalUser || d.total || 0) }); break;
    }
  } catch (e) { console.error('Помилка обробки події', type, e.message); }
}

// ---------- Джерело 1: tiktok-live-connector ----------
let tiktok = null;
let tikfinity = null;
let reconnectTimer = null;

function disconnectAll() {
  clearTimeout(reconnectTimer); reconnectTimer = null;
  if (tiktok) { const t = tiktok; tiktok = null; t.removeAllListeners(); t.disconnect().catch(() => {}); }
  if (tikfinity) { const t = tikfinity; tikfinity = null; t.removeAllListeners(); try { t.close(); } catch {} }
}

function connect() {
  disconnectAll();
  if (config.source === 'tikfinity') return connectTikfinity();
  if (!config.username) return setStatus('error', 'Введіть свій TikTok-нікнейм');
  connectTiktok();
}

function scheduleReconnect(sec) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, sec * 1000);
}

function connectTiktok() {
  const opts = { processInitialData: false, enableExtendedGiftInfo: true };
  if (config.eulerApiKey) opts.apiKey = config.eulerApiKey;
  const conn = new TikTokLiveConnection(config.username, opts);
  tiktok = conn;
  setStatus('connecting', `Підключаюсь до @${config.username}...`);

  const events = ['chat', 'like', 'gift', 'follow', 'share', 'social', 'member', 'roomUser', 'subNotify', 'superFan'];
  for (const e of events) conn.on(e, d => { if (tiktok === conn) dispatch(e, d); });
  conn.on(WebcastEvent.STREAM_END, () => { if (tiktok !== conn) return; setStatus('error', 'Стрім завершено. Повторю спробу через 60 с'); scheduleReconnect(60); });
  conn.on(ControlEvent.DISCONNECTED, () => { if (tiktok !== conn) return; setStatus('connecting', 'Зв\'язок втрачено, перепідключаюсь через 10 с...'); scheduleReconnect(10); });
  conn.on(ControlEvent.ERROR, err => console.error('[tiktok] помилка:', err?.exception?.message || err?.info || err?.message || err));

  conn.connect().then(state => {
    if (tiktok !== conn) return;
    setStatus('live', `Підключено до @${config.username} (кімната ${state?.roomId || '?'})`);
  }).catch(err => {
    if (tiktok !== conn) return;
    const msg = String(err?.message || err);
    let human = msg;
    if (/offline|not live|UserOffline/i.test(err?.constructor?.name + msg)) human = `@${config.username} зараз не в ефірі`;
    else if (/rate ?limit|429/i.test(msg)) human = 'Сервер підпису перевантажений (ліміт). Додайте безкоштовний ключ Euler або використайте TikFinity';
    setStatus('error', `${human}. Повторю через 30 с`);
    scheduleReconnect(30);
  });
}

// ---------- Джерело 2: TikFinity WebSocket API ----------
function connectTikfinity() {
  setStatus('connecting', 'Підключаюсь до TikFinity (ws://localhost:21213)...');
  const ws = new WebSocket('ws://localhost:21213/');
  tikfinity = ws;
  ws.on('open', () => { if (tikfinity === ws) setStatus('live', 'Підключено через TikFinity'); });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m && m.event) dispatch(m.event, m.data || {});
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    if (tikfinity !== ws) return;
    setStatus('error', 'TikFinity не відповідає. Запустіть TikFinity Desktop і підключіть стрім. Повтор через 5 с');
    scheduleReconnect(5);
  });
}

server.listen(PORT, () => {
  console.log('\n=== Ігри для TikTok Live — сервер запущено ===');
  console.log(`Панель керування:  http://localhost:${PORT}/`);
  console.log(`Кінобитва (OBS):   http://localhost:${PORT}/kinobitva.html   (1080x1920)`);
  console.log(`Рейд на Боса (OBS): http://localhost:${PORT}/game.html   (1080x1920)`);
  console.log(`Горизонтально:     http://localhost:${PORT}/game.html?layout=landscape   (1920x1080)\n`);
  if (config.username || config.source === 'tikfinity') connect();
  if (config.tmdbKey) testTmdb().then(resolveKino);
  bot = startTelegram({
    config, saveConfig, publicUrl: PUBLIC_URL,
    getStatus: () => status,
    clientsCount: () => [...wss.clients].filter(c => c.readyState === WebSocket.OPEN).length,
    connect: nick => { config.username = cleanUsername(nick); config.source = 'tiktok'; saveConfig(); connect(); },
    disconnect: () => { disconnectAll(); setStatus('idle', 'Відключено'); },
    command: cmd => broadcast({ type: 'command', cmd }),
    simulate: ev => emitGame({ ...ev, simulated: true }),
  });
  if (bot) console.log('Telegram-бот: керування з телефону (доступ за паролем)\n');
  if (ACCESS_KEY) console.log('Керування захищене ключем (ACCESS_KEY / пароль бота)');
  // Безкоштовні хмари «засинають» без вхідних запитів: поки йде ефір або відкрита гра — будимо себе
  if (PUBLIC_URL) setInterval(() => {
    const busy = status.state === 'live' || status.state === 'connecting' || wss.clients.size > 0;
    if (busy) fetch(PUBLIC_URL + '/health').catch(() => {});
  }, 10 * 60 * 1000);
});
