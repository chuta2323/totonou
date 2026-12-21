/** @file @brief Check the live Pages deployment against the unpacked distribution. */
import {readFile, readdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {relative, join} from 'node:path';
import {chromium} from '@playwright/test';

const name = JSON.parse(await readFile('package.json', 'utf8')).name.replace(/-editor$/, '');
const base = new URL(process.argv[2] ?? 'https://chuta2323.github.io/' + name + '/');

/**
 * @brief Allow time for the previous deployment to leave the CDN.
 * @param [in] path Relative path of the packaged asset.
 */
async function checkFile(path) {
  const expected = await readFile('dist/' + path);
  const url = new URL(path === 'index.html' ? './' : path, base);
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(url, {cache: 'no-store', signal: AbortSignal.timeout(30000)});
    if (response.ok && expected.equals(Buffer.from(await response.arrayBuffer()))) return;
    await delay(10000);
  }
  throw Error('Pages differs from the distribution at ' + url);
}

await checkFile('index.html');
for (const entry of await readdir('dist', {recursive: true, withFileTypes: true})) {
  if (!entry.isFile() || ['.nojekyll', 'web.config'].includes(entry.name)) continue;
  const path = relative('dist', join(entry.parentPath, entry.name));
  if (path !== 'index.html') await checkFile(path);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(base.href);
  const control = page.locator('#root button:visible').first();
  await control.waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.context().setOffline(true);
  await page.reload();
  await control.waitFor();
} finally {
  await browser.close();
}
