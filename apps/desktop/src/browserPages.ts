import type { BrowserContext, Page } from 'playwright-core';

/** Reuse only Chrome's startup tab; leave user-created tabs alone. */
export class BrowserPages {
  private startupTabs = new WeakMap<BrowserContext, Page>();

  rememberStartupTab(context: BrowserContext): void {
    const page = context.pages().find(candidate => candidate.url() === 'about:blank');
    if (page) this.startupTabs.set(context, page);
  }

  async createWorkPage(context: BrowserContext): Promise<Page> {
    const startup = this.startupTabs.get(context);
    // Claim synchronously so simultaneous operations cannot use the same tab.
    this.startupTabs.delete(context);
    if (startup && !startup.isClosed() && startup.url() === 'about:blank') return startup;
    return context.newPage();
  }
}
