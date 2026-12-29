/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener, append, DisposableResizeObserver, isHTMLElement } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';

/** Anchor to whichever toolbar currently owns the button. Recalculate on content changes too. */
export class MarginPopover extends Disposable {
	private readonly listeners = this._register(new DisposableStore());

	constructor(private readonly host: HTMLElement, private readonly anchor: HTMLButtonElement, readonly panel: HTMLElement) {
		super();
		anchor.setAttribute('aria-haspopup', 'dialog');
		anchor.setAttribute('aria-expanded', 'false');
		panel.setAttribute('role', 'dialog');
		panel.tabIndex = -1;
		this._register(toDisposable(() => panel.remove()));
	}

	get visible(): boolean { return this.panel.isConnected; }

	hide(focus = false): void {
		this.listeners.clear();
		this.panel.remove();
		this.anchor.setAttribute('aria-expanded', 'false');
		if (focus) { this.anchor.focus({ preventScroll: true }); }
	}

	show(): void {
		if (this.visible) { return; }
		const { anchor, host, panel } = this;
		const position = () => {
			const button = anchor.getBoundingClientRect();
			const bounds = host.getBoundingClientRect();
			const center = button.left + button.width / 2 - bounds.left;
			const above = button.top - bounds.top > bounds.height / 2;
			const edge = above ? bounds.bottom - button.top + 7 : button.bottom - bounds.top + 7;
			const left = Math.max(8, Math.min(center - panel.offsetWidth / 2, bounds.width - panel.offsetWidth - 8));
			panel.style.left = Math.round(left) + 'px';
			panel.style.maxHeight = Math.max(50, bounds.height - edge - 10) + 'px';
			panel.style.top = above ? 'auto' : edge + 'px';
			panel.style.bottom = above ? edge + 'px' : 'auto';
			panel.style.transformOrigin = (center - left) + 'px ' + (above ? 'bottom' : 'top');
		};
		anchor.setAttribute('aria-expanded', 'true');
		append(host, panel);
		position();
		const observer = this.listeners.add(new DisposableResizeObserver('MarginPopover', position));
		for (const element of [host, anchor, panel]) { this.listeners.add(observer.observe(element)); }
		const outside = (e: Event) => {
			if (isHTMLElement(e.target) && !anchor.contains(e.target) && !panel.contains(e.target)) { this.hide(); }
		};
		this.listeners.add(addDisposableListener(mainWindow, 'pointerdown', outside, true));
		this.listeners.add(addDisposableListener(mainWindow, 'focusin', outside, true));
		this.listeners.add(addDisposableListener(mainWindow, 'blur', () => this.hide()));
		this.listeners.add(addDisposableListener(mainWindow, 'keydown', event => {
			if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.hide(true); }
		}, true));
		panel.focus({ preventScroll: true });
	}
}
