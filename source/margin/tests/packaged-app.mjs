import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const root = resolve('release/workbench');
const label = process.env.MARGIN_BUILD_NAME || (existsSync(root + '/.current') ? readFileSync(root + '/.current', 'utf8').trim() : '');
if (!/^[a-zA-Z0-9_-]*$/.test(label)) throw new Error('Invalid build label');
function testApp() {
  if (process.env.MARGIN_TEST_APP) return resolve(process.env.MARGIN_TEST_APP);
  const build = resolve(root, label, 'Margin.app');
  if (process.env.MARGIN_BUILD_NAME || existsSync(build)) return build;
  // Like npm start, use the installed copy after removing duplicate builds.
  const installed = resolve(homedir(), 'Applications/Margin.app');
  const info = resolve(installed, 'Contents/Info.plist');
  if (process.platform === 'darwin' && existsSync(info) &&
    execFileSync('/usr/bin/plutil', ['-extract','CFBundleIdentifier','raw',info], {encoding:'utf8'}).trim()==='com.margin.workbench') {
    return installed;
  }
  return build;
}
export const packagedApp = testApp();
