import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { findInstalledBrowser } from '../src/chromeFinder.ts';
import { browseFeedInPage } from '../src/feedBrowsingDom.ts';

test('browsing DOM only likes an eligible post, excludes comments/liked posts and respects opt-out', async () => {
  const browser = await chromium.launch({ executablePath: findInstalledBrowser()!.executablePath, headless: true });
  try {
    const page = await browser.newPage();
    const html = `<style>[role=article]{padding:10px}button{height:30px}</style><main role=main style="padding-top:120px">
      <div role=article><button aria-label="Unlike" aria-pressed=true onclick="window.bad=true">Unlike</button></div>
      <div role=article><div role=article><button onclick="window.bad=true">Thích</button></div></div>
      <div role=article><div role=list><button onclick="window.bad=true">Thích</button></div></div>
      <div role=article><button onclick="window.good=(window.good||0)+1">Thích</button><button onclick="window.bad=true">Bình luận</button><button onclick="window.bad=true">Chia sẻ</button></div>
      </main>`;
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto('https://www.facebook.com/');
    assert.deepEqual(await page.evaluate(browseFeedInPage, false), { liked: false, watching: false });
    assert.equal((await page.evaluate(browseFeedInPage, true)).liked, true);
    assert.equal((await page.evaluate(browseFeedInPage, true)).liked, false);
    assert.deepEqual(await page.evaluate(() => ({ good: (window as any).good, bad: (window as any).bad })), { good: 1, bad: undefined });
    await page.goto('https://www.facebook.com/checkpoint/');
    await assert.rejects(page.evaluate(browseFeedInPage, true), /xác minh/);
    await page.goto('https://www.facebook.com/');
    await page.evaluate(() => { document.body.innerHTML = '<div role="dialog" style="height:200px">Verify</div>'; });
    await assert.rejects(page.evaluate(browseFeedInPage, true), /hộp thoại/);
  } finally { await browser.close(); }
});

test('browsing DOM plays only a visible feed video, muted', async () => {
  const browser = await chromium.launch({ executablePath: findInstalledBrowser()!.executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main role="main" style="padding-top:120px"><video width="400" height="250"></video></main>' }));
    await page.goto('https://www.facebook.com/');
    await page.evaluate(() => {
      const video = document.querySelector('video')!;
      let paused = true;
      Object.defineProperty(video, 'paused', { get: () => paused });
      video.play = async () => { paused = false; };
    });
    assert.deepEqual(await page.evaluate(browseFeedInPage, false), { liked: false, watching: true });
    assert.equal(await page.locator('video').evaluate(video => (video as HTMLVideoElement).muted), true);
  } finally { await browser.close(); }
});
