import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findInstalledBrowser } from '../src/chromeFinder';

test('profile browsing controls pass the selected options, show status and stop', async () => {
  const browser = await chromium.launch({ executablePath: findInstalledBrowser()!.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const now = new Date().toISOString();
    const database = { accounts: [{ id: 'A', userId: 'local-owner', displayName: 'Tài khoản A', facebookUid: '123', connectionType: 'MANUAL_PROFILE', status: 'UNVERIFIED', createdAt: now, updatedAt: now }], groups: [], posts: [], tasks: [], pages: [], collections: [], collectionItems: [], devices: [], orders: [], auditLogs: [] };
    await page.addInitScript(`
      let statuses = [];
      window.fbDesktop = {
        isDesktop:true, loadWorkspace:async()=>(${JSON.stringify(database)}), saveWorkspace:async()=>{},
        getAccountConfigs:async()=>({}), getAppVersion:async()=>'1.0.11',
        getRunnerStatus:async()=>({queue:{active:false},activeAccountIds:[],safetyLock:null,syncedAt:null}),
        getUpdateState:async()=>({status:'idle',currentVersion:'1.0.11'}),onEvent:()=>()=>{},
        getBrowsingStatuses:async()=>structuredClone(statuses),
        startBrowsing:async(accountId,options)=>{
          window.__browseOptions={accountId,options};
          statuses=[{accountId,status:'running',endsAt:Date.now()+options.minutes*60000,likes:1,steps:2,message:'Đang xem video'}];
          return statuses[0];
        },
        stopBrowsing:async(accountId)=>{window.__stopped=accountId;statuses[0].status='stopped';statuses[0].message='Đã dừng'}
      };
    `);
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web-dist');
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'browsing-ui.test') return route.abort();
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
      if (!file.startsWith(root + path.sep)) return route.abort();
      await route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', body: readFileSync(file) });
    });
    await page.goto('http://browsing-ui.test/#/accounts');
    await page.getByRole('button', { name: 'Lướt & xem', exact: true }).click();
    await page.getByRole('spinbutton', { name: 'Thời lượng lướt (phút)' }).fill('8');
    await page.getByRole('combobox', { name: 'Chế độ lướt' }).selectOption('videos');
    await page.getByRole('checkbox', { name: 'Thỉnh thoảng thích bài (tối đa 3/lượt)' }).uncheck();
    await page.getByRole('button', { name: 'Bắt đầu lướt', exact: true }).click();
    await page.getByRole('button', { name: 'Dừng lướt', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => (window as any).__browseOptions), { accountId: 'A', options: { minutes: 8, mode: 'videos', allowLikes: false } });
    assert.match(await page.getByRole('status').innerText(), /Đang xem video.*1 lượt thích/);
    await page.screenshot({ path: path.join(root, '../release/browsing-ui-test.png'), fullPage: true });
    await page.getByRole('button', { name: 'Dừng lướt', exact: true }).click();
    await page.getByRole('button', { name: 'Bắt đầu lướt', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => (window as any).__stopped), 'A');
    assert.match(await page.getByRole('status').innerText(), /Đã dừng/);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(await page.locator('body').innerText(), errors);
    throw error;
  } finally { await browser.close(); }
});
