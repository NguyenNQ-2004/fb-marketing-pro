import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findInstalledBrowser } from '../src/chromeFinder';

const testDir = path.dirname(fileURLToPath(import.meta.url));
test('main-page profile presets survive switching/reload and run together with common timing, without a modal', { timeout: 45000 }, async () => {
  const browser = await chromium.launch({ executablePath: findInstalledBrowser()!.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let stage = 'initializing';
  try {
    const now = new Date().toISOString();
    const accounts = ['A', 'B'].map(id => ({ id, userId: 'local-owner', displayName: `Tài khoản ${id}`, facebookUid: null, avatarUrl: null, connectionType: 'MANUAL_PROFILE', status: 'UNVERIFIED', createdAt: now, updatedAt: now }));
    const groups = ['A', 'B'].map(id => ({ id: `group-${id}`, userId: 'local-owner', facebookAccountId: id, groupName: `Nhóm ${id}`, groupUrl: 'https://www.facebook.com/groups/100', groupUid: '100', avatarUrl: null, requiresApproval: false, createdAt: now, updatedAt: now }));
    const posts = ['A', 'B'].map(id => ({ id: `post-${id}`, userId: 'local-owner', facebookAccountId: id, slotNumber: 1, status: 'DRAFT', content: `Nội dung ban đầu ${id}`, linkUrl: null, savedName: null, media: [{ id: `image-${id}`, originalName: `${id}.png`, mimeType: 'image/png', mediaType: 'IMAGE', status: 'READY', sizeBytes: 12, sortOrder: 0, previewUrl: `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="${id === 'A' ? 'blue' : 'red'}"/></svg>` }], createdAt: now, updatedAt: now }));
    const database = { accounts, groups, posts, tasks: [], pages: [], collections: [], collectionItems: [], devices: [], orders: [], auditLogs: [] };
    await page.addInitScript(`
      window.__testDatabase = JSON.parse(localStorage.getItem('__fixture_db') || 'null') || ${JSON.stringify(database)};
      window.__configs = JSON.parse(localStorage.getItem('__fixture_configs') || '{}');
      window.__startCount = 0;
      const status = {queue:{active:true,taskId:'missing-old-task',loopEnabled:true,waitingNextRound:true}, activeAccountIds:[], safetyLock:null, postDelayMinutes:2, syncedAt:null};
      window.fbDesktop = {
        isDesktop:true, loadWorkspace:async()=>structuredClone(window.__testDatabase),
        saveWorkspace:async db=>{window.__testDatabase=structuredClone(db);localStorage.setItem('__fixture_db',JSON.stringify(db))},
        getAccountConfigs:async()=>structuredClone(window.__configs),
        saveComposerSettings:async(id,settings)=>{window.__configs[id]={composerSettings:structuredClone(settings)};localStorage.setItem('__fixture_configs',JSON.stringify(window.__configs))},
        getAppVersion:async()=>'1.0.7', getRunnerStatus:async()=>structuredClone(status),
        getUpdateState:async()=>({status:'idle',currentVersion:'1.0.7'}), onEvent:()=>()=>{},
        stopQueue:async()=>{status.queue={active:false};status.activeAccountIds=[]},
        startQueue:async(id,options)=>{
          window.__startCount++;
          if(window.__startCount===1) throw Error('Simulated temporary start failure');
          window.__startOptions=options;
          status.queue={active:true,taskId:id,parallelTaskIds:options.parallelTaskIds,loopEnabled:options.loopEnabled};
        }
      };
    `);
    const root = path.resolve(testDir, '../web-dist');
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'parallel-ui.test') return route.abort();
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
      if (!file.startsWith(root + path.sep)) return route.abort();
      await route.fulfill({ contentType: file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html', body: readFileSync(file) });
    });
    await page.goto('http://parallel-ui.test/#/post');
    for (const [account, delay] of [['A', '7'], ['B', '9']]) {
      stage = `editing profile ${account} on the main page`;
      await page.locator('#account-select').selectOption(account);
      await page.locator('textarea').first().fill(`Nội dung riêng ${account} đã chỉnh`);
      await page.getByRole('checkbox', { name: 'Chọn Bài 1 để đăng', exact: true }).check();
      await page.getByRole('checkbox', { name: `Chọn nhóm Nhóm ${account}`, exact: true }).check();
      await page.locator('#post-delay-input').fill(delay);
    }
    stage = 'checking profile switching and saved images/content';
    await page.locator('#account-select').selectOption('A');
    assert.equal(await page.locator('textarea').first().inputValue(), 'Nội dung riêng A đã chỉnh');
    assert.equal(await page.locator('#post-delay-input').inputValue(), '7');
    assert.equal(await page.getByRole('checkbox', { name: 'Chọn nhóm Nhóm A', exact: true }).isChecked(), true);
    await page.locator('#account-select').selectOption('B');
    assert.equal(await page.locator('textarea').first().inputValue(), 'Nội dung riêng B đã chỉnh');
    assert.equal(await page.locator('#post-delay-input').inputValue(), '9');
    await page.waitForFunction(() => (window as any).__configs.B?.composerSettings.postDelayMinutes === 9);
    await page.reload();
    stage = 'checking reload and inline multiple-account controls';
    await page.waitForFunction(() => (document.querySelector('#account-select') as HTMLSelectElement)?.value === 'B' && document.querySelector('textarea')?.value === 'Nội dung riêng B đã chỉnh');
    assert.equal(await page.locator('#post-delay-input').inputValue(), '9');
    await page.getByRole('button', { name: 'Đăng nhiều TK', exact: true }).click();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('checkbox', { name: 'Đăng luân phiên: Tài khoản A', exact: true }).check();
    await page.getByRole('checkbox', { name: 'Đăng luân phiên: Tài khoản B', exact: true }).check();
    await page.getByRole('spinbutton', { name: 'Giãn cách chung', exact: true }).fill('3');
    await page.getByRole('checkbox', { name: 'Tự lặp từng TK khi hết nhóm', exact: true }).check();
    assert.equal(await page.getByRole('spinbutton', { name: 'Nghỉ chung giữa hai vòng', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Dừng hàng đợi hiện tại', exact: true }).click();
    await page.screenshot({ path: path.resolve(testDir, '../release/parallel-ui-test.png'), fullPage: true });
    stage = 'starting from saved presets and retrying without duplicate tasks';
    await page.getByRole('button', { name: 'Bắt đầu đăng nhiều TK', exact: true }).click();
    await page.getByText('Simulated temporary start failure', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Tiếp tục đợt đã lưu', exact: true }).click();
    await page.waitForFunction(() => Boolean((window as any).__startOptions));
    const result = await page.evaluate(() => ({ database: (window as any).__testDatabase, options: (window as any).__startOptions, configs: (window as any).__configs }));
    assert.equal(result.database.tasks.length, 2);
    for (const account of ['A', 'B']) {
      const task = result.database.tasks.find((candidate: any) => candidate.facebookAccountId === account);
      assert.equal(task.items[0].contentSnapshot, `Nội dung riêng ${account} đã chỉnh`);
      assert.equal(task.items[0].mediaSnapshots[0].id, `image-${account}`);
      assert.equal(task.items[0].groupId, `group-${account}`);
      assert.equal(result.options.accountOptions[task.id].minutes, 3);
    }
    assert.equal(result.options.minutes, 3);
    assert.equal(result.options.loopEnabled, true);
    assert.ok(result.options.loopDelayMinutes >= 1); // Kept for older clients; multi-profile repeats use the shared gap.
    assert.equal(result.configs.A.composerSettings.postDelayMinutes, 7);
    assert.equal(result.configs.B.composerSettings.postDelayMinutes, 9);
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: path.resolve(testDir, '../release/parallel-ui-error.png'), fullPage: true });
    throw Error(`${stage}: ${(error as Error).message}; browser errors: ${errors.join('; ')}`);
  } finally { await browser.close(); }
});
