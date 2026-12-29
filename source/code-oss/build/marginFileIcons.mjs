// Refresh the offline Margin file theme with the extracted npm package directories:
// node build/marginFileIcons.mjs <material-icon-theme@5.41.0> <devicon@2.18.0>
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , material, devicon] = process.argv;
const json = file => JSON.parse(readFileSync(file, 'utf8'));
for (const [dir, version] of [[material, 'material-icon-theme@5.41.0'], [devicon, 'devicon@2.18.0']]) {
	const pkg = json(join(dir, 'package.json'));
	assert.equal(pkg.name + '@' + pkg.version, version);
}

const root = join(import.meta.dirname, '../extensions/theme-defaults/fileicons');
const icons = join(root, 'margin/logos');
const source = json(join(material, 'dist/material-icons.json'));
const associations = ({ fileExtensions, fileNames, languageIds }) => ({ fileExtensions, fileNames, languageIds });
const theme = {
	iconDefinitions: {
		_file: { iconPath: './margin/file.svg' },
		_folder: { iconPath: './margin/folder.svg' },
		_folder_open: { iconPath: './margin/folder-open.svg' },
	},
	file: '_file', folder: '_folder', folderExpanded: '_folder_open',
	rootFolder: '_folder', rootFolderExpanded: '_folder_open',
	hidesExplorerArrows: true, showLanguageModeIcons: true,
	...associations(source), light: associations(source.light),
};

// Prefer the full-color marks for common languages. Retain Material's specialized
// icons for framework files, configuration, and small monochrome brand marks.
const originals = {
	python: 'python', javascript: 'javascript', typescript: 'typescript', java: 'java',
	c: 'c', cpp: 'cplusplus', csharp: 'csharp', swift: 'swift', kotlin: 'kotlin',
	html: 'html5', css: 'css3', ruby: 'ruby', dart: 'dart', php: 'php',
	jupyter: 'jupyter', vue: 'vuejs', powershell: 'powershell', svelte: 'svelte',
	scala: 'scala', elixir: 'elixir', zig: 'zig', haskell: 'haskell', clojure: 'clojure', fsharp: 'fsharp',
};
for (const name of Object.keys(originals)) {
	theme.languageIds[name] ??= name;
}
const used = new Set([theme, theme.light].flatMap(group => Object.values(associations(group)).flatMap(Object.values)));
mkdirSync(icons, { recursive: true });
for (const name of [...used].sort()) {
	assert.match(name, /^[a-zA-Z0-9_.-]+$/);
	const brand = originals[name];
	const file = brand ? join(devicon, 'icons', brand, brand + '-original.svg')
		: join(material, 'dist', source.iconDefinitions[name].iconPath);
	const svg = readFileSync(file, 'utf8').trim();
	assert.match(svg, /<svg\b/);
	assert.doesNotMatch(svg, /<script|<foreignObject|\son[a-z]+=|(?:href|src)\s*=\s*['"](?!#)|url\(\s*['"]?(?!#)/i);
	writeFileSync(join(icons, name + '.svg'), svg + '\n');
	theme.iconDefinitions[name] = { iconPath: './margin/logos/' + name + '.svg' };
}
copyFileSync(join(material, 'LICENSE'), join(icons, 'LICENSE-material-icon-theme.txt'));
copyFileSync(join(devicon, 'LICENSE'), join(icons, 'LICENSE-devicon.txt'));
writeFileSync(join(root, 'margin-icon-theme.json'), JSON.stringify(theme, null, '\t') + '\n');
console.log(used.size, 'file icons,', Object.keys(theme.fileExtensions).length, 'extensions');
