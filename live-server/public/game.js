// «Рейд на Боса» — гра-оверлей для TikTok Live.
(() => {
'use strict';
const P = new URLSearchParams(location.search);
const LAND = P.get('layout') === 'landscape';
const W = LAND ? 1920 : 1080, H = LAND ? 1080 : 1920;
const BG = P.get('bg') || 'transparent'; // transparent | green | dark
const HP_BASE = Number(P.get('hp')) || 3000;

const cv = document.getElementById('game');
cv.width = W; cv.height = H;
const ctx = cv.getContext('2d');
document.body.classList.add('bg-' + BG);
function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  cv.style.width = W * s + 'px'; cv.style.height = H * s + 'px';
}
addEventListener('resize', fit); fit();

// ---------- Розмітка ----------
const L = LAND ? {
  boss: { x: 1380, y: 520, r: 230 }, hpBar: { x: 1000, y: 60, w: 760 },
  heroes: { x0: 110, y0: 420, cols: 6, dx: 135, dy: 150, max: 24 },
  board: { x: 40, y: 40 }, fury: { x: 110, y: 1000, w: 760 }, feed: { x: 1000, y: 1010, w: 880, max: 6 },
  banner: { x: 960, y: 310 },
} : {
  boss: { x: 540, y: 700, r: 240 }, hpBar: { x: 90, y: 70, w: 900 },
  heroes: { x0: 100, y0: 1180, cols: 6, dx: 160, dy: 150, max: 18 },
  board: { x: 540, y: 245, inline: true }, fury: { x: 90, y: 1800, w: 900 }, feed: { x: 60, y: 1745, w: 960, max: 4 },
  banner: { x: 540, y: 1000 },
};

// ---------- Стан ----------
const BOSSES = [
  { name: 'Желейний Тиран', body: '#7bd96b', dark: '#3e8f35' },
  { name: 'Кам\'яний Буркун', body: '#9aa3ad', dark: '#5b636b' },
  { name: 'Морозний Глюк', body: '#7fd6ff', dark: '#2f86b8' },
  { name: 'Вогнекрил', body: '#ff8a4c', dark: '#b8431a' },
  { name: 'Тіньовий Пухляк', body: '#a77cff', dark: '#5a34b0' },
  { name: 'Неоновий Кракен', body: '#ff5fb8', dark: '#a8246e' },
];
const boss = { level: 1, maxHp: HP_BASE, hp: HP_BASE, hit: 0, t: 0, nextAttack: 14, telegraph: 0, dead: 0, shake: 0, dmgBy: new Map() };
const heroes = new Map();      // id -> hero
const guardians = [];
const shots = [];              // снаряди
const parts = [];              // частинки
const floats = [];             // числа урону
const feed = [];               // стрічка подій
const banners = [];            // великі оголошення
const totalDmg = new Map();    // таблиця лідерів за сесію: id -> {name, dmg}
let shieldUntil = 0, flash = 0, flashColor = '#fff', viewers = 0;
let fury = 0; const FURY_MAX = 300;
let now = 0;

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function hue(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function fmt(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n)); }
function bossDef() { return BOSSES[(boss.level - 1) % BOSSES.length]; }

// ---------- Герої ----------
function slotPos(i) {
  const h = L.heroes, row = Math.floor(i / h.cols), col = i % h.cols;
  return { x: h.x0 + col * h.dx + (row % 2 ? h.dx / 2 : 0), y: h.y0 + row * h.dy };
}
function getHero(user) {
  let hero = heroes.get(user.id);
  if (hero) { if (user.avatar && !hero.img) loadImg(hero, user.avatar); hero.lastActive = now; return hero; }
  if (heroes.size >= L.heroes.max) { // замінюємо найдовше неактивного
    let old = null; for (const h of heroes.values()) if (!h.crown && (!old || h.lastActive < old.lastActive)) old = h;
    if (!old) old = [...heroes.values()].sort((a, b) => a.lastActive - b.lastActive)[0];
    heroes.delete(old.user.id); hero = { slot: old.slot };
  } else {
    const used = new Set([...heroes.values()].map(h => h.slot));
    let s = 0; while (used.has(s)) s++; hero = { slot: s };
  }
  const p = slotPos(hero.slot);
  Object.assign(hero, { user, x: p.x, y: H + 80, hx: p.x, hy: p.y, img: null, atk: rnd(0.5, 2.5), mult: 1, rageUntil: 0,
    koUntil: 0, crown: false, lastActive: now, bob: rnd(0, 6), jump: 0 });
  if (user.avatar) loadImg(hero, user.avatar);
  heroes.set(user.id, hero);
  return hero;
}
function loadImg(hero, url) { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.onload = () => hero.img = im; im.src = url; }

// ---------- Урон ----------
function damage(amount, user, x, y, color = '#fff', big = false) {
  if (boss.dead) return;
  amount = Math.max(1, Math.round(amount));
  boss.hp -= amount; boss.hit = 0.15; if (big) boss.shake = 0.5;
  floats.push({ x: x ?? L.boss.x + rnd(-120, 120), y: (y ?? L.boss.y) - rnd(40, 140), text: '-' + fmt(amount), color, life: 1.3, size: big ? 72 : 40 });
  if (user) {
    const t = totalDmg.get(user.id) || { name: user.name, dmg: 0 }; t.dmg += amount; t.name = user.name; totalDmg.set(user.id, t);
    boss.dmgBy.set(user.id, (boss.dmgBy.get(user.id) || 0) + amount);
  }
  if (boss.hp <= 0) killBoss();
}
function killBoss() {
  boss.hp = 0; boss.dead = 4;
  let mvp = null, best = 0; for (const [id, d] of boss.dmgBy) if (d > best) { best = d; mvp = id; }
  const name = mvp ? (totalDmg.get(mvp)?.name || mvp) : '—';
  banner(`${bossDef().name} переможений!`, `MVP: ${name} (${fmt(best)} урону)`, '#ffd34d', 4);
  flash = 1; flashColor = '#ffe9a0';
  for (let i = 0; i < 160; i++) burst(L.boss.x, L.boss.y, [bossDef().body, '#ffd34d', '#fff'][i % 3], 1, 900);
  const mh = mvp && heroes.get(mvp); if (mh) mh.crown = true;
}
function nextBoss() {
  boss.level++; boss.maxHp = Math.round(HP_BASE * Math.pow(1.6, boss.level - 1)); boss.hp = boss.maxHp;
  boss.dead = 0; boss.dmgBy = new Map(); boss.nextAttack = 14; boss.telegraph = 0;
  banner(`Рівень ${boss.level}: ${bossDef().name}`, `${fmt(boss.maxHp)} HP — б'ємо разом!`, bossDef().body, 3);
}
function resetGame() {
  boss.level = 0; heroes.clear(); guardians.length = 0; totalDmg.clear(); fury = 0; shieldUntil = 0; nextBoss();
}

// ---------- Снаряди та ефекти ----------
function shoot(from, kind, dmg, user, opts = {}) {
  const tx = L.boss.x + rnd(-110, 110), ty = L.boss.y + rnd(-110, 110);
  shots.push({ x: from.x, y: from.y, sx: from.x, sy: from.y, tx, ty, t: 0, dur: opts.dur || rnd(0.45, 0.7), kind, dmg, user,
    color: opts.color || '#fff', size: opts.size || 14, arc: opts.arc ?? rnd(-160, -60), big: !!opts.big });
}
function burst(x, y, color, n = 12, speed = 400) {
  for (let i = 0; i < n; i++) { const a = rnd(0, Math.PI * 2), s = rnd(speed * 0.3, speed);
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rnd(0.5, 1.1), color, size: rnd(4, 11) }); }
}
function banner(title, sub, color = '#fff', dur = 2.6) {
  banners.push({ title, sub, color, life: dur, dur });
  if (banners.length > 4) banners.shift();
}
function addFeed(icon, text, color = '#fff') {
  feed.unshift({ icon, text, color, life: 9 }); if (feed.length > 6) feed.pop();
}
function strike(x, kind, dmg, user, color) { // удар зверху (блискавка / метеор)
  shots.push({ x, y: -100, sx: x, sy: -100, tx: L.boss.x + rnd(-130, 130), ty: L.boss.y + rnd(-90, 90), t: 0, dur: kind === 'bolt' ? 0.18 : 0.9,
    kind, dmg, user, color, size: kind === 'meteor' ? 46 : 20, arc: 0, big: true });
}

// ---------- Обробка подій стріму ----------
function handle(ev) {
  if (!ev || !ev.kind) return;
  const u = ev.user || { id: 'viewer', name: 'Глядач' };
  switch (ev.kind) {
    case 'comment': {
      const h = getHero(u);
      const isNew = h.y > H;
      if (h.koUntil > now) { h.koUntil = 0; burst(h.hx, h.hy, '#7dffb0', 14, 250); }
      h.jump = 0.4; h.say = { text: ev.text || '', life: 3 };
      shoot(h, 'bolt', 12 * h.mult, u, { color: `hsl(${hue(u.id)},90%,65%)`, size: 16 });
      if (isNew) addFeed('🗡️', `${u.name} вступає в рейд!`, '#9ef');
      break;
    }
    case 'like': {
      const n = Math.max(1, ev.count | 0);
      const h = heroes.get(u.id);
      const from = h && h.y < H ? h : { x: rnd(80, W - 80), y: H - 60 };
      if (h && h.koUntil > now) h.koUntil = now + 0.1;
      const hearts = Math.min(n, 6);
      for (let i = 0; i < hearts; i++) shoot({ x: from.x + rnd(-20, 20), y: from.y }, 'heart', n / hearts, u, { color: '#ff4f8b', size: 14, dur: rnd(0.6, 1) });
      fury += n;
      if (fury >= FURY_MAX) { fury = 0; meteorShower(u); }
      break;
    }
    case 'gift': {
      const g = ev.gift || {}; const value = (g.diamonds || 1) * (g.count || 1);
      const h = getHero(u); h.rageUntil = now + 20; h.jump = 0.5; h.koUntil = 0;
      const dmg = value * 25 * h.mult;
      const label = `${g.name || 'Подарунок'}${g.count > 1 ? ' ×' + g.count : ''}`;
      if (value >= 1000) {
        banner(`УЛЬТА від ${u.name}!`, `${label} — ${fmt(dmg)} урону`, '#ffd34d', 3.5);
        flash = 1; flashColor = '#fff3b0';
        for (let i = 0; i < 12; i++) setTimeout(() => strike(rnd(100, W - 100), 'meteor', dmg / 12, u, '#ffcf3a'), i * 120);
      } else if (value >= 100) {
        banner(`${u.name}: МЕТЕОР!`, label, '#ff9a3c', 2.5);
        for (let i = 0; i < 4; i++) setTimeout(() => strike(rnd(150, W - 150), 'meteor', dmg / 4, u, '#ff7a2c'), i * 180);
      } else if (value >= 10) {
        addFeed('⚡', `${u.name} — ${label}: блискавка!`, '#ffe066');
        for (let i = 0; i < 3; i++) setTimeout(() => strike(L.boss.x + rnd(-150, 150), 'bolt', dmg / 3, u, '#bfe9ff'), i * 140);
        flash = 0.5; flashColor = '#cdefff';
      } else {
        addFeed('🎁', `${u.name} — ${label}: вогняні кулі`, '#ffb36b');
        const n = clamp(value, 1, 8);
        for (let i = 0; i < n; i++) setTimeout(() => shoot(h.y < H ? h : { x: h.hx, y: h.hy }, 'fire', dmg / n, u, { color: '#ff7b2e', size: 22 }), i * 90);
      }
      break;
    }
    case 'share': {
      shieldUntil = Math.min(Math.max(shieldUntil, now) + 20, now + 60); // максимум 60 с
      for (const h of heroes.values()) { h.koUntil = 0; shoot(h, 'bolt', 8 * h.mult, h.user, { color: '#7dffd8', size: 12 }); }
      getHero(u).jump = 0.5;
      banner(`${u.name} поширив стрім!`, 'Щит команди +20 с, усі герої воскресли', '#5cf2c6', 2.8);
      break;
    }
    case 'follow': {
      const g = { user: u, x: rnd(120, W - 120), y: -120, ty: LAND ? rnd(250, 800) : rnd(960, 1080), tx: 0, until: now + 45, atk: 0.5, img: null };
      g.tx = LAND ? rnd(820, 1050) : rnd(120, W - 120);
      if (u.avatar) loadImg(g, u.avatar);
      guardians.push(g); if (guardians.length > 6) guardians.shift();
      banner(`${u.name} підписався!`, 'Викликано Вартового на 45 с', '#8fb6ff', 2.6);
      break;
    }
    case 'subscribe': {
      const h = getHero(u); h.crown = true; h.mult = 2; h.koUntil = 0;
      banner(`${u.name} — суперфан!`, 'Корона та подвійний урон назавжди', '#ffd34d', 3);
      break;
    }
    case 'join': addFeed('👋', `${u.name} зайшов на стрім`, '#ccc'); break;
    case 'viewers': viewers = ev.count || viewers; break;
  }
}
function meteorShower(u) {
  banner('ЛЮТЬ ЛАЙКІВ!', `${FURY_MAX} вподобайок — метеоритний дощ`, '#ff4f8b', 2.6);
  for (let i = 0; i < 10; i++) setTimeout(() => strike(rnd(100, W - 100), 'meteor', boss.maxHp * 0.015, u, '#ff5f9e'), i * 130);
}

// ---------- Оновлення ----------
function bossAttack() {
  boss.shake = 0.8;
  if (shieldUntil > now) { banner('ЩИТ ВИТРИМАВ!', 'Поширюйте стрім — щит рятує команду', '#5cf2c6', 2); burst(W / 2, LAND ? L.heroes.y0 : L.heroes.y0 - 80, '#5cf2c6', 60, 700); return; }
  const alive = [...heroes.values()].filter(h => h.koUntil <= now);
  const n = Math.ceil(alive.length * 0.4);
  alive.sort(() => Math.random() - 0.5).slice(0, n).forEach(h => { h.koUntil = now + 15; burst(h.x, h.y, '#ff4444', 10, 300); });
  banner('Бос атакує!', n ? `${n} героїв приголомшено — коментар або лайк піднімає` : 'Порожньо… пишіть у чат, щоб приєднатись', '#ff5a5a', 2.2);
  flash = 0.6; flashColor = '#ff6a6a';
}

function update(dt) {
  now += dt; boss.t += dt;
  boss.hit = Math.max(0, boss.hit - dt); boss.shake = Math.max(0, boss.shake - dt); flash = Math.max(0, flash - dt * 1.8);
  if (boss.dead) { boss.dead -= dt; if (boss.dead <= 0) nextBoss(); }
  else {
    boss.nextAttack -= dt;
    if (boss.nextAttack <= 1.6 && !boss.telegraph) boss.telegraph = 1.6;
    if (boss.telegraph) { boss.telegraph -= dt; if (boss.telegraph <= 0) { boss.telegraph = 0; bossAttack(); boss.nextAttack = Math.max(8, 16 - boss.level); } }
  }
  for (const h of heroes.values()) {
    h.x += (h.hx - h.x) * Math.min(1, dt * 4); h.y += (h.hy - h.y) * Math.min(1, dt * 4);
    h.jump = Math.max(0, h.jump - dt); h.bob += dt;
    if (h.say) { h.say.life -= dt; if (h.say.life <= 0) h.say = null; }
    if (h.koUntil > now || boss.dead) continue;
    if (now - h.lastActive > 300) continue; // неактивні 5 хв відпочивають
    h.atk -= dt * (h.rageUntil > now ? 2.5 : 1);
    if (h.atk <= 0) { h.atk = rnd(2.6, 3.4); shoot(h, 'bolt', 3 * h.mult, h.user, { color: `hsl(${hue(h.user.id)},80%,70%)`, size: 9 }); }
  }
  for (let i = guardians.length - 1; i >= 0; i--) {
    const g = guardians[i];
    g.x += (g.tx - g.x) * Math.min(1, dt * 3); g.y += (g.ty - g.y) * Math.min(1, dt * 3);
    if (g.until < now) { burst(g.x, g.y, '#8fb6ff', 20, 300); guardians.splice(i, 1); continue; }
    g.atk -= dt; if (g.atk <= 0 && !boss.dead) { g.atk = 0.9; shoot(g, 'beam', 15, g.user, { color: '#8fb6ff', size: 12, dur: 0.35, arc: -30 }); }
  }
  for (let i = shots.length - 1; i >= 0; i--) {
    const s = shots[i]; s.t += dt / s.dur;
    const k = Math.min(1, s.t);
    s.x = s.sx + (s.tx - s.sx) * k; s.y = s.sy + (s.ty - s.sy) * k + s.arc * Math.sin(Math.PI * k);
    if (Math.random() < 0.6) parts.push({ x: s.x, y: s.y, vx: rnd(-30, 30), vy: rnd(-30, 30), life: 0.35, color: s.color, size: s.size * 0.5 });
    if (s.t >= 1) {
      shots.splice(i, 1);
      burst(s.x, s.y, s.color, s.big ? 30 : 8, s.big ? 600 : 250);
      damage(s.dmg, s.user, s.x, s.y, s.kind === 'heart' ? '#ff8fb5' : s.color, s.big);
    }
  }
  for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt; p.vx *= 0.98; if (p.life <= 0) parts.splice(i, 1); }
  if (parts.length > 1500) parts.splice(0, parts.length - 1500);
  for (let i = floats.length - 1; i >= 0; i--) { const f = floats[i]; f.life -= dt; f.y -= 70 * dt; if (f.life <= 0) floats.splice(i, 1); }
  if (floats.length > 60) floats.splice(0, floats.length - 60);
  for (let i = feed.length - 1; i >= 0; i--) { feed[i].life -= dt; if (feed[i].life <= 0) feed.splice(i, 1); }
  if (banners.length) { banners[0].life -= dt * (banners.length > 1 ? 1.8 : 1); if (banners[0].life <= 0) banners.shift(); }
}

// ---------- Малювання ----------
function text(str, x, y, size, color = '#fff', align = 'center', weight = 800) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(3, size / 7); ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.lineJoin = 'round';
  ctx.strokeText(str, x, y); ctx.fillStyle = color; ctx.fillText(str, x, y);
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

function drawBoss() {
  const d = bossDef(), b = L.boss;
  const sh = boss.shake > 0 ? rnd(-14, 14) * boss.shake : 0;
  const x = b.x + sh, y = b.y + Math.sin(boss.t * 1.6) * 12;
  let r = b.r;
  if (boss.dead) { r *= Math.max(0, boss.dead - 3); if (r <= 1) return; }
  const tele = boss.telegraph > 0;
  ctx.save();
  // тінь
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(b.x, b.y + b.r + 40, r * 0.8, 26, 0, 0, Math.PI * 2); ctx.fill();
  if (tele) { ctx.shadowColor = '#ff2a2a'; ctx.shadowBlur = 60 + 40 * Math.sin(now * 30); }
  // роги
  ctx.fillStyle = d.dark;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + s * r * 0.45, y - r * 0.7); ctx.quadraticCurveTo(x + s * r * 0.95, y - r * 1.25, x + s * r * 0.7, y - r * 1.45); ctx.quadraticCurveTo(x + s * r * 0.65, y - r * 1.05, x + s * r * 0.15, y - r * 0.8); ctx.fill(); }
  // тіло (желейний контур)
  ctx.beginPath();
  for (let i = 0; i <= 64; i++) { const a = i / 64 * Math.PI * 2; const rr = r * (1 + 0.05 * Math.sin(a * 5 + boss.t * 3) + 0.03 * Math.sin(a * 3 - boss.t * 2));
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.92; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
  const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r * 1.1);
  grad.addColorStop(0, boss.hit > 0 ? '#fff' : '#ffffffaa'); grad.addColorStop(0.25, boss.hit > 0 ? '#ffe' : d.body); grad.addColorStop(1, d.dark);
  ctx.fillStyle = grad; ctx.fill(); ctx.shadowBlur = 0;
  ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.stroke();
  // очі стежать за останнім снарядом
  const tgt = shots[shots.length - 1] || { x: x, y: y + 200 };
  for (const s of [-1, 1]) {
    const ex = x + s * r * 0.36, ey = y - r * 0.18, er = r * 0.2;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(ex, ey, er, er * (tele ? 0.7 : 1.1), 0, 0, Math.PI * 2); ctx.fill();
    const a = Math.atan2(tgt.y - ey, tgt.x - ex);
    ctx.fillStyle = tele ? '#d10000' : '#1b1b2b'; ctx.beginPath(); ctx.arc(ex + Math.cos(a) * er * 0.45, ey + Math.sin(a) * er * 0.45, er * 0.45, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = d.dark; ctx.lineWidth = 12; ctx.beginPath(); ctx.moveTo(ex - er * 1.1, ey - er * (tele ? 1.5 : 1.3) - s * 6); ctx.lineTo(ex + er * 1.1, ey - er * (tele ? 1.1 : 1.4) + s * 6); ctx.stroke();
  }
  // рот
  ctx.fillStyle = '#2a0f1a'; ctx.beginPath();
  const mo = tele ? 0.32 : boss.hit > 0 ? 0.22 : 0.12;
  ctx.ellipse(x, y + r * 0.35, r * 0.38, r * mo, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(x + i * r * 0.13 - 14, y + r * (0.35 - mo) + 2); ctx.lineTo(x + i * r * 0.13 + 14, y + r * (0.35 - mo) + 2); ctx.lineTo(x + i * r * 0.13, y + r * (0.35 - mo) + 30); ctx.fill(); }
  ctx.restore();
  if (tele) text('!', x, y - r * 1.6, 120, '#ff3b3b');
}

function drawHud() {
  const hb = L.hpBar, d = bossDef();
  text(`Рівень ${boss.level} · ${d.name}`, hb.x + hb.w / 2, hb.y, 48, '#fff');
  roundRect(hb.x, hb.y + 40, hb.w, 54, 27); ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fill();
  const k = clamp(boss.hp / boss.maxHp, 0, 1);
  if (k > 0) { roundRect(hb.x + 6, hb.y + 46, (hb.w - 12) * k, 42, 21); const g = ctx.createLinearGradient(hb.x, 0, hb.x + hb.w, 0); g.addColorStop(0, '#ff3d5a'); g.addColorStop(1, '#ffb13d'); ctx.fillStyle = g; ctx.fill(); }
  text(`${fmt(boss.hp)} / ${fmt(boss.maxHp)} HP`, hb.x + hb.w / 2, hb.y + 67, 30, '#fff');
  // таймер атаки та щит
  const info = [];
  if (!boss.dead) info.push(`⚔️ атака боса через ${Math.max(0, Math.ceil(boss.nextAttack))} с`);
  if (shieldUntil > now) info.push(`🛡️ щит ${Math.ceil(shieldUntil - now)} с`);
  if (viewers) info.push(`👀 ${viewers}`);
  text(info.join('   '), hb.x + hb.w / 2, hb.y + 128, 30, '#e8f0ff', 'center', 700);

  // лідери
  const top = [...totalDmg.values()].sort((a, b) => b.dmg - a.dmg).slice(0, 5);
  if (top.length && L.board.inline) {
    const line = '🏆 ' + top.slice(0, 4).map((t, i) => `${i + 1}. ${t.name.slice(0, 10)} ${fmt(t.dmg)}`).join('   ');
    ctx.font = '700 30px "Segoe UI",sans-serif'; const w = Math.min(W - 40, ctx.measureText(line).width + 40);
    roundRect(L.board.x - w / 2, L.board.y - 26, w, 52, 18); ctx.fillStyle = 'rgba(10,12,30,.55)'; ctx.fill();
    text(line, L.board.x, L.board.y, 30, '#ffe9a0', 'center', 700);
  } else if (top.length) {
    const bx = L.board.x, by = L.board.y;
    roundRect(bx, by, 330, 56 + top.length * 44, 18); ctx.fillStyle = 'rgba(10,12,30,.55)'; ctx.fill();
    text('🏆 Топ урону', bx + 20, by + 30, 30, '#ffd34d', 'left');
    top.forEach((t, i) => { text(`${i + 1}. ${t.name.slice(0, 12)}`, bx + 20, by + 76 + i * 44, 28, i ? '#fff' : '#ffd34d', 'left', 700); text(fmt(t.dmg), bx + 310, by + 76 + i * 44, 28, '#9ef', 'right', 700); });
  }

  // шкала люті лайків
  const f = L.fury;
  roundRect(f.x, f.y, f.w, 34, 17); ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fill();
  roundRect(f.x + 4, f.y + 4, Math.max(26, (f.w - 8) * fury / FURY_MAX), 26, 13); ctx.fillStyle = '#ff4f8b'; ctx.fill();
  text(`❤️ Лють лайків ${fury}/${FURY_MAX} → метеоритний дощ`, f.x + f.w / 2, f.y + 17, 24, '#fff', 'center', 700);

  // підказка внизу (як грати)
  if (heroes.size < 3) {
    const hint = '💬 коментар — вступити в рейд · ❤️ лайк — удар · 🎁 подарунок — магія · ↗️ поширення — щит · ➕ підписка — вартовий';
    text(hint, W / 2, LAND ? L.heroes.y0 - 90 : L.heroes.y0 - 110, LAND ? 26 : 24, '#fff', 'center', 700);
  }
}

function drawAvatar(x, y, r, user, img, gray) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.closePath();
  ctx.fillStyle = `hsl(${hue(user.id)},70%,55%)`; ctx.fill();
  ctx.clip();
  if (img) ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
  else { ctx.fillStyle = '#fff'; ctx.font = `900 ${r}px "Segoe UI",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText((user.name || '?').trim().charAt(0).toUpperCase(), x, y + 2); }
  if (gray) { ctx.fillStyle = 'rgba(40,40,50,.65)'; ctx.fillRect(x - r, y - r, r * 2, r * 2); }
  ctx.restore();
  ctx.lineWidth = 5; ctx.strokeStyle = gray ? '#666' : '#fff'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
}
function drawCrown(x, y) {
  ctx.fillStyle = '#ffd34d'; ctx.strokeStyle = '#7a5400'; ctx.lineWidth = 3; ctx.beginPath();
  ctx.moveTo(x - 24, y + 10); ctx.lineTo(x - 28, y - 14); ctx.lineTo(x - 12, y - 2); ctx.lineTo(x, y - 20); ctx.lineTo(x + 12, y - 2); ctx.lineTo(x + 28, y - 14); ctx.lineTo(x + 24, y + 10); ctx.closePath(); ctx.fill(); ctx.stroke();
}
function drawHeroes() {
  for (const h of heroes.values()) {
    const ko = h.koUntil > now;
    const y = h.y - Math.abs(Math.sin(h.jump * 8)) * 40 * (h.jump > 0) + Math.sin(h.bob * 2) * 4;
    if (h.rageUntil > now && !ko) { ctx.fillStyle = `rgba(255,120,40,${0.35 + 0.2 * Math.sin(now * 12)})`; ctx.beginPath(); ctx.arc(h.x, y, 58, 0, Math.PI * 2); ctx.fill(); }
    drawAvatar(h.x, y, 44, h.user, h.img, ko);
    if (h.crown) drawCrown(h.x, y - 54);
    if (ko) text('💫', h.x + 30, y - 36, 34);
    text(h.user.name.slice(0, 11), h.x, y + 64, 24, h.mult > 1 ? '#ffd34d' : '#fff', 'center', 700);
    if (h.say && h.say.text) {
      const s = h.say.text.slice(0, 22); ctx.font = '700 24px "Segoe UI",sans-serif'; const w = ctx.measureText(s).width + 28;
      ctx.globalAlpha = Math.min(1, h.say.life * 2);
      roundRect(h.x - w / 2, y - 120, w, 44, 14); ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fill();
      ctx.fillStyle = '#222'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(s, h.x, y - 98);
      ctx.globalAlpha = 1;
    }
  }
  if (shieldUntil > now) {
    const hh = L.heroes, rows = Math.max(1, Math.ceil(heroes.size / hh.cols));
    const cx = hh.x0 + (hh.cols - 0.5) * hh.dx / 2, cy = hh.y0 + (rows - 1) * hh.dy / 2;
    ctx.save(); ctx.globalAlpha = 0.25 + 0.08 * Math.sin(now * 5);
    ctx.fillStyle = '#5cf2c6'; ctx.beginPath(); ctx.ellipse(cx, cy, hh.cols * hh.dx / 2 + 40, rows * hh.dy / 2 + 80, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 0.9; ctx.lineWidth = 6; ctx.strokeStyle = '#aaffe8'; ctx.stroke(); ctx.restore();
  }
  for (const g of guardians) {
    const y = g.y + Math.sin(now * 3 + g.x) * 10;
    ctx.fillStyle = 'rgba(143,182,255,.35)'; ctx.beginPath(); ctx.arc(g.x, y, 70, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5b7bd6'; ctx.beginPath(); ctx.moveTo(g.x - 50, y + 10); ctx.lineTo(g.x, y - 75); ctx.lineTo(g.x + 50, y + 10); ctx.closePath(); ctx.fill(); // шолом
    drawAvatar(g.x, y + 12, 38, g.user, g.img, false);
    text(`🛡 ${g.user.name.slice(0, 10)} · ${Math.ceil(g.until - now)}с`, g.x, y + 76, 22, '#cfe0ff', 'center', 700);
  }
}

function drawShots() {
  for (const s of shots) {
    ctx.save();
    if (s.kind === 'heart') { text('❤', s.x, s.y, s.size * 2.4, s.color); }
    else if (s.kind === 'bolt' && s.big) { // блискавка
      ctx.strokeStyle = s.color; ctx.lineWidth = 10; ctx.shadowColor = '#fff'; ctx.shadowBlur = 30; ctx.beginPath(); ctx.moveTo(s.sx, 0);
      for (let i = 1; i <= 8; i++) ctx.lineTo(s.sx + (s.tx - s.sx) * i / 8 + rnd(-40, 40), s.ty * i / 8); ctx.stroke();
    } else if (s.kind === 'meteor') {
      const g = ctx.createRadialGradient(s.x, s.y, 4, s.x, s.y, s.size); g.addColorStop(0, '#fff'); g.addColorStop(0.4, s.color); g.addColorStop(1, 'rgba(255,80,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, s.size * 1.4, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.shadowColor = s.color; ctx.shadowBlur = 20; ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x, s.y, s.size * 0.45, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  for (const p of parts) { ctx.globalAlpha = clamp(p.life * 1.5, 0, 1); ctx.fillStyle = p.color; ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size); }
  ctx.globalAlpha = 1;
  for (const f of floats) { ctx.globalAlpha = clamp(f.life, 0, 1); text(f.text, f.x, f.y, f.size, f.color); }
  ctx.globalAlpha = 1;
}

function drawFeedAndBanners() {
  const fd = L.feed;
  feed.slice(0, fd.max).forEach((e, i) => {
    const y = fd.y - i * 50;
    ctx.globalAlpha = clamp(e.life, 0, 1) * (1 - i * 0.1);
    ctx.font = '700 28px "Segoe UI",sans-serif'; const w = Math.min(fd.w, ctx.measureText(e.icon + ' ' + e.text).width + 36);
    roundRect(fd.x, y - 22, w, 44, 14); ctx.fillStyle = 'rgba(10,12,30,.6)'; ctx.fill();
    text(`${e.icon} ${e.text}`, fd.x + 18, y, 28, e.color, 'left', 700);
  });
  ctx.globalAlpha = 1;
  const b = banners[0];
  if (b) {
    const t = b.dur - b.life, sc = t < 0.25 ? 0.6 + t * 1.6 : 1, a = Math.min(1, b.life * 2);
    ctx.save(); ctx.globalAlpha = a; ctx.translate(L.banner.x, L.banner.y); ctx.scale(sc, sc);
    roundRect(-480, -90, 960, 180, 36); ctx.fillStyle = 'rgba(10,10,25,.78)'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = b.color; ctx.stroke();
    text(b.title, 0, -30, 60, b.color); text(b.sub, 0, 42, 32, '#fff', 'center', 700);
    ctx.restore();
  }
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  drawBoss(); drawHeroes(); drawShots(); drawHud(); drawFeedAndBanners();
  if (flash > 0) { ctx.globalAlpha = flash * 0.55; ctx.fillStyle = flashColor; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
}

let last = performance.now();
function loop(t) { const dt = Math.min(0.05, (t - last) / 1000); last = t; update(dt); draw(); requestAnimationFrame(loop); }
banner(`Рівень 1: ${bossDef().name}`, 'Пишіть у чат, щоб вступити в рейд!', bossDef().body, 3);
requestAnimationFrame(loop);

// ---------- Підключення до сервера ----------
const statusEl = document.getElementById('status');
let ws;
function connectWs() {
  if (location.protocol === 'file:') { statusEl.textContent = 'Відкрито як файл — лише симуляція'; return; }
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${location.search}`);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'event') handle(m.ev);
    else if (m.type === 'status') { statusEl.textContent = m.text; statusEl.dataset.state = m.state; }
    else if (m.type === 'command') {
      if (m.cmd === 'reset') resetGame();
      else if (m.cmd === 'nextBoss') { if (!boss.dead) damage(boss.hp, null); }
      else if (m.cmd === 'toggleSim') simPanel.classList.toggle('show');
    }
  };
  ws.onclose = () => { statusEl.textContent = 'Немає зв\'язку з сервером (запустіть start.bat)'; statusEl.dataset.state = 'error'; setTimeout(connectWs, 2000); };
}
connectWs();

// ---------- Симуляція ----------
const simPanel = document.getElementById('sim');
if (P.get('sim') === '1') simPanel.classList.add('show');
const SIM_KEYS = { '1': 'comment', '2': 'like', '3': 'giftSmall', '4': 'giftMid', '5': 'giftBig', '6': 'share', '7': 'follow', '8': 'subscribe', '9': 'join' };
function simulate(kind) { handle(Sim[kind]()); }
simPanel.addEventListener('click', e => { const k = e.target.dataset.sim; if (k === 'storm') storm(); else if (k) simulate(k); });
function storm() { for (let i = 0; i < 40; i++) setTimeout(() => simulate(['comment', 'like', 'like', 'like', 'giftSmall', 'giftMid', 'share', 'follow'][i % 8]), i * 150); }
addEventListener('keydown', e => {
  if (SIM_KEYS[e.key]) simulate(SIM_KEYS[e.key]);
  else if (e.key === '0') storm();
  else if (e.key.toLowerCase() === 'h' || e.key.toLowerCase() === 'р') simPanel.classList.toggle('show');
  else if (e.key.toLowerCase() === 'r' || e.key.toLowerCase() === 'к') resetGame();
});
window.__game = { handle, boss, heroes, guardians, totalDmg, get shield() { return shieldUntil - now; }, get fury() { return fury; } };
})();
