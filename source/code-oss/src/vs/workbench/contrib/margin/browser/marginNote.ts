/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType, getWindow } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { Point, PopupRect } from './marginPlacement.js';
import { prepare, layout } from './pretext/pretext.js';

export interface MarginTyping {
	uri: string;
	version: number;
	matched?: number;
	note?: {
		kind: 'tip' | 'problem' | 'cleared';
		line: number;
		message: string;
		detail?: string;
		example?: string;
		source?: string;
	};
}

/** Estimate the text height before resizing the surface. Final real DOM bounds include theme padding and controls. */
export function paragraphHeight(node: HTMLElement, width: number): number {
	const text = node.textContent;
	if (!text || width <= 0) { return 0; }
	const style = getWindow(node).getComputedStyle(node);
	const font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
	return layout(prepare(text, font), width, parseFloat(style.lineHeight) || 18).height;
}

/** The same local feedback can stand alone or sit in a lesson without a second overlay. */
export class MarginNote extends Disposable {
	readonly root = $('.margin-note');
	private readonly surface = append(this.root, $('.margin-note-surface'));
	private readonly content = append(this.root, $('.margin-note-content'));
	private readonly header = append(this.content, $('.margin-note-header'));
	private readonly icon = append(this.header, $('span'));
	private readonly location = append(this.header, $('span.margin-note-location'));
	private readonly source = append(this.header, $('span.margin-note-source'));
	private readonly why = append(this.header, $<HTMLButtonElement>('button.margin-note-why'));
	private readonly message = append(this.content, $('.margin-note-message'));
	private readonly example = append(this.content, $('code.margin-note-example'));
	private readonly detail = append(this.content, $('.margin-note-detail'));
	private rect?: PopupRect;
	private key = '';
	private opening = false;
	private exit?: Animation;

	constructor(commands: ICommandService, hover: IHoverService, refocus: () => void, private readonly accessibility: IAccessibilityService, resize?: () => void) {
		super();
		this.root.hidden = true;
		this.root.classList.toggle('floating', !!resize);
		this.icon.setAttribute('aria-hidden', 'true');
		this.message.setAttribute('role', 'status');
		this.why.type = 'button';
		this.detail.hidden = true;
		this._register(addDisposableListener(this.why, EventType.CLICK, () => {
			this.expand(!!this.detail.hidden);
			this.opening = true;
			resize?.();
		}));
		const close = append(this.header, $<HTMLButtonElement>('button.margin-note-close.codicon.codicon-close'));
		close.type = 'button';
		const label = localize('margin.snoozeNote', "Hide Typing Hints for One Minute");
		close.setAttribute('aria-label', label);
		this._register(hover.setupDelayedHover(close, { content: label }));
		this._register(addDisposableListener(close, EventType.CLICK, () => {
			refocus();
			void commands.executeCommand('margin.dismissNote');
		}));
		this._register(addDisposableListener(this.root, EventType.KEY_DOWN, (event: KeyboardEvent) => {
			if (event.key !== 'Escape') { return; }
			event.preventDefault(); event.stopPropagation(); refocus();
			this.expand(false); resize?.();
		}));
		this._register(accessibility.onDidChangeReducedMotion(() => {
			if (this.exit) { this.hide(); }
			this.cancelMotion();
		}));
		this._register(toDisposable(() => this.cancelMotion()));
	}

	private expand(show: boolean): void {
		this.detail.hidden = !show;
		this.why.textContent = show ? localize('margin.noteLess', "Less") : localize('margin.noteWhy', "Why?");
		this.why.setAttribute('aria-expanded', String(show));
	}

	render(note: MarginTyping['note'], original?: string): void {
		if (!note) { this.hide(); return; }
		this.exit?.cancel(); this.exit = undefined;
		const key = note.line + ':' + note.kind + ':' + note.message;
		this.opening = this.key !== key || !this.rect;
		if (this.opening) { this.expand(false); }
		this.key = key;
		this.root.hidden = false;
		this.root.style.height = '';
		this.root.inert = false;
		this.content.hidden = false;
		this.root.classList.toggle('problem', note.kind === 'problem');
		this.root.classList.toggle('cleared', note.kind === 'cleared');
		this.icon.className = 'codicon codicon-' + (note.kind === 'problem' ? 'warning' : note.kind === 'cleared' ? 'check' : 'lightbulb');
		this.location.textContent = localize('margin.noteLocation', "Line {0}", note.line);
		this.source.textContent = note.source || (note.kind === 'problem' ? localize('margin.diagnostic', "Diagnostic") : localize('margin.local', "Margin"));
		if (this.message.textContent !== note.message) { this.message.textContent = note.message.slice(0, 180); }
		this.why.hidden = !note.detail;
		this.detail.textContent = note.detail?.slice(0, 600) ?? '';
		this.example.hidden = !note.example;
		const example = note.example?.slice(0, 320) ?? '';
		this.example.textContent = example;
		// Emphasize only the changed characters. Never inject source as HTML.
		if (example && original && original !== example) {
			let start = 0, end = 0;
			while (start < original.length && original[start] === example[start]) { start++; }
			while (end < Math.min(original.length, example.length) - start && original[original.length - 1 - end] === example[example.length - 1 - end]) { end++; }
			const changed = example.slice(start, example.length - end);
			if (changed) { this.example.replaceChildren(example.slice(0, start), $('mark', undefined, changed), example.slice(example.length - end)); }
		}
	}

	measure(maxWidth: number, maxHeight: number): { width: number; height: number } {
		const width = Math.min(300, maxWidth);
		this.root.style.maxWidth = width + 'px';
		this.content.style.maxHeight = maxHeight + 'px';
		const lines = paragraphHeight(this.message, width - 26) + (this.detail.hidden ? 0 : paragraphHeight(this.detail, width - 26));
		this.root.style.width = lines > 40 ? width + 'px' : 'max-content';
		return { width: this.root.offsetWidth, height: this.root.offsetHeight };
	}

	place(rect: PopupRect, tip?: Point, snap = false): void {
		const before = this.rect;
		this.rect = rect;
		this.root.hidden = false;
		this.root.style.left = rect.x + 'px'; this.root.style.top = rect.y + 'px';
		if (snap) { this.opening = false; this.cancelMotion(); return; }
		if (!this.opening) { return; }
		this.opening = false;
		this.cancelMotion();
		if (this.accessibility.isMotionReduced()) { return; }
		const x = tip ? Math.max(0, Math.min(rect.width, tip.x - rect.x)) : 0;
		const y = tip ? Math.max(0, Math.min(rect.height, tip.y - rect.y)) : 0;
		this.surface.style.transformOrigin = x + 'px ' + y + 'px';
		const scale = before ? 'scale(' + before.width / rect.width + ',' + before.height / rect.height + ')' : 'scale(.26,.5)';
		const easing = 'cubic-bezier(.16,.86,.25,1)';
		this.surface.animate([{ opacity: before ? 1 : 0, transform: scale }, { opacity: 1, transform: 'none' }],
			{ delay: before ? 0 : 38, duration: before ? 175 : 245, easing, fill: 'backwards' });
		this.content.animate([{ opacity: 0, transform: 'translateX(' + (x < rect.width / 2 ? -5 : 5) + 'px)' }, { opacity: 1, transform: 'none' }],
			{ delay: before ? 15 : 85, duration: 150, easing, fill: 'backwards' });
	}

	/** Stale text is gone immediately. Only the empty backplate can finish closing. */
	hide(soft = false): void {
		if (soft && this.exit) { return; }
		this.cancelMotion();
		if (soft && this.rect && !this.root.hidden && !this.accessibility.isMotionReduced()) {
			this.root.inert = true;
			this.root.style.width = this.rect.width + 'px';
			this.root.style.height = this.rect.height + 'px';
			this.content.hidden = true;
			const exit = this.exit = this.surface.animate([{ opacity: .7, transform: 'none' }, { opacity: 0, transform: 'scale(.4,.55)' }], { duration: 110, easing: 'ease-in' });
			exit.onfinish = () => { if (this.exit === exit) { this.hide(); } };
			return;
		}
		this.root.hidden = true;
		this.rect = undefined;
		this.key = '';
	}

	private cancelMotion(): void {
		this.exit = undefined;
		for (const animation of this.root.getAnimations({ subtree: true })) { animation.cancel(); }
	}
}
