import { callClaude, toolInput, AppError, CHEAP_MODEL } from './claude.js';
import { listGlossary, listDocs, parasOfDoc, getKV } from './store.js';
import { Bm25 } from './bm25.js';
import { LANGS } from './util.js';

export const STYLES = {
  '합니다체': '번역문은 "~합니다/입니다"체(격식 있는 존대)로 쓴다.',
  '한다체': '번역문은 "~한다/이다"체(평어, 서술체)로 쓴다.',
  '해요체': '번역문은 "~해요/이에요"체(부드러운 존대)로 쓴다.'
};

const toolFor = withMeaning => {
  const t = {
  name: 'submit_translation',
  description: '구절별 번역 결과를 제출한다.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            i: { type: 'integer', description: '구절 번호' },
            tokens: { type: 'array', description: '단어·구문. 원문을 어순대로 끊은 단위와 한국어 풀이', items: { type: 'object', properties: { w: { type: 'string' }, g: { type: 'string' } }, required: ['w', 'g'] } },
            literal: { type: 'string', description: '직역. 단어·구문의 풀이를 원문 어순 그대로 이어 붙인 문장' },
            natural: { type: 'string', description: '자연스러운 한국어 번역' },
            meaning: { type: 'string', description: '의미와 해석(2~4문장)' },
            cites: { type: 'array', items: { type: 'string' }, description: '근거로 삼은 참고 문헌 라벨(R1 등). 없으면 빈 배열' }
          },
          required: ['i', 'tokens', 'literal', 'natural', 'meaning']
        }
      }
    },
    required: ['items']
  }
  };
  if (!withMeaning) {
    const it = t.input_schema.properties.items.items;
    delete it.properties.meaning;
    it.required = it.required.filter(k => k !== 'meaning');
  }
  return t;
};
const TERMS_TOOL = {
  name: 'submit_terms',
  description: '검색어를 제출한다.',
  input_schema: { type: 'object', properties: { terms: { type: 'array', items: { type: 'string' } } }, required: ['terms'] }
};

let idxCache = { key: '', idx: null, refs: [] };
async function refIndex() {
  const refs = (await listDocs('ref')).filter(r => r.enabled !== false && r.indexed);
  const key = refs.map(r => r.id + ':' + (r.updatedAt || 0)).join('|');
  if (idxCache.key === key) return idxCache;
  const paras = [];
  for (const r of refs) for (const p of await parasOfDoc(r.id)) paras.push({ ...p, title: r.title, lang: r.lang, unit: r.source === 'text' ? '구간' : '쪽' });
  idxCache = { key, idx: paras.length ? new Bm25(paras) : null, refs };
  return idxCache;
}

export async function searchRefs(query, k = 8) {
  const ri = await refIndex();
  if (!ri.idx) return [];
  return ri.idx.search(query, k, 0.5).map(f => ({ docId: f.p.docId, n: f.p.n, unit: f.p.unit, title: f.p.title, page: f.p.page, text: f.p.text, score: f.s }));
}

export async function makeContext() {
  const [glossary, ri, style, crossLang, withMeaning] = await Promise.all([listGlossary(), refIndex(), getKV('style'), getKV('crossLang'), getKV('withMeaning')]);
  return { glossary, ri, style: style || '합니다체', crossLang: crossLang !== false, withMeaning: withMeaning === true };
}

function termHits(glossary, text) {
  const low = text.toLowerCase();
  const hits = [];
  for (const g of glossary) {
    const t = g.term.toLowerCase();
    const ok = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}][\p{L} '’-]*$/u.test(t)
      ? new RegExp('(^|[^\\p{L}])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^\\p{L}])', 'iu').test(low)
      : low.includes(t);
    if (ok) hits.push(g);
    if (hits.length >= 40) break;
  }
  return hits;
}

async function crossTerms(doc, text, ctx, signal) {
  const docLang = doc.lang;
  const other = [...new Set(ctx.ri.refs.map(r => r.lang).filter(l => l && l !== 'auto' && l !== docLang))];
  if (!other.length) return '';
  try {
    const resp = await callClaude({
      model: CHEAP_MODEL, signal, maxTokens: 2000, tool: TERMS_TOOL,
      messages: [{ role: 'user', content: `다음 원문 구절과 관련된 핵심 개념어를 ${other.map(l => LANGS[l] || l).join(', ')}(으)로 바꿔 검색어 12개 이내로 제출하라. 한국어라면 번역문에서 쓰일 법한 단어(어간 형태)로 적는다.\n\n${text}` }]
    });
    return (toolInput(resp, 'submit_terms').terms || []).join(' ');
  } catch (e) { if (e.code === 'cancelled' || e.code === 'nokey' || e.code === 'badkey') throw e; return ''; }
}

export async function translateBatch(doc, segs, prev, ctx, signal) {
  const joined = segs.map(s => s.src).join('\n');
  const hits = termHits(ctx.glossary, joined);

  let refText = '', labels = [];
  if (ctx.ri.idx) {
    const extra = ctx.crossLang ? await crossTerms(doc, joined, ctx, signal) : '';
    const found = ctx.ri.idx.search(joined + ' ' + extra + ' ' + hits.map(h => h.ko).join(' '), 5);
    labels = found.map((f, i) => ({ label: 'R' + (i + 1), docId: f.p.docId, n: f.p.n, title: f.p.title, page: f.p.page, unit: f.p.unit }));
    refText = found.map((f, i) => `[R${i + 1}] 《${f.p.title}》 ${f.p.page}${f.p.unit}\n${f.p.text.slice(0, 800)}`).join('\n\n');
  }

  const langName = doc.lang && doc.lang !== 'auto' ? LANGS[doc.lang] : '(자동 판별)';
  const system = [
    '너는 문헌 전문 번역가이자 해설자다. 원문 구절을 현대 한국어로 번역한다.',
    STYLES[ctx.style] || STYLES['합니다체'],
    '원칙: 원문의 뜻에 충실하되 한국어로 자연스럽게 쓴다. 용어집의 번역어는 반드시 따른다. 확실하지 않은 사실을 지어내지 않는다.' + (ctx.withMeaning ? ' 해석은 근거가 있는 것만 단정하고, 해석이 갈리면 갈린다고 쓴다.' : ''),
    '결과는 반드시 submit_translation 도구로 제출한다.',
    doc.instructions ? '[이 문헌에 대한 지침]\n' + doc.instructions : ''
  ].filter(Boolean).join('\n\n');

  const user = [
    `원문 언어: ${langName}` + (doc.genre ? `\n문헌 성격: ${doc.genre}` : '') + `\n문헌 제목: ${doc.title}`,
    hits.length ? '[용어집 — 이 번역어를 따를 것]\n' + hits.map(g => `- ${g.term} → ${g.ko}` + (g.note ? ` (${g.note})` : '')).join('\n') : '',
    refText ? '[참고 문헌 발췌 — 관련 있을 때만 번역에 반영하고' + (ctx.withMeaning ? ', 해석에서 문헌 제목을 밝히며' : '') + ' cites에 라벨을 적는다]\n' + refText : '',
    prev ? `[바로 앞 구절]\n원문: ${prev.src}` + (prev.natural ? `\n번역: ${prev.natural}` : '') : '',
    '[번역할 구절]\n' + segs.map((s, k) => `${k + 1}. ${s.src}`).join('\n'),
    '각 구절에 대해 제출할 것:\n' +
    '- tokens(단어·구문): 원문을 어순 그대로 단어·어절·구 단위로 끊고 단위마다 한국어 풀이를 붙인다. w는 원문 글자 그대로(구두점은 앞 단위에 붙임)이며 이어 붙이면 원문이 되어야 한다. g는 짧은 풀이이고 문법 정보는 가운데점으로 덧붙인다(예: 과거·3인칭). 한문은 글자마다가 아니라 의미 단위로 끊는다.\n' +
    '- literal(직역): tokens의 풀이를 원문 어순 그대로 이어서 한 문장으로 만든다. 문장을 재배열하거나 다듬거나 의역하지 않고 원문 구조를 그대로 따른다. 어색해도 되며 한국어 조사와 어미만 최소한으로 보정한다. 자연스럽게 고치는 일은 natural에서 한다.\n' +
    '- natural: 자연스러운 한국어 번역.\n' +
    (ctx.withMeaning ? '- meaning: 의미와 해석 2~4문장. 핵심 개념과 용어, 문법·어휘의 까다로운 점, 배경과 문맥, 해석이 갈리는 곳.\n' : '') +
    '- cites: 근거로 삼은 참고 문헌 라벨 배열(없으면 빈 배열).'
  ].filter(Boolean).join('\n\n');

  const resp = await callClaude({ system, messages: [{ role: 'user', content: user }], tool: toolFor(ctx.withMeaning), signal });
  const items = toolInput(resp, 'submit_translation').items;
  if (!Array.isArray(items)) throw new AppError('no_tool');
  const byI = new Map(items.map(x => [Number(x.i), x]));
  let ok = 0;
  segs.forEach((s, k) => {
    const x = byI.get(k + 1);
    if (x && Array.isArray(x.tokens) && x.natural) {
      s.tokens = x.tokens.filter(t => t && t.w != null).map(t => ({ w: String(t.w), g: String(t.g ?? '') }));
      s.literal = String(x.literal || '');
      s.natural = String(x.natural);
      s.meaning = String(x.meaning || '');
      s.cites = (x.cites || []).map(l => labels.find(b => b.label === l)).filter(Boolean).map(b => ({ docId: b.docId, n: b.n, title: b.title, page: b.page, unit: b.unit }));
      s.state = 'done'; ok++;
    }
  });
  if (!ok) throw new AppError('no_tool');
}
