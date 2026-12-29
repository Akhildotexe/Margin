// Generates Margin's own icons: the top-bar glyphs (CSS masks) and the file icon theme.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../code-oss');
const line = body => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`;
const glyphs = {
	files: line(`<path d='M2 5.2c0-1 .8-1.7 1.7-1.7h2.4c.4 0 .8.2 1 .5l.8 1.1h4.4c1 0 1.7.8 1.7 1.7v4.5c0 1-.8 1.7-1.7 1.7H3.7c-1 0-1.7-.8-1.7-1.7z'/>`),
	find: line(`<circle cx='7' cy='7' r='4.2'/><path d='M10.3 10.3 13.4 13.4'/>`),
	git: line(`<circle cx='4.5' cy='3.6' r='1.6'/><circle cx='4.5' cy='12.4' r='1.6'/><circle cx='11.5' cy='5.4' r='1.6'/><path d='M4.5 5.2v5.6M11.5 7c0 3-7 1.4-7 3.8'/>`),
	run: line(`<path d='M5.2 3.7v8.6c0 .6.6.9 1.1.6l6.4-4.3c.4-.3.4-.9 0-1.2L6.3 3.1c-.5-.3-1.1 0-1.1.6z'/>`),
	blocks: line(`<rect x='2.5' y='8.5' width='5' height='5' rx='1.3'/><rect x='8.5' y='8.5' width='5' height='5' rx='1.3'/><rect x='2.5' y='2.5' width='5' height='5' rx='1.3'/><path d='M11 2.8v4.4M8.8 5h4.4'/>`),
	terminal: line(`<rect x='2' y='3' width='12' height='10' rx='2.6'/><path d='M5 6.6l2 1.7-2 1.7M8.8 10.2h2.3'/>`),
	tutor: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='black'><path d='M7 2.4c.5 3 1.7 4.2 4.8 4.8C8.7 7.8 7.500 9 7 12c-.5-3-1.7-4.200-4.800-4.800C5.3 6.600 6.500 5.400 7 2.400z'/><path d='M12.300 9.800c.2 1.200.7 1.700 1.900 1.900-1.200.2-1.700.7-1.900 1.900-.2-1.200-.7-1.700-1.900-1.900 1.200-.2 1.700-.7 1.900-1.900z'/></svg>`,
	settings: line(`<path d='M2.800 5h5.400M12.600 5h.6M2.800 11h.6M7.800 11h5.400'/><circle cx='10.400' cy='5' r='1.700'/><circle cx='5.600' cy='11' r='1.700'/>`),
	dart: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='black'><path d='M3.300 2.300l9.900 4c.6.200.6 1 0 1.300L9.300 9.200l-1.600 3.900c-.2.600-1.100.600-1.300 0l-4-9.900c-.2-.600.3-1.100.9-.9z'/></svg>`,
	cpu: line(`<rect x='3.500' y='3.500' width='9' height='9' rx='2'/><rect x='6.400' y='6.400' width='3.200' height='3.200' rx='.6'/><path d='M6 1.800v1.700M10 1.800v1.700M6 12.500v1.700M10 12.500v1.700M1.800 6h1.700M1.800 10h1.700M12.500 6h1.700M12.500 10h1.700'/>`),
	memory: line(`<rect x='1.800' y='4.500' width='12.400' height='6' rx='1.500'/><path d='M5 6.800v1.400M8 6.800v1.400M11 6.800v1.400M4 10.500v2M8 10.500v2M12 10.500v2'/>`),
	gpu: line(`<rect x='1.800' y='4' width='12.400' height='7.500' rx='2'/><circle cx='6' cy='7.750' r='1.700'/><path d='M10 6.500h2M10 9h2M4.500 11.500v2M8 11.500v2'/>`),
	chevron: line(`<path d='M5 6.500l3 3 3-3'/>`),
};
const encode = svg => svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/#/g, '%23');
const header = readFileSync(join(root, 'src/vs/workbench/contrib/margin/browser/marginShell.css'), 'utf8').split('\n').slice(0, 4).join('\n');
let css = `${header}\n\n/* Margin's own line icons, drawn as masks so they take the text colour. Generated; edit the source glyphs, not this file. */\n.margin-icon { flex: none; width: 16px; height: 16px; background-color: currentColor; -webkit-mask: var(--margin-glyph) center / contain no-repeat; mask: var(--margin-glyph) center / contain no-repeat; }\n`;
for (const [name, svg] of Object.entries(glyphs)) { css += `.margin-icon-${name} { --margin-glyph: url("data:image/svg+xml,${encode(svg)}"); }\n`; }
writeFileSync(join(root, 'src/vs/workbench/contrib/margin/browser/marginIcons.css'), css);

// Only the generic sheet and folders belong to the shell. Refresh language
// logos and their associations separately with code-oss/build/marginFileIcons.mjs.
const dir = join(root, 'extensions/theme-defaults/fileicons/margin');
mkdirSync(dir, { recursive: true });
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none">${body}</svg>\n`;
const sheet = c => `<rect x="3" y="1.75" width="10" height="12.5" rx="3" fill="${c}" fill-opacity=".2" stroke="${c}" stroke-width="1.3"/>`;
const folder = (c, open) => svg(`<path d="M1.750 4.900c0-1 .8-1.750 1.750-1.750h2.400c.4 0 .8.2 1 .5l.8 1h4.800c1 0 1.750.8 1.750 1.750v4.700c0 1-.8 1.750-1.750 1.750h-9c-1 0-1.750-.8-1.750-1.750z" fill="${c}" fill-opacity="${open ? '.55' : '.22'}" stroke="${c}" stroke-width="1.300" stroke-linejoin="round"/>`);
writeFileSync(join(dir, 'file.svg'), svg(sheet('#8b96a8')));
writeFileSync(join(dir, 'folder.svg'), folder('#5b9dff', false));
writeFileSync(join(dir, 'folder-open.svg'), folder('#5b9dff', true));
console.log('glyphs', Object.keys(glyphs).length);
