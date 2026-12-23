// 최종 검증: 실제 발행(publishThread) → 프로필에서 원글+꼬리글 연결 확인 → 자동 삭제.
// 남기는 글 없음. "지금 진짜 되는지" 증거.
const path = require('path');
const { chromium } = require('playwright');
const { publishThread } = require('../publisher.js');
const SESSION = path.join(__dirname, '..', 'session.json');
const BASE = 'https://www.threads.com';
const HANDLE = '@yeyoung.long';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TS = Date.now().toString().slice(-6);
const MARK = `[검증${TS}]`;
const parts = [`${MARK} 원글 테스트`, `${MARK} 꼬리1`, `${MARK} 꼬리2`];

async function del(p) {
  const opened = await p.evaluate(() => { const list=[...document.querySelectorAll('svg[aria-label="더 보기"]')].map(s=>s.closest('[role=button],button')).filter(Boolean).map(b=>({b,r:b.getBoundingClientRect()})).filter(z=>z.r.x>850&&z.r.y>60).sort((a,c)=>a.r.y-c.r.y); if(list[0]){list[0].b.click();return true;} return false; });
  if(!opened) return false; await sleep(1200);
  await p.evaluate(()=>{ const el=[...document.querySelectorAll('[role=menuitem]')].find(m=>(m.innerText||'').trim()==='삭제'); if(el)el.click(); }); await sleep(1200);
  await p.evaluate(()=>{ const b=[...document.querySelectorAll('[role=button],button')].filter(x=>(x.textContent||'').trim()==='삭제'&&x.offsetParent!==null).pop(); if(b)b.click(); }); await sleep(3000);
  return true;
}

(async () => {
  console.log('1) 발행 중...', MARK);
  const r = await publishThread({ posts: parts, footer: '', dryRun: false, headless: true, onStatus: (m) => console.log('   ', m) });
  console.log('   결과:', JSON.stringify(r.posted));
  await sleep(8000);

  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({ storageState: SESSION, locale: 'ko-KR', viewport: { width: 1280, height: 1400 } });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/${HANDLE}`, { waitUntil: 'domcontentloaded' }); await sleep(4000);
  const urls = [...new Set(await p.evaluate((h)=>[...document.querySelectorAll(`a[href*="/${h}/post/"]`)].map(x=>x.href), HANDLE))].slice(0,6);
  let target=null, chain=null;
  for (const u of urls) { await p.goto(u,{waitUntil:'domcontentloaded'}); await sleep(2500); const t=await p.evaluate(()=>document.body.innerText||''); if(t.includes(MARK)){ target=u; chain={orig:t.includes(`${MARK} 원글`),t1:t.includes(`${MARK} 꼬리1`),t2:t.includes(`${MARK} 꼬리2`)}; break; } }
  console.log('2) 발행 결과 확인:', target||'(못 찾음)');
  console.log('   체인:', JSON.stringify(chain));
  const ok = chain && chain.orig && chain.t1 && chain.t2;
  console.log('   →', ok ? '✅ 원글+꼬리글 연결 발행 성공' : '❌ 실패');

  if (target) { console.log('3) 검증글 삭제(청소)...'); await p.goto(target,{waitUntil:'domcontentloaded'}); await sleep(3000); const d=await del(p); const gone=await p.goto(target,{waitUntil:'domcontentloaded'}).then(()=>sleep(2500)).then(()=>p.evaluate((m)=>!(document.body.innerText||'').includes(m),MARK)).catch(()=>true); console.log('   삭제:', d && gone ? '✅ 완료' : '⚠️ 수동확인 필요'); }
  await b.close();
  console.log(ok ? '\n=== 최종: 발행 정상 동작 확인 ===' : '\n=== 최종: 문제 있음 ===');
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
