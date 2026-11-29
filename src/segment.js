const ABBR = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|etc|No|Co|Inc|Prof|Rev|Gen|Capt|Col|Lt|Mt|Fig|Vol|Ch|pp?|cf|viz)|\be\.g|\bi\.e)\.$/;

/* 구절로 나누고, 각 구절이 원문의 몇 번째 문단(줄)에서 나왔는지도 돌려준다. */
export function splitSegmentsP(text, mode = 'sentence') {
  const out = [];
  text.replace(/\r/g, '').split(/\n+/).forEach((line, para) => {
    const p = line.trim();
    if (!p) return;
    if (mode === 'paragraph') { out.push({ src: p, para }); return; }
    const rough = p.split(/(?<=[。！？])|(?<=[.!?]["”’')\]]?)\s+(?=["“‘'(\[]?[A-Z가-힣\u3400-\u9fff\u0370-\u03ff])/).map(s => s.trim()).filter(Boolean);
    let cur = '';
    for (const s of rough) {
      cur = cur ? cur + ' ' + s : s;
      if (ABBR.test(cur)) continue;
      out.push({ src: cur, para }); cur = '';
    }
    if (cur) out.push({ src: cur, para });
  });
  const merged = [];
  for (const o of out) {
    const last = merged[merged.length - 1];
    if (last && last.para === o.para && o.src.length < 8 && !/[。！？.!?]$/.test(last.src)) last.src += ' ' + o.src;
    else merged.push(o);
  }
  return merged;
}
export const splitSegments = (text, mode = 'sentence') => splitSegmentsP(text, mode).map(o => o.src);

/* 한 쪽의 본문을 문단 단위로 쪼개 참고 문헌 단락으로 쓴다. */
export function paragraphsOf(text, max = 900) {
  const out = [];
  for (const block of text.split(/\n{2,}/)) {
    const t = block.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (t.length <= max) { out.push(t); continue; }
    let cur = '';
    for (const s of splitSegments(t)) {
      if ((cur + ' ' + s).length > max && cur) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s;
    }
    if (cur) out.push(cur);
  }
  return out;
}
