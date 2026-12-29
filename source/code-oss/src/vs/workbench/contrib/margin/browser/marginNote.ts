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
import { MarginMark } from './marginMarks.js';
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
		/** Optional marks on the code itself. Each one clears on its own when its issue is fixed. */
		marks?: MarginMark[];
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
	private readonly message = append(this.header, $('.margin-note-message'));
	private readonly example = append(this.content, $('code.margin-note-example'));
	private readonly detail = append(this.content, $('.margin-note-detail'));
	private readonly footer = append(this.content, $('.margin-note-footer'));
	private readonly why = append(this.footer, $<HTMLButtonElement>('button.margin-note-why'));
	private readonly location = append(this.footer, $('span.margin-note-location'));
	private readonly source = append(this.footer, $('span.margin-note-source'));
	private readonly close: HTMLButtonElement;
	private words: HTMLElement[] = [];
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
		const close = this.close = append(this.header, $<HTMLButtonElement>('button.margin-note-close.codicon.codicon-close'));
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
		const message = note.message.slice(0, 180);
		if (this.message.textContent !== message) {
			// One span per word lets the sentence arrive like speech. Spaces stay real text.
			this.words = [];
			this.message.replaceChildren();
			for (const [index, word] of message.split(' ').entries()) {
				if (index) { this.message.append(' '); }
				if (word) { this.words.push(append(this.message, $('span', undefined, word))); }
			}
		}
		this.why.hidden = !note.detail;
		// Beside its own line a tip needs no caption. A diagnostic still names its source.
		this.footer.hidden = this.root.classList.contains('floating') && !note.detail && note.kind !== 'problem';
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
		const width = Math.min(320, maxWidth);
		this.root.style.maxWidth = width + 'px';
		this.content.style.maxHeight = maxHeight + 'px';
		const lines = paragraphHeight(this.message, width - 58) + (this.detail.hidden ? 0 : paragraphHeight(this.detail, width - 28));
		this.root.style.width = lines > 40 ? width + 'px' : 'max-content';
		return { width: this.root.offsetWidth, height: this.root.offsetHeight };
	}

	/** Opens out of the pointer as it lands. `arrival` is how long the pointer still needs to get there. */
	place(rect: PopupRect, tip?: Point, snap = false, arrival = 0): void {
		const before = this.rect;
		this.rect = rect;
		this.root.hidden = false;
		this.root.style.left = rect.x + 'px'; this.root.style.top = rect.y + 'px';
		const x = tip ? Math.max(0, Math.min(rect.width, tip.x - rect.x)) : 0;
		const y = tip ? Math.max(0, Math.min(rect.height, tip.y - rect.y)) : 0;
		// The corner nearest the pointer is the tight one, like a speech bubble's tail.
		this.root.dataset.tail = (y < rect.height / 2 ? 't' : 'b') + (x < rect.width / 2 ? 'l' : 'r');
		if (snap) { this.opening = false; this.cancelMotion(); return; }
		if (!this.opening) { return; }
		this.opening = false;
		this.cancelMotion();
		if (this.accessibility.isMotionReduced()) { return; }
		const origin = x + 'px ' + y + 'px';
		if (before) {
			// Why? and Less reshape the same bubble. The words stay at their reading size.
			this.surface.style.transformOrigin = origin;
			this.surface.animate([{ transform: 'scale(' + before.width / rect.width + ',' + before.height / rect.height + ')' }, { transform: 'none' }],
				{ duration: 260, easing: 'cubic-bezier(.3,1.35,.5,1)', fill: 'backwards' });
			this.content.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 40, duration: 160, easing: 'ease-out', fill: 'backwards' });
			return;
		}
		const delay = Math.max(0, arrival - 70);
		this.root.style.transformOrigin = origin;
		this.root.animate([{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1.045)', offset: .58 }, { opacity: 1, transform: 'none' }],
			{ delay, duration: 340, easing: 'cubic-bezier(.22,.9,.32,1)', fill: 'backwards' });
		const step = Math.min(26, 260 / Math.max(1, this.words.length));
		for (const [index, word] of this.words.entries()) {
			word.animate([{ opacity: 0 }, { opacity: 1 }], { delay: delay + 110 + index * step, duration: 150, easing: 'ease-out', fill: 'backwards' });
		}
		for (const node of [this.icon, this.close, this.example, this.detail, this.footer]) {
			node.animate([{ opacity: 0 }, { opacity: 1 }], { delay: delay + 200, duration: 180, easing: 'ease-out', fill: 'backwards' });
		}
	}

	/** Tucks back into the pointer. A stale note never lingers long enough to be read as current. */
	hide(soft = false): void {
		if (soft && this.exit) { return; }
		this.cancelMotion();
		if (soft && this.rect && !this.root.hidden && !this.accessibility.isMotionReduced()) {
			this.root.inert = true;
			const exit = this.exit = this.root.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.45)' }], { duration: 130, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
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
