import { getKV } from './store.js';
import { sleep } from './util.js';

export const MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 (균형, 기본)' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5 (가장 정밀, 비쌈)' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5 (빠르고 저렴)' }
];
export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const CHEAP_MODEL = 'claude-haiku-5-5';
const URL = 'https://api.anthropic.com/v1/messages';

let thinkingRejected = false;

export class AppError extends Error {
  constructor(code, detail) { super(detail || code); this.code = code; this.detail = detail || ''; }
}
export const ERROR_COPY = {
  nokey: '설정에서 Claude API 키를 먼저 입력해 주세요.',
  badkey: 'API 키가 올바르지 않거나 권한이 없습니다. 설정에서 확인해 주세요.',
  rate_limited: '요청이 너무 많거나 사용 한도에 닿았습니다. 잠시 뒤 이어서 번역해 주세요.',
  overloaded: '서버가 바쁩니다. 잠시 뒤 이어서 번역해 주세요.',
  network: '인터넷 연결을 확인해 주세요.',
  bad_request: '요청이 거절되었습니다.',
  truncated: '응답이 길이 제한에서 잘렸습니다.',
  no_tool: '응답 형식이 맞지 않습니다.',
  cancelled: '중지했습니다.',
  noocr: '이 쪽은 글자를 읽어야 합니다. 설정에서 자동 OCR을 켜거나 쪽에서 직접 OCR을 눌러 주세요.'
};
export const errorText = e => (ERROR_COPY[e?.code] || '문제가 생겼습니다.') + (e?.detail && e.code !== 'cancelled' ? ' (' + e.detail.slice(0, 160) + ')' : '');

export async function callClaude({ system, messages, tool, maxTokens = 16000, model, signal }) {
  const key = (await getKV('apiKey')) || '';
  if (!key) throw new AppError('nokey');
  const body = { model: model || (await getKV('model')) || DEFAULT_MODEL, max_tokens: maxTokens, messages };
  if (tool) {
    // 일부 모델은 tool_choice 강제(type: tool/any)를 지원하지 않으므로 auto로 두고 지시문으로 요청한다.
    body.tools = [tool];
    body.tool_choice = { type: 'auto' };
    system = (system ? system + '\n\n' : '') + `결과는 반드시 ${tool.name} 도구를 호출해 제출한다. 도구 호출 외의 글은 쓰지 않는다.`;
  }
  if (system) body.system = system;
  // 번역에는 깊이 생각하는 단계가 대부분 필요 없고 시간만 늘린다. 기본은 끄고, 설정에서 켤 수 있다.
  if (((await getKV('speed')) || 'fast') === 'fast' && !thinkingRejected) body.thinking = { type: 'disabled' };
  let delay = 3000;
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(URL, {
        method: 'POST', signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify(body)
      });
    } catch (e) {
      if (signal?.aborted) throw new AppError('cancelled');
      if (attempt === 3) throw new AppError('network');
      await sleep(delay, signal); delay *= 2; continue;
    }
    if (res.ok) return res.json();
    let detail = '';
    try { detail = (await res.json()).error?.message || ''; } catch { /* ignore */ }
    if (res.status === 401 || res.status === 403) throw new AppError('badkey', detail);
    if (res.status === 400 && body.thinking && /thinking/i.test(detail)) { thinkingRejected = true; delete body.thinking; continue; }
    if (res.status === 400) throw new AppError('bad_request', detail);
    if (res.status === 429 || res.status === 529 || res.status >= 500) {
      if (attempt === 3) throw new AppError(res.status === 429 ? 'rate_limited' : 'overloaded', detail);
      const ra = Number(res.headers.get('retry-after')) || 0;
      await sleep(Math.max(ra * 1000, delay), signal); delay *= 2; continue;
    }
    throw new AppError('http_' + res.status, detail);
  }
}

export function toolInput(resp, name) {
  if (resp.stop_reason === 'max_tokens') throw new AppError('truncated');
  const b = (resp.content || []).find(c => c.type === 'tool_use' && c.name === name);
  if (!b) {
    // 도구 대신 글로 답한 경우: 글 속의 JSON을 꺼내 본다.
    const t = textOf(resp), a = t.indexOf('{'), z = t.lastIndexOf('}');
    if (a >= 0 && z > a) { try { return JSON.parse(t.slice(a, z + 1)); } catch { /* 아래에서 실패 처리 */ } }
    throw new AppError('no_tool');
  }
  let input = b.input;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { throw new AppError('no_tool'); } }
  return input;
}
export const textOf = resp => (resp.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
