/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, getActiveElement, isHTMLElement } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { isEqual, joinPath } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IFileService } from '../../../../platform/files/common/files.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { McpAccessValue, mcpAccessConfig, mcpGalleryServiceUrlConfig } from '../../../../platform/mcp/common/mcpManagement.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { asJson, IRequestService, NO_FETCH_TELEMETRY } from '../../../../platform/request/common/request.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService } from '../../../services/layout/browser/layoutService.js';
import { isContributionEnabled } from '../../chat/common/enablement.js';
import { IMcpServer, IMcpTool, McpConnectionState, McpToolVisibility } from '../../mcp/common/mcpTypes.js';
import { MarginListing, MarginLaunch, readDirectory, simpleLaunch, validEndpoint, validHeader, validServerName } from './marginMcpCatalog.js';
import { marginFeatured } from './marginMcpFeatured.js';
import { MarginMcpProject, MarginProjectError } from './marginMcpProject.js';
import { MarginMcpTools } from './marginMcpTools.js';
import './marginMcp.css';

interface FoundServer {
	name: string;
	sources: string[];
	scope: 'project' | 'mentioned' | 'shared';
	remote: boolean;
	launch?: MarginLaunch;
	disabled: boolean;
}
interface Findings { servers: FoundServer[]; children: { name: string; servers: string[] }[]; warnings: string[] }

type Page = 'featured' | 'registry' | 'project';
const featuredTitle = localize('mcp.featured', "Featured");
const registryTitle = localize('mcp.registry', "GitHub registry");
const projectTitle = localize('mcp.project', "In project");
const customTitle = localize('mcp.add', "Add server");
const saveTitle = localize('mcp.save', "Add to project");

function glyph(icon: string): HTMLElement {
	return $(`span.codicon.codicon-${icon}`, { 'aria-hidden': 'true' });
}

function logo(parent: HTMLElement, item: MarginListing | undefined, remote: boolean): HTMLElement {
	const badge = append(parent, $('span.mm-logo', { 'aria-hidden': 'true' }));
	badge.dataset.brand = item?.brand ?? 'custom';
	switch (item?.brand) {
		case 'github': append(badge, glyph('github-inverted')); break;
		case 'notion': append(badge, $('span')).textContent = 'N'; break;
		case 'figma': for (let n = 0; n < 5; n++) { append(badge, $('i')); } break;
		case 'linear': case 'vercel': case 'supabase': append(badge, $('i')); break;
		case 'cloudflare': append(badge, glyph('cloud')); break;
		case 'openai-docs': append(badge, glyph('book')); break;
		default: append(badge, glyph(remote ? 'globe' : 'terminal'));
	}
	return badge;
}

function listingFor(config: unknown): MarginListing | undefined {
	const launch = simpleLaunch(config);
	return launch?.type === 'http' ? marginFeatured.find(item => item.launch?.type === 'http' && item.launch.url === launch.url) : undefined;
}

/** Project MCP management. Use the same workbench layer as modal editors so OAuth and native trust prompts stay accessible. */
export class MarginMcp extends Disposable {
	private readonly backdrop = $('div.margin-mcp-backdrop');
	private readonly window = append(this.backdrop, $<HTMLFormElement>('form.margin-mcp', { role: 'dialog', 'aria-modal': 'true', 'aria-label': localize('mcp.window', "MCP Marketplace"), autocomplete: 'off', novalidate: 'novalidate' }));
	private readonly folder = $<HTMLSelectElement>('select.mm-folder', { 'aria-label': localize('mcp.folder', "Project folder") });
	private readonly search = $<HTMLInputElement>('input', { type: 'search', 'aria-label': localize('mcp.find', "Find MCP servers") });
	private readonly count = $('span.mm-count');
	private readonly notice = $('div.mm-notice', { role: 'status' });
	private readonly nav = $('div.mm-nav');
	private readonly panel = $('div.mm-body');
	private readonly tabs = new Map<Page, HTMLButtonElement>();
	private readonly view = this._register(new DisposableStore());
	private readonly sources: MarginMcpProject[] = [];
	private readonly expanded = new Set<string>();
	private selectInitialPage = true;
	private scanId = 0;
	private scanning = false;
	private findings?: Findings;
	private readonly rescan = this._register(new RunOnceScheduler(() => this.scan(), 400));
	private readonly watch = this._register(new DisposableStore());
	private readonly request = this._register(new MutableDisposable<CancellationTokenSource>());
	private readonly lookup = this._register(new RunOnceScheduler(() => this.fetch(), 350));
	private readonly renderLater = this._register(new RunOnceScheduler(() => { if (!this.detail) { this.list(); } }, 70));
	private readonly clearMessage = this._register(new RunOnceScheduler(() => this.message(''), 4800));
	private readonly add: HTMLButtonElement;
	private returnScroll = 0;
	private returnButton?: string;
	private page: Page = 'featured';
	private detail = false;
	private subview?: () => void;
	private working = false;
	private items: MarginListing[] = [];
	private next?: string;
	private loading = false;
	private unavailable = false;

	constructor(
		private readonly close: () => void,
		@IInstantiationService private readonly factory: IInstantiationService,
		@ICommandService private readonly commands: ICommandService,
		@IWorkspaceContextService private readonly context: IWorkspaceContextService,
		@IConfigurationService private readonly config: IConfigurationService,
		@IRequestService private readonly requests: IRequestService,
		@IOpenerService private readonly opener: IOpenerService,
		@IStorageService private readonly storage: IStorageService,
		@IFileService private readonly files: IFileService,
		@IEditorService private readonly editors: IEditorService,
		@IWorkbenchLayoutService layout: IWorkbenchLayoutService,
	) {
		super();
		const previous = getActiveElement();
		this._register(addDisposableListener(this.window, 'submit', event => event.preventDefault()));
		this._register(addDisposableListener(this.window, 'pointerdown', () => this.selectInitialPage = false));
		this._register(addDisposableListener(this.window, 'keydown', () => this.selectInitialPage = false));
		const top = append(this.window, $('div.mm-header'));
		append(append(top, $('span.mm-symbol')), glyph('mcp'));
		append(top, $('h2')).textContent = localize('mcp.title', "MCP Marketplace");
		append(top, this.folder);
		this.add = this.button(top, customTitle, 'add', () => this.setup(), 'mm-primary', true);
		this.button(top, localize('mcp.close', "Close MCP servers"), 'close', () => this.dismiss(), 'mm-close', true);
		append(this.window, this.nav);
		const picker = append(this.nav, $('div.mm-picker'));
		for (const [id, title] of [['project', projectTitle], ['featured', featuredTitle], ['registry', registryTitle]] as const) {
			const button = this.button(picker, title, '', () => this.go(id), 'mm-tab', true);
			if (id === 'project') { append(button, this.count); }
			this.tabs.set(id, button);
		}
		const field = append(this.nav, $('label.mm-search'));
		append(field, glyph('search'));
		append(field, this.search);
		this.search.spellcheck = false;
		this.search.maxLength = 120;
		append(this.window, this.notice);
		append(this.window, this.panel);
		this._register(addDisposableListener(this.folder, 'change', () => this.choose()));
		this._register(config.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration('chat.mcp.discovery.enabled')) { this.choose(); return; }
			if (event.affectsConfiguration(mcpAccessConfig)) { this.findings = undefined; this.scanId++; this.scanning = false; this.scan(); }
			if (!event.affectsConfiguration(mcpAccessConfig) && !event.affectsConfiguration(mcpGalleryServiceUrlConfig)) { return; }
			if (this.page === 'registry' && !this.detail) { this.filter(); }
		}));
		this._register(context.onDidChangeWorkspaceFolders(() => { this.folders(); this.choose(); }));
		this._register(addDisposableListener(this.search, 'input', () => this.filter()));
		this._register(addDisposableListener(this.backdrop, 'click', e => { if (e.target === this.backdrop) { this.dismiss(); } }));
		this._register(addDisposableListener(this.window, 'keydown', e => {
			e.stopPropagation();
			if (e.isComposing) { return; }
			if (e.key === 'Escape') {
				e.preventDefault();
				if (this.working) { return; }
				if (this.subview) { this.subview(); }
				else if (this.detail) { this.go(this.page, true); }
				else if (this.search.value) { this.search.value = ''; this.filter(); this.search.focus(); }
				else { this.dismiss(); }
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && !this.detail) {
				e.preventDefault();
				this.search.select();
			} else if (e.key === 'Tab') {
				const targets = this.controls();
				const first = targets[0], last = targets.at(-1);
				if (e.target === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
			}
		}));
		this._register(toDisposable(() => {
			this.backdrop.remove();
			if (isHTMLElement(previous) && previous.isConnected) { previous.focus({ preventScroll: true }); }
		}));
		this.folders();
		this.choose();
		append(layout.mainContainer, this.backdrop);
		this.search.focus();
	}

	private controls(): HTMLElement[] {
		return Array.from(this.window.elements).filter(isHTMLElement).filter(el => el.tabIndex >= 0 && !el.hasAttribute('disabled') && el.offsetWidth);
	}

	private folders(): void {
		const active = this.editors.activeEditor?.resource;
		const current = this.sources[0]?.folder.uri ?? (active && this.context.getWorkspaceFolder(active)?.uri);
		const folders = this.context.getWorkspace().folders;
		clearNode(this.folder);
		for (const folder of folders) {
			const option = append(this.folder, $<HTMLOptionElement>('option', { value: folder.uri.toString() }));
			option.textContent = folder.name;
			option.selected = isEqual(folder.uri, current);
		}
		if (!folders.length) { append(this.folder, $('option')).textContent = localize('mcp.noFolder', "No folder"); }
		this.folder.disabled = folders.length < 2;
	}

	private choose(): void {
		this.watch.clear();
		this.rescan.cancel();
		this.scanId++;
		this.scanning = false;
		this.findings = undefined;
		this.sources.length = 0;
		this.expanded.clear();
		const workspace = this.context.getWorkspace();
		const folder = workspace.folders.find(f => f.uri.toString() === this.folder.value);
		if (folder) {
			const discovery = this.config.getValue<boolean | Record<string, boolean>>('chat.mcp.discovery.enabled');
			for (const source of ['folder', 'dot', 'workspace', 'cursor'] as const) {
				if (source === 'cursor' && discovery !== true && !(typeof discovery === 'object' && discovery?.['cursor-workspace'])) { continue; }
				if (source === 'workspace' && !workspace.configuration) { continue; }
				const project = this.watch.add(this.factory.createInstance(MarginMcpProject, folder, source));
				this.sources.push(project);
				this.watch.add(project.onChange(() => this.updateProject()));
			}
			const watched = ['.cursor/mcp.json', '.codex/config.toml', '.claude/settings.json', '.claude/settings.local.json', '.gemini/settings.json', '.vscode/settings.json', 'AGENTS.md', 'CLAUDE.md'].map(path => joinPath(folder.uri, path));
			this.watch.add(this.files.onDidFilesChange(event => {
				if (watched.some(uri => event.contains(uri))) { this.rescan.schedule(); }
			}));
			this.scan();
		}
		this.go(folder ? 'project' : 'featured');
	}

	private scan(): void {
		const project = this.sources[0];
		if (!project || project.restriction || project.folder.uri.scheme !== 'file') { return; }
		const id = ++this.scanId;
		this.scanning = true;
		this.renderLater.schedule();
		void this.commands.executeCommand<Findings>('margin.discoverProjectMcps', project.folder.uri.toString()).then(result => {
			if (id === this.scanId && !this._store.isDisposed) { this.findings = result; }
		}, () => {
			if (id === this.scanId) {
				this.findings = { servers: [], children: [], warnings: [localize('mcp.scanFailed', "Couldn’t check other apps. Try scanning again.")] };
			}
		}).finally(() => {
			if (id !== this.scanId || this._store.isDisposed) { return; }
			this.scanning = false;
			this.updateProject();
		});
	}

	private updateProject(): void {
		this.count.textContent = String(this.total);
		if (this.selectInitialPage && this.sources.every(p => p.loaded) && !this.scanning) {
			this.selectInitialPage = false;
			if (!this.total && !this.hasSuggestions && !this.sources.some(p => p.error) && !this.detail) { this.go('featured'); return; }
		}
		if (!this.detail) { this.renderLater.schedule(); }
	}

	private get extras(): FoundServer[] {
		if (!this.findings || this.sources[0]?.restriction) { return []; }
		const names = new Set(this.sources.flatMap(source => [...source.configs.keys()].map(name => name.toLowerCase())));
		return this.findings.servers.filter(item => !names.has(item.name.toLowerCase()));
	}

	private get hasSuggestions(): boolean {
		return !this.sources[0]?.restriction && !!(this.extras.length || this.findings?.children.length || this.findings?.warnings.length);
	}

	private get total(): number {
		return this.sources.reduce((sum, project) => sum + project.configs.size, 0) + this.extras.filter(item => item.scope === 'project').length;
	}

	override dispose(): void {
		this.request.value?.cancel();
		super.dispose();
	}

	private dismiss(): void { if (!this.working) { this.close(); } }

	private button(parent: HTMLElement, title: string, icon: string, action: () => void, style = '', persistent = false, lifetime = this.view): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button', { type: 'button', 'aria-label': title }));
		button.className = style;
		if (icon) { append(button, glyph(icon)); }
		if (!style.includes('mm-icon') && style !== 'mm-close') { append(button, $('span')).textContent = title; }
		else { button.title = title; }
		const listener = addDisposableListener(button, 'click', () => { if (!this.working) { action(); } });
		if (persistent) { this._register(listener); } else { lifetime.add(listener); }
		return button;
	}

	private message(text: string, error = false): void {
		this.clearMessage.cancel();
		this.notice.textContent = text;
		this.notice.classList.toggle('error', error);
		if (text && !error) { this.clearMessage.schedule(); }
	}

	private async perform(action: () => Promise<void>): Promise<void> {
		if (this.working || this._store.isDisposed) { return; }
		this.working = true;
		this.window.setAttribute('aria-busy', 'true');
		try { await action(); }
		catch (error) { this.message(error instanceof MarginProjectError ? error.message : localize('mcp.actionFailed', "This action failed. Check the server output and your project permissions."), true); }
		finally { this.working = false; this.window.removeAttribute('aria-busy'); }
	}

	private go(page: Page, preserve = false): void {
		this.detail = false;
		this.subview = undefined;
		this.nav.hidden = this.add.hidden = false;
		this.folder.disabled = this.folder.options.length < 2;
		this.folder.hidden = this.folder.disabled && page === 'project' && !!this.sources.length;
		this.page = page;
		this.message('');
		if (!preserve) { this.search.value = ''; }
		this.count.textContent = String(this.total);
		for (const [id, tab] of this.tabs) { tab.setAttribute('aria-pressed', String(id === page)); }
		this.search.placeholder = page === 'registry' ? localize('mcp.searchOnline', "Search GitHub registry") : localize('mcp.search', "Search servers");
		if (preserve && !this.loading) {
			this.list();
			this.panel.scrollTop = this.returnScroll;
			const button = this.controls().find(el => this.panel.contains(el) && el.getAttribute('aria-label') === this.returnButton);
			(button ?? this.tabs.get(page))?.focus({ preventScroll: true });
		} else {
			this.filter();
			if (preserve) { this.tabs.get(page)?.focus(); }
		}
	}

	private filter(): void {
		this.lookup.cancel();
		this.request.value?.cancel();
		this.items = [];
		this.next = undefined;
		this.unavailable = false;
		this.loading = this.page === 'registry';
		this.panel.scrollTop = 0;
		this.list();
		if (this.loading && !this.restrictedGallery()) { this.lookup.schedule(this.search.value ? 350 : 0); }
	}

	private restrictedGallery(): boolean {
		const access = this.config.getValue(mcpAccessConfig);
		return access === McpAccessValue.None || access === McpAccessValue.Registry || !!this.config.getValue(mcpGalleryServiceUrlConfig);
	}

	private async fetch(cursor?: string): Promise<void> {
		if (this.page !== 'registry' || this.detail || this.restrictedGallery()) { return; }
		this.request.value?.cancel();
		const request = this.request.value = new CancellationTokenSource();
		const token = request.token;
		this.loading = true;
		this.unavailable = false;
		this.list();
		try {
			const query = new URLSearchParams({ limit: '24' });
			if (this.search.value.trim()) { query.set('search', this.search.value.trim()); }
			if (cursor) { query.set('cursor', cursor); }
			const response = await this.requests.request({
				type: 'GET', url: 'https://api.mcp.github.com/v0.1/servers?' + query.toString(), timeout: 12000,
				headers: { Accept: 'application/json' }, callSite: NO_FETCH_TELEMETRY,
			}, token);
			const result = readDirectory(await asJson<unknown>(response));
			if (token.isCancellationRequested) { return; }
			this.items = [...this.items, ...result.items.filter(item => !this.items.some(known => known.id === item.id))];
			this.next = result.next;
		} catch { if (!token.isCancellationRequested) { this.unavailable = true; } }
		finally {
			if (!token.isCancellationRequested) { this.loading = false; this.list(); }
		}
	}

	private empty(symbol: string, heading: string, text: string): HTMLElement {
		const empty = append(this.panel, $('div.mm-empty'));
		append(empty, glyph(symbol));
		append(empty, $('h3')).textContent = heading;
		append(empty, $('p')).textContent = text;
		return empty;
	}

	private list(): void {
		if (this.detail || this._store.isDisposed) { return; }
		const offset = this.panel.scrollTop;
		const active = getActiveElement();
		const focusLabel = active && this.panel.contains(active) ? active.getAttribute('aria-label') : undefined;
		this.view.clear();
		clearNode(this.panel);
		const project = this.sources[0];
		const query = this.search.value.trim().toLowerCase();
		const matches = (text: string) => text.toLowerCase().includes(query);
		if (this.page === 'project') {
			if (!project) { this.noProject(); return; }
			if (!this.sources.every(p => p.loaded)) { this.empty('loading', localize('mcp.loading', "Reading your project…"), ''); return; }
			const connected = this.sources.reduce((sum, source) => sum + [...source.configs.keys()].filter(name => source.server(name)?.connectionState.get().state === McpConnectionState.Kind.Running).length, 0);
			let displayed = 0;
			if (this.total) {
				const summary = append(this.panel, $('div.mm-summary'));
				append(summary, $('strong')).textContent = project.folder.name;
				const status = append(summary, $('span'));
				status.classList.toggle('online', connected > 0);
				status.textContent = localize('mcp.connectionCount', "{0} of {1} connected", connected, this.total);
			}
			for (const source of this.sources) {
				if (!source.configs.size && !source.error && (source.source !== 'folder' || this.total || this.hasSuggestions)) { continue; }
				const matched = [...source.configs].filter(([name, config]) => matches(name + ' ' + (listingFor(config)?.title ?? '') + ' ' + (source.server(name)?.serverMetadata.get()?.serverName ?? '')));
				if (query && !matched.length && !source.error) { continue; }
				const row = append(this.panel, $('div.mm-explainer'));
				append(row, $('span')).textContent = source.error || source.restriction || source.label;
				if (source.exists) { this.button(row, localize('mcp.config', "Open file"), 'json', () => this.openFile(source)); }
				if (source.error) { continue; }
				for (const [name, config] of matched) { this.projectRow(source, name, config); displayed++; }
			}
			if (!project.restriction && project.folder.uri.scheme === 'file') {
				displayed += this.discovered(matches, project);
			}
			if (!this.total && !this.hasSuggestions && !this.scanning && !this.sources.some(p => p.error)) {
				const empty = this.empty('plug', localize('mcp.empty', "Connect your first server"), localize('mcp.emptyText', "Choose a service or add a local command for this project."));
				this.button(empty, localize('mcp.browse', "Browse featured"), 'arrow-right', () => this.go('featured'), 'mm-secondary');
			} else if (!displayed && query) { this.noMatch(); }
		} else {
			const online = this.page === 'registry';
			if (online && this.restrictedGallery()) {
				this.empty('lock', localize('mcp.galleryRestricted', "Registry unavailable"), localize('mcp.galleryManaged', "This profile limits MCP access or uses a custom registry."));
				return;
			}
			const items = online ? this.items : marginFeatured.filter(item => matches(item.title + ' ' + item.name + ' ' + item.description));
			if (online) {
				append(this.panel, $('div.mm-explainer')).textContent = localize('mcp.community', "Community listings from GitHub. Review the publisher and launch details before adding.");
			}
			const grid = append(this.panel, $('div.mm-grid'));
			for (const item of items) {
				const added = this.sources.flatMap(source => [...source.configs].map(([name, config]) => ({ source, name, config })))
					.find(({ config }) => item.launch && JSON.stringify(simpleLaunch(config)) === JSON.stringify(item.launch));
				const entry = this.button(grid, added ? localize('mcp.manageItem', "Manage {0}", item.title) : localize('mcp.addItem', "Review {0}", item.title), '',
					() => added ? this.inspect(added.source, added.name, added.config) : this.setup(item), 'mm-card mm-icon');
				entry.title = item.title;
				logo(entry, item, item.launch?.type === 'http');
				const copy = append(entry, $('span.mm-copy'));
				append(copy, $('strong')).textContent = item.title;
				append(copy, $('span')).textContent = online ? item.id : item.description;
				if (online) { append(copy, $('span.mm-extra')).textContent = item.description; }
				append(append(entry, $(added ? 'span.mm-round.added' : 'span.mm-round')), glyph(added ? 'check' : item.launch ? 'add' : 'chevron-right'));
			}
			if (this.loading) { append(this.panel, $('div.mm-wait', { role: 'status' })).textContent = localize('mcp.onlineWait', "Searching the GitHub registry…"); }
			else if (this.unavailable) {
				const failed = this.empty('cloud', localize('mcp.offline', "Couldn’t reach GitHub"), localize('mcp.offlineText', "Featured servers and your project are still available."));
				this.button(failed, localize('mcp.retry', "Try again"), 'refresh', () => this.fetch(this.next), 'mm-secondary');
			} else if (this.next) { this.button(this.panel, localize('mcp.more', "Load more"), 'chevron-down', () => this.fetch(this.next), 'mm-more mm-secondary'); }
			else if (!items.length) { this.noMatch(); }
		}
		this.panel.scrollTop = offset;
		if (focusLabel) { this.controls().find(b => this.panel.contains(b) && b.getAttribute('aria-label') === focusLabel)?.focus({ preventScroll: true }); }
	}

	private discovered(matches: (text: string) => boolean, project: MarginMcpProject): number {
		const header = append(this.panel, $('div.mm-explainer.mm-scan'));
		append(header, $('span')).textContent = this.scanning ? localize('mcp.checking', "Checking project and local apps…")
			: localize('mcp.scanHelp', "Review a server before adding it. Nothing starts during discovery.");
		this.button(header, localize('mcp.scan', "Scan again"), 'refresh', () => this.scan()).disabled = this.scanning;
		if (!this.findings) { return 0; }
		for (const warning of this.findings.warnings) { append(this.panel, $('p.mm-discovery-warning')).textContent = warning; }
		let displayed = 0;
		const extras = this.extras.filter(entry => matches([entry.name, ...entry.sources].join(' ')));
		const group = (label: string) => append(this.panel, $('h3.mm-group')).textContent = label;
		const show = (entry: FoundServer) => {
			const name = entry.name;
			const row = append(this.panel, $('div.mm-server.mm-found'));
			const line = append(row, $('div.mm-server-line'));
			const review = () => this.setup({
				id: entry.sources.join(' · '), name, title: name, launch: entry.launch,
				description: !entry.launch ? localize('mcp.private', "This configuration needs manual setup. Enter the connection details you want to use. Saved credentials and private arguments stay in the original app.")
					: localize('mcp.importHelp', "Review the connection for {0}. Adding it saves a separate entry in .vscode/mcp.json. The original settings stay in place.", project.folder.name)
			}, undefined, entry);
			const open = this.button(line, localize('mcp.foundReview', "Review {0}", name), '', review, 'mm-server-open mm-icon');
			logo(open, undefined, entry.remote);
			const copy = append(open, $('span.mm-copy'));
			append(copy, $('strong')).textContent = name;
			append(copy, $('span')).textContent = entry.sources.join(' · ') + (entry.disabled ? localize('mcp.disabledSource', " · Disabled in source") : '');
			this.button(line, entry.launch ? localize('mcp.importReview', "Review") : localize('mcp.manualSetup', "Set up"), entry.launch ? 'add' : 'settings-gear', review, 'mm-secondary');
			displayed++;
		};
		for (const [scope, label] of [['project', localize('mcp.configured', "Configured in this project")], ['mentioned', localize('mcp.mentioned', "Mentioned in project instructions")]] as const) {
			const entries = extras.filter(entry => entry.scope === scope);
			if (entries.length) { group(label); entries.forEach(show); }
		}
		const children = this.findings.children.filter(child => matches(child.name + ' ' + child.servers.join(' ')));
		if (children.length) { group(localize('mcp.children', "Projects in this folder")); }
		for (const child of children) {
			const row = append(this.panel, $('div.mm-server.mm-server-line.mm-child'));
			append(row, glyph('folder'));
			const copy = append(row, $('div.mm-copy'));
			append(copy, $('strong')).textContent = child.name;
			append(copy, $('span')).textContent = child.servers.join(' · ');
			this.button(row, localize('mcp.openChild', "Open project"), 'arrow-right', () => this.perform(async () => {
				await this.commands.executeCommand('margin.openMcpChild', project.folder.uri.toString(), child.name);
			}), 'mm-secondary');
			displayed++;
		}
		const shared = extras.filter(entry => entry.scope === 'shared');
		if (shared.length) { group(localize('mcp.onMac', "Available on this computer")); shared.forEach(show); }
		return displayed;
	}

	private noMatch(): void {
		const empty = this.empty('search', localize('mcp.none', "No matches"), localize('mcp.another', "Try another name or add a server with its URL or command."));
		this.button(empty, localize('mcp.reset', "Clear search"), 'clear-all', () => { this.search.value = ''; this.filter(); this.search.focus(); }, 'mm-secondary');
	}

	private noProject(): void {
		const empty = this.empty('folder-opened', localize('mcp.needProject', "Open a project first"), localize('mcp.chooseProject', "Choose a folder to store the server configuration."));
		this.button(empty, localize('mcp.openFolder', "Open folder"), 'folder-opened', () => { this.close(); this.commands.executeCommand('workbench.action.files.openFolder'); }, 'mm-primary');
	}

	private openFile(project: MarginMcpProject): void {
		this.close();
		this.editors.openEditor({ resource: project.resource, options: { pinned: true } });
	}

	private begin(): HTMLElement {
		if (!this.detail) {
			this.returnScroll = this.panel.scrollTop;
			this.returnButton = getActiveElement()?.getAttribute('aria-label') ?? undefined;
		}
		this.detail = true;
		this.subview = undefined;
		this.message('');
		this.nav.hidden = this.add.hidden = true;
		this.folder.disabled = true;
		this.folder.hidden = false;
		this.lookup.cancel();
		this.request.value?.cancel();
		this.view.clear();
		clearNode(this.panel);
		this.panel.scrollTop = 0;
		const page = append(this.panel, $('div.mm-detail'));
		this.button(page, localize('mcp.back', "Back"), 'chevron-left', () => this.subview ? this.subview() : this.go(this.page, true), 'mm-back').focus();
		return page;
	}

	private setup(item?: MarginListing, editing?: { name: string; config: unknown; project: MarginMcpProject }, found?: FoundServer): void {
		const project = editing?.project ?? this.sources[0];
		const page = this.begin();
		if (!project) { this.noProject(); return; }
		if (project.restriction || project.error) {
			this.message(project.restriction || project.error, true);
			if (project.exists) { this.button(page, localize('mcp.config', "Open file"), 'json', () => this.openFile(project)); }
			return;
		}
		const initial = editing ? simpleLaunch(editing.config) : item?.launch;
		const heading = append(page, $('div.mm-detail-heading'));
		const icon = logo(heading, item, initial?.type !== 'stdio');
		const label = append(heading, $('div.mm-copy'));
		append(label, $('h3')).textContent = editing ? localize('mcp.editServer', "Edit {0}", editing.name) : item?.title ?? customTitle;
		append(label, $('span')).textContent = item && !item.brand ? item.id : localize('mcp.where', "Project · {0}", project.label);
		const docs = item?.docs;
		if (docs) { this.button(heading, localize('mcp.docs', "Docs"), 'link-external', () => this.opener.open(URI.parse(docs), { openExternal: true, allowCommands: false })); }
		if (item && !item.brand && item.description) { append(page, $('p')).textContent = item.description; }
		if (item && !initial && !found) {
			append(page, $('p')).textContent = localize('mcp.manual', "This listing needs additional setup. Review the publisher’s instructions, then enter the URL or command below.");
		}
		const form = append(page, $('div.mm-form'));
		const field = (title: string, placeholder: string, value: string, multiline = false) => {
			const host = append(form, $('label.mm-field'));
			append(host, $('span')).textContent = title;
			const input = multiline ? append(host, $<HTMLTextAreaElement>('textarea', { rows: 3 })) : append(host, $<HTMLInputElement>('input', { type: 'text' }));
			input.setAttribute('aria-label', title);
			input.value = value;
			input.placeholder = placeholder;
			input.autocomplete = 'off';
			input.spellcheck = false;
			return { host, input };
		};
		this.view.add(addDisposableListener(form, 'input', () => { if (this.notice.classList.contains('error')) { this.message(''); } }));
		const switcher = append(form, $('div.mm-picker.mm-type'));
		const name = field(localize('mcp.name', "Server name"), 'my-server', editing?.name ?? item?.name ?? '');
		name.input.disabled = !!editing;
		const remote = field(localize('mcp.url', "Server URL"), 'https://example.com/mcp', initial?.type === 'http' ? initial.url : '');
		const authField = append(form, $('label.mm-field'));
		append(authField, $('span')).textContent = localize('mcp.auth', "Authentication");
		const auth = append(authField, $<HTMLSelectElement>('select', { 'aria-label': localize('mcp.authMenu', "Authentication") }));
		append(authField, glyph('chevron-down'));
		const initialAuth = initial?.type === 'http' ? initial.auth : undefined;
		for (const [value, text] of [
			['auto', localize('mcp.authAuto', "Automatic sign-in or none")],
			['bearer', localize('mcp.authBearer', "Bearer token")],
			['key', localize('mcp.authHeader', "API key header")],
		]) {
			const option = append(auth, $<HTMLOptionElement>('option', { value }));
			option.textContent = text;
		}
		auth.value = initialAuth?.bearer ? 'bearer' : initialAuth ? 'key' : 'auto';
		const header = field(localize('mcp.header', "Header name"), 'X-API-Key', initialAuth?.name || 'X-API-Key');
		const executable = field(localize('mcp.command', "Command"), 'npx', initial?.type === 'stdio' ? initial.command : '');
		const args = field(localize('mcp.args', "Arguments · one per line"), localize('mcp.optional', "Optional"), initial?.type === 'stdio' ? initial.args.join('\n') : '', true);
		const tip = append(form, $('div.mm-tip'));
		append(tip, glyph('info'));
		const caption = append(tip, $('span'));
		const footer = append(page, $('div.mm-actions'));
		let http = found ? found.remote : initial?.type !== 'stdio';
		const choose = (online: boolean) => {
			http = online;
			if (!item?.brand) { icon.replaceChildren(glyph(http ? 'globe' : 'terminal')); }
			urlTab.setAttribute('aria-pressed', String(http));
			commandTab.setAttribute('aria-pressed', String(!http));
			remote.host.hidden = !http;
			authField.hidden = !http || project.claudeFormat;
			header.host.hidden = authField.hidden || auth.value !== 'key';
			executable.host.hidden = args.host.hidden = http;
			caption.textContent = http
				? auth.value === 'auto' ? localize('mcp.httpTip', "If sign-in is needed, Margin will ask when you start the server.")
					: localize('mcp.secretTip', "Margin will ask for the token on Start. Only a reference goes in the project file.")
				: localize('mcp.stdioTip', "Starting a local server runs this command on your computer. Review every argument and keep secrets out of the project file.");
			this.message('');
		};
		this.view.add(addDisposableListener(auth, 'change', () => choose(http)));
		const urlTab = this.button(switcher, localize('mcp.remote', "Remote URL"), 'globe', () => choose(true));
		const commandTab = this.button(switcher, localize('mcp.local', "Local command"), 'terminal', () => choose(false));
		choose(http);
		this.button(footer, localize('mcp.cancel', "Cancel"), '', () => this.go(this.page, true));
		const save = () => {
			const key = name.input.value.trim();
			this.message('');
			if (!editing && !validServerName(key)) {
				this.message(localize('mcp.badName', "Use 1–80 letters, numbers, dots, dashes or underscores. Start with a letter or number."), true);
				name.input.focus(); return;
			}
			if (!editing && this.sources.some(source => source.configs.has(key))) {
				this.message(localize('mcp.conflict', "That name is already in this project. Choose another one."), true);
				name.input.focus(); return;
			}
			const url = remote.input.value.trim();
			const command = executable.input.value.trim();
			if (http && !validEndpoint(url)) {
				this.message(localize('mcp.badUrl', "Use an HTTPS URL without credentials, or HTTP on localhost."), true);
				remote.input.focus(); return;
			}
			if (!http && (!command || /[\r\n]/.test(command) || (!command.includes('/') && /\s/.test(command)))) {
				this.message(localize('mcp.badCommand', "Enter the executable only. Put its arguments on separate lines below."), true);
				executable.input.focus(); return;
			}
			const headerName = auth.value === 'bearer' ? 'Authorization' : header.input.value.trim();
			const prompt = http && !authField.hidden && auth.value !== 'auto';
			if (prompt && !validHeader(headerName)) {
				this.message(localize('mcp.badHeader', "Choose Authorization or a header ending in Key or Token."), true);
				header.input.focus(); return;
			}
			const launch: MarginLaunch = http ? { type: 'http', url, ...(prompt ? { auth: { name: headerName, bearer: auth.value === 'bearer' } } : {}) } : { type: 'stdio', command, args: args.input.value.split(/\r?\n/).filter(Boolean) };
			this.perform(async () => {
				await project.change(key, editing?.config, launch);
				const metaKey = this.metaKey(project, key);
				if (!found && item && !item.brand && item.launch && JSON.stringify(item.launch) === JSON.stringify(launch)) {
					this.storage.store(metaKey, item, StorageScope.WORKSPACE, StorageTarget.MACHINE);
				} else { this.storage.remove(metaKey, StorageScope.WORKSPACE); }
				if (this._store.isDisposed) { return; }
				this.go('project');
				this.tabs.get('project')?.focus();
				this.message(editing ? localize('mcp.changedServer', "Saved changes to {0}.", key) : localize('mcp.added', "{0} added. Select Start when you’re ready.", key));
			});
		};
		const submit = this.button(footer, editing ? localize('mcp.saveEdits', "Save changes") : saveTitle, editing ? 'check' : 'add', save, 'mm-primary');
		this.view.add(addDisposableListener(form, 'keydown', e => {
			if (!e.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit.click(); }
		}));
		if (!item && !editing) { name.input.focus(); }
	}

	private launchText(launch: MarginLaunch): string {
		if (launch.type === 'stdio') { return [launch.command, ...launch.args].map(value => JSON.stringify(value)).join(' '); }
		return launch.auth ? launch.url + '\n' + localize('mcp.tokenIn', "A saved or prompted token will be sent in {0}.", launch.auth.name) : launch.url;
	}

	private metaKey(project: MarginMcpProject, name: string): string {
		return 'margin.mcp.listing.' + project.resource.toString() + '#' + name;
	}

	private toolCount(server: IMcpServer): number {
		return server.tools.get().filter(tool => tool.visibility & McpToolVisibility.Model).length;
	}

	private stateText(server?: IMcpServer): string {
		if (!server) { return localize('mcp.notReady', "Not loaded"); }
		if (!isContributionEnabled(server.enablement.get())) { return localize('mcp.disabled', "Disabled"); }
		switch (server.connectionState.get().state) {
			case McpConnectionState.Kind.Running: return localize('mcp.running', "Connected");
			case McpConnectionState.Kind.Starting: return localize('mcp.starting', "Connecting…");
			case McpConnectionState.Kind.Error: return localize('mcp.failed', "Connection failed");
			default: return localize('mcp.stopped', "Stopped");
		}
	}

	private inspect(project: MarginMcpProject, name: string, config: unknown): void {
		const page = this.begin();
		const launch = simpleLaunch(config);
		const saved = this.storage.getObject<MarginListing>(this.metaKey(project, name), StorageScope.WORKSPACE);
		const known = listingFor(config);
		const listing = known ?? (launch && JSON.stringify(saved?.launch) === JSON.stringify(launch) ? saved : undefined);
		const heading = append(page, $('div.mm-detail-heading'));
		logo(heading, known, launch?.type === 'http');
		const copy = append(heading, $('div.mm-copy'));
		append(copy, $('h3')).textContent = listing?.title ?? name;
		append(copy, $('span')).textContent = listing ? name + ' · ' + project.label : project.label;
		const state = append(heading, $('span.mm-status'));
		const about = append(page, $('p'));
		const bar = append(page, $('div.mm-controls.mm-main-actions'));
		const info = append(page, $('section.mm-info'));
		const connection = append(info, $('div.mm-explainer'));
		append(connection, $('strong')).textContent = !launch ? localize('mcp.customConfig', "Custom configuration") : launch.type === 'http' ? localize('mcp.remote', "Remote URL") : localize('mcp.local', "Local command");
		this.button(connection, localize('mcp.config', "Open file"), 'json', () => this.openFile(project));
		if (launch) {
			append(info, $('code')).textContent = this.launchText(launch);
		}
		const docs = listing?.docs;
		if (docs && (known || /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(docs))) {
			this.button(info, localize('mcp.publisher', "Publisher documentation"), 'link-external', () => this.opener.open(URI.parse(docs), { openExternal: true, allowCommands: false }), 'mm-link');
		}
		const examples = append(page, $('div.mm-examples'));
		const footer = append(page, $('div.mm-controls.mm-footer'));
		const actions = this.view.add(new DisposableStore());
		const update = () => {
			if (project.error || JSON.stringify(project.configs.get(name)) !== JSON.stringify(config)) {
				this.go('project');
				this.message(project.error || localize('mcp.serverChanged', "The server changed. Select it again to see the latest details."), true);
				return;
			}
			const active = getActiveElement();
			const focused = active && page.contains(active) ? active.getAttribute('aria-label') : undefined;
			const server = project.server(name);
			const metadata = server?.serverMetadata.get();
			const status = server?.connectionState.get().state;
			const connected = status === McpConnectionState.Kind.Running;
			const busy = status === McpConnectionState.Kind.Starting;
			const enabled = server && isContributionEnabled(server.enablement.get());
			const count = server ? this.toolCount(server) : 0;
			state.classList.toggle('online', connected);
			state.classList.toggle('failed', status === McpConnectionState.Kind.Error);
			state.textContent = this.stateText(server);
			about.textContent = listing?.description || metadata?.serverInstructions?.trim().slice(0, 460) ||
				metadata?.serverName || (!launch ? localize('mcp.detailsAdvanced', "This server uses custom settings. Review the project file for its connection details.")
					: launch.type === 'http' ? localize('mcp.detailsRemote', "A remote server hosted at {0}. Connect to see which tools it offers.", new URL(launch.url).hostname)
					: localize('mcp.detailsLocal', "A local server started with {0}. Connect to discover its tools.", launch.command));
			actions.clear();
			clearNode(bar);
			clearNode(footer);
			clearNode(examples);
			const action = (host: HTMLElement, title: string, icon: string, run: () => void, style = '') => this.button(host, title, icon, run, style, false, actions);
			if (server) {
				if (connected && count) {
					action(bar, count === 1 ? localize('mcp.oneTool', "Explore 1 tool") : localize('mcp.seeTools', "Explore {0} tools", count), 'tools', () => this.tools(project, name, server), 'mm-primary');
				}
				if (enabled && !busy) {
					const reconnect = connected || status === McpConnectionState.Kind.Error;
					action(bar, reconnect ? localize('mcp.reconnect', "Reconnect") : localize('mcp.start', "Start"), reconnect ? 'refresh' : 'play',
						() => this.start(project, name, config, server, reconnect), connected && count ? 'mm-secondary' : 'mm-primary').disabled = !!project.restriction;
				}
				if (connected || busy) { action(bar, localize('mcp.stop', "Stop"), 'debug-stop', () => this.perform(() => server.stop()), 'mm-secondary'); }
				action(bar, localize('mcp.output', "Output"), 'output', () => { this.close(); server.showOutput(); });
				action(footer, enabled ? localize('mcp.disable', "Disable") : localize('mcp.enable', "Enable"), enabled ? 'circle-slash' : 'check', () => this.perform(() => project.toggle(server)), enabled ? '' : 'mm-primary').disabled = !!project.restriction;
				if (count) {
					append(examples, $('strong')).textContent = connected ? localize('mcp.toolsHere', "Available tools") : localize('mcp.toolsLast', "Last known tools");
					const tags = append(examples, $('div.mm-tags'));
					for (const tool of server.tools.get().filter(t => t.visibility & McpToolVisibility.Model).slice(0, 5)) {
						const chip = connected ? action(tags, tool.definition.name, '', () => this.tools(project, name, server, tool)) : append(tags, $('span'));
						chip.textContent = tool.definition.name;
						chip.title = tool.definition.description ?? '';
					}
					if (count > 5) { append(tags, $('span')).textContent = '+' + (count - 5); }
				}
			} else {
				append(bar, $('p')).textContent = project.restriction || localize('mcp.waitForRuntime', "Check the configuration if this stays unloaded. Each server needs a unique name in the workspace.");
			}
			if (!connected && !busy) {
				action(footer, launch ? localize('mcp.edit', "Edit") : localize('mcp.editFile', "Edit JSON"), 'edit',
					() => launch ? this.setup(known, { name, config, project }) : this.openFile(project));
			}
			action(footer, localize('mcp.uninstall', "Uninstall"), 'trash', () => this.remove(project, name, config), 'mm-danger').disabled = !!project.restriction;
			if (focused) { this.controls().find(b => page.contains(b) && b.getAttribute('aria-label') === focused)?.focus({ preventScroll: true }); }
		};
		this.view.add(project.onChange(update));
		update();
	}

	private projectRow(project: MarginMcpProject, name: string, config: unknown): void {
		const row = append(this.panel, $('div.mm-server'));
		const line = append(row, $('div.mm-server-line'));
		const open = this.button(line, localize('mcp.inspectServer', "About {0}", name), '', () => this.inspect(project, name, config), 'mm-server-open mm-icon');
		const server = project.server(name);
		const launch = simpleLaunch(config);
		const item = listingFor(config);
		const enabled = server && isContributionEnabled(server.enablement.get());
		const state = server?.connectionState.get().state;
		const running = state === McpConnectionState.Kind.Running;
		const starting = state === McpConnectionState.Kind.Starting;
		logo(open, item, launch?.type === 'http');
		const copy = append(open, $('span.mm-copy'));
		append(copy, $('strong')).textContent = item?.name === name ? item.title : name;
		const summary = append(copy, $('span.mm-state'));
		const tag = append(summary, $('span'));
		tag.classList.toggle('online', running);
		tag.classList.toggle('failed', state === McpConnectionState.Kind.Error);
		tag.textContent = this.stateText(server);
		append(summary, $('span')).textContent = launch?.type === 'http' ? new URL(launch.url).host : launch?.command ? localize('mcp.localCommandSummary', "Local · {0}", launch.command.split(/[\\/]/).pop() || launch.command) : localize('mcp.advancedConfig', "Custom configuration");
		const actions = append(line, $('div.mm-controls'));
		if (server && (running || starting)) {
			if (running) {
				const total = this.toolCount(server);
				this.button(actions, total === 1 ? localize('mcp.toolCountOne', "1 tool") : localize('mcp.toolCount', "{0} tools", total), 'tools', () => this.tools(project, name, server), 'mm-secondary');
			}
			this.button(actions, localize('mcp.stop', "Stop"), 'debug-stop', () => this.perform(() => server.stop()), 'mm-secondary');
		} else if (server && enabled) {
			const start = this.button(actions, localize('mcp.start', "Start"), 'play', () => this.start(project, name, config, server), 'mm-secondary');
			start.disabled = !!project.restriction;
		}
		const key = this.metaKey(project, name);
		const toggle = this.button(actions, localize('mcp.options', "Manage {0}", name), 'ellipsis', () => {
			manage.hidden = !manage.hidden;
			if (manage.hidden) { this.expanded.delete(key); } else { this.expanded.add(key); }
			toggle.setAttribute('aria-expanded', String(!manage.hidden));
		}, 'mm-icon');
		toggle.setAttribute('aria-expanded', String(this.expanded.has(key)));
		const manage = append(row, $('div.mm-controls.mm-manage'));
		manage.hidden = !this.expanded.has(key);
		if (server) {
			this.button(manage, enabled ? localize('mcp.disable', "Disable") : localize('mcp.enable', "Enable"), enabled ? 'circle-slash' : 'check', () => this.perform(() => project.toggle(server))).disabled = !!project.restriction;
			this.button(manage, localize('mcp.output', "Output"), 'output', () => { this.close(); server.showOutput(); });
		}
		if (!running && !starting) {
			this.button(manage, launch ? localize('mcp.edit', "Edit") : localize('mcp.editFile', "Edit JSON"), 'edit', () => launch ? this.setup(item, { name, config, project }) : this.openFile(project));
			this.button(manage, localize('mcp.remove', "Remove"), 'trash', () => this.remove(project, name, config), 'mm-danger').disabled = !!project.restriction;
		}
		if (state === McpConnectionState.Kind.Error && server) {
			this.button(row, localize('mcp.inspect', "View connection log"), 'output', () => { this.close(); server.showOutput(); }, 'mm-link');
		}
	}

	private start(project: MarginMcpProject, name: string, config: unknown, server: IMcpServer, reconnect = false): void {
		const page = this.begin();
		append(page, $('h3')).textContent = reconnect ? localize('mcp.reconnectTitle', "Reconnect {0}?", name) : localize('mcp.startTitle', "Start {0}?", name);
		const launch = simpleLaunch(config);
		append(page, $('p')).textContent = launch?.type === 'http'
			? localize('mcp.startHttp', "Margin will connect to this address and request the server’s list of tools.")
			: localize('mcp.startLocal', "Only start a server you trust. Local commands can read or change files with your permissions.");
		if (launch) {
			append(page, $('pre.mm-preview')).textContent = this.launchText(launch);
		} else {
			this.button(page, localize('mcp.inspectConfig', "Review custom configuration in mcp.json"), 'json', () => this.openFile(project), 'mm-secondary');
		}
		const footer = append(page, $('div.mm-actions'));
		this.button(footer, localize('mcp.cancel', "Cancel"), '', () => this.go('project'));
		this.button(footer, reconnect ? localize('mcp.reconnectNow', "Reconnect now") : localize('mcp.connect', "Start server"), reconnect ? 'refresh' : 'play', () => {
			this.go('project');
			project.start(name, config, server, reconnect).catch(e => {
				if (!this._store.isDisposed) { this.message(e instanceof MarginProjectError ? e.message : localize('mcp.startFailed', "Couldn’t start the server. Check its output."), true); }
			});
		}, 'mm-primary');
	}

	private remove(project: MarginMcpProject, name: string, config: unknown): void {
		const page = this.begin();
		append(page, $('h3')).textContent = localize('mcp.removeTitle', "Remove {0}?", name);
		append(page, $('p')).textContent = localize('mcp.removeText', "This stops the server and removes its entry from {0}. Other servers, saved inputs and local packages stay in place.", project.label);
		const footer = append(page, $('div.mm-actions'));
		this.button(footer, localize('mcp.cancel', "Cancel"), '', () => this.go('project'));
		this.button(footer, localize('mcp.removeProject', "Remove from project"), 'trash', () => this.perform(async () => {
			await project.change(name, config, undefined, true);
			this.storage.remove(this.metaKey(project, name), StorageScope.WORKSPACE);
			this.go('project');
			this.message(localize('mcp.removed', "{0} removed.", name));
		}), 'mm-danger mm-secondary');
	}

	private tools(project: MarginMcpProject, name: string, server: IMcpServer, tool?: IMcpTool): void {
		const page = this.begin();
		this.view.add(this.factory.createInstance(MarginMcpTools, page, project, name, server, tool,
			(back: (() => void) | undefined) => { this.subview = back ?? (() => this.inspect(project, name, project.configs.get(name))); }, this.close));
	}
}
