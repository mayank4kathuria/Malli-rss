import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.MALLI_URL ?? 'http://127.0.0.1:8787';
const OUT = resolve('.screenshots');
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1657, height: 1065 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.on('pageerror', (err) => console.log('PAGEERROR:', err.message));
page.on('console', (msg) => {
  if (msg.type() === 'error') console.log('CONSOLE ERROR:', msg.text());
});

async function shot(name) {
  await page.screenshot({ path: resolve(OUT, name), fullPage: false });
  console.log('shot', name);
}

async function addSource(url, { custom = false } = {}) {
  await page.locator('.sidebar-foot .btn-primary').click();
  await page.locator('.modal').waitFor();
  const form = page.locator('#add-source-form');
  await form.locator('input').fill(url);
  await page.locator('.modal-foot button[type="submit"]').click();
  await page.locator('.discovery-summary').waitFor({ timeout: 30_000 });
  if (custom) {
    if ((await page.locator('.selector-body').count()) === 0) {
      await page.locator('.selector-toggle').click();
    }
    const fields = {
      'Article container': '.post',
      Title: '.headline',
      Link: 'a.permalink',
      Summary: '.blurb',
      Image: '.thumb',
    };
    for (const [label, value] of Object.entries(fields)) {
      await page.locator('.selector-grid label', { hasText: label }).locator('input').fill(value);
    }
    await page.locator('.selector-panel button', { hasText: 'Test selectors' }).click();
    await page.locator('.test-message.is-ok').waitFor({ timeout: 20_000 });
  }
  await page.locator('.modal-foot button', { hasText: /^Add source$/ }).click();
  await page.locator('.modal').waitFor({ state: 'hidden', timeout: 20_000 });
}

// 1. Setup screen
await page.goto(BASE);
await page.locator('#auth-password').waitFor();
await shot('01-auth-setup.png');
await page.locator('#auth-password').fill('malli-reading-room');
await page.locator('#auth-confirm').fill('malli-reading-room');
await page.locator('.auth-submit').click();
await page.locator('.workspace').waitFor({ timeout: 10_000 });
await page.locator('.welcome').waitFor();
await shot('02-empty-welcome.png');

// 2. Add RSS source through the UI
await page.getByRole('button', { name: 'Add your first source' }).click();
await page.locator('.modal').waitFor();
await page.locator('#add-source-form input').fill('http://127.0.0.1:4599/blog/');
await shot('03-add-modal.png');
await page.locator('.modal-foot button[type="submit"]').click();
await page.locator('.discovery-summary').waitFor({ timeout: 30_000 });
await shot('04-add-preview-rss.png');
await page.locator('.modal-foot button', { hasText: /^Add source$/ }).click();
await page.locator('.modal').waitFor({ state: 'hidden', timeout: 20_000 });
await page.locator('.feed-message').first().waitFor({ timeout: 20_000 });
await page.waitForTimeout(500);
await shot('05-feed-rss-channel.png');

// 3. Add plain website (no RSS) and custom-selector site
await addSource('http://127.0.0.1:4600/plain/');
await page.locator('.feed-message', { hasText: 'A long thoughtful article about local-first' }).waitFor({ timeout: 20_000 });
await addSource('http://127.0.0.1:4601/custom/', { custom: true });
await page.locator('.feed-message', { hasText: 'Oddly marked up article number one' }).waitFor({ timeout: 20_000 });
await shot('06-feed-custom-web-channel.png');

// 4. Open Fieldnotes channel and preview the first article
await page.locator('.channel-btn', { hasText: 'Fieldnotes' }).click();
await page.locator('.feed-message').first().waitFor();
await page.waitForTimeout(400);
await page.locator('.message-title-btn', { hasText: 'The quiet return of the personal website' }).click();
await page.locator('.article-content').waitFor({ timeout: 30_000 });
await page.waitForTimeout(900);
await shot('07-article-drawer.png');
console.log('drawer title:', await page.locator('.article-title').innerText());
console.log('article paragraphs:', await page.locator('.article-content p').count());
console.log('article images:', await page.locator('.article-content img').count());

// Sticky unread item in drawer + header count
console.log('unread filter count:', await page.locator('.filter-tab', { hasText: 'Unread' }).locator('.filter-count').innerText());

// Bookmark + read later on second article
await page.locator('.drawer-top .icon-btn[title="Close preview (Esc)"]').click();
await page.locator('.article-drawer').waitFor({ state: 'hidden' });
await page.locator('.message-title-btn', { hasText: 'Why local-first software feels different' }).click();
await page.locator('.article-content').waitFor({ timeout: 30_000 });
await page.locator('.drawer-top .icon-btn[title="Bookmark"]').click();
await page.locator('.drawer-top .icon-btn[title="Remove bookmark"]').waitFor();
await page.locator('.drawer-top .icon-btn[title="Read later"]').click();
await page.locator('.drawer-top .icon-btn[title="Remove from Read later"]').waitFor();
await page.locator('.drawer-top .icon-btn[title="Close preview (Esc)"]').click();
await page.locator('.article-drawer').waitFor({ state: 'hidden' });

// 5. Rail filters
await page.locator('.rail-btn[title="Unread"]').click();
await page.locator('.feed-message').first().waitFor();
await page.waitForTimeout(300);
console.log('unread tab count after reading 2:', await page.locator('.filter-tab', { hasText: 'Unread' }).locator('.filter-count').innerText());
await shot('08-unread-filter.png');
await page.locator('.rail-btn[title="Bookmarked"]').click();
await page.locator('.feed-message').first().waitFor();
await page.waitForTimeout(400);
await shot('09-bookmarked-filter.png');
console.log('bookmarked items:', await page.locator('.feed-message').count());

// 6. Mark all read from Fieldnotes, verify unread zero
await page.locator('.channel-btn', { hasText: 'Fieldnotes' }).click();
await page.locator('.feed-message').first().waitFor();
await page.locator('.mark-all-btn').click();
await page.locator('.filter-tab', { hasText: 'Unread' }).locator('.filter-count', { hasText: /^0$/ }).waitFor({ timeout: 10_000 });
console.log('marked all read OK');

// 7. Edit a source: rename custom source, then delete it
await page.locator('.channel-row', { hasText: 'Odd Markup Weekly' }).hover();
await page.locator('.channel-row', { hasText: 'Odd Markup Weekly' }).locator('.channel-edit').click();
await page.locator('.modal').waitFor();
await shot('10-edit-source.png');
await page.locator('#edit-source-form input').first().fill('Odd Markup Renamed');
await page.locator('.modal-foot button[type="submit"]').click();
await page.locator('.modal').waitFor({ state: 'hidden', timeout: 20_000 });
await page.locator('.channel-btn', { hasText: 'Odd Markup Renamed' }).waitFor({ timeout: 10_000 });
console.log('rename OK');
await page.locator('.channel-row', { hasText: 'Odd Markup Renamed' }).hover();
await page.locator('.channel-row', { hasText: 'Odd Markup Renamed' }).locator('.channel-edit').click();
await page.locator('.modal').waitFor();
await page.locator('.modal-foot button', { hasText: 'Delete' }).click();
await page.locator('.modal-foot .btn-danger').waitFor();
await page.waitForTimeout(350);
await shot('11-delete-confirm.png');
await page.locator('.modal-foot .btn-danger').click();
await page.locator('.modal').waitFor({ state: 'hidden', timeout: 20_000 });
await page.locator('.channel-btn', { hasText: 'Odd Markup Renamed' }).waitFor({ state: 'detached', timeout: 10_000 });
console.log('delete OK');

// 8. Light theme
await page.locator('.channel-btn', { hasText: 'Fieldnotes' }).click();
await page.locator('.feed-message').first().waitFor();
await page.locator('.rail-btn[title="Switch to light mode"]').click();
await page.waitForTimeout(500);
await shot('12-light-theme.png');
await page.locator('.rail-btn[title="Switch to dark mode"]').click();

// 9. Mobile layout (reuses auth cookies)
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  storageState: await context.storageState(),
});
const m = await mobile.newPage();
m.on('pageerror', (err) => console.log('MOBILE PAGEERROR:', err.message));
await m.goto(BASE);
await m.locator('.workspace').waitFor({ timeout: 10_000 });
await m.locator('.feed-message').first().waitFor({ timeout: 15_000 });
await m.waitForTimeout(500);
await m.screenshot({ path: resolve(OUT, '13-mobile-feed.png') });
console.log('shot 13-mobile-feed.png');
await m.locator('.mobile-menu-btn').click();
await m.locator('.sidebar.is-open').waitFor();
await m.waitForTimeout(400);
await m.screenshot({ path: resolve(OUT, '14-mobile-sidebar.png') });
console.log('shot 14-mobile-sidebar.png');
await m.locator('.sidebar.is-open .channel-btn', { hasText: 'Fieldnotes' }).click();
await m.locator('.sidebar.is-open').waitFor({ state: 'detached' });
await m.locator('.feed-message').first().waitFor();
await m.locator('.message-title-btn').first().click();
await m.locator('.article-content').waitFor({ timeout: 30_000 });
await m.waitForTimeout(700);
await m.screenshot({ path: resolve(OUT, '15-mobile-article.png') });
console.log('shot 15-mobile-article.png');
await mobile.close();

await browser.close();
console.log('VISUAL CHECK DONE');
