// repairJson/parseJson 검증
function repairJson(t) {
  let out = ''; let inStr = false; let esc = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (esc) { out += ch; esc = false; continue; }
    if (ch === '\\') { out += ch; esc = true; continue; }
    if (ch === '"') { inStr = !inStr; out += ch; continue; }
    if (inStr) {
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) { out += '\\u' + code.toString(16).padStart(4, '0'); continue; }
    }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}
function parseJson(text) {
  let t = (text || '').trim();
  const s = t.indexOf('{'); const e = t.lastIndexOf('}');
  if (s !== -1 && e !== -1) t = t.slice(s, e + 1);
  try { return JSON.parse(t); } catch (err) { return JSON.parse(repairJson(t)); }
}

// 케이스1: 문자열 값에 실제 개행/탭 (LLM이 자주 내는 형태)
const broken1 = '{"post": "첫 줄\n둘째 줄\t탭 포함", "thread": []}';
// 케이스2: 트레일링 콤마
const broken2 = '{"a": "x", "b": [1,2,],}';
// 케이스3: 정상
const ok = '{"a": 1, "b": "hello"}';

for (const [name, s] of [['개행/탭', broken1], ['트레일링콤마', broken2], ['정상', ok]]) {
  let rawOk = true;
  try { JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch (e) { rawOk = false; }
  try {
    const o = parseJson(s);
    console.log(`[${name}] 원본파싱=${rawOk} → parseJson 성공:`, JSON.stringify(o).slice(0, 60));
  } catch (e) {
    console.log(`[${name}] parseJson 실패:`, e.message.slice(0, 50));
  }
}
