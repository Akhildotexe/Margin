/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, EventType } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IWorkspaceTrustManagementService } from '../../../../platform/workspace/common/workspaceTrust.js';
import { MarginCatalog } from './marginCatalog.js';
import './marginSettings.css';

const sections = [
	['color-mode', localize('prefs.appearance', "Appearance")],
	['code', localize('prefs.editor', "Editor")],
	['sparkle', localize('prefs.tutor', "Tutor")],
	['folder', localize('prefs.files', "Files")],
	['terminal', localize('prefs.terminal', "Terminal")],
] as const;

type Choice = [string, string];
type Setting = {
	key: string;
	name: string;
	hint: string;
	choices?: Choice[];
	stepper?: [number, number];
};

const settings: Setting[][] = [
	[
		{ key: 'workbench.colorTheme', name: localize('prefs.theme', "Color theme"), hint: localize('prefs.themes', "Margin Night, Margin Day, dark, light") },
		{ key: 'workbench.margin.showActivityMeters', name: localize('prefs.meters', "Activity meters"), hint: localize('prefs.meters.hint', "Show CPU, memory and GPU use in the toolbar.") },
		{ key: 'editor.minimap.enabled', name: localize('prefs.map', "Code minimap"), hint: localize('prefs.map.hint', "Click to jump to a line or drag the highlighted area to scroll.") },
		{ key: 'editor.minimap.size', name: localize('prefs.mapScale', "Minimap scale"), hint: localize('prefs.mapScale.hint', "Follow the editor or keep the whole file in view."), choices: [
			['proportional', localize('prefs.mapFollow', "Follow editor")], ['fit', localize('prefs.mapFit', "Fit whole file")], ['fill', localize('prefs.mapFill', "Fill height")]
		] },
		{ key: 'editor.scrollbar.verticalScrollbarSize', name: localize('prefs.scrollWidth', "Scrollbar width"), hint: localize('prefs.scrollWidth.hint', "Width of the editor scrollbar in pixels."), stepper: [10, 36] },
		{ key: 'breadcrumbs.enabled', name: localize('prefs.path', "File path"), hint: localize('prefs.path.hint', "Show folder and symbol breadcrumbs above the editor.") },
		{ key: 'workbench.reduceMotion', name: localize('prefs.motion', "Reduce motion"), hint: localize('prefs.motion.hint', "Limit sliding and spring animations."), choices: [
			['auto', localize('prefs.system', "Follow system")], ['on', localize('prefs.on', "On")], ['off', localize('prefs.off', "Off")]
		] },
	],
	[
		{ key: 'editor.fontSize', name: localize('prefs.size', "Font size"), hint: localize('prefs.size.hint', "Text size in the code editor, in pixels."), stepper: [6, 100] },
		{ key: 'editor.wordWrap', name: localize('prefs.wrap', "Word wrap"), hint: localize('prefs.wrap.hint', "Choose where long lines break on screen."), choices: [
			['off', localize('prefs.wrap.off', "Off")], ['on', localize('prefs.wrap.on', "At window edge")], ['wordWrapColumn', localize('prefs.wrap.col', "At column")], ['bounded', localize('prefs.wrap.both', "Whichever fits")]
		] },
		{ key: 'editor.lineNumbers', name: localize('prefs.numbers', "Line numbers"), hint: localize('prefs.numbers.hint', "Choose how the editor counts lines."), choices: [
			['on', localize('prefs.absolute', "Absolute")], ['relative', localize('prefs.relative', "Relative")], ['interval', localize('prefs.interval', "Every 10 lines")], ['off', localize('prefs.none', "Off")]
		] },
		{ key: 'editor.smoothScrolling', name: localize('prefs.scroll', "Smooth scrolling"), hint: localize('prefs.scroll.hint', "Ease into the next position as you scroll.") },
		{ key: 'editor.stickyScroll.enabled', name: localize('prefs.sticky', "Sticky scroll"), hint: localize('prefs.sticky.hint', "Keep the current function in view as you scroll.") },
		{ key: 'editor.formatOnSave', name: localize('prefs.format', "Format on save"), hint: localize('prefs.format.hint', "Use the file’s formatter each time you save.") },
	],
	[
		{ key: 'margin.live', name: localize('prefs.live', "Live feedback"), hint: localize('prefs.live.hint', "Let the tutor follow your edits and review your work.") },
		{ key: 'margin.followCursor', name: localize('prefs.cursor', "Follow cursor"), hint: localize('prefs.cursor.hint', "Move the blue pointer with your mouse and typing.") },
		{ key: 'margin.typingHints', name: localize('prefs.hints', "Typing hints"), hint: localize('prefs.hints.hint', "Show quick local tips while you type.") },
		{ key: 'margin.codeMarks', name: localize('prefs.codeMarks', "Code marks"), hint: localize('prefs.codeMarks.hint', "Circle mistakes and point to where you can type.") },
		{ key: 'margin.inlineSuggestions', name: localize('prefs.suggest', "Inline suggestions"), hint: localize('prefs.suggest.hint', "Preview suggested code directly on the line.") },
	],
	[
		{ key: 'files.autoSave', name: localize('prefs.save', "Auto save"), hint: localize('prefs.save.hint', "Choose when to save your changes automatically."), choices: [
			['off', localize('prefs.manual', "Off")], ['afterDelay', localize('prefs.delay', "After a delay")], ['onFocusChange', localize('prefs.focus', "On focus change")], ['onWindowChange', localize('prefs.window', "On window change")]
		] },
		{ key: 'files.trimTrailingWhitespace', name: localize('prefs.trim', "Trim trailing spaces"), hint: localize('prefs.trim.hint', "Remove spaces at the end of each line on save.") },
		{ key: 'files.insertFinalNewline', name: localize('prefs.newline', "Final newline"), hint: localize('prefs.newline.hint', "End saved files with a line break.") },
		{ key: 'explorer.confirmDelete', name: localize('prefs.confirm', "Confirm deletion"), hint: localize('prefs.confirm.hint', "Ask before moving files to the trash.") },
	],
	[
		{ key: 'terminal.integrated.fontSize', name: localize('prefs.termSize', "Terminal font size"), hint: localize('prefs.termSize.hint', "Text size in the terminal, in pixels."), stepper: [6, 100] },
		{ key: 'terminal.integrated.cursorStyle', name: localize('prefs.cursorStyle', "Cursor shape"), hint: localize('prefs.cursorStyle.hint', "Choose the shape of the terminal cursor."), choices: [
			['block', localize('prefs.block', "Block")], ['line', localize('prefs.line', "Line")], ['underline', localize('prefs.underline', "Underline")]
		] },
		{ key: 'terminal.integrated.cursorBlinking', name: localize('prefs.blink', "Blinking cursor"), hint: localize('prefs.blink.hint', "Make the cursor blink when the terminal has focus.") },
		{ key: 'terminal.integrated.smoothScrolling', name: localize('prefs.termScroll', "Smooth scrolling"), hint: localize('prefs.termScroll.hint', "Ease through long command output.") },
	],
];

function icon(name: string): HTMLElement {
	return $(`span.codicon.codicon-${name}`, { 'aria-hidden': 'true' });
}

/** A compact front door to profile settings. Advanced options stay in the full editor. */
export class MarginSettings extends Disposable {
	private readonly dialog = $<HTMLDialogElement>('dialog.margin-settings');
	private readonly search = $<HTMLInputElement>('input', { type: 'search', placeholder: localize('prefs.find', "Search settings"), 'aria-label': localize('prefs.search', "Search settings") });
	private readonly notice = $('div.margin-settings-notice', { role: 'status' });
	private readonly rows: { node: HTMLElement; section: number; keywords: string; sync: () => void }[] = [];
	private section = 0;

	constructor(
		container: HTMLElement,
		private readonly config: IConfigurationService,
		private readonly commands: ICommandService,
		context: IWorkspaceContextService,
		trust: IWorkspaceTrustManagementService,
		private readonly dismiss: () => void,
	) {
		super();
		const title = localize('prefs.title', "Settings");
		this.dialog.setAttribute('aria-label', title);
		const aside = append(this.dialog, $('div.margin-settings-side'));
		const brand = append(aside, $('div.margin-settings-brand'));
		append(brand, $('span.margin-icon.margin-icon-dart'));
		append(brand, $('span')).textContent = title;
		const find = append(aside, $('label.margin-settings-search'));
		append(find, icon('search'));
		append(find, this.search);
		this.search.spellcheck = false;
		const nav = append(aside, $('nav', { 'aria-label': title }));
		const marker = append(nav, $('span.margin-settings-marker'));
		const tabs = sections.map(([glyph, label], index) => {
			const button = this.button(nav, label, () => {
				this.section = index;
				this.search.value = '';
				filter();
			});
			append(button, icon(glyph));
			append(button, $('span')).textContent = label;
			return button;
		});
		const arrangeTitle = localize('prefs.arrange', "Edit layout");
		const arrange = this.button(nav, arrangeTitle, () => this.open('margin.editLayout'));
		append(arrange, icon('layout'));
		append(arrange, $('span')).textContent = arrangeTitle;
		const agentTitle = localize('prefs.agents', "Usage");
		const agents = this.button(nav, agentTitle, () => this.open('margin.agents'));
		append(agents, icon('dashboard'));
		append(agents, $('span')).textContent = agentTitle;
		const serversTitle = localize('prefs.servers', "MCP servers");
		const servers = this.button(nav, serversTitle, () => this.open('margin.openMcp'));
		append(servers, icon('mcp'));
		append(servers, $('span')).textContent = serversTitle;
		const advanced = localize('prefs.advanced', "All settings");
		const all = this.button(aside, advanced, () => {
			this.section = -1;
			this.search.value = '';
			filter();
		});
		all.className = 'margin-settings-all';
		append(all, icon('settings-gear'));
		append(all, $('span')).textContent = advanced;


		const panel = append(this.dialog, $('div.margin-settings-panel'));
		const header = append(panel, $('div.margin-settings-header'));
		const heading = append(header, $('h2', { 'aria-live': 'polite' }));
		const close = this.button(header, localize('prefs.close', "Close settings"), dismiss);
		append(close, icon('close'));
		append(panel, this.notice);
		const body = append(panel, $('div.margin-settings-body'));
		settings.forEach((group, section) => {
			for (const item of group) {
				const node = append(body, $('div.margin-settings-row'));
				node.dataset.key = item.key;
				const sync = this.control(node, item);
				this.rows.push({ node, section, keywords: [sections[section][1], item.name, item.hint, item.key].join(' ').toLowerCase(), sync });
				sync();
			}
		});
		const manage = localize('prefs.manage', "Account and model settings");
		const tutor = this.button(body, manage, () => this.open('margin.settings'));
		tutor.className = 'margin-settings-manage';
		append(tutor, $('span')).textContent = manage;
		append(tutor, icon('link-external'));
		const aliases = new Map(this.rows.map(row => [row.node.dataset.key!, row.keywords]));
		const catalog = this._register(new MarginCatalog(config, context, trust, aliases,
			() => this.open('workbench.action.openSettings2', { query: this.search.value.trim() })));
		append(panel, catalog.root);
		const filter = () => {
			const query = this.search.value.trim();
			const browsing = this.section === -1 || !!query;
			heading.textContent = query ? localize('prefs.results', "Search results") : browsing ? advanced : sections[this.section][1];
			marker.hidden = browsing;
			all.setAttribute('aria-pressed', String(browsing));
			nav.style.setProperty('--section', String(this.section));
			tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', String(!browsing && this.section === i)));
			body.hidden = browsing;
			catalog.root.hidden = !browsing;
			this.notice.textContent = '';
			if (browsing) {
				catalog.show(query);
			} else {
				for (const row of this.rows) { row.node.hidden = row.section !== this.section; }
				tutor.hidden = this.section !== 2;
				body.scrollTop = 0;
			}
		};
		filter();
		this._register(addDisposableListener(this.search, EventType.INPUT, filter));
		this._register(addDisposableListener(this.dialog, EventType.KEY_DOWN, event => {
			event.stopPropagation();
			if (event.isComposing) { return; }
			if (event.key === 'Escape') {
				event.preventDefault();
				if (this.search.value) { this.search.value = ''; filter(); this.search.focus(); }
				else { dismiss(); }
			} else if ((event.metaKey || event.ctrlKey) && event.key === 'f') {
				event.preventDefault();
				this.search.select();
			}
		}));
		this._register(addDisposableListener(this.dialog, 'cancel', dismiss));
		this._register(addDisposableListener(this.dialog, EventType.CLICK, event => {
			if (event.target !== this.dialog) { return; }
			const bounds = this.dialog.getBoundingClientRect();
			if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) { dismiss(); }
		}));
		this._register(config.onDidChangeConfiguration(event => {
			for (const row of this.rows) { if (event.affectsConfiguration(row.node.dataset.key!)) { row.sync(); } }
		}));
		append(container, this.dialog);
		this._register(toDisposable(() => { this.dialog.close(); this.dialog.remove(); }));
		this.dialog.showModal();
	}

	private open(command: string, ...args: unknown[]): void {
		this.dismiss();
		this.commands.executeCommand(command, ...args);
	}

	private button(parent: HTMLElement, label: string, action: () => void): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button', { type: 'button', 'aria-label': label }));
		this._register(addDisposableListener(button, EventType.CLICK, action));
		return button;
	}

	private control(node: HTMLElement, item: Setting): () => void {
		const { key, name, choices, stepper } = item;
		const value = () => this.config.getValue(key);
		const save = async (next: string | boolean | number) => {
			this.notice.textContent = '';
			try {
				await this.config.updateValue(key, next, ConfigurationTarget.USER);
				if (value() !== next) { this.notice.textContent = localize('prefs.override', "Saved for your profile. Another setting overrides it here."); }
			} catch {
				this.notice.textContent = localize('prefs.error', "Couldn’t save {0}. Check your settings file.", name);
			}
			sync();
		};
		let sync: () => void;
		if (key === 'workbench.colorTheme') {
			node.classList.add('margin-settings-themes');
			node.setAttribute('role', 'group');
			node.setAttribute('aria-label', name);
			const themes = ['Margin Night', 'Margin Day'].map((theme, index) => {
				const button = this.button(node, theme, () => save(theme));
				button.className = index ? 'day' : 'night';
				const art = append(button, $('span.margin-settings-art', { 'aria-hidden': 'true' }));
				append(art, $('span.orb'));
				const sample = append(art, $('span.sample'));
				append(sample, $('span.rail'));
				const code = append(sample, $('span.lines'));
				for (let i = 0; i < 5; i++) { append(code, $('span')); }
				const label = append(button, $('span.margin-settings-caption'));
				append(label, $('span')).textContent = theme;
				append(label, icon('check'));
				return { button, theme };
			});
			sync = () => themes.forEach(({ button, theme }) => button.setAttribute('aria-pressed', String(value() === theme)));
		} else {
			const label = append(node, $('div.margin-settings-copy'));
			append(label, $('strong')).textContent = name;
			append(label, $('span')).textContent = item.hint;
			if (choices) {
				const select = append(node, $<HTMLSelectElement>('select', { 'aria-label': name }));
				for (const [id, text] of choices) { append(select, $('option', { value: id })).textContent = text; }
				this._register(addDisposableListener(select, EventType.CHANGE, () => save(select.value)));
				sync = () => { select.value = String(value()); };
			} else if (stepper) {
				const control = append(node, $('div.margin-settings-stepper'));
				const adjust = (delta: number) => save(Math.max(stepper[0], Math.min(stepper[1], Number(value()) + delta)));
				const less = this.button(control, localize('prefs.less', "Decrease {0}", name), () => adjust(-1));
				append(less, icon('remove'));
				const number = append(control, $('output', { 'aria-label': name }));
				const more = this.button(control, localize('prefs.more', "Increase {0}", name), () => adjust(1));
				append(more, icon('add'));
				sync = () => {
					number.textContent = String(value());
					less.disabled = Number(value()) <= stepper[0];
					more.disabled = Number(value()) >= stepper[1];
				};
			} else {
				const toggle = this.button(node, name, () => save(!value()));
				toggle.setAttribute('role', 'switch');
				sync = () => { toggle.setAttribute('aria-checked', String(!!value())); };
			}
		}
		return sync;
	}
}
