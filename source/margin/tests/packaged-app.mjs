import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve('release/workbench');
const label = process.env.MARGIN_BUILD_NAME || (existsSync(root + '/.current') ? readFileSync(root + '/.current', 'utf8').trim() : '');
if (!/^[a-zA-Z0-9_-]*$/.test(label)) throw new Error('Invalid build label');
export const packagedApp = resolve(process.env.MARGIN_TEST_APP || resolve(root, label, 'Margin.app'));
