// gate.js
// 수강생 이용코드 확인. 코드는 공개 저장소에 그대로 적지 않고 해시로만 비교한다.
// 코드를 바꾸려면: node gate.js 새코드 → 나온 값을 아래 HASH에 넣고 배포 (또는 Render 환경변수 ACCESS_CODE_HASH)
const crypto = require('crypto');
const path = require('path');
const express = require('express');

const SALT = 'threads-studio-gate';
const hash = (code) => crypto.scryptSync(String(code), SALT, 32).toString('hex');
if (require.main === module) { console.log(hash(process.argv[2] || '')); process.exit(0); }

const HASH = process.env.ACCESS_CODE_HASH || '8df2f96df6c9376f3235e7f19081a3618a559f1522f5e8fed46b9f5fd92f756d';
const HOURS = 12;
// 서버 비밀값과 코드 해시로 서명한다. 코드를 바꾸면 기존 입장도 풀린다.
const KEY = crypto.createHash('sha256').update((process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex')) + HASH).digest();
const sign = (exp) => crypto.createHmac('sha256', KEY).update('gate.' + exp).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function passed(req) {
  const m = /(?:^|;\s*)gate=(\d+)\.([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return !!m && +m[1] > Date.now() && same(m[2], sign(m[1]));
}

// 무작위 대입 막기: 전체 틀린 횟수를 1분 단위로 제한 (같은 와이파이의 수강생이 함께 막히지 않게 넉넉히)
let win = 0, bad = 0;
const OPEN = ['/gate.html', '/studio.css', '/api/status'];
const isLocal = (req) => ['localhost', '127.0.0.1'].includes(req.hostname) && process.env.NODE_ENV !== 'production';

function mount(app) {
  app.post('/gate', express.json({ limit: '2kb' }), (req, res) => {
    const now = Math.floor(Date.now() / 60000);
    if (now !== win) { win = now; bad = 0; }
    if (bad >= 60) return res.status(429).json({ error: '잘못된 입력이 많아 잠시 멈췄어요. 1분 뒤에 다시 해주세요.' });
    const code = req.body && typeof req.body.code === 'string' ? req.body.code.trim().slice(0, 100) : '';
    if (!code || !same(hash(code), HASH)) { bad++; return res.status(401).json({ error: '이용코드가 맞지 않아요. 다시 확인해주세요.' }); }
    const exp = Date.now() + HOURS * 3600 * 1000;
    res.setHeader('Set-Cookie', `gate=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${HOURS * 3600}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    res.json({ ok: true });
  });
  app.use((req, res, next) => {
    if (OPEN.includes(req.path) || req.path.startsWith('/auth/threads/de') || isLocal(req) || passed(req)) return next();
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET' && (req.path === '/' || req.path.endsWith('.html'))) return res.sendFile(path.join(__dirname, 'public', 'gate.html'));
    res.status(401).json({ error: '이용코드를 먼저 입력해주세요.' });
  });
}
module.exports = { mount };
