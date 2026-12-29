/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, DisposableResizeObserver, EventType } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, DisposableMap, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';
import { autorun } from '../../../../base/common/observable.js';
import { isMacintosh, isWindows } from '../../../../base/common/platform.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IStorageService } from '../../../../platform/storage/common/storage.js';
import { MarginToolbarLayout } from './marginToolbarLayout.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { ViewContainerLocation } from '../../../common/views.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { IPaneCompositePartService } from '../../../services/panecomposite/browser/panecomposite.js';
import { markOnboardingTarget } from '../../onboarding/browser/spotlight/onboardingTarget.js';
import { ISCMRepository, ISCMService } from '../../scm/common/scm.js';
import { MarginVitals } from './marginVitals.js';
import './marginIcons.css';
import './marginBar.css';

/** The places the side pane can show, in the order they sit in the bar. */
const places = [
	{ id: 'workbench.view.explorer', icon: 'files', label: localize('margin.bar.files', "Files") },
	{ id: 'workbench.view.search', icon: 'find', label: localize('margin.bar.find', "Find") },
	{ id: 'workbench.view.scm', icon: 'git', label: localize('margin.bar.git', "Git") },
	{ id: 'workbench.view.debug', icon: 'run', label: localize('margin.bar.run', "Run") },
	{ id: 'workbench.view.extensions', icon: 'blocks', label: localize('margin.bar.extensions', "Extensions") },
	{ id: 'margin.openMcp', icon: 'mcp', label: localize('margin.bar.mcp', "MCP") },
];

/**
 * Margin's top bar. It stands in for the title, the icon strip and the search box: the
 * project, the places of the side pane, Spotlight, the branch, and the Terminal and Tutor switches.
 */
export class MarginBar extends Disposable {
	private readonly root = $('div.margin-bar');
	private readonly thumb = $('span.margin-bar-thumb');
	private readonly tabs = new Map<string, HTMLButtonElement>();
	private preview?: string;
	private readonly count = $('span.margin-bar-count');
	private readonly project = $('span.margin-bar-text');
	private readonly branchName = $('span.margin-bar-text');
	private readonly branches = new Map<ISCMRepository, string | undefined>();
	readonly vitals: MarginVitals;
	private readonly shown = new Map<ViewContainerLocation, string>();
	private branch!: HTMLButtonElement;
	private terminal!: HTMLButtonElement;
	private tutor!: HTMLButtonElement;
	private toolbar?: MarginToolbarLayout;

	constructor(
		private readonly layout: IWorkbenchLayoutService,
		private readonly panes: IPaneCompositePartService,
		private readonly commands: ICommandService,
		private readonly scm: ISCMService,
		workspace: IWorkspaceContextService,
		private readonly hover: IHoverService,
		inbox: HTMLButtonElement,
		agents: HTMLButtonElement,
		storage: IStorageService,
	) {
		super();
		this.vitals = this._register(new MarginVitals(layout.mainContainer, commands, hover));
		const host = layout.getContainer(mainWindow, Parts.TITLEBAR_PART);
		if (!host) { return; }
		host.classList.add('margin-has-bar');
		this.root.setAttribute('role', 'toolbar');
		this.root.setAttribute('aria-label', localize('margin.bar', "Margin"));

		const home = this.button(this.root, 'margin-bar-home', 'dart', localize('margin.bar.project', "Start or open a project"), () => this.run('margin.newProject'));
		append(home, this.project);
		append(home, $('span.margin-icon.margin-icon-chevron'));
		const nav = append(this.root, $('div.margin-bar-nav'));
		append(nav, this.thumb);
		for (const place of places) {
			const tab = this.button(nav, 'margin-bar-tab', place.icon, place.label, () => this.open(place.id), place.label);
			this._register(markOnboardingTarget(tab, `margin.${place.id}`));
			if (place.id === 'workbench.view.scm') { append(tab, this.count); }
			if (place.id === 'margin.openMcp') {
				tab.classList.add('margin-bar-mcp');
				tab.setAttribute('aria-haspopup', 'dialog');
			}
			this.tabs.set(place.id, tab);
		}

		this.navigation(nav);

		const search = this.button(this.root, 'margin-bar-search', 'find', localize('margin.bar.search', "Search files, commands and text"), () => this.run('workbench.action.quickOpen'), localize('margin.bar.searchLabel', "Search anything"));
		append(search, $('kbd')).textContent = isMacintosh ? '⌘P' : 'Ctrl+P';

		const right = this.root;
		append(right, this.vitals.root);
		this.branch = this.button(right, 'margin-bar-branch', 'git', localize('margin.bar.branch', "Switch branch"), () => this.run('git.checkout'));
		append(this.branch, this.branchName);
		this.terminal = this.button(right, 'margin-bar-toggle', 'terminal', localize('margin.bar.terminal', "Show or hide the terminal"), () => this.run('workbench.action.togglePanel'));
		this.tutor = this.button(right, 'margin-bar-toggle', 'tutor', localize('margin.bar.tutor', "Show or hide the tutor"), () => this.run('workbench.action.toggleAuxiliaryBar'), localize('margin.bar.tutorLabel', "Tutor"));
		append(right, agents);
		append(right, inbox);
		const settings = this.button(right, 'margin-bar-settings', 'settings', localize('margin.bar.settings', "Settings"), () => this.run('workbench.action.openSettings'));

		append(host, this.root);
		if (isWindows) {
			// The Code-OSS caption area accounts for native buttons, zoom and full screen.
			// Reserve it in both the workspace and the overlaid project picker.
			const controls = host.querySelector<HTMLElement>('.window-controls-container');
			if (controls) {
				const update = () => layout.mainContainer.style.setProperty('--margin-caption-width', controls.getBoundingClientRect().width + 'px');
				const observer = this._register(new DisposableResizeObserver('MarginCaption', update));
				this._register(observer.observe(controls));
				this._register(layout.onDidLayoutContainer(update));
				this._register(toDisposable(() => layout.mainContainer.style.removeProperty('--margin-caption-width')));
				update();
			}
		}
		this._register(toDisposable(() => { this.root.remove(); host.classList.remove('margin-has-bar'); }));

		const name = () => { this.project.textContent = workspace.getWorkspace().folders[0]?.name ?? localize('margin.bar.noProject', "Margin"); };
		name();
		this._register(workspace.onDidChangeWorkspaceFolders(name));
		this._register(panes.onDidPaneCompositeOpen(e => { this.slide(e.viewContainerLocation, e.composite.getId()); this.refresh(); }));
		this._register(panes.onDidPaneCompositeClose(() => this.refresh()));
		this._register(layout.onDidChangePartVisibility(() => this.refresh()));
		this._register(layout.onDidLayoutContainer(() => this.refresh()));
		// Views that were already open at start count as the place each pane slides away from.
		for (const location of [ViewContainerLocation.Sidebar, ViewContainerLocation.Panel, ViewContainerLocation.AuxiliaryBar]) {
			const id = panes.getActivePaneComposite(location)?.getId();
			if (id) { this.shown.set(location, id); }
		}
		this.watch();
		this.toolbar = this._register(new MarginToolbarLayout(layout, storage, this.root, settings, {
			navigation: nav, search, activity: this.vitals.root, branch: this.branch,
			terminal: this.terminal, tutor: this.tutor, agents, notifications: inbox
		}, () => this.refresh()));
		this.refresh();
	}

	editLayout(): void { this.toolbar?.edit(); }

	/** A press previews a destination. Only release changes the pane, so passing over Git never activates it. */
	private navigation(nav: HTMLElement): void {
		const gesture = this._register(new DisposableStore());
		const observer = this._register(new DisposableResizeObserver('MarginBar', () => this.refresh()));
		this._register(observer.observe(nav));
		const hint = $('div.margin-bar-preview', { 'aria-hidden': 'true' });
		const label = append(hint, $('span'));
		const reset = () => {
			gesture.clear();
			this.preview = undefined;
			hint.remove();
			nav.classList.remove('holding');
			this.refresh();
		};
		let suppress = false;
		this._register(addDisposableListener(nav, 'click', e => {
			if (suppress && e.detail) {
				suppress = false;
				e.preventDefault();
				e.stopImmediatePropagation();
			}
		}, true));
		const buttons = [...this.tabs.values()];
		for (const [index, tab] of buttons.entries()) {
			this._register(observer.observe(tab));
			this._register(addDisposableListener(tab, 'keydown', e => {
				const key = e.key;
				if (e.altKey || e.metaKey || e.ctrlKey || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(key)) { return; }
				e.preventDefault();
				e.stopPropagation();
				const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1 : (index + (key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
				buttons[next].focus();
			}));
			this._register(addDisposableListener(tab, 'pointerdown', start => {
				if (!start.isPrimary || start.button !== 0 || start.ctrlKey) { return; }
				reset();
				suppress = false;
				const pointer = start.pointerId;
				tab.setPointerCapture(pointer);
				gesture.add(toDisposable(() => {
					if (tab.hasPointerCapture(pointer)) { tab.releasePointerCapture(pointer); }
					hint.remove();
				}));
				const move = (x: number, y: number) => {
					if (!suppress) {
						suppress = true;
						this.hover.hideHover();
						nav.classList.add('holding');
					}
					const area = nav.getBoundingClientRect();
					const inside = x >= area.left - 6 && x <= area.right + 6 && y >= area.top - 12 && y <= area.bottom + 12;
					const selected = inside ? buttons.findIndex(button => x <= button.getBoundingClientRect().right + 1) : -1;
					const target = inside ? places[selected === -1 ? places.length - 1 : selected] : undefined;
					this.preview = target?.id;
					this.refresh();
					if (!target) { hint.remove(); return; }
					if (!hint.isConnected) { append(this.layout.mainContainer, hint); }
					const dest = this.tabs.get(target.id)!.getBoundingClientRect();
					const bounds = this.layout.mainContainer.getBoundingClientRect();
					label.textContent = localize('margin.bar.release', "Release for {0}", target.label);
					hint.style.top = (area.top - bounds.top > bounds.height / 2 ? area.top - bounds.top - hint.offsetHeight - 9 : area.bottom - bounds.top + 9) + 'px';
					hint.style.left = Math.max(6, Math.min(bounds.width - hint.offsetWidth - 6, dest.left + dest.width / 2 - bounds.left - hint.offsetWidth / 2)) + 'px';
				};
				const hold = gesture.add(new RunOnceScheduler(() => move(start.clientX, start.clientY), 170));
				hold.schedule();
				// The native title bar can release capture while the pointer is still down.
				// Listen on the document through release so the last hovered tab still wins.
				const surface = tab.ownerDocument;
				const cancel = () => { suppress = true; reset(); };
				gesture.add(addDisposableListener(surface, 'pointermove', event => {
					if (event.pointerId !== pointer) { return; }
					if (!(event.buttons & 1)) { cancel(); return; }
					if (!suppress && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 5) { return; }
					hold.cancel();
					move(event.clientX, event.clientY);
				}, true));
				gesture.add(addDisposableListener(surface, 'pointerup', event => {
					if (event.pointerId !== pointer) { return; }
					if (suppress || Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) >= 5) { move(event.clientX, event.clientY); }
					const destination = this.preview;
					reset();
					if (destination && destination !== this.active()) { this.open(destination); }
				}, true));
				gesture.add(addDisposableListener(surface, 'pointercancel', event => { if (event.pointerId === pointer) { cancel(); } }, true));
				gesture.add(addDisposableListener(surface, 'pointerdown', cancel, true));
				// A compatibility mouseleave can arrive before the matching pointerup
				// when Electron repaints the title bar. Only follow this pointer.
				gesture.add(addDisposableListener(surface, 'pointerleave', event => {
					if (event.pointerId === pointer && !tab.hasPointerCapture(pointer)) { cancel(); }
				}));
				gesture.add(addDisposableListener(mainWindow, 'blur', cancel));
				gesture.add(addDisposableListener(mainWindow, 'keydown', event => {
					if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
				}, true));
			}));
		}
	}

	private button(parent: HTMLElement, name: string, icon: string, title: string, run: () => void, label?: string): HTMLButtonElement {
		const node = append(parent, $<HTMLButtonElement>(`button.margin-bar-button.${name}`));
		node.type = 'button';
		this._register(this.hover.setupDelayedHover(node, { content: icon === 'mcp' ? localize('margin.mcp.hint', "MCP marketplace and project servers") : title }));
		node.setAttribute('aria-label', title);
		append(node, $(icon === 'mcp' ? 'span.codicon.codicon-mcp' : `span.margin-icon.margin-icon-${icon}`));
		if (label) { append(node, $('span.margin-bar-text')).textContent = label; }
		this._register(addDisposableListener(node, EventType.CLICK, run));
		return node;
	}

	private run(command: string): void {
		this.commands.executeCommand(command).then(undefined, () => undefined);
	}

	/** Shows a place, or folds the side pane away when that place is already showing. */
	private open(id: string): void {
		if (id === 'margin.openMcp') { this.run(id); return; }
		if (this.active() === id) {
			this.layout.setPartHidden(true, Parts.SIDEBAR_PART);
		} else {
			this.panes.openPaneComposite(id, ViewContainerLocation.Sidebar, true).then(undefined, () => undefined);
		}
	}

	private active(): string | undefined {
		return this.layout.isVisible(Parts.SIDEBAR_PART) ? this.panes.getActivePaneComposite(ViewContainerLocation.Sidebar)?.getId() : undefined;
	}

	/** Tells a pane which way its new view travels, so it slides in from that side. */
	private slide(location: ViewContainerLocation, id: string): void {
		const part = location === ViewContainerLocation.Sidebar ? Parts.SIDEBAR_PART : location === ViewContainerLocation.Panel ? Parts.PANEL_PART : Parts.AUXILIARYBAR_PART;
		const listed = places.map(place => place.id);
		const order = location === ViewContainerLocation.Sidebar && listed.includes(id) ? listed : this.panes.getPinnedPaneCompositeIds(location);
		const from = order.indexOf(this.shown.get(location) ?? ''), to = order.indexOf(id);
		this.shown.set(location, id);
		this.layout.getContainer(mainWindow, part)?.style.setProperty('--margin-slide', from < 0 || to < 0 || from === to ? '0 7px' : to > from ? '28px 0' : '-28px 0');
	}

	private refresh(): void {
		const active = this.active();
		let on: HTMLElement | undefined;
		for (const [id, tab] of this.tabs) {
			tab.classList.toggle('active', id === active);
			tab.setAttribute('aria-pressed', String(id === active));
			tab.classList.toggle('preview', id === this.preview);
			if (id === (this.preview ?? active)) { on = tab; }
		}
		this.thumb.classList.toggle('shown', !!on);
		if (on) {
			this.thumb.style.width = `${on.offsetWidth}px`;
			this.thumb.style.translate = `${on.offsetLeft}px 0`;
		}
		for (const [node, part] of [[this.terminal, Parts.PANEL_PART], [this.tutor, Parts.AUXILIARYBAR_PART]] as const) {
			const shown = this.layout.isVisible(part);
			node.classList.toggle('active', shown);
			node.setAttribute('aria-pressed', String(shown));
		}
	}

	/** Keeps the changed-file count and the branch name in step with source control. */
	private watch(): void {
		const stores = this._register(new DisposableMap<ISCMRepository, DisposableStore>());
		const update = () => {
			let changes = 0;
			let branch: string | undefined;
			for (const repository of this.scm.repositories) {
				for (const group of repository.provider.groups) { changes += group.resources.length; }
				branch ??= this.branches.get(repository);
			}
			this.count.textContent = changes > 99 ? '99+' : String(changes);
			this.count.classList.toggle('shown', changes > 0);
			this.branchName.textContent = branch ?? '';
			this.branch.classList.toggle('shown', !!branch);
		};
		const add = (repository: ISCMRepository) => {
			const store = new DisposableStore();
			store.add(repository.provider.onDidChangeResources(update));
			store.add(repository.provider.onDidChangeResourceGroups(update));
			store.add(autorun(reader => {
				this.branches.set(repository, repository.provider.historyProvider.read(reader)?.historyItemRef.read(reader)?.name);
				update();
			}));
			stores.set(repository, store);
		};
		for (const repository of this.scm.repositories) { add(repository); }
		this._register(this.scm.onDidAddRepository(add));
		this._register(this.scm.onDidRemoveRepository(repository => { stores.deleteAndDispose(repository); this.branches.delete(repository); update(); }));
		update();
	}
}
