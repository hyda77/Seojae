export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'value') e.value = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

export function sleep(ms, signal) {
  return new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('cancelled'); e.code = 'cancelled'; rej(e); }, { once: true });
  });
}

export function fmtDate(ms) {
  try { return new Date(ms).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }); } catch { return ''; }
}

export const LANGS = {
  auto: '자동 감지', en: '영어', ko: '한국어', lzh: '한문(고전 중국어)', zh: '중국어(현대)', ja: '일본어',
  de: '독일어', fr: '프랑스어', la: '라틴어', grc: '고대 그리스어', other: '기타'
};
export const LANG_ATTR = { en: 'en', ko: 'ko', lzh: 'lzh', zh: 'zh', ja: 'ja', de: 'de', fr: 'fr', la: 'la', grc: 'grc' };

export function detectLang(text) {
  const s = text.slice(0, 4000);
  const c = { hangul: 0, kana: 0, han: 0, latin: 0, greek: 0 };
  for (const ch of s) {
    const x = ch.codePointAt(0);
    if (x >= 0xac00 && x <= 0xd7af) c.hangul++;
    else if (x >= 0x3040 && x <= 0x30ff) c.kana++;
    else if (x >= 0x3400 && x <= 0x9fff) c.han++;
    else if ((x >= 0x41 && x <= 0x5a) || (x >= 0x61 && x <= 0x7a) || (x >= 0xc0 && x <= 0x24f)) c.latin++;
    else if (x >= 0x370 && x <= 0x3ff) c.greek++;
  }
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  if (!total) return 'other';
  const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  if (top[1] / total < 0.5) return 'other';
  switch (top[0]) {
    case 'hangul': return 'ko';
    case 'kana': return 'ja';
    case 'han': return c.kana ? 'ja' : 'zh';
    case 'greek': return 'grc';
    default: {
      const words = s.toLowerCase().match(/\b(the|and|of|to|that|which|was|with)\b/g) || [];
      return words.length > s.length / 120 ? 'en' : 'other';
    }
  }
}

let toastTimer;
export function toast(msg, ms = 3200) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

export function confirmButton(label, confirmLabel, fn, cls = 'btn danger') {
  const b = h('button', { class: cls, type: 'button' }, label);
  let t;
  b.addEventListener('click', () => {
    if (b.dataset.armed) { clearTimeout(t); delete b.dataset.armed; b.textContent = label; fn(); return; }
    b.dataset.armed = '1'; b.textContent = confirmLabel;
    t = setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 3500);
  });
  return b;
}

export function download(filename, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export function pickFiles({ accept, multiple, capture } = {}) {
  return new Promise(resolve => {
    const i = h('input', { type: 'file', accept, multiple: !!multiple, capture, style: 'display:none' });
    i.addEventListener('change', () => { resolve([...i.files]); i.remove(); });
    i.addEventListener('cancel', () => { resolve([]); i.remove(); });
    document.body.append(i); i.click();
  });
}
