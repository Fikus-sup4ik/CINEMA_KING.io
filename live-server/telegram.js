// Telegram-бот для керування Кінобитвою / сервером TikTok Live.
// Доступ закритий паролем: пароль задається в config.json (telegram.password),
// при першому запуску сервер зберігає замість нього лише хеш.
'use strict';
const crypto = require('crypto');

const API = 'https://api.telegram.org/bot';
const MAX_TRIES = 5;          // невдалих спроб пароля
const BLOCK_MIN = 15;         // блок після MAX_TRIES, хвилин

function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return { salt, hash };
}
function checkPassword(pw, tg) {
  if (!tg.passwordHash || !tg.passwordSalt) return false;
  const h = crypto.scryptSync(String(pw), tg.passwordSalt, 32);
  const ref = Buffer.from(tg.passwordHash, 'hex');
  return ref.length === h.length && crypto.timingSafeEqual(ref, h);
}

/**
 * ctx: { config, saveConfig, getStatus(), clientsCount(), connect(username), disconnect(), command(cmd), simulate(ev) }
 */
function startTelegram(ctx) {
  const { config, saveConfig } = ctx;
  const tg = config.telegram;
  if (!tg || !tg.token) return null;

  // Пароль відкритим текстом → хеш
  if (tg.password) {
    const { salt, hash } = hashPassword(tg.password);
    tg.passwordSalt = salt; tg.passwordHash = hash; delete tg.password;
    saveConfig();
  }
  if (!tg.passwordHash) { console.log('[telegram] Не задано пароль (telegram.password у config.json) — бот вимкнено'); return null; }
  tg.allowed = Array.isArray(tg.allowed) ? tg.allowed : [];

  const base = API + tg.token + '/';
  const tries = new Map();      // chatId -> { n, until }
  const waitingNick = new Set(); // chatId, що мають надіслати нік
  let offset = 0, stopped = false;

  async function call(method, body) {
    try {
      const r = await fetch(base + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
      const j = await r.json();
      if (!j.ok && method !== 'getUpdates') console.error('[telegram]', method, j.description);
      return j;
    } catch (e) { return { ok: false, description: e.message }; }
  }
  const isAllowed = id => tg.allowed.includes(id);
  const send = (chat_id, text, extra) => call('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(extra || {}) });
  const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  const MENU = { inline_keyboard: [
    [{ text: '▶ Старт / далі', callback_data: 'k:start' }, { text: '⏸ Пауза', callback_data: 'k:pause' }, { text: '⏹ Завершити', callback_data: 'k:end' }],
    [{ text: '↻ Нова кінобитва', callback_data: 'k:restart' }, { text: '🧪 Тест-шторм', callback_data: 'storm' }],
    [{ text: '🔌 Підключити TikTok', callback_data: 'tiktok' }, { text: '⛔ Відключити', callback_data: 'off' }],
    [{ text: '📡 Статус', callback_data: 'status' }, { text: '🔒 Вийти', callback_data: 'logout' }],
  ] };

  function statusText() {
    const s = ctx.getStatus();
    const icon = s.state === 'live' ? '🟢' : s.state === 'connecting' ? '🟡' : s.state === 'error' ? '🔴' : '⚪';
    return `<b>Cinema King LIVE</b>\n${icon} TikTok: ${esc(s.text)}${config.username ? `\n👤 Нік: @${esc(config.username)}` : ''}\n🖥 Екранів гри підключено: ${ctx.clientsCount()}`;
  }
  const showMenu = (chat, prefix) => send(chat, (prefix ? prefix + '\n\n' : '') + statusText(), { reply_markup: MENU });

  function storm() {
    const names = ['Оля', 'Макс', 'kino_fan', 'Дима', 'Аня', 'popcorn', 'Ira_m', 'Сергей', 'nightowl', 'Катя'];
    const kinds = ['A', 'B', 'A', 'B', 'like', 'like', 'gift', 'share', 'follow', 'B', 'A'];
    for (let i = 0; i < 30; i++) setTimeout(() => {
      const n = names[i % names.length], user = { id: 'tg_sim_' + n, name: n, avatar: '' }, k = kinds[i % kinds.length];
      const ev = k === 'A' || k === 'B' ? { kind: 'comment', user, text: k === 'A' ? 'А' : 'Б' }
        : k === 'like' ? { kind: 'like', user, count: 40 } : k === 'gift' ? { kind: 'gift', user, gift: { name: 'Роза', diamonds: 1, count: 1 } } : { kind: k, user };
      ctx.simulate(ev);
    }, i * 140);
  }

  async function onMessage(msg) {
    const chat = msg.chat.id, text = String(msg.text || '').trim();
    if (msg.chat.type !== 'private') return;
    if (!isAllowed(chat)) {
      const t = tries.get(chat) || { n: 0, until: 0 };
      if (t.until > Date.now()) return send(chat, `⛔ Забагато спроб. Спробуйте через ${Math.ceil((t.until - Date.now()) / 60000)} хв.`);
      if (!text || text.startsWith('/')) return send(chat, '🔒 <b>Cinema King LIVE</b>\nДоступ закритий. Надішліть пароль.');
      if (checkPassword(text, tg)) {
        tries.delete(chat); tg.allowed.push(chat); saveConfig();
        call('deleteMessage', { chat_id: chat, message_id: msg.message_id });
        return showMenu(chat, '✅ Доступ відкрито.');
      }
      t.n++; if (t.n >= MAX_TRIES) { t.n = 0; t.until = Date.now() + BLOCK_MIN * 60000; }
      tries.set(chat, t);
      return send(chat, '❌ Невірний пароль.');
    }
    if (waitingNick.has(chat) && text && !text.startsWith('/')) {
      waitingNick.delete(chat);
      const nick = text.replace(/^@/, '').replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '').split(/[/?\s]/)[0];
      if (!nick) return send(chat, 'Не бачу ніка. Натисніть «🔌 Підключити TikTok» ще раз.');
      ctx.connect(nick);
      return send(chat, `🔌 Підключаюсь до @${esc(nick)}… Результат прийде сюди.`);
    }
    const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@.*$/, '');
    const arg = text.slice(cmd.length).trim();
    if (cmd === '/tiktok' && arg) { ctx.connect(arg.replace(/^@/, '')); return send(chat, `🔌 Підключаюсь до @${esc(arg.replace(/^@/, ''))}…`); }
    if (cmd === '/start_round') { ctx.command('kino:start'); return send(chat, '▶ Раунд'); }
    if (cmd === '/pause') { ctx.command('kino:pause'); return send(chat, '⏸'); }
    if (cmd === '/end') { ctx.command('kino:end'); return send(chat, '⏹ Раунд завершено'); }
    if (cmd === '/logout') { tg.allowed = tg.allowed.filter(id => id !== chat); saveConfig(); return send(chat, '🔒 Ви вийшли.'); }
    return showMenu(chat);
  }

  async function onCallback(q) {
    const chat = q.message && q.message.chat.id;
    if (!chat || !isAllowed(chat)) { call('answerCallbackQuery', { callback_query_id: q.id, text: '🔒 Спочатку пароль' }); return; }
    const d = q.data || '';
    let note = '';
    if (d.startsWith('k:')) { ctx.command('kino:' + d.slice(2)); note = { start: '▶ Старт / наступний раунд', pause: '⏸ Пауза / продовжити', end: '⏹ Раунд завершено', restart: '↻ Нова кінобитва' }[d.slice(2)]; }
    else if (d === 'storm') { storm(); note = '🧪 Тестові голоси пішли'; }
    else if (d === 'tiktok') { waitingNick.add(chat); call('answerCallbackQuery', { callback_query_id: q.id }); return send(chat, 'Надішліть нік TikTok (без @) або посилання на профіль.'); }
    else if (d === 'off') { ctx.disconnect(); note = '⛔ TikTok відключено'; }
    else if (d === 'logout') { tg.allowed = tg.allowed.filter(id => id !== chat); saveConfig(); call('answerCallbackQuery', { callback_query_id: q.id }); return send(chat, '🔒 Ви вийшли. Щоб повернутись, надішліть пароль.'); }
    call('answerCallbackQuery', { callback_query_id: q.id, text: note || 'OK' });
    if (ctx.clientsCount() === 0 && d.startsWith('k:')) note += '\n⚠️ Жоден екран гри не підключений (відкрийте Cinema King → Кинобитва LIVE)';
    call('editMessageText', { chat_id: chat, message_id: q.message.message_id, text: (note ? note + '\n\n' : '') + statusText(), parse_mode: 'HTML', reply_markup: MENU });
  }

  async function loop() {
    while (!stopped) {
      const r = await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
      if (!r.ok) {
        if (r.error_code === 409) console.error('[telegram] Бот уже запущений в іншому місці (409). Повтор через 15 с');
        else if (r.error_code === 401) { console.error('[telegram] Невірний токен бота'); return; }
        await new Promise(res => setTimeout(res, 15000));
        continue;
      }
      for (const u of r.result) {
        offset = u.update_id + 1;
        try { if (u.message) await onMessage(u.message); else if (u.callback_query) await onCallback(u.callback_query); }
        catch (e) { console.error('[telegram] помилка:', e.message); }
      }
    }
  }

  call('setMyCommands', { commands: [
    { command: 'start', description: 'Меню керування' },
    { command: 'tiktok', description: 'Підключити TikTok: /tiktok нік' },
    { command: 'start_round', description: 'Старт / наступний раунд' },
    { command: 'pause', description: 'Пауза' },
    { command: 'end', description: 'Завершити раунд' },
    { command: 'logout', description: 'Вийти' },
  ] });
  loop();
  console.log('[telegram] Бот запущено');

  // Сповіщення для всіх, хто увійшов
  let lastState = '';
  return {
    notify(text) { for (const id of tg.allowed) send(id, text); },
    onStatus(s) {
      if (s.state === lastState) return;
      const prev = lastState; lastState = s.state;
      if (s.state === 'live' || (s.state === 'error' && prev === 'live')) this.notify((s.state === 'live' ? '🟢 ' : '🔴 ') + esc(s.text));
    },
    stop() { stopped = true; },
  };
}

module.exports = { startTelegram, hashPassword, checkPassword };
