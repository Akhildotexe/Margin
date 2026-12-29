/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IWorkbenchLayoutService } from '../../../services/layout/browser/layoutService.js';
import { placeTool, ToolbarEdge, ToolbarItem, toolbarItems, ToolbarState, toolbarState } from './marginToolbarState.js';
import './marginToolbarLayout.css';

const key = 'margin.toolbar.layout.v1';
const dockHeight = 46;
const labels: Record<ToolbarItem, [string, string]> = {
	navigation: ['layout-sidebar-left', localize('dock.nav', "Navigation")],
	search: ['search', localize('dock.search', "Search")],
	activity: ['pulse', localize('dock.activity', "CPU & memory")],
	branch: ['git-branch', localize('dock.branch', "Branch")],
	terminal: ['terminal', localize('dock.terminal', "Terminal")],
	tutor: ['sparkle', localize('dock.tutor', "Tutor")],
	agents: ['dashboard', localize('dock.agents', "Agents & usage")],
	notifications: ['bell', localize('dock.notifications', "Notifications")]
};

/** Moves the original controls, preserving shortcuts, gestures, tooltips and meter samples. */
export class MarginToolbarLayout extends Disposable {
	private readonly bottom = $('div.margin-bar.margin-bottom-bar', { role: 'toolbar', 'aria-label': localize('dock.bottom', "Bottom bar") });
	private readonly editor = this._register(new MutableDisposable<DisposableStore>());

	constructor(
		private readonly layout: IWorkbenchLayoutService,
		private readonly storage: IStorageService,
		top: HTMLElement,
		settings: HTMLButtonElement,
		controls: Record<ToolbarItem, HTMLElement>,
		refresh: () => void
	) {
		super();
		const host = layout.mainContainer;
		this.bottom.style.height = dockHeight + 'px';
		append(host, this.bottom);
		this._register(toDisposable(() => { this.bottom.remove(); delete host.dataset.marginDockHeight; }));
		const check = () => {
			const visible = [...this.bottom.children].some(child => child.getClientRects().length);
			this.bottom.classList.toggle('occupied', visible);
			if (!!host.dataset.marginDockHeight !== visible) {
				if (visible) { host.dataset.marginDockHeight = String(dockHeight); } else { delete host.dataset.marginDockHeight; }
				this.layout.layout();
			}
		};
		const observer = new mainWindow.MutationObserver(check);
		for (const button of [controls.activity, controls.branch]) { observer.observe(button, { attributes: true, attributeFilter: ['style', 'class'] }); }
		this._register(toDisposable(() => observer.disconnect()));
		const apply = () => {
			const state = this.read();
			for (const item of state.top) { top.insertBefore(controls[item], settings); }
			for (const item of state.bottom) { append(this.bottom, controls[item]); }
			top.classList.toggle('no-search', !state.top.includes('search'));
			check();
			refresh();
		};
		apply();
		this._register(storage.onDidChangeValue(StorageScope.PROFILE, key, this._store)(apply));
		for (const bar of [top, this.bottom]) {
			this._register(addDisposableListener(bar, 'contextmenu', e => { e.preventDefault(); e.stopPropagation(); this.edit(); }));
		}
	}

	private read(): ToolbarState { return toolbarState(this.storage.getObject(key, StorageScope.PROFILE)); }

	edit(): void {
		if (this.editor.value) { return; }
		const store = new DisposableStore();
		this.editor.value = store;
		let draft = this.read();
		let selected: ToolbarItem = 'search';
		const dialog = append(this.layout.mainContainer, $<HTMLDialogElement>('dialog.margin-surface.margin-layout', { 'aria-labelledby': 'margin-layout-title' }));
		const close = () => this.editor.clear();
		store.add(toDisposable(() => { dialog.close(); dialog.remove(); }));
		const button = (parent: HTMLElement, label: string, action: () => void, style = '') => {
			const node = append(parent, $<HTMLButtonElement>('button' + style, { type: 'button', 'aria-label': label }));
			node.textContent = label;
			store.add(addDisposableListener(node, 'click', action));
			return node;
		};
		const heading = append(dialog, $('div.margin-layout-head'));
		append(heading, $('h2#margin-layout-title')).textContent = localize('dock.edit', "Edit layout");
		const exit = button(dialog, localize('dock.close', "Close layout editor"), close, '.mx-close.codicon.codicon-close');
		exit.textContent = '';
		append(heading, $('p')).textContent = localize('dock.instructions', "Drag a control between bars or select it and use the arrow keys.");
		const rails = append(dialog, $('div.margin-layout-rails'));
		const rail = (edge: ToolbarEdge, name: string) => {
			const area = append(rails, $('section', { 'aria-label': name }));
			append(area, $('h3')).textContent = name;
			const row = append(area, $('div.margin-layout-track'));
			row.dataset.edge = edge;
			row.dataset.empty = localize('dock.drop', "Drop controls here");
			return row;
		};
		const tracks = { top: rail('top', localize('dock.top', "Top bar")), bottom: rail('bottom', localize('dock.bottom', "Bottom bar")) };
		const move = append(dialog, $('div.margin-layout-move'));
		const description = append(move, $('span', { 'aria-live': 'polite' }));
		const edgeOf = (item: ToolbarItem) => draft.top.includes(item) ? 'top' : 'bottom';
		const handles = new Map<ToolbarItem, HTMLButtonElement>();
		const render = () => {
			for (const side of ['top', 'bottom'] as const) {
				const track = tracks[side];
				for (const [index, id] of draft[side].entries()) {
					const handle = handles.get(id)!;
					if (track.children[index] !== handle) { track.insertBefore(handle, track.children[index] || null); }
					handle.setAttribute('aria-pressed', String(id === selected));
				}
			}
			const edge = edgeOf(selected);
			const index = draft[edge].indexOf(selected);
			description.textContent = localize('dock.place', "{0} · {1} of {2}", labels[selected][1], index + 1, draft[edge].length);
			arrows.forEach((node, key) => {
				node.disabled = key === 'ArrowUp' ? edge === 'top' : key === 'ArrowDown' ? edge === 'bottom' : key === 'ArrowLeft' ? index === 0 : index === draft[edge].length - 1;
			});
		};
		const shift = (key: string) => {
			const edge = edgeOf(selected);
			const index = draft[edge].indexOf(selected);
			const next = key === 'ArrowUp' ? 'top' : key === 'ArrowDown' ? 'bottom' : edge;
			draft = placeTool(draft, selected, next, index + (key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0));
			render();
			handles.get(selected)?.focus({ preventScroll: true });
		};
		const arrows = new Map<string, HTMLButtonElement>();
		for (const [key, icon, name] of [
			['ArrowLeft', 'left', localize('dock.left', "Move left")], ['ArrowRight', 'right', localize('dock.right', "Move right")],
			['ArrowUp', 'up', localize('dock.up', "Move to top bar")], ['ArrowDown', 'down', localize('dock.down', "Move to bottom bar")]
		]) {
			const arrow = button(move, name, () => shift(key), '.codicon.codicon-arrow-' + icon);
			arrow.title = name; arrow.textContent = ''; arrows.set(key, arrow);
		}

		const drag = store.add(new DisposableStore());
		let dragging = false;
		for (const item of toolbarItems) {
			const [icon, name] = labels[item];
			const handle = button(tracks.top, name, () => { selected = item; render(); }, '.margin-layout-tool');
			handle.prepend($('span.codicon.codicon-' + icon));
			handle.dataset.tool = item;
			handles.set(item, handle);
			store.add(addDisposableListener(handle, 'focus', () => {
				if (!dragging && selected !== item) {
					selected = item;
					render();
				}
			}));
			store.add(addDisposableListener(handle, 'pointerdown', start => {
				if (start.button !== 0 || !start.isPrimary) { return; }
				drag.clear();
				const previous = draft;
				selected = item;
				render();
				handle.focus({ preventScroll: true });
				const bounds = handle.getBoundingClientRect();
				const ghost = handle.cloneNode(true) as HTMLElement;
				ghost.removeAttribute('data-tool');
				ghost.classList.add('drag-copy');
				ghost.setAttribute('aria-hidden', 'true');
				ghost.tabIndex = -1;
				let over: ToolbarEdge | undefined;
				const moveTo = (x: number, y: number) => {
					if (!dragging && Math.hypot(x - start.clientX, y - start.clientY) < 5) { return; }
					if (!dragging) {
						dragging = true;
						handle.classList.add('moving');
						append(dialog, ghost);
					}
					ghost.style.left = (x - start.clientX + bounds.left) + 'px';
					ghost.style.top = (y - start.clientY + bounds.top) + 'px';
					over = undefined;
					for (const side of ['top', 'bottom'] as const) {
						const track = tracks[side];
						const r = track.getBoundingClientRect();
						const inside = x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 8 && y <= r.bottom + 8;
						track.classList.toggle('target', inside);
						if (inside) { over = side; }
					}
					if (!over) { return; }
					const others = draft[over].filter(id => id !== item);
					const slot = others.findIndex(id => {
						const r = handles.get(id)!.getBoundingClientRect();
						return y < r.top || (y <= r.bottom && x < r.left + r.width / 2);
					});
					draft = placeTool(draft, item, over, slot === -1 ? others.length : slot);
					render();
				};
				drag.add(toDisposable(() => {
					dragging = false;
					ghost.remove();
					handle.classList.remove('moving');
					tracks.top.classList.remove('target');
					tracks.bottom.classList.remove('target');
				}));
				const finish = (accept: boolean) => {
					if (!accept || !over) { draft = previous; }
					drag.clear();
					render();
					handle.focus({ preventScroll: true });
				};
				drag.add(addDisposableListener(mainWindow, 'pointermove', e => {
					if (e.pointerId === start.pointerId) {
						if (!(e.buttons & 1)) { finish(false); return; }
						moveTo(e.clientX, e.clientY);
					}
				}, true));
				drag.add(addDisposableListener(mainWindow, 'pointerup', e => {
					if (e.pointerId === start.pointerId) { moveTo(e.clientX, e.clientY); finish(true); }
				}, true));
				drag.add(addDisposableListener(mainWindow, 'pointercancel', () => finish(false)));
				drag.add(addDisposableListener(mainWindow, 'blur', () => finish(false)));
			}));
		}
		const foot = append(dialog, $('div.margin-layout-actions'));
		button(foot, localize('dock.reset', "Reset layout"), () => { draft = toolbarState(); render(); }, '.mx-quiet');
		button(foot, localize('dock.cancel', "Cancel"), close, '.mx-quiet');
		button(foot, localize('dock.save', "Done"), () => { this.storage.store(key, draft, StorageScope.PROFILE, StorageTarget.MACHINE); close(); }, '.mx-primary');
		store.add(addDisposableListener(dialog, 'cancel', e => { e.preventDefault(); close(); }));
		store.add(addDisposableListener(dialog, 'keydown', e => {
			e.stopPropagation();
			if (e.key === 'Escape') { e.preventDefault(); close(); }
			else if (arrows.has(e.key) && !dragging && !arrows.get(e.key)?.disabled) { e.preventDefault(); shift(e.key); }
		}));
		render();
		dialog.showModal();
		handles.get(selected)?.focus();
	}
}
