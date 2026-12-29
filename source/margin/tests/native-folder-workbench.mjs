// Test the packaged Electron native-dialog path. Stub only the macOS picker result,
// including cancellation. Window creation, IPC, restore and disk I/O are real.
import { _electron as electron } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';

const root = await mkdtemp(join(tmpdir(), 'margin-native-'));
const profile = join(root, 'profile');
const project = join(root, 'Example #2');
const empty = join(root, 'Empty workspace');
const output = resolve(process.env.MARGIN_EVIDENCE_DIR || 'artifacts/margin-studio/native');
let app;
try {
  await Promise.all([project, empty, join(profile,'User'), output].map(dir => mkdir(dir, { recursive: true })));
  await writeFile(join(project, 'main.py'), 'print("Native test")\n');
  await writeFile(join(profile,'User/settings.json'), JSON.stringify({
    'files.simpleDialog.enable': false, 'window.openFoldersInNewWindow': 'off', 'telemetry.telemetryLevel': 'off',
    'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'window.restoreWindows': 'none'
  }));
  const env = { ...process.env, HOME: root, PI_CODING_AGENT_DIR: join(root,'pi') };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({
    executablePath: join(packagedApp,'Contents/MacOS/Margin'), env, timeout: 26000,
    args: ['--user-data-dir', profile, '--extensions-dir', join(root,'extensions'), '--use-mock-keychain',
      '--disable-updates', '--skip-release-notes', '--new-window']
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.locator('.margin-start').waitFor({ timeout: 25000 });
  await app.evaluate(({ dialog, app }, paths) => {
    const results = globalThis.marginPickerTest = { calls: 0, lost: 0, wrong: 0 };
    app.on('render-process-gone', (_event, _view, details) => { if (details.reason !== 'clean-exit') results.lost++; });
    dialog.showOpenDialog = async (...args) => {
      const options = args.at(-1);
      if (!options?.properties?.includes('openDirectory')) results.wrong++;
      const file = paths[results.calls++];
      return { canceled: !file, filePaths: file ? [file] : [] };
    };
  }, [null, project, empty]);
  const home = page.locator('.margin-start');
  const open = home.getByRole('button', { name: 'Open folder', exact: true });
  await open.click();
  for (let i = 0; i < 60 && !(await app.evaluate(() => globalThis.marginPickerTest.calls)); i++) await wait(60);
  assert.equal(await app.evaluate(() => globalThis.marginPickerTest.calls), 1);
  await wait(200);
  await home.waitFor();
  await Promise.all([page.waitForEvent('load', {timeout:23000}), open.click()]);
  const center = page.locator('.margin-folder:visible').first();
  await center.getByText('main.py').waitFor({ timeout: 22000 });
  assert.equal(await center.locator('h2').textContent(), 'Example #2');
  const usage = page.locator('.margin-bar-agents');
  await usage.waitFor({ timeout: 22000 });
  await usage.click();
  await page.locator('.margin-agents [data-action="use-chatgpt"]').waitFor({timeout:18000});
  await page.keyboard.press('Escape');
  await page.locator('.margin-agents').waitFor({ state: 'hidden' });
  await center.getByText('main.py').focus();
  await page.screenshot({path:join(output,'native-folder.png')});
  await Promise.all([page.waitForEvent('load', {timeout:23000}), center.locator('.mf-switch').click()]);
  await center.getByText(/No visible files/).waitFor({timeout:23000});
  assert.equal(await center.locator('h2').textContent(), 'Empty workspace');
  await usage.waitFor({ timeout: 22000 });
  await page.locator('.margin-bar-home').click();
  await open.waitFor();
  await page.keyboard.press('Escape');
  await center.waitFor();
  await page.screenshot({path:join(output,'native-empty.png')});
  assert.equal(await page.locator('#margin-startup-recovery').count(), 0);
  assert.deepEqual(await app.evaluate(() => globalThis.marginPickerTest), { calls: 3, lost: 0, wrong: 0 });
  console.log('PASS native-dialog flow (stubbed picker), cancel, project, usage, empty folder, home, no lost renderers');
} finally {
  if (app) { await app.close().catch(() => { app.process().kill(); }); }
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
