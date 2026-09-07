// 쿠팡 접근/추출 가능성 테스트
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ headless: true, channel: 'msedge', args: ['--no-sandbox'] });
  const ctx = await b.newContext({
    locale: 'ko-KR',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
  });
  const p = await ctx.newPage();
  const term = process.argv[2] || '스탠리 텀블러';
  try {
    await p.goto('https://www.coupang.com/np/search?q=' + encodeURIComponent(term), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForTimeout(4000);
    const status = await p.evaluate(() => ({
      title: document.title,
      blocked: /Access Denied|잠시 후|차단|robot|captcha/i.test(document.body.innerText.slice(0, 500)),
      firstProduct: (() => {
        const a = document.querySelector('a[href*="/vp/products/"]');
        return a ? a.href : null;
      })(),
      bodyStart: document.body.innerText.replace(/\s+/g, ' ').slice(0, 120),
    }));
    console.log('SEARCH:', JSON.stringify(status, null, 2));

    if (status.firstProduct) {
      await p.goto(status.firstProduct, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await p.waitForTimeout(4000);
      const prod = await p.evaluate(() => {
        const t = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
        return {
          title: t('h1.prod-buy-header__title') || t('.prod-buy-header__title') || document.title,
          price: t('.total-price') || t('.prod-price .total-price strong') || t('span.total-price strong'),
          rating: t('.rating-star-num') || t('.prod-buy-header__rating'),
          bodyLen: document.body.innerText.length,
          blocked: /Access Denied|잠시 후|차단|robot|captcha/i.test(document.body.innerText.slice(0, 500)),
        };
      });
      console.log('PRODUCT:', JSON.stringify(prod, null, 2));
    }
  } catch (e) {
    console.log('ERR:', e.message.split('\n')[0]);
  }
  await b.close();
})();
