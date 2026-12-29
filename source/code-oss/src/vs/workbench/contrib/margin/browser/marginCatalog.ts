/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, EventType } from '../../../../base/browser/dom.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ConfigurationTarget, IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { Extensions, IConfigurationRegistry, IRegisteredConfigurationPropertySchema } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../platform/workspace/common/workspace.js';
import { IWorkspaceTrustManagementService } from '../../../../platform/workspace/common/workspaceTrust.js';
import { WORKSPACE_SCOPES } from '../../../services/configuration/common/configuration.js';
import { createValidator, getInvalidTypeError } from '../../../services/preferences/common/preferencesValidation.js';
import { wordifyKey } from '../../preferences/common/preferences.js';

interface Entry {
	key: string;
	schema: IRegisteredConfigurationPropertySchema;
	group: string;
	title: string;
	description: string;
	terms: string;
}

const batch = 36;

function button(store: DisposableStore, parent: HTMLElement, name: string, glyph: string, run: () => void): HTMLButtonElement {
	const element = append(parent, $<HTMLButtonElement>('button', { type: 'button', 'aria-label': name }));
	if (glyph) {
		append(element, $(`span.codicon.codicon-${glyph}`, { 'aria-hidden': 'true' }));
	} else {
		element.textContent = name;
	}
	store.add(addDisposableListener(element, EventType.CLICK, run));
	return element;
}

/** Browse the engine's live schema, including extensions, without mounting thousands of controls. */
export class MarginCatalog extends Disposable {
	readonly root = $('div.margin-catalog');
	private readonly registry = Registry.as<IConfigurationRegistry>(Extensions.Configuration);
	private readonly controls = this._register(new DisposableStore());
	private readonly page = this._register(new DisposableStore());
	private readonly groups = $<HTMLSelectElement>('select', { 'aria-label': localize('catalog.group', "Category") });
	private readonly list = $('div.margin-catalog-list');
	private readonly total = $('span.margin-catalog-count', { role: 'status' });
	private readonly modified: HTMLButtonElement;
	private readonly user: HTMLButtonElement;
	private readonly workspace: HTMLButtonElement;
	private readonly more: HTMLButtonElement;
	private readonly empty: HTMLElement;
	private indexDirty = true;
	private entries: Entry[] = [];
	private results: Entry[] = [];
	private rendered = 0;
	private query = '';
	private workspaceMode = false;
	private onlyModified = false;

	constructor(
		private readonly config: IConfigurationService,
		private readonly context: IWorkspaceContextService,
		private readonly trust: IWorkspaceTrustManagementService,
		private readonly aliases: ReadonlyMap<string, string>,
		advanced: () => void,
	) {
		super();
		const tools = append(this.root, $('div.margin-catalog-tools'));
		const scope = append(tools, $('div.margin-catalog-scope'));
		this.user = button(this.controls, scope, localize('catalog.user', "User"), '', () => this.changeScope(false));
		this.workspace = button(this.controls, scope, localize('catalog.workspace', "Workspace"), '', () => this.changeScope(true));
		append(tools, this.groups);
		this.controls.add(addDisposableListener(this.groups, EventType.CHANGE, () => this.filter()));
		this.modified = button(this.controls, tools, localize('catalog.modified', "Modified"), '', () => {
			this.onlyModified = !this.onlyModified;
			this.filter();
		});
		const summary = append(this.root, $('div.margin-catalog-summary'));
		append(summary, this.total);
		const link = button(this.controls, summary, localize('catalog.advanced', "Advanced editor"), '', advanced);
		append(link, $('span.codicon.codicon-link-external', { 'aria-hidden': 'true' }));
		append(this.root, this.list);
		this.empty = append(this.list, $('div.margin-settings-empty'));
		append(this.empty, $('strong')).textContent = localize('catalog.empty', "No matching settings");
		append(this.empty, $('span')).textContent = localize('catalog.hint', "Try a shorter search or change your filters.");
		this.more = button(this.controls, this.list, localize('catalog.more', "Show more settings"), '', () => this.load(true));
		this.more.className = 'margin-catalog-more';
		this._register(addDisposableListener(this.list, EventType.SCROLL, () => {
			if (!this.more.hidden && this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 180) { this.load(false); }
		}));
		// An extension may finish activating between an input event and Enter.
		// Refresh on the next navigation so registration never replaces a draft.
		this._register(this.registry.onDidUpdateConfiguration(() => { this.indexDirty = true; }));
		this._register(context.onDidChangeWorkbenchState(() => this.changeScope(false)));
		this._register(trust.onDidChangeTrust(() => this.filter()));
	}

	show(query: string): void {
		if (!query) {
			this.groups.value = '';
			this.onlyModified = false;
		}
		this.query = query;
		this.filter();
	}

	private index(): void {
		const group = this.groups.value;
		const categories = new Map<string, string>();
		this.entries = Object.entries(this.registry.getConfigurationProperties()).map(([key, schema]) => {
			const prefix = key.split('.')[0];
			const source = schema.section?.extensionInfo ?? (typeof schema.source === 'object' ? schema.source : undefined);
			const language = key.startsWith('[');
			const id = language ? '@language' : source ? '@ext:' + source.id : prefix;
			const category = language ? localize('catalog.languages', "Language overrides") : source?.displayName ?? wordifyKey(prefix);
			categories.set(id, category);
			const title = language ? localize('catalog.language', "{0} overrides", wordifyKey(key.slice(1, -1))) : wordifyKey(key);
			const description = (schema.markdownDescription ?? schema.description ?? '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/`#([\w.-]+)#`/g, '$1').replace(/\*\*|`/g, '');
			const terms = [title, key, id, category, description, this.aliases.get(key), ...(schema.keywords ?? []), ...(schema.tags ?? [])].join(' ').toLowerCase();
			return { key, schema, title, group: id, description, terms };
		});
		// Start with familiar controls. Language-specific JSON overrides remain searchable.
		const first = ['editor.wordWrap', 'editor.formatOnSave', 'files.autoSave', 'editor.fontSize', 'terminal.integrated.fontSize', 'editor.tabSize', 'editor.lineNumbers', 'workbench.colorTheme'];
		const order = (entry: Entry) => {
			const index = first.indexOf(entry.key);
			return index >= 0 ? index : first.length + (entry.group === '@language' ? 1 : 0);
		};
		this.entries.sort((a, b) => order(a) - order(b) || a.key.localeCompare(b.key));
		clearNode(this.groups);
		append(this.groups, $('option', { value: '' })).textContent = localize('catalog.categories', "All categories");
		for (const [id, label] of [...categories].sort((a, b) => a[1].localeCompare(b[1]))) {
			append(this.groups, $('option', { value: id })).textContent = label;
		}
		if (categories.has(group)) { this.groups.value = group; }
	}

	private changeScope(workspace: boolean): void {
		this.workspaceMode = workspace && this.context.getWorkbenchState() !== WorkbenchState.EMPTY;
		this.filter();
	}

	private filter(): void {
		if (this.indexDirty) { this.index(); this.indexDirty = false; }
		this.page.clear();
		this.workspace.disabled = this.context.getWorkbenchState() === WorkbenchState.EMPTY;
		this.user.setAttribute('aria-pressed', String(!this.workspaceMode));
		this.workspace.setAttribute('aria-pressed', String(this.workspaceMode));
		const query = this.query.toLowerCase().trim();
		const terms = query.split(/\s+/).filter(term => term && term !== '@modified');
		const modified = this.onlyModified || query.split(/\s+/).includes('@modified');
		this.modified.setAttribute('aria-pressed', String(modified));
		this.modified.disabled = query.split(/\s+/).includes('@modified');
		const group = this.groups.value;
		this.results = this.entries.filter(({ key, group: id, schema, terms: corpus }) => {
			if (group && group !== id) { return false; }
			if (this.workspaceMode && schema.scope !== undefined && !WORKSPACE_SCOPES.includes(schema.scope)) { return false; }
			if (!terms.every(term => term.startsWith('@id:') ? key.toLowerCase() === term.slice(4) : corpus.includes(term))) { return false; }
			if (!modified) { return true; }
			const info = this.config.inspect(key);
			return (this.workspaceMode ? info.workspaceValue : info.userValue) !== undefined;
		});
		if (terms.length) {
			const rank = (e: Entry) => e.key.toLowerCase() === query ? 0 : terms.every(t => e.title.toLowerCase().includes(t)) ? 1 : 2;
			this.results.sort((a, b) => rank(a) - rank(b));
		}
		this.total.textContent = this.results.length === 1 ? localize('catalog.single', "1 setting") : localize('catalog.count', "{0} settings", this.results.length.toLocaleString());
		this.list.replaceChildren(this.empty, this.more);
		this.empty.hidden = this.results.length > 0;
		this.list.scrollTop = this.rendered = 0;
		this.load(false);
	}

	private load(focus: boolean): void {
		const start = this.rendered;
		const last = Math.min(start + batch, this.results.length);
		for (; this.rendered < last; this.rendered++) {
			const row = this.row(this.results[this.rendered]);
			this.list.insertBefore(row.node, this.more);
			if (focus && this.rendered === start) { row.control?.focus(); }
		}
		this.more.hidden = this.rendered >= this.results.length;
	}

	private row(entry: Entry): { node: HTMLElement; control?: HTMLElement } {
		let control: HTMLElement | undefined;
		const { key, schema, title, description } = entry;
		const store = this.page.add(new DisposableStore());
		const node = $('div.margin-catalog-row', { 'data-key': key });
		const workspace = this.workspaceMode;
		const info = this.config.inspect(key);
		const explicit = workspace ? info.workspaceValue : info.userValue;
		const current = explicit !== undefined ? explicit : workspace && info.userValue !== undefined ? info.userValue : info.defaultValue;
		const top = append(node, $('div.margin-catalog-top'));
		const label = append(top, $('div.margin-settings-copy'));
		append(label, $('strong')).textContent = title;
		append(label, $('span.margin-catalog-key')).textContent = key;
		const actions = append(top, $('div.margin-catalog-actions'));
		const warning = $('div.margin-catalog-error', { role: 'alert' });
		const locked = info.policyValue !== undefined || (workspace && schema.restricted && !this.trust.isWorkspaceTrusted());
		const save = async (next: unknown) => {
			if (locked) { return; }
			try {
				warning.textContent = '';
				if (next !== undefined) {
					if (typeof next === 'number' && !Number.isFinite(next)) { warning.textContent = localize('catalog.finite', "Enter a finite number."); return; }
					const error = getInvalidTypeError(next, schema.type) || createValidator(schema)(next);
					if (error) { warning.textContent = error; return; }
				}
				await this.config.updateValue(key, next, workspace ? ConfigurationTarget.WORKSPACE : ConfigurationTarget.USER);
				if (!node.isConnected) { return; }
				if (next === undefined && (this.onlyModified || this.query.includes('@modified'))) { this.filter(); return; }
				const focused = node.contains(node.ownerDocument.activeElement);
				const replacement = this.row(entry);
				node.replaceWith(replacement.node);
				this.page.delete(store);
				if (focused) { replacement.control?.focus({ preventScroll: true }); }
			} catch {
				warning.textContent = localize('catalog.failed', "Couldn’t save this setting. Check the value and try again.");
			}
		};
		if (locked) {
			append(actions, $('span.codicon.codicon-lock'));
			warning.textContent = info.policyValue !== undefined ? localize('catalog.lock', "Managed by policy.") : localize('catalog.trust', "Requires a trusted workspace.");
		} else {
			if (explicit !== undefined) {
				node.classList.add('modified');
				button(store, actions, localize('catalog.reset', "Reset {0}", title), 'discard', () => save(undefined));
			}
			if (schema.enum?.length && schema.enum.every(val => val === null || typeof val !== 'object')) {
				const choices = schema.enum;
				const select = append(actions, $<HTMLSelectElement>('select', { 'aria-label': title }));
				for (const [index, val] of choices.entries()) {
					append(select, $('option', { value: String(index) })).textContent = schema.enumItemLabels?.[index] || String(val);
				}
				control = select;
				select.selectedIndex = choices.indexOf(current);
				store.add(addDisposableListener(select, EventType.CHANGE, () => save(choices[select.selectedIndex])));
			} else if (schema.type === 'boolean') {
				const toggle = button(store, actions, title, '', () => save(!current));
				control = toggle;
				toggle.textContent = '';
				toggle.setAttribute('role', 'switch');
				toggle.setAttribute('aria-checked', String(!!current));
			} else {
				const numeric = schema.type === 'integer' || schema.type === 'number';
				const json = !numeric && schema.type !== 'string';
				const field = append(node, $('div.margin-catalog-field'));
				const input = json ? append(field, $<HTMLTextAreaElement>('textarea', { rows: 3 })) : append(field, $<HTMLInputElement>('input', { type: numeric ? 'number' : 'text' }));
				control = input;
				input.setAttribute('aria-label', title);
				input.spellcheck = false;
				input.value = json ? JSON.stringify(current, null, 2) ?? '' : String(current ?? '');
				const apply = () => {
					try {
						if (numeric && !input.value.trim()) { warning.textContent = localize('catalog.numeric', "Enter a number."); return; }
						save(json ? JSON.parse(input.value) : numeric ? Number(input.value) : input.value);
					} catch { warning.textContent = localize('catalog.invalid', "Enter valid JSON before saving."); }
				};
				const confirm = button(store, field, localize('catalog.apply', "Save {0}", title), 'check', apply);
				confirm.disabled = true;
				store.add(addDisposableListener(input, EventType.INPUT, () => { confirm.disabled = false; }));
				store.add(addDisposableListener(input, EventType.KEY_DOWN, e => {
					if (e.key === 'Enter' && (!json || e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); apply(); }
				}));
			}
		}
		if (description) { append(node, $('div.margin-catalog-description')).textContent = description; }
		append(node, warning);
		return { node, control };
	}
}
