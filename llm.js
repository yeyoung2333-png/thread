// llm.js
// Claude API 호출: 페르소나 기반 키워드 추천 / 게시물 바이럴 분석
const Anthropic = require('@anthropic-ai/sdk');
const { jsonrepair } = require('jsonrepair'); // LLM이 뱉는 깨진 JSON(따옴표/개행/트레일링콤마 등) 복구
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const MODEL = 'claude-opus-5';

// ---- API 키 저장/조회 (config.json 또는 환경변수) ----
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { return {}; }
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}
function getApiKey() {
  return process.env.ANTHROPIC_API_KEY || loadConfig().anthropicApiKey || '';
}
function setApiKey(key) {
  const cfg = loadConfig();
  cfg.anthropicApiKey = (key || '').trim();
  saveConfig(cfg);
}
function hasApiKey() { return !!getApiKey(); }

// ---- AI(크레딧) 사용 on/off 스위치 ----
// 외부 공개(터널) 시 남이 눌러 크레딧이 나가지 않도록 끌 수 있음.
function getAiDisabled() { return !!loadConfig().aiDisabled; }
function setAiDisabled(v) { const c = loadConfig(); c.aiDisabled = !!v; saveConfig(c); }

// ---- 페르소나 저장/조회 ----
function getPersona() { return loadConfig().persona || ''; }
function setPersona(text) {
  const cfg = loadConfig();
  cfg.persona = (text || '').trim();
  saveConfig(cfg);
}

// ---- 연동된 스레드 계정 핸들 저장/조회 ----
function getThreadsHandle() { return loadConfig().threadsHandle || ''; }
function setThreadsHandle(h) { const cfg = loadConfig(); cfg.threadsHandle = h || ''; saveConfig(cfg); }

// ---- 꼬리말(footer) 저장/조회 ----
function getFooter() { return loadConfig().footer || ''; }
function setFooter(text) {
  const cfg = loadConfig();
  cfg.footer = (text || '').trim();
  saveConfig(cfg);
}

// apiKey: 요청별(사용자 본인) 키. 없으면 로컬 config/env 폴백(소유자 로컬용).
function client(apiKey) {
  const key = apiKey || getApiKey();
  if (!key) throw new Error('Anthropic API 키가 없어요. 우측 상단 “API 키”에서 본인 키(sk-ant-...)를 입력해 주세요.');
  if (getAiDisabled()) throw new Error('🔌 Claude(AI) 사용이 잠시 꺼져 있어요. 잠시 후 다시 시도해 주세요.');
  // maxRetries: 과부하(529)/429/5xx/연결오류 자동 재시도 (백오프)
  return new Anthropic({ apiKey: key, maxRetries: 5 });
}

// 과부하 등 일시적 오류는 직접 한 번 더 재시도(백오프)
async function withRetry(fn, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); }
    catch (e) {
      last = e;
      const msg = (e && e.message) || '';
      const status = e && e.status;
      const retryable = /overloaded|rate.?limit|timeout|ECONNRESET|529|503|502|500/i.test(msg) || status === 529 || status === 429 || (status >= 500 && status < 600);
      if (!retryable) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw last;
}

// 원본 API 오류를 사용자용 한국어 메시지로 변환
function friendlyMessage(e) {
  const msg = (e && e.message) || '';
  const status = e && e.status;
  if (/overloaded/i.test(msg) || status === 529) return '⏳ 지금 Claude(AI) 서버가 일시적으로 과부하 상태예요. 30초쯤 뒤에 다시 시도해 주세요.';
  if (/rate.?limit/i.test(msg) || status === 429) return '요청이 몰려 잠시 제한됐어요. 잠깐 뒤 다시 시도해 주세요.';
  if (status === 401 || /authentication|invalid.*api.?key/i.test(msg)) return 'API 키가 유효하지 않아요. 설정에서 키를 확인해 주세요.';
  if (/credit|billing|insufficient/i.test(msg)) return 'Anthropic 크레딧이 부족한 것 같아요. 콘솔에서 크레딧을 확인해 주세요.';
  if (status >= 500) return '⏳ AI 서버가 일시적으로 불안정해요. 잠시 후 다시 시도해 주세요.';
  return msg || '알 수 없는 오류가 발생했어요. 다시 시도해 주세요.';
}

// 모든 AI 출력에서 금지어 치환 (한 곳에서 전역 적용)
const BANNED = [[/수강생/g, '구독자']];
function sanitizeDeep(v) {
  if (typeof v === 'string') { let s = v; for (const [re, rep] of BANNED) s = s.replace(re, rep); return s; }
  if (Array.isArray(v)) return v.map(sanitizeDeep);
  if (v && typeof v === 'object') { for (const k in v) v[k] = sanitizeDeep(v[k]); return v; }
  return v;
}

// 응답 텍스트에서 JSON만 안전하게 파싱.
// LLM이 문자열 안에 이스케이프 안 된 따옴표("...")·실제 줄바꿈·트레일링 콤마 등을
// 넣어 JSON이 깨지는 경우가 잦아, 실패 시 jsonrepair로 복구 후 재파싱한다.
function parseJson(text) {
  let t = (text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const s = t.indexOf('{');
  const e = t.lastIndexOf('}');
  if (s !== -1 && e !== -1) t = t.slice(s, e + 1);
  let obj;
  try { obj = JSON.parse(t); }
  catch (err) {
    try { obj = JSON.parse(jsonrepair(t)); } // 따옴표/개행/트레일링콤마 등 자동 복구
    catch (err2) { throw new Error('AI 응답을 해석하지 못했어요. 다시 시도해 주세요.'); }
  }
  return sanitizeDeep(obj); // 금지어(수강생 등) 전역 제거
}

// 응답에서 text 블록만 합치기
function textOf(resp) {
  return (resp.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}

// ---- 1) 페르소나 → 키워드 추천 ----
async function recommendKeywords(persona, apiKey) {
  const c = client(apiKey);
  const prompt = `너는 한국 Threads(스레드) 콘텐츠 전략가야.
아래 사용자의 페르소나를 보고, 이 사람이 Threads에서 검색·분석하면 좋을 **한국어 키워드**를 10개 추천해.
각 키워드는 실제로 스레드에서 글이 많이 나올 법한, 너무 광범위하지도 너무 좁지도 않은 검색어여야 해.

[페르소나]
${persona}

반드시 아래 JSON 형식으로만 응답:
{"keywords":[{"keyword":"검색어","reason":"이 페르소나에게 왜 좋은지 한 줄"}]}`;

  const resp = await withRetry(() => c.messages.create({
    model: MODEL,
    max_tokens: 2000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    messages: [{ role: 'user', content: prompt }],
  }));
  return parseJson(textOf(resp));
}

// ---- 1.1) 카테고리(또는 랜덤) → 초보용 키워드 추천 (페르소나 불필요) ----
async function suggestKeywords({ category, apiKey } = {}) {
  const c = client(apiKey);
  const scope = category
    ? `"${category}" 카테고리`
    : '요즘 한국 Threads에서 인기 있는 여러 카테고리(자기계발·재테크·일상공감·요리살림·뷰티·건강·육아·직장·연애·트렌드 등)를 골고루 섞어서';
  const prompt = `너는 한국 Threads(스레드) 콘텐츠 전략가야. 스레드를 처음 시작하는 초보에게 글감을 추천해줄 거야.
${scope}에서, 초보도 바로 검색·분석·글쓰기에 쓸 만한 한국어 키워드 10개를 추천해.
너무 광범위하지도(예: "일상") 너무 좁지도 않게, 실제로 스레드에 글이 많이 나오는 검색어로.

반드시 아래 JSON 형식으로만 응답:
{"keywords":[{"keyword":"검색어","reason":"초보에게 왜 좋은지(글이 많아 참고하기 쉬움 등) 한 줄"}]}`;
  const resp = await withRetry(() => c.messages.create({
    model: MODEL, max_tokens: 1800, output_config: { effort: 'low' },
    messages: [{ role: 'user', content: prompt }],
  }));
  const d = parseJson(textOf(resp));
  if (!Array.isArray(d.keywords)) d.keywords = [];
  return d;
}

// ---- 1.2) 키워드 → 어울리는 페르소나(브랜드 정체성) 3가지 제안 ----
async function suggestPersonas(keyword, apiKey) {
  const c = client(apiKey);
  const prompt = `누군가 한국 Threads(스레드)에서 "${keyword}" 키워드로 콘텐츠를 분석·제작하려고 해.
이 키워드에 어울리는 브랜드 정체성(페르소나)을 서로 다른 각도로 3가지 제안해. (예: 대상 독자·톤·관심사가 다르게)

반드시 아래 JSON 형식으로만 응답:
{"personas":[{"label":"짧은 이름(예: 자취 살림 크리에이터)","text":"대상·톤·관심사가 담긴 페르소나 한두 문장"}]}`;
  const resp = await withRetry(() => c.messages.create({
    model: MODEL, max_tokens: 1500, output_config: { effort: 'low' },
    messages: [{ role: 'user', content: prompt }],
  }));
  const d = parseJson(textOf(resp));
  if (!Array.isArray(d.personas)) d.personas = [];
  return d;
}

// ---- 1.5) 페르소나(+키워드) → 주제(글감) 추천 ----
async function recommendTopics({ persona, keywords, apiKey }) {
  const c = client(apiKey);
  const prompt = `너는 한국 Threads(스레드) 콘텐츠 전략가야.
아래 브랜드 정체성(페르소나)을 바탕으로, 최근 인기 콘텐츠 흐름에 맞는 "잘 터질 스레드 주제(글감)"를 10개 추천해.
각 주제는 그 자체로 클릭하고 싶어지는 후킹형 제목 + 왜 터지는지·감정 포인트·타깃·기대 반응까지 담은 설명이어야 해.

[브랜드 정체성/페르소나]
${persona}
${keywords && keywords.length ? `\n[관심 키워드]\n${keywords.join(', ')}` : ''}

반드시 아래 JSON 형식으로만 응답:
{"topics":[
  {"title":"후킹형 주제 제목(그대로 글 제목이 될 만한)",
   "description":"이 주제가 왜 터지는지 + 감정 포인트 + 타깃 + 기대 반응(댓글 유도 등)을 2~3문장으로",
   "tag":"소스 유형 하나: 브랜드 메시지 | 트렌드 | 공감 | 정보 | 논쟁 | 후기"}
]}`;

  const resp = await withRetry(() => c.messages.create({
    model: MODEL, max_tokens: 3500,
    thinking: { type: 'adaptive' }, output_config: { effort: 'medium' },
    messages: [{ role: 'user', content: prompt }],
  }));
  const data = parseJson(textOf(resp));
  if (!Array.isArray(data.topics)) data.topics = [];
  return data;
}

// ---- 2) 게시물 → 바이럴 분석 ----
async function analyzePost(post, apiKey) {
  const c = client(apiKey);
  const replies = (post.commentThreads || [])
    .slice(0, 10)
    .map((r, i) => `${i + 1}. (${r.author}) ${r.text}`)
    .join('\n');

  const prompt = `너는 행동심리학과 마케팅 심리학에 정통한 한국 소셜미디어 콘텐츠 분석가야.
아래는 Threads(스레드)에서 잘 터진(조회수 높은) 게시물이야. 이 글이 "왜 잘 터졌는지"를 심리학적으로,
그리고 글의 구조·형식·유형 관점에서 분석해.

[게시물 본문]
${post.text || '(본문 없음)'}

[지표]
조회수: ${post.views ?? '알수없음'} / 좋아요: ${post.likes ?? '알수없음'} / 답글: ${post.replies ?? '알수없음'} / 리포스트: ${post.reposts ?? '알수없음'} / 공유: ${post.shares ?? '알수없음'}

[연결된 댓글(일부)]
${replies || '(없음)'}

반드시 아래 JSON 형식으로만 응답:
{
  "hook": "첫 문장/도입부가 어떻게 시선을 끌었는지",
  "psychology": [
    {"principle": "심리학 원리 이름(예: 사회적 증명, 손실 회피, 호기심 갭, 정체성 표현, 공감 유발 등)", "explanation": "이 글에서 어떻게 작동했는지"}
  ],
  "structure": {
    "format": "글의 형식(예: 리스트형, 스토리텔링, 질문형, 주장+근거 등)",
    "length": "길이/호흡에 대한 평가",
    "tone": "말투/톤",
    "breakdown": "도입-전개-마무리 흐름 요약"
  },
  "type": "글 유형 한 단어~한 구절(예: 공감형, 정보형, 논쟁형, 후기형, 동기부여형 등)",
  "benchmark": ["이 글에서 따라 쓸 만한 벤치마킹 포인트를 2~4개"],
  "summary": "왜 터졌는지 2~3문장 총평"
}`;

  const resp = await withRetry(() => c.messages.create({
    model: MODEL,
    max_tokens: 3000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    messages: [{ role: 'user', content: prompt }],
  }));
  return parseJson(textOf(resp));
}

// ---- 3) 분석 프레임 + 내 내용 → 새 스레드 글 생성 ----
async function generatePost({ analysis, userContent, footer, persona, originalText, multiThread = false, useWeb = false, apiKey }) {
  const c = client(apiKey);
  const frame = analysis ? JSON.stringify(analysis, null, 2) : '(분석 프레임 없음 — 일반 스레드 작성)';
  const multiRule = multiThread
    ? `- 멀티 스레드 모드: 원글(post) 외에 댓글로 이어지는 연결 스레드 2~4개를 "thread" 배열에 담을 것. 각 항목은 짧게.`
    : `- 단일 글 모드: "thread"는 빈 배열([]). 단, 내용이 480자를 넘길 것 같으면 억지로 한 글에 넣지 말고 "thread"로 나눠 담아.`;
  const CHAR_RULE = '- ⚠️ 스레드는 글 1개당 500자 제한이야. **원글(post)과 각 연결글(thread 항목)은 공백 포함 480자 이내**로 반드시 써. 길면 여러 개의 짧은 연결글로 쪼개. (480자 넘으면 게시가 안 됨)';

  const prompt = `너는 한국 Threads(스레드) 카피라이터야.
아래 "잘 터진 글의 분석 프레임"을 그대로 차용해서, 사용자가 전달하려는 내용으로 **새로운 스레드 글**을 써.
프레임의 글 유형·후킹 방식·심리 트리거·구조/형식/톤을 최대한 그대로 적용하되, 표절이 아니라 사용자의 내용으로 새로 쓰는 거야.
${useWeb ? '필요하면 웹 검색으로 최신 정보/사례를 반영해도 좋아.' : ''}

[잘 터진 글의 분석 프레임]
${frame}

${originalText ? `[참고: 원본 글]\n${originalText}\n` : ''}
${persona ? `[작성자 브랜드 정체성/페르소나]\n${persona}\n` : ''}
${(userContent && userContent.trim())
    ? `[사용자가 전달하려는 내용]\n${userContent}`
    : '[사용자가 전달하려는 내용]\n(비어 있음 — 위 프레임과 브랜드 정체성에 딱 맞는 주제/소재를 네가 알아서 정해서 완성도 높은 글로 써. 사용자가 아무것도 안 적어도 바로 쓸 수 있는 결과물이어야 함.)'}

작성 규칙:
- **반드시 친근한 반말체로 써.** (예: "~했어", "~하더라", "~해봐", "~인 거 앎?") 딱딱한 존댓말("~습니다/~해요") 금지. 스레드는 친구한테 얘기하듯 친근한 반말이 기본이야.
- 한국어, 스레드 특성에 맞게(짧은 호흡, 줄바꿈 활용, 과한 해시태그 지양).
- 프레임의 후킹/구조를 살릴 것.
- 꼬리말은 본문에 넣지 말 것(별도 필드로 관리).
${CHAR_RULE}
${multiRule}

반드시 아래 JSON 형식으로만 응답:
{
  "post": "완성된 스레드 원글 본문(줄바꿈 포함)",
  "thread": ["연결 스레드1", "연결 스레드2"],
  "appliedFrame": "이 글에 어떤 프레임 요소를 적용했는지 1~2문장",
  "footerSuggestion": "꼬리말(첫 댓글)로 쓸 만한 제안 1개"
}`;

  const req = {
    model: MODEL,
    max_tokens: 4000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    messages: [{ role: 'user', content: prompt }],
  };
  if (useWeb) {
    req.tools = [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }];
  }
  const resp = await withRetry(() => c.messages.create(req));
  const data = parseJson(textOf(resp));
  if (!Array.isArray(data.thread)) data.thread = [];
  // 사용자가 지정한 꼬리말이 있으면 우선 사용
  data.footer = (footer && footer.trim()) ? footer.trim() : (data.footerSuggestion || '');
  return data;
}

// ---- 4) 쿠팡 상품 정보 + 프레임 → 구매유도 스레드 글 ----
// 공정위 필수 고지 문구 (고정 · 링크보다 먼저 노출)
const COUPANG_DISCLOSURE = '이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.';

async function generateCoupangPost({ url, userNote, analysis, persona, footer, affiliateLink, multiThread = false, apiKey }) {
  const c = client(apiKey);
  const link = url || affiliateLink;
  const frame = analysis ? JSON.stringify(analysis, null, 2) : '(프레임 없음 — 자연스러운 추천글로)';
  const multiRule = multiThread ? '- 멀티 스레드: "thread" 배열에 연결글 2~3개.' : '- "thread"는 빈 배열([]). 480자 넘길 것 같으면 "thread"로 나눠.';
  const CHAR_RULE = '- ⚠️ 스레드는 글 1개당 500자 제한. **원글(post)과 각 연결글(thread 항목)은 공백 포함 480자 이내**로 반드시. 길면 짧은 연결글로 쪼개. (넘으면 게시 불가)';

  // Claude web_fetch로 쿠팡 페이지를 직접 읽음 (Playwright가 차단되는 링크도 앤트로픽 서버가 읽어옴)
  const prompt = `너는 한국 Threads(스레드) 제휴마케팅 카피라이터야.

먼저 아래 쿠팡 링크를 **web_fetch 도구로 직접 열어서** 상품명·가격/할인·평점/리뷰수·핵심 특징·옵션을 꼼꼼히 읽어.
링크: ${link}

그 정보를 바탕으로, 자연스럽고 구매 욕구를 자극하는 스레드 글을 써.
광고 티는 최소화하고 진짜 써본 사람의 추천처럼. 과장·허위·검증 불가한 효능 주장은 금지.
${analysis ? '아래 "잘 터진 글 프레임"의 후킹/구조/유형을 차용해.' : ''}

${analysis ? `[잘 터진 글 프레임]\n${frame}\n` : ''}
${persona ? `[내 브랜드 정체성]\n${persona}\n` : ''}
${userNote ? `[내가 강조하고 싶은 점]\n${userNote}\n` : ''}

작성 규칙:
- **반드시 친근한 반말체로 써.** (예: "이거 진짜 좋더라", "한 번 써봐", "~인 거 앎?") 딱딱한 존댓말("~습니다/~해요") 금지. 스레드는 친구한테 추천하듯 친근한 반말이 기본이야.
- 스레드 특성(짧은 호흡, 줄바꿈), 실제 읽은 가격/할인/리뷰수 같은 구체 정보를 녹일 것.
- 본문에는 링크를 넣지 마 (링크·고지문구는 꼬리말에서 별도 처리됨).
- 구매를 유도하되 솔직하게.
${CHAR_RULE}
${multiRule}

페이지를 읽은 뒤, 반드시 아래 JSON 형식으로만 최종 응답(코드펜스 없이):
{
  "post": "완성된 스레드 본문(줄바꿈 포함, 반말)",
  "thread": [],
  "productSummary": "읽어온 상품 핵심 요약(상품명/가격/할인/리뷰 등)",
  "appliedFrame": "어떤 전략/프레임을 썼는지 1~2문장"
}`;

  // 스트리밍으로 받아 타임아웃 방지, 최종 메시지에서 JSON 파싱 (과부하 시 재시도)
  const resp = await withRetry(async () => {
    const stream = c.messages.stream({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low' },
      tools: [{ type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 3 }],
      messages: [{ role: 'user', content: prompt }],
    });
    return stream.finalMessage();
  });

  let data;
  try {
    data = parseJson(textOf(resp));
  } catch (e) {
    // JSON 파싱 실패 시 텍스트라도 본문으로
    data = { post: textOf(resp).slice(0, 1500), thread: [], productSummary: '', appliedFrame: '' };
  }
  if (!Array.isArray(data.thread)) data.thread = [];
  if (!data.post || !data.post.trim()) {
    throw new Error('상품 정보를 읽지 못했거나 글 생성에 실패했습니다. 링크를 확인하거나 잠시 후 다시 시도해 주세요.');
  }

  // 꼬리말(첫 댓글) = [공정위 고지문구(필수·링크보다 먼저)] → [제휴 링크] → [사용자 꼬리말]
  const parts = [COUPANG_DISCLOSURE];
  if (link) parts.push('👉 ' + link);
  if (footer && footer.trim()) parts.push(footer.trim());
  data.footer = parts.join('\n\n');
  data.disclosure = COUPANG_DISCLOSURE;
  data.product = { title: data.productSummary || '', url: link, viaWebFetch: true };
  return data;
}

module.exports = {
  recommendKeywords, suggestKeywords, recommendTopics, suggestPersonas, analyzePost, generatePost, generateCoupangPost, friendlyMessage,
  getApiKey, setApiKey, hasApiKey,
  getAiDisabled, setAiDisabled,
  getPersona, setPersona, getFooter, setFooter,
  getThreadsHandle, setThreadsHandle,
};
