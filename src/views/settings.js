import { h, toast, download, pickFiles } from '../util.js';
import { getKV, setKV, exportAll, importAll } from '../store.js';
import { MODELS, DEFAULT_MODEL, callClaude, errorText, CHEAP_MODEL } from '../claude.js';
import { STYLES } from '../translate.js';

export function renderSettings(root) {
  const key = h('input', { type: 'password', id: 's-key', autocomplete: 'off', placeholder: 'sk-ant-…' });
  const model = h('select', { id: 's-model' }, MODELS.map(m => h('option', { value: m.id, text: m.label })));
  const style = h('select', { id: 's-style' }, Object.keys(STYLES).map(s => h('option', { text: s })));
  const seg = h('select', { id: 's-seg' }, h('option', { value: 'sentence', text: '문장 단위 (단어·구문이 촘촘함)' }), h('option', { value: 'paragraph', text: '문단 단위 (호출이 적음)' }));
  const speed = h('select', { id: 's-speed' }, h('option', { value: 'fast', text: '빠르게 (기본)' }), h('option', { value: 'deep', text: '정밀하게 (모델이 먼저 깊이 생각, 훨씬 느림)' }));
  const conc = h('select', { id: 's-conc' }, [1, 2, 3, 4, 5].map(n => h('option', { value: String(n), text: n === 3 ? '3개 (기본)' : n + '개' })));
  const ocr = h('input', { type: 'checkbox', id: 's-ocr' });
  const cross = h('input', { type: 'checkbox', id: 's-cross' });
  const meaning = h('input', { type: 'checkbox', id: 's-meaning' });
  const keyState = h('div', { class: 'hint' });
  const storage = h('div', { class: 'hint' });

  (async () => {
    const k = await getKV('apiKey');
    keyState.textContent = k ? '키가 저장되어 있습니다 (…' + k.slice(-4) + ')' : '아직 키가 없습니다.';
    model.value = (await getKV('model')) || DEFAULT_MODEL;
    style.value = (await getKV('style')) || '합니다체';
    seg.value = (await getKV('segMode')) || 'sentence';
    speed.value = (await getKV('speed')) || 'fast';
    conc.value = String(Number(await getKV('concurrency')) || 3);
    ocr.checked = (await getKV('autoOcr')) !== false;
    cross.checked = (await getKV('crossLang')) !== false;
    meaning.checked = (await getKV('withMeaning')) === true;
    try {
      const e = await navigator.storage.estimate(); const p = await navigator.storage.persisted?.();
      storage.textContent = `저장 공간 ${(e.usage / 1048576).toFixed(1)}MB 사용 · 영구 보관 ${p ? '허용됨' : '아직 아님'}`;
    } catch { storage.textContent = ''; }
  })();

  const save = async (k, v) => { await setKV(k, v); toast('저장했습니다.', 1500); };
  model.addEventListener('change', () => save('model', model.value));
  style.addEventListener('change', () => save('style', style.value));
  seg.addEventListener('change', () => save('segMode', seg.value));
  speed.addEventListener('change', () => save('speed', speed.value));
  conc.addEventListener('change', () => save('concurrency', Number(conc.value)));
  ocr.addEventListener('change', () => save('autoOcr', ocr.checked));
  cross.addEventListener('change', () => save('crossLang', cross.checked));
  meaning.addEventListener('change', () => save('withMeaning', meaning.checked));

  root.append(
    h('div', { class: 'head' }, h('div', {}, h('h1', { text: '설정' }))),
    h('div', { class: 'card stack' },
      h('h2', { text: 'Claude API 키' }),
      h('div', { class: 'hint', text: '번역과 글자 읽기는 이 키로 Claude를 직접 호출합니다. 키는 이 기기에만 저장되고 다른 곳으로 보내지 않습니다. console.anthropic.com에서 월 사용 한도를 걸어 두시길 권합니다.' }),
      h('label', { class: 'f', for: 's-key' }, '키', key), keyState,
      h('div', { class: 'btns' },
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          const v = key.value.trim(); if (!v) return toast('키를 입력해 주세요.');
          await setKV('apiKey', v); key.value = ''; keyState.textContent = '키가 저장되어 있습니다 (…' + v.slice(-4) + ')'; toast('저장했습니다.');
        } }, '키 저장'),
        h('button', { class: 'btn', type: 'button', onclick: async e => {
          e.target.disabled = true;
          try { await callClaude({ model: CHEAP_MODEL, maxTokens: 8, messages: [{ role: 'user', content: '안녕' }] }); toast('연결되었습니다.'); }
          catch (err) { toast(errorText(err), 6000); }
          e.target.disabled = false;
        } }, '연결 확인'),
        h('button', { class: 'btn danger', type: 'button', onclick: async () => { await setKV('apiKey', ''); keyState.textContent = '키를 지웠습니다.'; } }, '키 지우기'))),
    h('div', { class: 'card stack', style: 'margin-top:12px' },
      h('h2', { text: '번역 방식' }),
      h('label', { class: 'f', for: 's-model' }, '모델', model),
      h('label', { class: 'f', for: 's-style' }, '번역 문체', style),
      h('label', { class: 'f', for: 's-seg' }, '구절 나누기', seg),
      h('label', { class: 'f', for: 's-speed' }, '번역 속도', speed),
      h('label', { class: 'f', for: 's-conc' }, '동시에 보내는 묶음 수 (많을수록 빠르지만 사용 한도에 먼저 닿을 수 있습니다)', conc),
      h('label', { style: 'display:flex;gap:10px;align-items:center' }, ocr, '글자가 없는 쪽(스캔·사진)은 번역 전에 자동으로 읽기'),
      h('label', { style: 'display:flex;gap:10px;align-items:center' }, cross, '언어가 다른 참고 문헌도 찾기 (짧은 추가 호출이 듭니다)'),
      h('label', { style: 'display:flex;gap:10px;align-items:center' }, meaning, '의미와 해석도 덧붙이기 (답이 길어져 시간과 비용이 늘어납니다)')),
    h('div', { class: 'card stack', style: 'margin-top:12px' },
      h('h2', { text: '백업' }),
      h('div', { class: 'hint', text: '문헌의 글, 번역, 참고 문헌 색인, 용어집, 설정을 파일 하나로 저장합니다. 원본 PDF·사진 파일과 API 키는 들어가지 않습니다. 브라우저 데이터가 지워질 때를 대비해 가끔 내려받으세요.' }),
      h('div', { class: 'btns' },
        h('button', { class: 'btn primary', type: 'button', onclick: async () => { download('대역서재-백업-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(await exportAll()), 'application/json'); } }, '백업 내려받기'),
        h('button', { class: 'btn', type: 'button', onclick: async () => {
          const [f] = await pickFiles({ accept: '.json,application/json' }); if (!f) return;
          try { const r = await importAll(JSON.parse(await f.text())); toast(`문헌 ${r.docs}건을 복원했습니다.`); } catch (e) { toast(e.message || '복원하지 못했습니다.', 6000); }
        } }, '백업 불러오기'),
        h('button', { class: 'btn', type: 'button', onclick: async () => { const ok = await navigator.storage?.persist?.(); toast(ok ? '영구 보관이 허용되었습니다.' : '브라우저가 허용하지 않았습니다.'); } }, '데이터 지워짐 방지 요청')),
      storage));
}
