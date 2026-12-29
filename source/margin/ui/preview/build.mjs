// Builds one self-contained page: node margin/ui/preview/build.mjs [output.html]
import { build } from '../../../code-oss/build/node_modules/esbuild/lib/main.js';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(process.argv[2] ?? join(here, 'companion-preview.html'));
const result = await build({
	entryPoints: [join(here, 'harness.ts')], bundle: true, write: false, outdir: 'out', format: 'iife',
	target: 'es2022', minify: true, logLevel: 'warning', loader: { '.ttf': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl' },
	tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } },
});
const text = suffix => result.outputFiles.find(file => file.path.endsWith(suffix))?.text ?? '';
const font = await readFile(join(here, '../../../code-oss/src/vs/base/browser/ui/codicons/codicon/codicon.ttf'));
const page = (await readFile(join(here, 'page.html'), 'utf8'))
	.replace('/*FONT*/', () => `@font-face { font-family: codicon; src: url(data:font/ttf;base64,${font.toString('base64')}) format('truetype'); }`)
	.replace('/*CSS*/', () => text('.css'))
	.replace('/*JS*/', () => text('.js').replace(/<\/script/g, '<\\/script'));
await writeFile(output, page);
console.log(output, Math.round(page.length / 1024) + ' KB');
