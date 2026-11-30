import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findInstalledBrowser } from '../src/chromeFinder';

const testDir = path.dirname(fileURLToPath(import.meta.url));
test('opens parallel setup with a hidden active queue, stops it explicitly, and preserves separate post/image assignments', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ executablePath: findInstalledBrowser()!.executablePath, headless: true });
  const errors: string[] = [];
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  page.setDefaultTimeout(5000);
  let stage = 'loading the composer';
  try {
    page.on('pageerror', error => errors.push(error.message));
    const now = new Date().toISOString();
    const accounts = ['A', 'B'].map(id => ({ id, userId: 'local-owner', displayName: `Tài khoản ${id}`, facebookUid: null, avatarUrl: null, connectionType: 'MANUAL_PROFILE', status: 'UNVERIFIED', createdAt: now, updatedAt: now }));
    const groups = ['A', 'B'].map((id, index) => ({ id: `group-${id}`, userId: 'local-owner', facebookAccountId: id, groupName: `Nhóm ${id}`, groupUrl: `https://www.facebook.com/groups/${index + 100}`, groupUid: String(index + 100), avatarUrl: null, requiresApproval: false, createdAt: now, updatedAt: now }));
    const posts = ['A', 'B'].map((id, index) => ({ id: `post-${id}`, userId: 'local-owner', slotNumber: index + 1, status: 'DRAFT', content: `Nội dung riêng ${id}`, linkUrl: null, savedName: null, media: [{ id: `image-${id}`, originalName: `${id}.png`, mimeType: 'image/png', mediaType: 'IMAGE', status: 'READY', sizeBytes: 12, sortOrder: 0, previewUrl: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="blue"/></svg>' }], createdAt: now, updatedAt: now }));
    const database = { accounts, groups, posts, tasks: [], pages: [], collections: [], collectionItems: [], devices: [], orders: [], auditLogs: [] };
    await page.addInitScript(`
      window.__testDatabase = ${JSON.stringify(database)};
      window.__startCount = 0;
      const status = {queue:{active:true,taskId:'missing-old-task',loopEnabled:true,waitingNextRound:true}, activeAccountIds:[], safetyLock:null, postDelayMinutes:2, syncedAt:null};
      window.fbDesktop = {
        isDesktop:true, loadWorkspace:async()=>window.__testDatabase,
        saveWorkspace:async db=>{window.__testDatabase=structuredClone(db)},
        getAppVersion:async()=>'1.0.6', getRunnerStatus:async()=>structuredClone(status),
        getUpdateState:async()=>({status:'idle',currentVersion:'1.0.6'}),
        getAccountConfigs:async()=>({}), onEvent:()=>()=>{},
        stopQueue:async()=>{
          window.__stopCount=(window.__stopCount||0)+1;
          status.queue={active:false};
          status.activeAccountIds=['A'];
          setTimeout(()=>{status.activeAccountIds=[]},100);
        },
        startQueue:async(id,options)=>{
          window.__startCount++;
          if(window.__startCount===1) throw Error('Simulated temporary start failure');
          window.__startOptions=options;
          status.queue={active:true,taskId:id,parallelTaskIds:options.parallelTaskIds};
        }
      };
    `);
    const root = path.resolve(testDir, '../web-dist');
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'parallel-ui.test') return route.abort();
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`);
      if (!file.startsWith(root + path.sep)) return route.abort();
      const mime = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ contentType: mime, body: readFileSync(file) });
    });
    await page.goto('http://parallel-ui.test/#/post');
    stage = 'opening the parallel dialog';
    await page.getByRole('button', { name: 'Đăng song song 2 tài khoản', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Đăng nhóm song song 2 tài khoản' });
    await dialog.getByRole('button', { name: 'Dừng hàng đợi cũ', exact: true }).waitFor();
    for (const [index, account] of ['A', 'B'].entries()) {
      stage = `choosing posts/groups for ${account}`;
      await dialog.getByRole('checkbox', { name: new RegExp(`^Tài khoản ${account}`) }).check();
      const card = dialog.locator('fieldset > div').filter({ hasText: `Tài khoản ${account}` });
      await card.getByRole('checkbox', { name: new RegExp(`^Bài ${index + 1}`) }).check();
      await card.getByRole('checkbox', { name: `Nhóm ${account}`, exact: true }).check();
    }
    await page.screenshot({ path: path.resolve(testDir, '../release/parallel-ui-test.png'), fullPage: true });
    assert.equal(await dialog.getByRole('button', { name: 'Tạo & chạy song song', exact: true }).isDisabled(), true);
    assert.equal(await page.evaluate(() => (window as any).__testDatabase.tasks.length), 0);
    await dialog.getByRole('button', { name: 'Dừng hàng đợi cũ', exact: true }).click();
    stage = 'starting and retrying the batch';
    await dialog.getByRole('button', { name: 'Tạo & chạy song song', exact: true }).click();
    await dialog.getByText(/Simulated temporary start failure/).waitFor();
    await dialog.getByRole('button', { name: 'Tiếp tục bằng tác vụ đã lưu', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const result = await page.evaluate(() => ({ database: (window as any).__testDatabase, options: (window as any).__startOptions }));
    assert.equal(result.database.tasks.length, 2);
    for (const account of ['A', 'B']) {
      const task = result.database.tasks.find((candidate: any) => candidate.facebookAccountId === account);
      assert.equal(task.items[0].contentSnapshot, `Nội dung riêng ${account}`);
      assert.equal(task.items[0].mediaSnapshots[0].id, `image-${account}`);
      assert.equal(task.items[0].groupId, `group-${account}`);
    }
    assert.equal(result.options.parallelTaskIds.length, 2);
    assert.equal(await page.evaluate(() => (window as any).__stopCount), 1);
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: path.resolve(testDir, '../release/parallel-ui-error.png'), fullPage: true });
    throw Error(`${stage}: ${(error as Error).message}; browser errors: ${errors.join('; ')}`);
  } finally { await browser.close(); }
});
