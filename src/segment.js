const ABBR = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|etc|No|Co|Inc|Prof|Rev|Gen|Capt|Col|Lt|Mt|Fig|Vol|Ch|pp?|cf|viz)|\be\.g|\bi\.e)\.$/;

export function splitSegments(text, mode = 'sentence') {
  const out = [];
  const lines = text.replace(/\r/g, '').split(/\n+/);
  for (const line of lines) {
    const p = line.trim();
    if (!p) continue;
    if (mode === 'paragraph') { out.push(p); continue; }
    const rough = p.split(/(?<=[。！？])|(?<=[.!?]["”’')\]]?)\s+(?=["“‘'(\[]?[A-Z가-힣㐀-鿿Ͱ-Ͽ])/).map(s => s.trim()).filter(Boolean);
    let cur = '';
    for (const s of rough) {
      cur = cur ? cur + ' ' + s : s;
      if (ABBR.test(cur)) continue;
      out.push(cur); cur = '';
    }
    if (cur) out.push(cur);
  }
  const merged = [];
  for (const s of out) {
    if (merged.length && s.length < 8 && !/[。！？.!?]$/.test(merged[merged.length - 1])) merged[merged.length - 1] += ' ' + s;
    else merged.push(s);
  }
  return merged;
}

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
