// «Кінобитва з аудиторією» — голосування глядачів TikTok Live за фільми.
(() => {
'use strict';
const P = new URLSearchParams(location.search);
const LAND = P.get('layout') === 'landscape';
document.body.classList.add('bg-' + (P.get('bg') || 'cinema'));
const $ = id => document.getElementById(id);
const stage = $('stage');
if (LAND) stage.classList.add('land');
const SW = LAND ? 1920 : 1080, SH = LAND ? 1080 : 1920;
let scale = 1;
function fit() { scale = Math.min(innerWidth / SW, innerHeight / SH); stage.style.transform = `scale(${scale})`; }
addEventListener('resize', fit); fit();

// ---------- Правила (очки) ----------
const R = {
  vote: 10,            // голос коментарем
  energyMax: 200,      // скільки лайків треба для «Кінозаряду»
  energyBonus: 100,    // очки за повну енергію
  share: 50,           // репост = 5 голосів
  coin: 50,            // троянда (1 монета) = 50 очок
  coinPow: 0.6,        // дорожчі подарунки дають більше, але не лінійно: 50 × монети^0.6
  bigGift: 99,         // від скількох монет — Супербонус ×2
  hugeGift: 1000,      // від скількох монет — Кінопремія ×2 на 30 с
  rushSec: 10,         // останні секунди — фінальний ривок ×2
  resultSec: 15,       // скільки показувати результат
  xp: { vote: 10, like: 1, share: 25, follow: 50, superfan: 100, coin: 10, guess: 20 },
};

// ---------- Налаштування раундів ----------
let kino = {
  rounds: [
    { a: 'Інтерстеллар', b: 'Початок' }, { a: 'Матриця', b: 'Термінатор 2' }, { a: 'Титанік', b: 'Аватар' },
    { a: 'Шрек', b: 'Король Лев' }, { a: 'Гаррі Поттер', b: 'Володар перснів' },
  ],
  duration: Number(P.get('time')) || 60, autoNext: true,
};

// ---------- Стан ----------
let idx = 0, phase = 'idle', endsAt = 0, pausedLeft = 0, resultTimer = 0;
let T;
const history = [];
const XP_KEY = 'kino_xp_v1';
let fans = new Map(); // id -> {name, avatar, xp, fan, sfan}
try { for (const f of JSON.parse(localStorage.getItem(XP_KEY) || '[]')) fans.set(f.id, f); } catch {}
const saveFans = () => { try { localStorage.setItem(XP_KEY, JSON.stringify([...fans.values()].sort((a, b) => b.xp - a.xp).slice(0, 500))); } catch {} };

function newTeams() {
  const t = () => ({ points: 0, votes: 0, energy: 0, boostUntil: 0, people: new Map() });
  return { A: t(), B: t(), voters: new Map() };
}
T = newTeams();
const now = () => performance.now() / 1000;
const left = () => phase === 'voting' ? Math.max(0, endsAt - now()) : phase === 'paused' ? pausedLeft : 0;
const other = s => s === 'A' ? 'B' : 'A';
const rnd = (a, b) => a + Math.random() * (b - a);
const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function hue(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function plural(n, a, b, c) { const m = n % 10, k = n % 100; return m === 1 && k !== 11 ? a : m >= 2 && m <= 4 && (k < 12 || k > 14) ? b : c; }
const L = s => s === 'A' ? 'А' : 'Б';

function fan(u) {
  let f = fans.get(u.id);
  if (!f) { f = { id: u.id, name: u.name, avatar: u.avatar || '', xp: 0, fan: false, sfan: false }; fans.set(u.id, f); }
  f.name = u.name || f.name; if (u.avatar) f.avatar = u.avatar;
  return f;
}
function addXp(u, n) { fan(u).xp += n; dirty = true; }
const voteWeight = f => f.sfan ? 3 : f.fan ? 2 : 1;

// ---------- Дані фільму (TMDb або ручний постер) ----------
function film(side, r = kino.rounds[idx]) {
  if (!r) return { title: '—' };
  const k = side === 'A' ? 'a' : 'b', info = r[k + 'Info'] || {};
  return { title: r[k], poster: r[k + 'Img'] || info.poster || '', backdrop: info.backdrop || r[k + 'Img'] || info.poster || '', year: info.year || '', rating: info.rating };
}
const imgCache = new Map();
function preload(url) { if (!url || imgCache.has(url)) return imgCache.get(url); const im = new Image(); im.referrerPolicy = 'no-referrer'; const p = new Promise(res => { im.onload = () => res(url); im.onerror = () => res(null); }); im.src = url; imgCache.set(url, p); return p; }
function preloadRound(i) { const r = kino.rounds[i]; if (!r) return; for (const s of ['A', 'B']) { const f = film(s, r); preload(f.poster); preload(f.backdrop); } }

// ---------- Аватарки ----------
function avatarEl(u, size, f) {
  const d = document.createElement('div');
  d.className = 'av'; d.style.width = d.style.height = size + 'px'; d.style.fontSize = size * 0.48 + 'px';
  d.style.background = `hsl(${hue(u.id)},72%,48%)`;
  d.textContent = (u.name || '?').trim().charAt(0).toUpperCase();
  let badge = null;
  if (f && (f.fan || f.sfan)) { badge = document.createElement('span'); badge.className = 'fan'; badge.textContent = f.sfan ? '👑' : '⭐'; d.append(badge); }
  if (u.avatar) preload(u.avatar).then(ok => { if (ok) { d.style.backgroundImage = `url("${u.avatar}")`; d.textContent = ''; if (badge) d.append(badge); } });
  return d;
}

// ---------- Частинки (canvas) ----------
const fx = $('fx'), g = fx.getContext('2d');
fx.width = SW; fx.height = SH;
const parts = []; let fxRunning = false;
const CONF = ['#FFD400', '#ff3b5c', '#2f8bff', '#ffffff', '#7dffb0', '#ff8a3d'];
function centerOf(el, dy = 0.5) { // координати елемента у системі сцени
  const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { x: (r.left - s.left + r.width / 2) / scale, y: (r.top - s.top + r.height * dy) / scale, w: r.width / scale, h: r.height / scale };
}
function emit(x, y, n, type, opt = {}) {
  for (let i = 0; i < n; i++) {
    const a = opt.angle != null ? opt.angle + rnd(-opt.spread, opt.spread) : rnd(0, Math.PI * 2);
    const sp = rnd(opt.min || 200, opt.max || 700);
    parts.push({ x: x + rnd(-(opt.dx || 0), opt.dx || 0), y: y + rnd(-(opt.dy || 0), opt.dy || 0), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, type,
      life: rnd(opt.lmin || 0.9, opt.lmax || 1.8), age: 0, size: rnd(opt.smin || 8, opt.smax || 18), rot: rnd(0, 6), vr: rnd(-8, 8),
      color: opt.color || CONF[Math.floor(Math.random() * CONF.length)], grav: opt.grav ?? 900 });
  }
  if (parts.length > 1400) parts.splice(0, parts.length - 1400);
  if (!fxRunning) { fxRunning = true; lastFx = performance.now(); requestAnimationFrame(fxLoop); }
}
function star(x, y, r) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); }
function heart(x, y, r) { g.beginPath(); g.moveTo(x, y + r * 0.7); g.bezierCurveTo(x - r * 1.3, y - r * 0.2, x - r * 0.5, y - r * 1.1, x, y - r * 0.35); g.bezierCurveTo(x + r * 0.5, y - r * 1.1, x + r * 1.3, y - r * 0.2, x, y + r * 0.7); g.fill(); }
let lastFx = 0;
function fxLoop(t) {
  const dt = Math.min(0.05, (t - lastFx) / 1000); lastFx = t;
  g.clearRect(0, 0, SW, SH);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.age += dt;
    if (p.age >= p.life) { parts.splice(i, 1); continue; }
    p.vy += p.grav * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
    const a = Math.min(1, (p.life - p.age) * 2.5);
    g.globalAlpha = a; g.fillStyle = p.color;
    if (p.type === 'confetti') { g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.abs(Math.cos(p.rot * 1.7)) + 0.15); g.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2); g.restore(); }
    else if (p.type === 'star') { g.shadowColor = p.color; g.shadowBlur = 16; star(p.x, p.y, p.size); g.shadowBlur = 0; }
    else if (p.type === 'heart') heart(p.x, p.y, p.size);
    else { g.beginPath(); g.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2); g.fill(); }
  }
  g.globalAlpha = 1;
  if (parts.length) requestAnimationFrame(fxLoop); else { fxRunning = false; g.clearRect(0, 0, SW, SH); }
}
function giftBurst(side, power) {
  const c = centerOf($('poster' + side), 0.45);
  emit(c.x, c.y, Math.round(14 + power * 50), 'star', { min: 250, max: 650 + power * 500, color: '#FFD400', smin: 8, smax: 16 + power * 10, grav: 500, dx: 40, dy: 60 });
  emit(c.x, c.y, Math.round(10 + power * 60), 'confetti', { min: 300, max: 800 + power * 500, grav: 700, dx: 40, dy: 40 });
}
function cannons(seconds = 2.5) { // конфеті з нижніх кутів + дощ зверху
  const end = performance.now() + seconds * 1000;
  const shoot = () => {
    emit(30, SH - 40, 26, 'confetti', { angle: -Math.PI / 2 + 0.55, spread: 0.35, min: 1100, max: 1900, grav: 900, lmin: 1.6, lmax: 2.6, smin: 12, smax: 24 });
    emit(SW - 30, SH - 40, 26, 'confetti', { angle: -Math.PI / 2 - 0.55, spread: 0.35, min: 1100, max: 1900, grav: 900, lmin: 1.6, lmax: 2.6, smin: 12, smax: 24 });
    emit(rnd(0, SW), -20, 10, 'confetti', { angle: Math.PI / 2, spread: 0.4, min: 100, max: 300, grav: 400, lmin: 2.5, lmax: 3.5, smin: 12, smax: 22 });
    if (performance.now() < end) setTimeout(shoot, 140);
  };
  shoot();
}

// ---------- Ефекти інтерфейсу ----------
function restartAnim(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
function floatOn(side, text) {
  const host = $('side' + side), el = document.createElement('div');
  el.className = 'float'; el.textContent = text;
  el.style.left = 22 + Math.random() * 46 + '%'; el.style.top = 18 + Math.random() * 30 + '%';
  host.append(el); setTimeout(() => el.remove(), 1300);
}
function pulse(side) {
  const p = $('poster' + side);
  restartAnim(p, 'bump');
  const r = document.createElement('div'); r.className = 'ripple'; p.append(r); setTimeout(() => r.remove(), 700);
}
function crowd(side, u) {
  const box = $('crowd' + side), el = avatarEl(u, LAND ? 52 : 62, fans.get(u.id));
  el.classList.add('pop'); box.append(el);
  while (box.children.length > (LAND ? 7 : 8)) box.firstChild.remove();
}
const bannerQ = []; let bannerBusy = false;
function banner(title, sub, ms = 2400) {
  bannerQ.push({ title, sub, ms }); if (bannerQ.length > 4) bannerQ.shift();
  if (!bannerBusy) showBanner();
}
function showBanner() {
  const b = bannerQ.shift(); if (!b) { bannerBusy = false; return; }
  bannerBusy = true; const el = $('banner');
  el.querySelector('.bt').textContent = b.title; el.querySelector('.bs').textContent = b.sub;
  el.classList.add('show');
  setTimeout(() => { el.classList.remove('show'); setTimeout(showBanner, 320); }, bannerQ.length ? b.ms * 0.6 : b.ms);
}
function feed(icon, text) {
  const el = document.createElement('div'); el.className = 'fi'; el.textContent = icon + ' ' + text;
  const f = $('feed'); f.prepend(el); while (f.children.length > (LAND ? 14 : 7)) f.lastChild.remove();
}

// ---------- Очки ----------
function teamName(s) { return film(s).title; }
function sideOf(u) { // не голосував — підтримує того, хто програє
  const v = T.voters.get(u.id); if (v) return { side: v.side, voted: true };
  return { side: T.A.points <= T.B.points ? 'A' : 'B', voted: false };
}
function multiplier(side) {
  let m = 1;
  if (T[side].boostUntil > now()) m *= 2;
  if (phase === 'voting' && left() <= R.rushSec) m *= 2;
  return m;
}
let lastLeader = null;
function addPoints(side, base, u, voted = true) {
  const pts = Math.round(base * multiplier(side));
  T[side].points += pts;
  if (u) {
    const p = T[side].people.get(u.id) || { user: u, contrib: 0, voted: false };
    p.contrib += pts; p.user = u; if (voted) p.voted = true;
    T[side].people.set(u.id, p);
  }
  floatOn(side, '+' + fmt(pts));
  restartAnim($('pts' + side), 'tick');
  const lead = T.A.points === T.B.points ? null : T.A.points > T.B.points ? 'A' : 'B';
  if (lead && lead !== lastLeader && lastLeader !== undefined) { if (lastLeader) restartAnim($('vs'), 'flash'); lastLeader = lead; }
  dirty = true;
  return pts;
}
function giftPoints(gf) { return Math.round(R.coin * Math.pow(Math.max(1, gf.diamonds || 1), R.coinPow)) * Math.max(1, gf.count || 1); }
function parseVote(text) {
  const s = String(text || '').toUpperCase();
  const tokens = s.split(/[^A-ZА-ЯЇІЄҐ0-9]+/).filter(Boolean);
  const isA = tokens.some(t => t === 'A' || t === 'А' || t === '1');
  const isB = tokens.some(t => t === 'B' || t === 'Б' || t === '2');
  if (isA !== isB) return isA ? 'A' : 'B';
  const r = kino.rounds[idx];
  if (r) {
    const low = String(text).toLowerCase();
    const ha = r.a.length >= 4 && low.includes(r.a.toLowerCase()), hb = r.b.length >= 4 && low.includes(r.b.toLowerCase());
    if (ha !== hb) return ha ? 'A' : 'B';
  }
  return null;
}
function castVote(u, side) {
  const f = fan(u), w = voteWeight(f);
  const prev = T.voters.get(u.id);
  if (prev && prev.side === side) return;
  if (prev) {
    T[prev.side].points = Math.max(0, T[prev.side].points - prev.pts); T[prev.side].votes--;
    const pp = T[prev.side].people.get(u.id); if (pp) { pp.contrib = Math.max(0, pp.contrib - prev.pts); pp.voted = false; if (!pp.contrib) T[prev.side].people.delete(u.id); }
    feed('🔄', `${u.name} передумав: тепер за ${L(side)}`);
  } else addXp(u, R.xp.vote);
  const pts = addPoints(side, R.vote * w, u, true);
  T.voters.set(u.id, { side, pts }); T[side].votes++;
  crowd(side, u); pulse(side);
}

// ---------- Події стріму ----------
function handle(ev) {
  if (!ev || !ev.kind) return;
  const u = ev.user || { id: 'viewer', name: 'Глядач' };
  const active = phase === 'voting';
  switch (ev.kind) {
    case 'comment': {
      if (!active) return;
      const side = parseVote(ev.text); if (side) castVote(u, side);
      break;
    }
    case 'like': {
      const n = Math.max(1, ev.count | 0); addXp(u, Math.min(n, 50) * R.xp.like);
      if (!active) return;
      const { side } = sideOf(u), t = T[side];
      t.energy += n;
      const c = centerOf($('en' + side).parentElement);
      emit(c.x + rnd(-80, 80), c.y, Math.min(6, 1 + (n / 8 | 0)), 'heart', { angle: -Math.PI / 2, spread: 0.5, min: 220, max: 420, grav: -80, color: '#ff4f8b', smin: 12, smax: 20, lmin: 0.8, lmax: 1.3 });
      while (t.energy >= R.energyMax) {
        t.energy -= R.energyMax;
        addPoints(side, R.energyBonus, u, false); giftBurst(side, 0.4);
        banner(`⚡ КІНОЗАРЯД: ${teamName(side)}`, `${R.energyMax} лайків — +${R.energyBonus} очок команді`, 1800);
      }
      dirty = true;
      break;
    }
    case 'gift': {
      const gf = ev.gift || {}, coins = (gf.diamonds || 1) * (gf.count || 1);
      addXp(u, coins * R.xp.coin);
      if (!active) { feed('🎁', `${u.name}: ${gf.name} — дякуємо!`); return; }
      const { side, voted } = sideOf(u);
      const pts = addPoints(side, giftPoints(gf), u, voted);
      const label = `${gf.name || 'Подарунок'}${gf.count > 1 ? ' ×' + gf.count : ''}`;
      giftBurst(side, Math.min(1.6, Math.log10(coins + 1) / 2));
      pulse(side);
      if (coins >= R.hugeGift) {
        T[side].boostUntil = Math.max(T[side].boostUntil, now()) + 30;
        banner(`🏆 КІНОПРЕМІЯ від ${u.name}!`, `${label}: +${fmt(pts)} і ×2 для «${teamName(side)}» на 30 с`, 3200);
        cannons(1.2);
      } else if (coins >= R.bigGift) {
        T[side].boostUntil = Math.max(T[side].boostUntil, now()) + 15;
        banner(`💎 СУПЕРБОНУС від ${u.name}`, `${label}: ×2 очки для «${teamName(side)}» на 15 с`, 2600);
      } else feed('🌹', `${u.name}: ${label} → +${fmt(pts)} для ${L(side)}${voted ? '' : ' (аутсайдер)'}`);
      break;
    }
    case 'share': {
      addXp(u, R.xp.share);
      if (!active) return;
      const { side, voted } = sideOf(u);
      const pts = addPoints(side, R.share, u, voted);
      const c = centerOf($('poster' + side), 0.5);
      emit(c.x, c.y, 30, 'dot', { min: 300, max: 800, color: '#FFD400', grav: 300, smin: 6, smax: 12 });
      pulse(side);
      banner(`↗️ РЕПОСТ ×5 від ${u.name}`, `+${pts} очок для «${teamName(side)}»`, 1900);
      break;
    }
    case 'follow': {
      const f = fan(u); const wasFan = f.fan; f.fan = true; addXp(u, R.xp.follow); saveFans();
      if (!wasFan) banner(`⭐ ${u.name} у фан-клубі!`, `+${R.xp.follow} XP · тепер голос важить ×2`, 2200);
      const c = centerOf($('fans'), 0.15); emit(c.x, c.y, 24, 'star', { min: 150, max: 450, color: '#FFD400', grav: 300, smin: 8, smax: 14 });
      upgradeVote(u);
      break;
    }
    case 'subscribe': {
      const f = fan(u); f.sfan = true; f.fan = true; addXp(u, R.xp.superfan); saveFans();
      banner(`👑 ${u.name} — суперфан!`, `+${R.xp.superfan} XP · голос важить ×3`, 2400);
      upgradeVote(u);
      break;
    }
    case 'join': if (phase === 'voting') feed('👋', `${u.name} зайшов — пиши А або Б!`); break;
  }
}
function upgradeVote(u) {
  const v = T.voters.get(u.id); if (!v || phase !== 'voting') return;
  const target = R.vote * voteWeight(fans.get(u.id));
  if (target > v.pts) { v.pts += addPoints(v.side, target - v.pts, u, true); }
}

// ---------- Раунди ----------
function setPoster(side) {
  const f = film(side), img = $('img' + side), bd = $('bd' + side);
  $('title' + side).textContent = f.title; $('ph' + side).textContent = f.title;
  $('meta' + side).innerHTML = (f.rating ? `<span class="rt">★ ${f.rating.toFixed ? f.rating.toFixed(1) : f.rating}</span>` : '') + (f.year ? `<span>${esc(f.year)}</span>` : '');
  img.classList.remove('on'); bd.classList.remove('on');
  img.removeAttribute('src');
  if (f.poster) preload(f.poster).then(ok => { if (ok && film(side).poster === f.poster) { img.src = f.poster; img.classList.add('on'); } });
  if (f.backdrop) preload(f.backdrop).then(ok => { if (ok && film(side).backdrop === f.backdrop) { bd.style.backgroundImage = `url("${f.backdrop}")`; bd.classList.add('on'); } });
}
function showRound() {
  for (const s of ['A', 'B']) { setPoster(s); $('crowd' + s).innerHTML = ''; $('side' + s).classList.remove('lead'); }
  $('roundNo').textContent = `РАУНД ${idx + 1} / ${kino.rounds.length}`;
  lastLeader = null; dirty = true;
  preloadRound(idx + 1);
}
function startRound() {
  if (!kino.rounds.length) return;
  clearTimeout(resultTimer);
  $('result').classList.remove('show');
  T = newTeams(); showRound();
  phase = 'voting'; endsAt = now() + kino.duration;
  banner('ХТО ПЕРЕМОЖЕ?', `А: ${teamName('A')}  ·  Б: ${teamName('B')}`, 2600);
}
function endRound() {
  if (phase !== 'voting' && phase !== 'paused') return;
  phase = 'result';
  const a = T.A.points, b = T.B.points;
  const win = a === b ? (T.A.votes === T.B.votes ? null : T.A.votes > T.B.votes ? 'A' : 'B') : a > b ? 'A' : 'B';
  if (win) for (const [id, v] of T.voters) if (v.side === win) { const f = fans.get(id); if (f) f.xp += R.xp.guess; }
  saveFans();
  history.push({ a: film('A'), b: film('B'), win, pa: a, pb: b });
  renderResult(win);
  if (win) setTimeout(() => cannons(3), 900);
  const last = idx >= kino.rounds.length - 1;
  if (kino.autoNext) resultTimer = setTimeout(() => last ? showFinal() : nextRound(), R.resultSec * 1000);
}
function nextRound() { if (idx < kino.rounds.length - 1) { idx++; startRound(); } else showFinal(); }
function posterHtml(f, cls = '') {
  return `<div class="frame ${cls}"><div class="ph" style="background:linear-gradient(160deg,#5b4a12,#16131f 75%)"><div class="reel">🎬</div><div class="pt t">${esc(f.title)}</div></div>${f.poster ? `<img class="on" src="${esc(f.poster)}" referrerpolicy="no-referrer" alt="">` : ''}</div>`;
}
function renderResult(win) {
  const el = $('result'); el.innerHTML = '';
  const a = T.A.points, b = T.B.points, tot = a + b || 1;
  const w = document.createElement('div'); w.className = 'win' + (win ? '' : ' draw');
  if (win) {
    const f = film(win);
    w.innerHTML = `<div class="wp">${posterHtml(f)}<svg class="wcrown" viewBox="0 0 120 96"><use href="#crown"/></svg></div>
      <div class="pill wl">ПЕРЕМОЖЕЦЬ</div><div class="wt t">${esc(f.title)}</div>
      <div class="ws">${Math.round((win === 'A' ? a : b) / tot * 100)}% · ${fmt(win === 'A' ? a : b)} очок проти ${fmt(win === 'A' ? b : a)}</div>`;
  } else {
    w.innerHTML = `<div class="wp" style="display:flex;gap:20px;width:auto;height:auto">${['A', 'B'].map(s => `<div style="position:relative;width:220px;height:330px">${posterHtml(film(s))}</div>`).join('')}</div>
      <div class="pill wl">НІЧИЯ</div><div class="wt t">${esc(teamName('A'))} = ${esc(teamName('B'))}</div><div class="ws">${fmt(a)} : ${fmt(b)}</div>`;
  }
  el.append(w);
  const cols = document.createElement('div'); cols.className = 'cols';
  const maxShow = LAND ? 30 : 16;
  for (const s of ['A', 'B']) {
    const people = [...T[s].people.values()].sort((x, y) => y.contrib - x.contrib);
    const col = document.createElement('div'); col.className = `col ${s}${win === s ? ' won' : ''}`;
    col.innerHTML = `<h4><b>${L(s)}</b>${esc(teamName(s))}</h4><div class="sub">${fmt(T[s].points)} очок · ${T[s].votes} ${plural(T[s].votes, 'голос', 'голоси', 'голосів')} · ${people.length} ${plural(people.length, 'учасник', 'учасники', 'учасників')}</div>`;
    if (people[0]) {
      const m = document.createElement('div'); m.className = 'mvp';
      m.append(avatarEl(people[0].user, 56, fans.get(people[0].user.id)));
      m.append(`MVP: ${people[0].user.name} (+${fmt(people[0].contrib)})`);
      col.append(m);
    }
    const gr = document.createElement('div'); gr.className = 'grid';
    people.slice(0, maxShow).forEach((p, i) => {
      const d = document.createElement('div'); d.className = 'person'; d.style.animationDelay = (s === 'A' ? 2.3 : 2.5) + i * 0.06 + 's';
      d.append(avatarEl(p.user, LAND ? 70 : 76, fans.get(p.user.id)));
      const n = document.createElement('div'); n.className = 'nm'; n.textContent = (p.voted ? '' : '🎁 ') + p.user.name; d.append(n);
      gr.append(d);
    });
    if (people.length > maxShow) gr.insertAdjacentHTML('beforeend', `<div class="more">+${people.length - maxShow}</div>`);
    if (!people.length) gr.insertAdjacentHTML('beforeend', '<div class="more">ніхто не голосував</div>');
    col.append(gr); cols.append(col);
  }
  el.append(cols);
  const last = idx >= kino.rounds.length - 1;
  el.insertAdjacentHTML('beforeend', `<div class="next">${win ? `Хто голосував за «${esc(teamName(win))}» — <b>+${R.xp.guess} XP</b> за прогноз! · ` : ''}${kino.autoNext ? (last ? `Підсумки через ${R.resultSec} с` : `Наступний раунд через ${R.resultSec} с`) : 'Чекаємо на наступний раунд'}</div>`);
  requestAnimationFrame(() => el.classList.add('show'));
}
function showFinal() {
  phase = 'final';
  const top = [...fans.values()].sort((x, y) => y.xp - x.xp).slice(0, 5);
  const el = $('result'); el.innerHTML = '';
  const box = document.createElement('div'); box.className = 'final';
  box.innerHTML = `<div class="pill ft">🏆 ПІДСУМКИ</div>
    <div class="hist">${history.map((r, i) => { const wf = r.win ? (r.win === 'A' ? r.a : r.b) : null;
      return `<div class="hrow" style="animation-delay:${0.3 + i * 0.15}s">${wf && wf.poster ? `<img src="${esc(wf.poster)}" referrerpolicy="no-referrer">` : '<div class="mini"></div>'}
        <span class="n">${i + 1}. ${esc(r.a.title)} <span class="vs2">vs</span> ${esc(r.b.title)}<br><span class="w">👑 ${wf ? esc(wf.title) : 'нічия'}</span> <span class="vs2">${fmt(r.pa)} : ${fmt(r.pb)}</span></span></div>`; }).join('')}</div>
    <div class="pill" style="font-size:34px;margin-top:10px">⭐ НАЙКРАЩІ ФАНИ</div>
    <div class="hist">${top.map((f, i) => `<div class="hrow" style="animation-delay:${0.8 + i * 0.12}s"><span class="n">${i + 1}. ${esc(f.name)}</span><span class="w">${fmt(f.xp)} XP</span></div>`).join('')}</div>`;
  el.append(box);
  el.classList.add('show');
  cannons(3);
}
function command(cmd) {
  if (cmd === 'start') {
    if (phase === 'idle') startRound();
    else if (phase === 'paused') { phase = 'voting'; endsAt = now() + pausedLeft; }
    else if (phase === 'result') nextRound();
    else if (phase === 'final') restart();
  } else if (cmd === 'pause') {
    if (phase === 'voting') { pausedLeft = left(); phase = 'paused'; } else if (phase === 'paused') command('start');
  } else if (cmd === 'end') endRound();
  else if (cmd === 'restart') restart();
  else if (cmd === 'resetxp') { fans = new Map(); saveFans(); dirty = true; }
}
function restart() { clearTimeout(resultTimer); idx = 0; history.length = 0; phase = 'idle'; T = newTeams(); $('result').classList.remove('show'); showRound(); }

// ---------- Рендер HUD ----------
let dirty = true, lastFans = 0;
const RING = 402.1;
function render() {
  const l = left(), hot = phase === 'voting' && l <= R.rushSec;
  if (phase === 'voting' || phase === 'paused') {
    const s = Math.ceil(l); $('timer').textContent = phase === 'paused' ? '⏸' : (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : s);
    $('ring').style.strokeDashoffset = RING * (1 - l / kino.duration);
    $('question').firstChild.textContent = 'ХТО ПЕРЕМОЖЕ?';
  } else {
    $('timer').textContent = phase === 'idle' ? '▶' : '0'; $('ring').style.strokeDashoffset = phase === 'idle' ? 0 : RING;
    $('question').firstChild.textContent = phase === 'idle' ? 'СКОРО СТАРТ!' : 'ГОЛОСУВАННЯ ЗАВЕРШЕНО';
  }
  $('clock').classList.toggle('hot', hot);
  $('rush').classList.toggle('on', hot);
  if (phase === 'voting' && l <= 0) endRound();
  const t = now();
  for (const s of ['A', 'B']) {
    const on = T[s].boostUntil > t;
    $('side' + s).classList.toggle('boosted', on);
    if (on) $('boost' + s).textContent = `×2 БОНУС ${Math.ceil(T[s].boostUntil - t)}с`;
  }
  if (!dirty) return; dirty = false;
  const a = T.A.points, b = T.B.points, tot = a + b;
  for (const s of ['A', 'B']) {
    $('pts' + s).textContent = fmt(T[s].points);
    $('votes' + s).textContent = `${T[s].votes} ${plural(T[s].votes, 'голос', 'голоси', 'голосів')}`;
    $('en' + s).style.width = Math.min(100, T[s].energy / R.energyMax * 100) + '%';
    $('en' + s + 't').textContent = `⚡ ЕНЕРГІЯ ${T[s].energy}/${R.energyMax}`;
    $('side' + s).classList.toggle('lead', T[s].points > T[other(s)].points);
  }
  const pa = tot ? Math.round(a / tot * 100) : 50;
  $('tugA').style.width = Math.max(10, Math.min(90, pa)) + '%';
  $('tugA').textContent = `А ${pa}%`; $('tugB').textContent = `${100 - pa}% Б`;
  if (performance.now() - lastFans > 600) {
    lastFans = performance.now();
    const list = $('fanList'); list.innerHTML = '';
    [...fans.values()].sort((x, y) => y.xp - x.xp).slice(0, LAND ? 12 : 6).forEach((f, i) => {
      const r = document.createElement('div'); r.className = 'fr';
      r.append(avatarEl({ id: f.id, name: f.name, avatar: f.avatar }, 42, f));
      r.insertAdjacentHTML('beforeend', `<span class="n">${i === 0 ? '👑 ' : (i + 1) + '. '}${esc(f.name)}</span><span class="x">${fmt(f.xp)}</span>`);
      list.append(r);
    });
    saveFansLater();
  } else dirty = true;
}
let saveT = 0; function saveFansLater() { if (performance.now() - saveT > 5000) { saveT = performance.now(); saveFans(); } }
setInterval(render, 100);
showRound();

// ---------- Сервер ----------
const statusEl = $('status');
function connectWs() {
  if (location.protocol === 'file:') { statusEl.textContent = 'Відкрито як файл — лише симуляція'; return; }
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${location.search}`);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'event') handle(m.ev);
    else if (m.type === 'status') { statusEl.textContent = m.text; statusEl.dataset.state = m.state; }
    else if (m.type === 'kinoConfig' && m.kino) {
      const names = k => JSON.stringify(k.rounds.map(r => [r.a, r.b]));
      const changed = names(m.kino) !== names(kino);
      kino = { ...kino, ...m.kino };
      if (changed && (phase === 'idle' || phase === 'final')) restart();
      else if (phase !== 'result') { setPoster('A'); setPoster('B'); preloadRound(idx + 1); } // прийшли постери з TMDb
    }
    else if (m.type === 'command' && typeof m.cmd === 'string') {
      if (m.cmd.startsWith('kino:')) command(m.cmd.slice(5));
      else if (m.cmd === 'toggleSim') $('sim').classList.toggle('show');
    }
  };
  ws.onclose = () => { statusEl.textContent = 'Немає зв\'язку з сервером (запустіть start.bat)'; statusEl.dataset.state = 'error'; setTimeout(connectWs, 2000); };
}
connectWs();

// ---------- Симуляція ----------
const sim = $('sim');
if (P.get('sim') === '1') sim.classList.add('show');
const KEYS = { '1': 'voteA', '2': 'voteB', '3': 'like', '4': 'giftSmall', '5': 'giftMid', '6': 'giftBig', '7': 'share', '8': 'follow', '9': 'subscribe' };
function storm() { const mix = ['voteA', 'voteB', 'voteA', 'voteB', 'like', 'like', 'giftSmall', 'share', 'follow', 'voteB', 'giftMid']; for (let i = 0; i < 50; i++) setTimeout(() => handle(Sim[mix[i % mix.length]]()), i * 120); }
sim.addEventListener('click', e => {
  const k = e.target.dataset.sim, c = e.target.dataset.cmd;
  if (k === 'storm') storm(); else if (k) handle(Sim[k]()); else if (c) command(c);
});
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (KEYS[e.key]) handle(Sim[KEYS[e.key]]());
  else if (e.key === '0') storm();
  else if (e.key === ' ') { e.preventDefault(); command('start'); }
  else if (k === 'e' || k === 'у') command('end');
  else if (k === 'p' || k === 'з') command('pause');
  else if (k === 'h' || k === 'р') sim.classList.toggle('show');
});
// demo=1 — сам запускає раунд і генерує події (перевірка вигляду без стріму)
if (P.get('demo') === '1') {
  setTimeout(() => command('start'), 1200);
  const mix = ['voteA', 'voteB', 'voteA', 'voteB', 'voteA', 'voteB', 'like', 'like', 'giftSmall', 'share', 'follow', 'giftMid'];
  (function tick() { if (phase === 'voting') handle(Sim[mix[Math.floor(Math.random() * mix.length)]]()); setTimeout(tick, rnd(250, 650)); })();
}
window.__kino = { handle, command, get T() { return T; }, get phase() { return phase; }, fans, R, setRounds(r) { kino.rounds = r; restart(); } };
})();
