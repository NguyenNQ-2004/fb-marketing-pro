import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { findInstalledBrowser } from '../src/chromeFinder.ts';
import { readFacebookGroupsInPage, readFacebookIdentityInPage } from '../src/fbDomScripts.ts';

test('reads profile name and square avatar instead of the cover photo', async () => {
  const binary = findInstalledBrowser();
  assert.ok(binary, 'Chrome or Edge is required for DOM regression tests');
  const browser = await chromium.launch({ executablePath: binary.executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <title>(2) Nguyễn An - Facebook</title>
      <main role="main"><h1>Nguyễn An</h1>
        <img src="https://scontent.example/cover.jpg" width="800" height="200">
        <svg width="160" height="160"><mask id="avatar"></mask>
          <image href="https://scontent.example/avatar.jpg" width="160" height="160" />
        </svg>
      </main>` }));
    await page.goto('https://www.facebook.com/profile.php?id=12345');
    const profile = await page.evaluate(readFacebookIdentityInPage);
    assert.equal(profile?.displayName, 'Nguyễn An');
    assert.equal(profile?.facebookUid, '12345');
    assert.equal(profile?.avatarUrl, 'https://scontent.example/avatar.jpg');
    await page.locator('h1').evaluate(el => el.remove());
    assert.equal((await page.evaluate(readFacebookIdentityInPage))?.displayName, 'Nguyễn An');
  } finally { await browser.close(); }
});

test('keeps groups removed during scrolling inside a nested list', async () => {
  const binary = findInstalledBrowser();
  assert.ok(binary);
  const browser = await chromium.launch({ executablePath: binary.executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<main role="main"><div id="list" style="overflow-y:auto;height:200px">
      <div style="height:1400px"><a href="https://www.facebook.com/groups/111">Nhóm Một<br>10 thành viên</a></div>
      </div><a href="https://www.facebook.com/groups/you">Nhóm của bạn</a></main>`);
    await page.evaluate(() => {
      const list = document.getElementById('list')!;
      list.addEventListener('scroll', () => {
        const link = list.querySelector('a')!;
        link.href = 'https://www.facebook.com/groups/222';
        link.textContent = 'Nhóm Hai';
      }, { once: true });
    });
    const result = await page.evaluate(readFacebookGroupsInPage);
    assert.deepEqual(result.groups.map(g => [g.groupUid, g.groupName]), [['111', 'Nhóm Một'], ['222', 'Nhóm Hai']]);
    assert.equal(result.complete, true);
  } finally { await browser.close(); }
});

test('reads the newer profile layout without a name heading or name in the title', async () => {
  const binary = findInstalledBrowser();
  assert.ok(binary);
  const browser = await chromium.launch({ executablePath: binary.executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <title>(17) Facebook</title><main role="main">
      <button aria-label="Profile picture actions"><img src="https://scontent.example/avatar.jpg" width="160" height="160"></button>
      <button>Nguyễn An</button><h2>Add more friends to get recommendations</h2>
      <a href="/profile.php?id=12345&sk=friends">Friends</a>
      <a href="/profile.php?id=99999">Người khác</a>
      <a href="/profile.php?id=12345">Nguyễn An's Timeline</a></main>` }));
    await page.goto('https://www.facebook.com/profile.php?id=12345');
    const profile = await page.evaluate(readFacebookIdentityInPage, '12345');
    assert.equal(profile?.displayName, 'Nguyễn An');
    assert.equal(profile?.avatarUrl, 'https://scontent.example/avatar.jpg');
    assert.equal(await page.evaluate(readFacebookIdentityInPage, '99999'), null);
    await page.goto('https://www.facebook.com/');
    assert.equal((await page.evaluate(readFacebookIdentityInPage, '12345'))?.displayName, 'Nguyễn An');
    await page.goto('https://www.facebook.com/groups/67890');
    await page.setContent('<title>Nhóm mua bán | Facebook</title><main role="main"><h1>Nhóm mua bán</h1></main>');
    assert.equal((await page.evaluate(readFacebookIdentityInPage, '12345'))?.displayName, 'Facebook #12345');
  } finally { await browser.close(); }
});
