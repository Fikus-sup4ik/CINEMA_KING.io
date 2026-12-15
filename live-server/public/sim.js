// Генератор фейкових подій для режиму симуляції (однаковий формат із сервером).
window.Sim = (() => {
  const names = ['Оксана', 'max_lampa', 'Dima_UA', 'kitty.cat', 'Богдан', 'olya_tt', 'NightFox', 'Sasha', 'Taras2000', 'Ira.Live', 'Vlad', 'pixel_boy', 'Marta', 'Andrii_K', 'zhenya', 'Lesya'];
  const comments = ['Давай бий його!', 'гоу гоу', 'я тут 💪', 'вперед!', 'хто сильніший?', 'ха-ха', '🔥🔥🔥', 'привіт стрімер', 'бос слабак', 'ще!'];
  const gifts = [
    { id: '5655', name: 'Троянда', diamonds: 1 },
    { id: '5269', name: 'TikTok', diamonds: 1 },
    { id: '6064', name: 'Пончик', diamonds: 30 },
    { id: '5760', name: 'Капелюх', diamonds: 99 },
    { id: '6369', name: 'Лев', diamonds: 500 },
    { id: '7934', name: 'Всесвіт', diamonds: 1500 },
  ];
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const user = (name = pick(names) + (Math.random() < 0.5 ? '' : '_' + Math.floor(Math.random() * 99))) => ({ id: name.toLowerCase(), name, avatar: '' });
  return {
    comment: () => ({ kind: 'comment', user: user(), text: pick(comments) }),
    voteA: () => ({ kind: 'comment', user: user(), text: pick(['А', 'a', 'за А!', 'А 🔥', '1']) }),
    voteB: () => ({ kind: 'comment', user: user(), text: pick(['Б', 'b', 'за Б', 'Б!!!', '2']) }),
    like: () => ({ kind: 'like', user: user(), count: 5 + Math.floor(Math.random() * 25) }),
    giftSmall: () => ({ kind: 'gift', user: user(), gift: { ...pick(gifts.slice(0, 2)), count: 1 + Math.floor(Math.random() * 5) } }),
    giftMid: () => ({ kind: 'gift', user: user(), gift: { ...pick(gifts.slice(2, 4)), count: 1 } }),
    giftBig: () => ({ kind: 'gift', user: user(), gift: { ...pick(gifts.slice(4)), count: 1 } }),
    share: () => ({ kind: 'share', user: user() }),
    follow: () => ({ kind: 'follow', user: user() }),
    subscribe: () => ({ kind: 'subscribe', user: user() }),
    join: () => ({ kind: 'join', user: user() }),
  };
})();
