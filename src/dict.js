import { callClaude, toolInput, CHEAP_MODEL, AppError } from './claude.js';
import { getKV, setKV } from './store.js';

const WIKI_LANG = { en: 'English', la: 'Latin', grc: 'Ancient Greek', de: 'German', fr: 'French', ja: 'Japanese', zh: 'Chinese', lzh: 'Chinese', ko: 'Korean' };
const MAX_EXTRACT = 7000;

export const cleanWord = w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
export const wordsOf = w => cleanWord(w).split(/\s+/).map(cleanWord).filter(Boolean);

const ENTRY_TOOL = {
  name: 'submit_entry',
  description: '사전 항목을 제출한다.',
  input_schema: {
    type: 'object',
    properties: {
      lemma: { type: 'string', description: '기본형(표제어)' },
      senses: { type: 'array', description: '품사별 사전적 의미', items: { type: 'object', properties: { pos: { type: 'string' }, defs: { type: 'array', items: { type: 'string' } } }, required: ['pos', 'defs'] } },
      etymology: { type: 'string', description: '어원 요약(한국어). 없으면 빈 문자열' },
      note: { type: 'string', description: '학습에 도움이 되는 짧은 참고(선택)' }
    },
    required: ['lemma', 'senses', 'etymology']
  }
};
const PHRASE_TOOL = {
  name: 'submit_phrase',
  description: '구문 설명을 제출한다.',
  input_schema: { type: 'object', properties: { explanation: { type: 'string' } }, required: ['explanation'] }
};

async function wikiPage(titles, signal) {
  const qs = new URLSearchParams({ action: 'query', format: 'json', prop: 'extracts', explaintext: '1', exlimit: 'max', redirects: '1', titles: titles.join('|'), origin: '*' });
  const r = await fetch('https://en.wiktionary.org/w/api.php?' + qs, { signal });
  if (!r.ok) throw new Error('wiktionary ' + r.status);
  const j = await r.json();
  const pages = Object.values(j.query?.pages || {}).filter(p => p.extract && p.extract.trim());
  if (!pages.length) return null;
  const want = titles.map(t => t.toLowerCase());
  pages.sort((a, b) => (want.indexOf(a.title.toLowerCase()) + 1 || 99) - (want.indexOf(b.title.toLowerCase()) + 1 || 99));
  return pages[0];
}

function section(extract, lang) {
  const name = WIKI_LANG[lang];
  if (!name) return extract;
  const m = extract.match(new RegExp('^== ?' + name + ' ?==\\s*$', 'm'));
  if (!m) return extract;
  const rest = extract.slice(m.index + m[0].length);
  const next = rest.search(/^== ?[^=\n][^\n]*==\s*$/m);
  return (next >= 0 ? rest.slice(0, next) : rest).trim();
}

// 변화형 항목("simple past and past participle of arrive" 같은 한 줄)만 기본형을 따라간다.
// 긴 항목(여러 뜻과 어원이 있는 단어)에서는 엉뚱한 단어를 잡을 수 있어 따라가지 않는다.
const LEMMA_RE = /^\s*(?:\([^)\n]*\)\s*)?(?:simple past|past participle|past tense|present participle|plural|third-person singular|comparative|superlative|gerund|inflection)[^\n.]{0,80}? of ([\p{L}'-]+)\s*$/imu;
const lemmaOf = text => (text.length < 1500 ? text.match(LEMMA_RE)?.[1] : null);

async function fetchSource(word, lang, signal) {
  const titles = [...new Set([word.toLowerCase(), word])];
  let page = await wikiPage(titles, signal);
  if (!page) return null;
  let text = section(page.extract, lang);
  const used = [page.title];
  const lem = lemmaOf(text);
  if (lem && lem.toLowerCase() !== page.title.toLowerCase()) {
    try {
      const lp = await wikiPage([lem.toLowerCase(), lem], signal);
      if (lp) { text += `\n\n[기본형 ${lp.title} 항목]\n` + section(lp.extract, lang); used.push(lp.title); }
    } catch { /* 기본형 항목이 없어도 원래 항목으로 진행 */ }
  }
  return { text: text.slice(0, MAX_EXTRACT), titles: used };
}

const langName = l => ({ en: '영어', la: '라틴어', grc: '고대 그리스어', de: '독일어', fr: '프랑스어', ja: '일본어', zh: '중국어', lzh: '한문(고전 중국어)', ko: '한국어' })[l] || '(자동 판별)';

/* 단어 하나의 사전 뜻과 어원. 결과는 기기에 저장해 두고 다시 쓴다. */
export async function lookupWord(word, lang, { signal, force = false } = {}) {
  const key = `dict:${lang}:${word.toLowerCase()}`;
  if (!force) { const c = await getKV(key); if (c) return c; }
  let src = null;
  try { src = await fetchSource(word, lang, signal); } catch (e) { if (signal?.aborted) throw new AppError('cancelled'); }
  const prompt = `단어: ${word}\n원문 언어: ${langName(lang)}\n\n` + (src
    ? `[Wiktionary 발췌]\n${src.text}\n\n위 발췌를 근거로 한국어로 정리한다. 발췌에 없는 내용은 지어내지 않는다.`
    : '사전 검색 결과가 없다. 네가 아는 범위에서 정리하되, 확실하지 않은 뜻이나 어원은 쓰지 않고 비워 둔다.') +
    '\n- lemma: 기본형(표제어).\n- senses: 품사별 사전적 의미. 한국어 뜻풀이로, 자주 쓰이는 뜻부터 최대 5개까지.\n- etymology: 어원을 한국어 2~3문장으로 요약. 발췌에 어원이 없거나 풀이할 것이 없는 단순한 단어면 빈 문자열.\n- note: 학습에 도움이 될 때만 한 줄(예: 변화형이면 어떤 형태인지). 없으면 생략.';
  const resp = await callClaude({ model: CHEAP_MODEL, tool: ENTRY_TOOL, maxTokens: 3000, signal, messages: [{ role: 'user', content: prompt }] });
  const entry = toolInput(resp, 'submit_entry');
  entry.source = src ? { kind: 'wiktionary', titles: src.titles } : { kind: 'model' };
  await setKV(key, entry);
  return entry;
}

/* 여러 단어로 된 구문의 뜻과 문법 구조. 문장 속에서만 풀이가 정해지므로 저장하지 않는다. */
export async function explainPhrase(phrase, sentence, gloss, lang, { signal } = {}) {
  const resp = await callClaude({
    model: CHEAP_MODEL, tool: PHRASE_TOOL, maxTokens: 2000, signal,
    messages: [{ role: 'user', content: `원문 언어: ${langName(lang)}\n문장: ${sentence}\n구문: ${phrase}\n문장 속 풀이: ${gloss}\n\n이 구문의 뜻, 문법 구조(시제·태·부정사 등), 관용 표현이면 그 설명을 한국어 2~4문장으로 설명한다. 확실하지 않은 것은 쓰지 않는다.` }]
  });
  return toolInput(resp, 'submit_phrase').explanation;
}
