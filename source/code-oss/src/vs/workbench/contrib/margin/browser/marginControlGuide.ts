/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, EventType, isHTMLElement } from '../../../../base/browser/dom.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { MarginPointer } from './marginPointer.js';
import { Point } from './marginPlacement.js';
import { ControlSide, placeControlGuide } from './marginControlPlacement.js';
import './marginControlGuide.css';

export interface ControlGuideContent {
	title: string;
	action: string;
	explanation: string;
	stepIndex: number;
	stepCount: number;
	typing: boolean;
	placement: ControlSide;
}
export type ControlGuideResult = 'clicked' | 'acknowledged' | 'cancelled' | 'unavailable';

/** Excludes tutor surfaces and controls that are hidden, clipped, or outside the workbench. */
export function isVisibleControl(element: Element | undefined, window: Window): element is HTMLElement {
	if (!element || !isHTMLElement(element) || !element.isConnected || element.closest('.margin-control-guide, .margin-hint, .margin-pill, .margin-note, .margin-pointer')) { return false; }
	const rect = element.getBoundingClientRect();
	if (rect.width <= 2 || rect.height <= 2) { return false; }
	let left = Math.max(0, rect.left), top = Math.max(0, rect.top), right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom);
	for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
		const style = window.getComputedStyle(parent);
		if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none' || Number(style.opacity) === 0 || parent.hidden || parent.getAttribute('aria-hidden') === 'true') { return false; }
		if (parent !== element && /(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) {
			const bounds = parent.getBoundingClientRect();
			left = Math.max(left, bounds.left); right = Math.min(right, bounds.right);
			top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom);
		}
	}
	// The pointer uses the control's center. Never point at a clipped-away or covered center.
	const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
	if (right - left <= 2 || bottom - top <= 2 || x < left || x > right || y < top || y > bottom) { return false; }
	const hit = element.ownerDocument.elementsFromPoint(x, y).find(candidate => !candidate.closest('.margin-control-guide'));
	return !!hit && (element === hit || element.contains(hit));
}

/** A non-modal companion: only the little card receives pointer events. The real control owns its action. */
export class MarginControlGuide extends Disposable {
	private readonly node = $('.margin-control-guide');
	private readonly pointer: MarginPointer;
	private readonly card = $('.margin-control-card');
	private readonly resume = $('button.margin-control-resume');
	private readonly recovery = $('.margin-control-recovery');
	private readonly closeRecovery: HTMLElement;
	private readonly collapse: HTMLElement;
	private unavailable = false;
	private readonly targetStore = this._register(new MutableDisposable<DisposableStore>());
	private target?: HTMLElement;
	private folded = false;
	private finished = false;
	private frame: number | undefined;
	private previousFocus?: HTMLElement;
	private readonly window: Window;

	constructor(
		private readonly container: HTMLElement,
		private readonly locate: () => HTMLElement | undefined,
		private readonly content: ControlGuideContent,
		private readonly accessibilityService: IAccessibilityService,
		private readonly finish: (result: ControlGuideResult) => void,
		private readonly focusEditor: () => boolean,
		private arrivingFrom?: Point,
	) {
		super();
		this.window = container.ownerDocument.defaultView!;
		const focused = container.ownerDocument.activeElement;
		if (isHTMLElement(focused)) { this.previousFocus = focused; }
		this.pointer = this._register(new MarginPointer(accessibilityService));
		this.pointer.root.classList.add('margin-control-pointer');
		this.node.append(this.pointer.root, this.card, this.resume, this.recovery);
		const recoveryMessage = $('span');
		recoveryMessage.setAttribute('role', 'status');
		recoveryMessage.textContent = localize('margin.controlHidden', "Control hidden. Guidance resumes when it returns.");
		this.recovery.append(recoveryMessage);
		this.closeRecovery = this.addButton(this.recovery, localize('margin.closeHiddenGuide', "Close"), () => this.complete('cancelled'));
		this.card.setAttribute('role', 'region');
		this.card.setAttribute('aria-label', localize('margin.controlGuide', "Margin Guide"));
		const heading = $('.margin-control-heading');
		const progress = $('span.margin-control-progress');
		progress.setAttribute('role', 'status');
		progress.textContent = localize('margin.controlProgress', "Step {0} of {1}", content.stepIndex + 1, content.stepCount);
		heading.append(progress);
		this.collapse = this.addButton(heading, localize('margin.collapseGuide', "Collapse"), () => this.fold());
		this.addButton(heading, localize('margin.closeGuide', "Close"), () => this.complete('cancelled'));
		const title = $('strong.margin-control-title'); title.textContent = content.title;
		const action = $('p.margin-control-action'); action.textContent = content.action;
		const footer = $('.margin-control-footer');
		this.card.append(heading, title, action);
		if (content.explanation) {
			const details = $('details.margin-control-why');
			const summary = $('summary'); summary.textContent = localize('margin.controlWhy', "Why?");
			const explanation = $('p'); explanation.textContent = content.explanation;
			details.append(summary, explanation); this.card.append(details);
			this._register(addDisposableListener(details, 'toggle', () => this.scheduleLayout()));
		}
		const instruction = $('span.margin-control-instruction');
		instruction.textContent = content.typing ? localize('margin.controlEnter', "Type in the control, then press Enter.") : localize('margin.controlClick', "Try the highlighted control.");
		footer.append(instruction);
		if (!content.typing) { this.addButton(footer, localize('margin.controlGotIt', "Got It"), () => this.complete('acknowledged')); }
		this.card.append(footer);
		this.resume.textContent = localize('margin.resumeGuide', "Resume Guide · {0}/{1}", content.stepIndex + 1, content.stepCount);
		this.resume.setAttribute('type', 'button');
		this._register(addDisposableListener(this.resume, EventType.CLICK, () => {
			this.folded = false; this.layout();
			// Resume was explicitly focused by the learner; keep their keyboard position in the card.
			(this.unavailable ? this.closeRecovery : this.collapse).focus();
		}));
		this._register(addDisposableListener(this.node, 'focusin', (event: FocusEvent) => {
			if (isHTMLElement(event.relatedTarget) && !this.node.contains(event.relatedTarget)) { this.previousFocus = event.relatedTarget; }
		}));
		this._register(addDisposableListener(this.window, EventType.KEY_DOWN, (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.isComposing || this.node.hidden) { return; }
			const ownsFocus = this.node.contains(this.container.ownerDocument.activeElement);
			if (ownsFocus) { event.preventDefault(); event.stopImmediatePropagation(); }
			if (this.folded || this.unavailable) { this.complete('cancelled'); } else { this.fold(); }
		}, true));
		this._register(addDisposableListener(this.window, 'blur', () => { this.node.hidden = true; }));
		this._register(addDisposableListener(this.window, 'focus', () => this.scheduleLayout()));
		this._register(addDisposableListener(this.window, 'resize', () => this.scheduleLayout()));
		this._register(addDisposableListener(this.container, 'scroll', () => this.scheduleLayout(), true));
		const resize = new ResizeObserver(() => this.scheduleLayout());
		this._register(toDisposable(() => resize.disconnect())); resize.observe(this.card); resize.observe(container);
		// Re-resolve while a guide is active: workbench menus and lists replace their DOM nodes.
		const interval = this.window.setInterval(() => this.scheduleLayout(), 250);
		this._register(toDisposable(() => this.window.clearInterval(interval)));
		this._register(toDisposable(() => {
			if (this.frame !== undefined) { this.window.cancelAnimationFrame(this.frame); }
			this.returnFocus(); this.node.remove();
		}));
		const motion = () => this.node.classList.toggle('reduce-motion', this.accessibilityService.isMotionReduced());
		this._register(this.accessibilityService.onDidChangeReducedMotion(motion)); motion();
		container.append(this.node);
		this.layout();
	}

	get pointerPosition(): Point | undefined { return this.pointer.position; }

	private addButton(parent: HTMLElement, label: string, action: () => void): HTMLElement {
		const button = $('button'); button.setAttribute('type', 'button'); button.textContent = label;
		parent.append(button); this._register(addDisposableListener(button, EventType.CLICK, action));
		return button;
	}

	/** Restore only a still-visible control, and only while focus belongs to this guide. */
	private canRestoreFocus(element: HTMLElement | undefined): element is HTMLElement {
		if (!element?.isConnected || element.tagName === 'BODY' || element.tagName === 'HTML' || element.getAttribute('disabled') !== null) { return false; }
		const rect = element.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= this.window.innerWidth || rect.top >= this.window.innerHeight) { return false; }
		for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
			const style = this.window.getComputedStyle(parent);
			if (parent.hidden || parent.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0) { return false; }
		}
		return true;
	}

	private returnFocus(fallback?: HTMLElement, ownsFocus = this.node.contains(this.container.ownerDocument.activeElement)): void {
		if (!this.window.document.hasFocus() || !ownsFocus) { return; }
		if (this.canRestoreFocus(this.previousFocus)) { this.previousFocus.focus(); return; }
		if (this.canRestoreFocus(fallback)) { fallback.focus(); return; }
		// A tab or quick input may have disappeared while the guide was open.
		// Prefer the editor; never move focus if the learner already left our surface.
		if (this.focusEditor()) { return; }
		if (this.canRestoreFocus(this.container)) {
			const tabIndex = this.container.getAttribute('tabindex');
			this.container.setAttribute('tabindex', '-1');
			this.container.focus();
			if (tabIndex === null) { this.container.removeAttribute('tabindex'); } else { this.container.setAttribute('tabindex', tabIndex); }
		}
	}

	private fold(): void {
		const ownsFocus = this.node.contains(this.container.ownerDocument.activeElement);
		this.folded = true;
		this.layout();
		this.returnFocus(this.unavailable ? this.closeRecovery : this.resume, ownsFocus);
	}

	private complete(result: ControlGuideResult): void {
		if (!this.finished) { this.finished = true; this.finish(result); }
	}

	scheduleLayout(): void {
		if (this._store.isDisposed || this.frame !== undefined) { return; }
		this.frame = this.window.requestAnimationFrame(() => { this.frame = undefined; this.layout(); });
	}

	private layout(): void {
		if (this._store.isDisposed) { return; }
		if (!this.container.ownerDocument.hasFocus()) { this.node.hidden = true; return; }
		const target = this.locate();
		if (target !== this.target) {
			this.targetStore.clear(); this.target = target;
			if (target) {
				const store = new DisposableStore(); this.targetStore.value = store;
				if (this.content.typing) {
					store.add(addDisposableListener(target, EventType.KEY_DOWN, (event: KeyboardEvent) => {
						if (event.key === 'Enter' && !event.isComposing && !this.node.hidden && this.locate() === target && isVisibleControl(target, this.window)) { this.complete('clicked'); }
					}));
				} else {
					store.add(addDisposableListener(target, EventType.CLICK, () => { if (!this.node.hidden && this.locate() === target && isVisibleControl(target, this.window)) { this.complete('clicked'); } }, true));
				}
			}
		}
		const recoveryHadFocus = this.recovery.contains(this.container.ownerDocument.activeElement);
		this.unavailable = !isVisibleControl(target, this.window);
		this.node.hidden = false;
		this.recovery.hidden = !this.unavailable;
		if (this.unavailable) {
			const ownsFocus = this.node.contains(this.container.ownerDocument.activeElement);
			this.pointer.hide(); this.card.hidden = true; this.resume.hidden = true;
			const bounds = this.container.getBoundingClientRect();
			this.recovery.style.maxWidth = `${Math.max(0, bounds.width - 16)}px`;
			this.recovery.style.maxHeight = `${Math.max(0, bounds.height - 16)}px`;
			this.recovery.style.left = '8px'; this.recovery.style.top = '8px';
			if (ownsFocus && !this.recovery.contains(this.container.ownerDocument.activeElement)) {
				this.closeRecovery.focus();
			}
			return;
		}
		// Type narrowing follows the availability check above.
		if (!target) { return; }
		this.card.hidden = this.folded; this.resume.hidden = !this.folded;
		if (recoveryHadFocus) {
			// Returning controls restore the same step, without acknowledging it.
			(this.folded ? this.resume : this.collapse).focus();
		}
		const bounds = this.container.getBoundingClientRect();
		const rect = target.getBoundingClientRect();
		const x = rect.left - bounds.left, y = rect.top - bounds.top;
		const surface = this.folded ? this.resume : this.card;
		const safe = { x: 8, y: 8, width: Math.max(0, bounds.width - 16), height: Math.max(0, bounds.height - 16) };
		surface.style.maxWidth = `${safe.width}px`; surface.style.maxHeight = `${safe.height}px`;
		const position = placeControlGuide(safe, { x, y, width: rect.width, height: rect.height }, { width: surface.offsetWidth, height: surface.offsetHeight }, this.content.placement);
		surface.style.left = `${position.x}px`; surface.style.top = `${position.y}px`;
		const tip = { x: Math.min(bounds.width - 20, x + rect.width / 2), y: Math.min(bounds.height - 20, y + rect.height / 2) };
		surface.style.transformOrigin = Math.max(0, Math.min(position.width, tip.x - position.x)) + 'px ' + Math.max(0, Math.min(position.height, tip.y - position.y)) + 'px';
		if (this.folded) { this.pointer.hide(); }
		else {
			// The card opens out of the pointer as it lands on the control.
			const arrival = this.pointer.move(tip, 'teach', false, this.arrivingFrom); this.arrivingFrom = undefined;
			if (arrival) { this.card.style.animationDelay = Math.max(55, Math.round(arrival - 70)) + 'ms'; }
		}
	}
}
