import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { BrowserPages } from '../src/browserPages.ts';

test('reuses the startup blank only once and leaves later tabs alone', async () => {
  const startup = { url: () => 'about:blank', isClosed: () => false } as Page;
  const created = { url: () => 'about:blank' } as Page;
  let createdCount = 0;
  const context = {
    pages: () => [startup],
    newPage: async () => { createdCount++; return created; },
  } as unknown as BrowserContext;
  const pages = new BrowserPages();
  pages.rememberStartupTab(context);
  const [first, second] = await Promise.all([pages.createWorkPage(context), pages.createWorkPage(context)]);
  assert.equal(first, startup);
  assert.equal(second, created);
  assert.equal(createdCount, 1);
});

test('does not repurpose a startup tab that the user has already navigated', async () => {
  let url = 'about:blank';
  const startup = { url: () => url, isClosed: () => false } as Page;
  const created = {} as Page;
  const context = { pages: () => [startup], newPage: async () => created } as unknown as BrowserContext;
  const pages = new BrowserPages();
  pages.rememberStartupTab(context);
  url = 'https://www.facebook.com/';
  assert.equal(await pages.createWorkPage(context), created);
});
