// 연결 스레드(스레드에 추가)로 여러 세그먼트가 다 들어가는지 점검 (게시 안 함)
const { chromium } = require('playwright');
const path = require('path');
const SESSION = path.join(__dirname, '..', 'session.json');
const BASE = 'https://www.threads.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function typeLast(p, text) { await p.evaluate(() => { const e = document.querySelectorAll('div[contenteditable="true"]'); const ed = e[e.length - 1]; if (ed) ed.focus(); }); await sleep(200); await p.keyboard.type(text, { delay: 6 }); }
async function clickAdd(p) { return p.evaluate(() => { const el = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /스레드에 추가/.test(e.textContent || '')); if (!el) return false; const b = el.closest('[role="button"], button'); if (!b) return false; b.click(); return true; }); }

(async () => {
  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ storageState: SESSION, locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(BASE, { waitUntil: 'domcontentloaded' }); await sleep(2500);
  await p.evaluate(() => { const s = document.querySelector('svg[aria-label="닫기"]'); if (s) (s.closest('[role=button],button,a') || s.parentElement).click(); }); await sleep(500);
  await p.evaluate(() => { const s = document.querySelector('svg[aria-label="만들기"]'); if (s) { const btn = s.closest('[role=button],a,button'); if (btn) btn.click(); } }); await sleep(2000);

  const parts = ['원글', '꼬리1', '꼬리2', '꼬리3', '꼬리4', '꼬리5'];
  await typeLast(p, parts[0]); await sleep(700);
  const addResults = [];
  for (let i = 1; i < parts.length; i++) {
    const ok = await clickAdd(p); addResults.push(ok);
    await sleep(1000);
    await typeLast(p, parts[i]); await sleep(500);
  }
  const editorTexts = await p.evaluate(() => [...document.querySelectorAll('div[contenteditable="true"]')].map((e) => (e.innerText || '').replace(/\n/g, ' ').trim().slice(0, 12)));
  console.log('스레드에 추가 클릭 결과:', JSON.stringify(addResults));
  console.log('에디터 개수:', editorTexts.length, '(기대: ' + parts.length + ')');
  console.log('각 에디터 내용:', JSON.stringify(editorTexts));
  await b.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
