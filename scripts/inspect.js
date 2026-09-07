// scripts/inspect.js — Threads 액션바 DOM 구조 점검용 (일회성)
const { chromium } = require('playwright');
const path = require('path');
const SESSION = path.join(__dirname, '..', 'session.json');

(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ storageState: SESSION, locale: 'ko-KR' });
  const page = await ctx.newPage();

  await page.goto('https://www.threads.com/search?q=' + encodeURIComponent('무지출챌린지') + '&serp_type=default', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  // 첫 번째 게시물 링크
  const link = await page.evaluate(() => {
    const a = document.querySelector('a[href*="/post/"]');
    return a ? a.href : null;
  });
  console.log('POST URL:', link);
  if (!link) { await browser.close(); return; }

  await page.goto(link, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  const info = await page.evaluate(() => {
    const out = {};
    // 조회수/views 텍스트 존재 여부
    const bodyText = document.body.innerText;
    out.hasViewWord = /조회/.test(bodyText);
    out.viewMatches = (bodyText.match(/[\d.,]+\s*(?:회|views|조회)/gi) || []).slice(0, 5);

    // 좋아요 svg 찾기 → 조상 구조 덤프
    const likeSvg = document.querySelector('svg[aria-label="좋아요"], svg[aria-label="Like"], svg[aria-label*="좋아"]');
    if (likeSvg) {
      let node = likeSvg;
      const chain = [];
      for (let i = 0; i < 6 && node; i++) {
        chain.push({
          tag: node.tagName,
          role: node.getAttribute && node.getAttribute('role'),
          aria: node.getAttribute && node.getAttribute('aria-label'),
          text: (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40),
        });
        node = node.parentElement;
      }
      out.likeChain = chain;

      // 액션바로 추정되는 컨테이너(좋아요 버튼의 3~4단계 상위)에서 모든 svg[aria-label]과 인접 숫자
      let bar = likeSvg;
      for (let i = 0; i < 4; i++) if (bar.parentElement) bar = bar.parentElement;
      out.barText = (bar.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      out.barSvgs = Array.from(bar.querySelectorAll('svg[aria-label]')).map((s) => s.getAttribute('aria-label'));
      // 각 svg의 closest 버튼/링크 컨테이너 텍스트
      out.perIcon = Array.from(bar.querySelectorAll('svg[aria-label]')).map((s) => {
        const c = s.closest('[role="button"], a, button');
        return { label: s.getAttribute('aria-label'), containerText: c ? (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20) : null };
      });
    } else {
      out.likeChain = 'NO LIKE SVG FOUND';
      out.allAria = Array.from(document.querySelectorAll('svg[aria-label]')).map((s) => s.getAttribute('aria-label')).slice(0, 20);
    }
    return out;
  });

  console.log(JSON.stringify(info, null, 2));
  await browser.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
