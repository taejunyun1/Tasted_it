import { chromium } from '@playwright/test';
import { readFileSync, appendFileSync } from 'fs';
const targets = JSON.parse(readFileSync('/tmp/naver-harvest-input.json', 'utf8'));
const OUT = '/tmp/naver-photo-harvest.jsonl';
const done = new Set();
try { for (const l of readFileSync(OUT, 'utf8').split('\n')) { if (!l.trim()) continue; const r = JSON.parse(l); if (!r.quotaAbort) done.add(r.placeId); } } catch {}
const todo = targets.filter(t => !done.has(t.placeId));
console.log('todo:', todo.length, 'of', targets.length);
const norm = s => (s || '').replace(/[\s()（）·,.\-]/g, '');
function roadToken(addr) {
  const m = addr.match(/([가-힣0-9]+(?:로|길))\s*\d*/);
  return m ? m[1] : null;
}
function hoodToken(addr) {
  const m = addr.match(/\(([가-힣0-9]+동)/) || addr.match(/([가-힣0-9]+[동읍면리])\s/);
  return m ? m[1] : null;
}
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  locale: 'ko-KR', viewport: { width: 1280, height: 900 },
});
const results = [];
let aborted = false;
for (const t of todo) {
  if (aborted) break;
  const page = await ctx.newPage();
  const rec = { ...t, ts: new Date().toISOString() };
  try {
    const stripped = t.address.replace(/^전남광주통합특별시\s*/, '');
    const cityTok = (stripped.match(/^([가-힣]+(?:시|군|구))/)||[])[1] || '';
    const q = encodeURIComponent(cityTok ? cityTok + ' ' + t.name : t.name);
    await page.goto(`https://pcmap.place.naver.com/place/list?query=${q}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(5200);
    const bodyTxt = await page.evaluate(() => document.body ? document.body.innerText.slice(0, 400) : '');
    if (/captcha|보안 확인|자동입력/i.test(bodyTxt)) { rec.error = 'captcha'; rec.quotaAbort = true; aborted = true; throw new Error('captcha-detected'); }
    const ids = await page.evaluate(() => {
      const out = [];
      for (const mm of document.body.innerHTML.matchAll(/"id"\s*:\s*"(\d{6,})"/g)) { out.push(mm[1]); if (out.length >= 3) break; }
      return out;
    });
    rec.candidates = ids;
    if (!ids.length) { rec.status = 'no-results'; }
    else {
      const detail = await ctx.newPage();
      try {
        await detail.goto(`https://pcmap.place.naver.com/place/${ids[0]}/home`, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await detail.waitForTimeout(3500);
        for (let sc = 0; sc < 4; sc++) { await detail.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await detail.waitForTimeout(1400); }
        await detail.evaluate(() => window.scrollTo(0, 0));
        await detail.waitForTimeout(800);
        const d = await detail.evaluate(() => {
          const txt = document.body ? document.body.innerText : '';
          const html = document.documentElement.innerHTML;
          const rm = html.match(/roadAddress\\":\\"([^"\\]+)/);
          const nm2 = html.match(/\\"name\\":\\"([^"\\]+)/);
          const imgs = [...document.querySelectorAll('img')].map(i => i.src)
            .filter(s => s && s.includes('ldb-phinf'));
          const canon = imgs.map(u => { const m = u.match(/src=([^&]+)/); return m ? decodeURIComponent(m[1]) : u; });
          return { text: txt, road: rm ? rm[1] : '', naverName: nm2 ? nm2[1] : '', photos: [...new Set(canon)].slice(0, 8), title: document.title };
        });
        rec.detailText = d.text.slice(0, 300);
        rec.photos = d.photos;
        rec.naverId = ids[0];
        // match gate: name normalized + road or hood token in detail text
        const nOk = (d.naverName && (norm(d.naverName).includes(norm(t.name).slice(0, 6)) || norm(t.name).includes(norm(d.naverName).slice(0, 6)))) || norm(d.text).includes(norm(t.name).slice(0, 8));
        const rt = roadToken(t.address), ht = hoodToken(t.address);
        const addrSrc = (d.road || '') + ' ' + d.text;
        const addrOk = (rt && addrSrc.includes(rt)) || (ht && addrSrc.includes(ht));
        rec.naverRoad = d.road; rec.naverNameJson = d.naverName;
        rec.nameMatch = nOk; rec.addrMatch = !!addrOk;
        rec.status = nOk && addrOk ? 'matched' : (nOk ? 'name-only' : (addrOk ? 'addr-only' : 'mismatch'));
      } finally { await detail.close(); }
    }
  } catch (e) {
    rec.error = String(e).slice(0, 100);
    if (!rec.status) rec.status = 'error';
  }
  await page.close();
  results.push(rec);
  appendFileSync(OUT, JSON.stringify(rec) + '\n');
  await new Promise(r => setTimeout(r, 1800 + Math.random() * 1800));
}
await browser.close();
const st = {};
for (const l of readFileSync(OUT, 'utf8').split('\n')) { if (!l.trim()) continue; const r = JSON.parse(l); st[r.status] = (st[r.status] || 0) + 1; }
console.log(JSON.stringify({ statuses: st, aborted }));
