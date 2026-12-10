const { chromium } = require('playwright');
const assert = require('assert');
const BASE = 'http://localhost:8787';
const shots = process.argv[2] || require('os').tmpdir();
const admin = (q) => fetch(BASE + '/admin?' + q).then(r => r.json());
const logOf = async (ev, tab) => (await admin('log=' + ev)).log.find(s => s.name === tab).rows;

(async () => {
  const launch = (video) => chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'].concat(video ? ['--use-file-for-fake-video-capture=' + video] : []) });

  // ---- Event A with a camera that shows QR TDCS-0001
  let b = await launch(require('path').join(__dirname, '.fake-cam.y4m'));
  let ctx = await b.newContext({ viewport: { width: 390, height: 780 }, permissions: ['camera'] });
  let p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '/?api=' + encodeURIComponent(BASE + '/exec/tdcs'));
  await p.fill('#staffName', 'Sophida'); await p.click('#staffSave');
  await p.waitForSelector('#card:not(.hidden)', { timeout: 20000 });
  assert.strictEqual(await p.textContent('#pName'), 'Somchai Jaidee');
  assert.strictEqual(await p.textContent('#tagBand'), 'Onsite lecture');
  assert.ok(await p.isHidden('#dupWarn'));
  await p.screenshot({ path: shots + '/1-scan-card.png' });
  await p.click('#btnCheckin');
  await p.waitForSelector('#toast:not(.hidden)'); assert.match(await p.textContent('#toast'), /Checked in: Somchai/);
  await p.screenshot({ path: shots + '/2-checked-in.png' });
  let log = await logOf('tdcs', 'Check-in log');
  assert.strictEqual(log.length, 2); assert.strictEqual(log[1][1], 'Day 1'); assert.strictEqual(log[1][4], 'Conference kit, Lunch coupon');
  console.log('  ✓ camera scan → card → check in written to Sheet');
  // camera still sees the same QR → duplicate
  await p.waitForSelector('#card:not(.hidden)', { timeout: 20000 });
  assert.ok(await p.isVisible('#dupWarn')); assert.match(await p.textContent('#dupWarn'), /ALREADY CHECKED IN for Day 1 .* by Sophida/);
  assert.match(await p.textContent('#items'), /already given/);
  await p.screenshot({ path: shots + '/3-duplicate.png' });
  await p.click('#btnCancel');
  console.log('  ✓ second scan shows red duplicate warning');
  await b.close();

  // ---- Event A, no QR in view: search, payment warning, offline queue
  b = await launch(null);
  ctx = await b.newContext({ viewport: { width: 390, height: 780 }, permissions: ['camera'] });
  p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '/?api=' + encodeURIComponent(BASE + '/exec/tdcs'));
  await p.fill('#staffName', 'Weerapon'); await p.click('#staffSave');
  await p.waitForFunction(() => /Offline list: 4/.test(document.getElementById('queueInfo').textContent));
  await p.selectOption('#session', 'Day 2');
  await p.click('#btnSearch'); await p.fill('#q', '089-111');
  await p.waitForSelector('#results .hit'); await p.click('#results .hit');
  await p.waitForSelector('#card:not(.hidden)');
  assert.strictEqual(await p.textContent('#pName'), 'Malee Srisuk'); assert.match(await p.textContent('#pFields'), /4AB/);
  await p.click('#btnCheckin'); await p.waitForSelector('#card.hidden', { state: 'attached' });
  console.log('  ✓ search by phone → check in (Day 2)');

  await admin('down=1');
  await p.click('#btnSearch'); await p.fill('#q', 'anan');
  await p.waitForSelector('#results .hit'); await p.click('#results .hit');
  await p.waitForSelector('#card:not(.hidden)');
  assert.match(await p.textContent('#pId'), /offline list/);
  assert.match(await p.textContent('#statusWarn'), /Payment: Pending/);
  await p.screenshot({ path: shots + '/4-offline-unpaid.png' });
  await p.click('#btnCheckin');
  await p.waitForFunction(() => /1 check-in waiting/.test(document.getElementById('queueInfo').textContent));
  assert.strictEqual(await p.textContent('#net'), 'Offline');
  await p.screenshot({ path: shots + '/5-queued.png' });
  console.log('  ✓ network down → offline list lookup, amber payment warning, check-in queued');
  // offline duplicate detection from local data
  await p.click('#btnSearch'); await p.fill('#q', 'anan');
  await p.waitForSelector('#results .hit'); await p.click('#results .hit');
  await p.waitForSelector('#card:not(.hidden)'); assert.ok(await p.isVisible('#dupWarn')); await p.click('#btnCancel');
  console.log('  ✓ offline duplicate warning');
  await admin('down=0');
  await p.click('#btnSync');
  await p.waitForFunction(() => /All check-ins sent/.test(document.getElementById('queueInfo').textContent), null, { timeout: 20000 });
  log = await logOf('tdcs', 'Check-in log');
  const anan = log.find(r => r[2] === 'TDCS-0003'); assert.ok(anan); assert.strictEqual(anan[9], 'offline'); assert.strictEqual(anan[1], 'Day 2');
  console.log('  ✓ back online → queue synced to Sheet (Source = offline)');
  await b.close();

  // ---- Event B: different columns, no sessions, key in link
  b = await launch(null);
  ctx = await b.newContext({ viewport: { width: 390, height: 780 }, permissions: ['camera'] });
  p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '/?api=' + encodeURIComponent(BASE + '/exec/seminar') + '&key=demo-key-123');
  await p.fill('#staffName', 'Supawan'); await p.click('#staffSave');
  assert.strictEqual(await p.textContent('#eventName'), 'Physiology Research Seminar (DEMO)');
  assert.ok(await p.isHidden('#sessionWrap'));
  await p.click('#btnSearch'); await p.fill('#q', 's-17'); await p.press('#q', 'Enter');
  await p.waitForSelector('#card:not(.hidden)');
  assert.strictEqual(await p.textContent('#pName'), 'Kanya Wong'); assert.strictEqual(await p.textContent('#tagBand'), 'Student');
  assert.ok(await p.isHidden('#itemsWrap'));
  await p.screenshot({ path: shots + '/6-seminar.png' });
  await p.click('#btnCheckin'); await p.waitForSelector('#card.hidden', { state: 'attached' });
  log = await logOf('seminar', 'Attendance'); assert.strictEqual(log[log.length - 1][2], 'S-17');
  await p.waitForFunction(() => /1 \/ 3 checked in/.test(document.getElementById('stats').textContent) || /2 \/ 3/.test(document.getElementById('stats').textContent));
  console.log('  ✓ second event works with its own columns, no sessions, no items, key');
  // wrong key → clear error
  const p2 = await ctx.newPage();
  await p2.goto(BASE + '/?api=' + encodeURIComponent(BASE + '/exec/seminar') + '&key=wrong&event=other');
  await p2.waitForSelector('#toast:not(.hidden)'); assert.match(await p2.textContent('#toast'), /Wrong or missing key/);
  console.log('  ✓ wrong key shows an error');
  await b.close();

  assert.deepStrictEqual(errs, []);
  console.log('All browser checks passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
