/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType, trackFocus } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { ICodeEditor, IOverlayWidget } from '../../../../editor/browser/editorBrowser.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { IClipboardService } from '../../../../platform/clipboard/common/clipboardService.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { localize } from '../../../../nls.js';
import { MarginNote, MarginTyping, paragraphHeight } from './marginNote.js';
import { caretRect, editorBounds, lineRect, lineTipPosition, markBoxes, nearbyText } from './marginEditorGeometry.js';
import { MarginMarks } from './marginMarks.js';
import { MarginPointer } from './marginPointer.js';
import { overlaps, placeHint, Point, PopupRect } from './marginPlacement.js';

export interface MarginGuidance {
	uri: string; version: number; line: number; endLine: number;
	title: string; explanation: string; action: string; code?: string; quote?: string;
	mode: 'watch' | 'guide'; reveal?: boolean; compact?: boolean; success?: boolean;
	stepIndex?: number; stepCount?: number;
}

type AnimationGroup = 'move' | 'content' | 'exit';
const settle = 'cubic-bezier(.22,1,.36,1)';

/**
 * A non-modal companion: a small cursor that rests on the target line and a card beside it
 * with the answer. It never adds view zones, never edits source and never takes editor focus
 * on its own. Scrolling repositions it with two position lookups; placement is chosen once per
 * step so the card does not wander while the learner types.
 */
export class MarginHint extends Disposable {
	private readonly root = $('.margin-hint');
	private readonly surface = append(this.root, $('.margin-hint-surface'));
	private readonly content = append(this.root, $('.margin-hint-content'));
	private readonly header = append(this.content, $('.margin-hint-header'));
	private readonly mark = append(this.header, $('.margin-hint-mark'));
	private readonly identity = append(this.header, $('span.margin-hint-identity'));
	private readonly dots = append(this.header, $('.margin-hint-dots'));
	private readonly checking = append(this.header, $('span.margin-hint-checking'));
	private readonly location: HTMLButtonElement;
	private readonly fold: HTMLButtonElement;
	private readonly body = append(this.content, $('.margin-hint-body'));
	private readonly title = append(this.body, $('strong.margin-hint-title'));
	private readonly action = append(this.body, $('p.margin-hint-action'));
	private readonly codeBlock = append(this.body, $('.margin-hint-code'));
	private readonly codeHeader = append(this.codeBlock, $('.margin-hint-code-header'));
	private readonly codeLabel = append(this.codeHeader, $('span'));
	private readonly copy: HTMLButtonElement;
	private readonly code = append(this.codeBlock, $('pre'));
	private readonly typed = append(this.code, $('span.margin-example-prefix'));
	private readonly remaining = append(this.code, $('span'));
	private readonly note: MarginNote;
	private readonly marks: MarginMarks;
	private typing?: MarginTyping;
	private readonly explanation = append(this.body, $('p.margin-hint-explanation'));
	private readonly footer = append(this.content, $('.margin-hint-footer'));
	private readonly why: HTMLButtonElement;
	private readonly more: HTMLButtonElement;
	private readonly skip: HTMLButtonElement;
	private readonly pill: HTMLButtonElement;
	private readonly pointer: MarginPointer;
	private readonly animations = new Map<Animation, AnimationGroup>();
	private guide: MarginGuidance;
	private line: number;
	private placement?: { x: number; offset: number };
	private expanded = false;
	private folded = false;
	private pending = false;
	private closing = false;
	private gone = false;
	private rect?: PopupRect;
	private size = { width: 0, height: 0 };
	private copiedTimer?: ReturnType<typeof setTimeout>;
	private matched = 0;
	private editing = false;
	/** Milliseconds until the pointer lands on its line. The card opens as it arrives. */
	private arrival = 0;

	constructor(
		readonly editor: ICodeEditor,
		guide: MarginGuidance,
		private readonly commands: ICommandService,
		private readonly hover: IHoverService,
		private readonly accessibility: IAccessibilityService,
		private readonly clipboard: IClipboardService,
		private readonly dismiss: () => void,
		onDidChangeFocus?: (focused: boolean) => void,
		arrivingFrom?: Point,
	) {
		super(); this.guide = guide; this.line = guide.line;
		this.root.setAttribute('role', 'complementary');
		this.root.setAttribute('aria-label', localize('margin.companion', "Margo, your coding tutor"));
		this.mark.setAttribute('aria-hidden', 'true');
		this.mark.append($('span.margin-hint-spark', undefined, '✦'));
		const doc = this.root.ownerDocument;
		const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		const check = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
		check.setAttribute('d', 'M6 12.5 10 16.5 18 8'); svg.append(check); this.mark.append(svg);
		this.dots.setAttribute('aria-hidden', 'true');
		this.checking.textContent = localize('margin.checking', "Checking…");
		this.checking.setAttribute('role', 'status');
		this.location = this.button(this.header, 'margin-hint-location', '', () => {
			this.editor.revealLineInCenterIfOutsideViewport(this.line);
			this.editor.setPosition({ lineNumber: this.line, column: 1 }); this.editor.focus(); this.layout(true);
		});
		this.fold = this.button(this.header, 'margin-hint-icon codicon codicon-chevron-down', localize('margin.fold', "Minimize Hint"), () => this.setFolded(true), true);
		this.button(this.header, 'margin-hint-icon codicon codicon-close', localize('margin.dismiss', "Dismiss Hint"), () => this.exit(() => { this.dismiss(); void this.commands.executeCommand('margin.dismissHint'); }), true);
		this.body.setAttribute('aria-live', 'polite');
		this.code.setAttribute('aria-live', 'off');
		this.note = this._register(new MarginNote(commands, hover, () => editor.focus(), accessibility));
		this.body.insertBefore(this.note.root, this.explanation);
		this.marks = this._register(new MarginMarks(accessibility));
		const marks: IOverlayWidget = { getId: () => 'margin.guided-marks', getDomNode: () => this.marks.root, getPosition: () => null };
		this.editor.addOverlayWidget(marks);
		this._register(toDisposable(() => this.editor.removeOverlayWidget(marks)));
		this._register(this.editor.onDidChangeModelContent(() => {
			if (this.typing) { this.typing = undefined; this.marks.clear(true); }
		}));
		this.copy = this.button(this.codeHeader, 'margin-hint-icon margin-hint-copy codicon codicon-copy', localize('margin.copy', "Copy code"), () => this.copyCode(), true);
		this.why = this.button(this.footer, 'margin-hint-button', localize('margin.why', "Why?"), () => this.transition(() => { this.expanded = !this.expanded; this.render(); }));
		this.more = this.button(this.footer, 'margin-hint-button primary', localize('margin.another', "Another hint"), () => { void this.commands.executeCommand('margin.moreHint'); });
		this.skip = this.button(this.footer, 'margin-hint-button', localize('margin.skip', "Skip step"), () => { void this.commands.executeCommand('margin.skipStep'); });
		this.button(this.footer, 'margin-hint-button quiet', localize('margin.pause', "Pause"), () => this.exit(() => { void this.commands.executeCommand('margin.toggleLive'); }));
		this.pill = this.button(this.root, 'margin-hint-pill', '', () => this.setFolded(false));
		this.pill.hidden = true;
		this.pointer = this._register(new MarginPointer(accessibility));
		const card: IOverlayWidget = { getId: () => 'margin.companion-hint', getDomNode: () => this.root, getPosition: () => null };
		const pointer: IOverlayWidget = { getId: () => 'margin.companion-pointer', getDomNode: () => this.pointer.root, getPosition: () => null };
		this.editor.addOverlayWidget(pointer);
		this.editor.addOverlayWidget(card);
		this._register(toDisposable(() => {
			this.gone = true; this.stopAnimations(); clearTimeout(this.copiedTimer);
			this.editor.removeOverlayWidget(card); this.editor.removeOverlayWidget(pointer);
		}));
		this._register(this.editor.onDidLayoutChange(() => { this.measure(); this.chooseSide(); this.layout(false); }));
		this._register(this.editor.onDidScrollChange(() => { this.stopAnimations('move'); this.layout(false, true); }));
		this._register(this.editor.onDidChangeCursorPosition(() => {
			if (this.editing && this.editor.getPosition()?.lineNumber !== this.line) {
				this.editing = false; this.layout(true);
			} else { this.updateYield(); }
		}));
		this._register(addDisposableListener(this.root, EventType.KEY_DOWN, (event: KeyboardEvent) => {
			if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.foldAndReturn(); }
		}));
		if (onDidChangeFocus) {
			const tracker = this._register(trackFocus(this.root));
			this._register(tracker.onDidFocus(() => onDidChangeFocus(true)));
			this._register(tracker.onDidBlur(() => onDidChangeFocus(false)));
			this._register(toDisposable(() => onDidChangeFocus(false)));
		}
		this._register(this.accessibility.onDidChangeReducedMotion(() => this.stopAnimations()));
		this._register(this.accessibility.onDidChangeReducedTransparency(() => this.updateTransparency()));
		const observer = new ResizeObserver(() => { if (!this.gone && (this.size.width !== this.root.offsetWidth || this.size.height !== this.root.offsetHeight)) { this.readSize(); this.chooseSide(); this.layout(false); } });
		observer.observe(this.root);
		this._register(toDisposable(() => observer.disconnect()));
		this.updateTransparency(); this.render(); this.chooseSide(); this.layout(false, false, arrivingFrom);
		this.surface.style.transformOrigin = this.rect && this.pointer.position && this.pointer.position.y > this.rect.y + this.rect.height / 2 ? 'bottom left' : 'top left';
		const landing = Math.max(40, this.arrival - 70);
		this.animate(this.surface, [{ opacity: 0, transform: 'scale(.36)' }, { opacity: 1, transform: 'scale(1.03)', offset: .6 }, { opacity: 1, transform: 'none' }], 360, 'cubic-bezier(.22,.9,.32,1)', landing);
		this.animate(this.folded ? this.pill : this.content, [{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 1, transform: 'none' }], 200, settle, landing + 110);
	}

	get quote(): string { return this.guide.quote?.trim() || ''; }
	get explanationText(): string { return this.guide.explanation; }

	/** A newer step for the same file: the card morphs in place and the cursor glides to its line. */
	update(guide: MarginGuidance): void {
		if (this.closing) { return; }
		const moved = guide.line !== this.line || !!guide.success !== !!this.guide.success;
		this.guide = guide; this.line = guide.line; this.setPending(false, false);
		this.matched = 0; this.editing = false; this.note.render(undefined); this.typing = undefined; this.marks.clear();
		this.transition(() => { this.expanded = false; this.folded = this.folded && !guide.reveal; this.render(); }, moved);
	}

	/** Edits moved the tracked source line; keep pointing at it without any request. */
	setLine(line: number): void {
		// The pointer would sit on top of Monaco's ghost text while the learner types.
		const editing = this.editor.getPosition()?.lineNumber === line;
		if (line === this.line && this.editing === editing) { return; }
		this.editing = editing;
		this.line = line; this.renderLocation(); this.layout(false);
	}

	/** The spinner represents an actual review in flight. Typing alone never starts it. */
	setPending(pending: boolean, render = true): void {
		if (pending === this.pending) { return; }
		this.pending = pending;
		if (render) { this.root.classList.toggle('pending', pending); this.checking.hidden = !pending || this.folded; }
	}

	setTyping(feedback: MarginTyping): void {
		this.typing = feedback;
		this.placeMarks();
		const matched = Number.isInteger(feedback.matched) ? Math.max(0, feedback.matched!) : 0;
		if (matched !== this.matched) {
			this.matched = matched;
			this.renderExample();
		}
		if (feedback.note || !this.note.root.hidden) {
			this.note.render(feedback.note, feedback.note && this.editor.getModel()?.getLineContent(feedback.note.line).trim());
		}
		// A newly arrived review may already share a prefix with the source.
		// Keep its pointer until the next edit. A resumed lesson can already have ghost text.
		if (matched && !this.editing && this.guide.mode === 'guide' && !this.codeBlock.classList.contains('matched')) { this.editing = true; this.pointer.hide(); }
		if (this.editing && this.codeBlock.classList.contains('matched')) { this.editing = false; this.layout(true); }
	}

	/** Keep Copy and screen-reader text intact while highlighting exactly what was typed. */
	private renderExample(): void {
		const code = (this.guide.code || '').trim().replace(/\r\n/g, '\n').slice(0, 400);
		this.codeBlock.hidden = !code || !!this.guide.success;
		const matches = !!code && this.matched === code.length;
		this.codeBlock.classList.toggle('matching', this.matched > 0);
		this.codeBlock.classList.toggle('matched', matches);
		this.codeLabel.textContent = matches ? localize('margin.matches', "Matches example")
			: this.matched ? localize('margin.typing', "Keep typing") : localize('margin.typeThis', "Type this");
		this.typed.textContent = code.slice(0, this.matched);
		this.remaining.textContent = code.slice(this.matched);
	}

	/** The source the card described is gone; leave quietly. */
	fade(done: () => void): void { this.exit(done); }

	/** Escape from anywhere in the card: fold it and hand focus back to the source. */
	foldAndReturn(): void { this.setFolded(true); this.editor.focus(); }

	private button(parent: HTMLElement, className: string, label: string, handler: () => void, icon = false): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button.' + className.split(' ').join('.')));
		button.type = 'button';
		if (!icon) { button.textContent = label; }
		if (label) { button.setAttribute('aria-label', label); }
		if (icon) { this._register(this.hover.setupDelayedHover(button, { content: label })); }
		this._register(addDisposableListener(button, EventType.CLICK, handler));
		return button;
	}

	private render(): void {
		const guide = this.guide;
		const isGuide = guide.mode === 'guide' && !guide.success;
		this.root.classList.toggle('success', !!guide.success);
		this.root.classList.toggle('guide', isGuide);
		this.root.classList.toggle('folded', this.folded);
		this.root.classList.toggle('pending', this.pending);
		this.content.hidden = this.folded; this.pill.hidden = !this.folded;
		this.title.textContent = guide.title.slice(0, 120);
		this.action.textContent = guide.action.slice(0, 500);
		this.renderExample();
		this.explanation.textContent = guide.explanation.slice(0, 1600);
		this.explanation.hidden = !this.expanded;
		this.why.textContent = this.expanded ? localize('margin.less', "Less") : localize('margin.why', "Why?");
		this.why.setAttribute('aria-label', this.why.textContent);
		this.why.setAttribute('aria-expanded', String(this.expanded));
		this.more.hidden = !!guide.success;
		this.skip.hidden = !isGuide;
		this.checking.hidden = !this.pending || this.folded;
		this.identity.textContent = guide.success ? localize('margin.progress', "Nice work") : isGuide && guide.stepCount
			? localize('margin.step', "Step {0} of {1}", (guide.stepIndex || 0) + 1, guide.stepCount) : localize('margin.name', "Margo");
		this.dots.replaceChildren();
		if (isGuide && guide.stepCount && guide.stepCount > 1 && guide.stepCount <= 8) {
			for (let i = 0; i < guide.stepCount; i++) {
				const dot = append(this.dots, $('span.margin-hint-dot'));
				dot.classList.toggle('done', i < (guide.stepIndex || 0)); dot.classList.toggle('active', i === (guide.stepIndex || 0));
			}
		}
		this.renderLocation();
		this.measure(); this.readSize();
	}

	private placeMarks(snap = false): void {
		const note = this.typing?.note;
		if (this.folded || !note?.marks?.length || this.typing?.version !== this.editor.getModel()?.getVersionId()) { this.marks.clear(snap); return; }
		const bounds = editorBounds(this.editor);
		const blocked = nearbyText(this.editor, note.line, bounds, 50);
		const caret = caretRect(this.editor);
		if (caret) { blocked.push(caret); }
		if (this.rect) { blocked.push(this.rect); }
		const tip = this.pointer.position;
		if (tip) { blocked.push({ ...tip, width: 24, height: 25 }); }
		this.marks.place(markBoxes(this.editor, note.marks, bounds), snap, 0, bounds, blocked);
	}

	private renderLocation(): void {
		const guide = this.guide;
		this.location.textContent = localize('margin.line', "Line {0}", this.line);
		this.location.setAttribute('aria-label', localize('margin.goToLine', "Go to Line {0}", this.line));
		this.pill.textContent = guide.mode === 'guide' && guide.stepCount && !guide.success
			? localize('margin.foldedStep', "Step {0} · Line {1}", (guide.stepIndex || 0) + 1, this.line) : localize('margin.folded', "Hint · Line {0}", this.line);
		this.pill.setAttribute('aria-label', localize('margin.unfold', "Show Hint for Line {0}", this.line));
	}

	private measure(): void {
		const bounds = editorBounds(this.editor);
		const available = Math.max(80, bounds.width - 8);
		if (!this.folded && (available < 240 || bounds.height < 180)) { this.folded = true; this.render(); return; }
		const width = Math.min(this.folded ? 168 : 360, available);
		this.root.style.width = width + 'px';
		const textHeight = this.expanded ? paragraphHeight(this.explanation, width - 28) : 0;
		this.content.style.maxHeight = Math.max(96, Math.min(440 + Math.min(textHeight, 120), bounds.height - 12)) + 'px';
	}

	private readSize(): void { this.size = { width: this.root.offsetWidth, height: this.root.offsetHeight }; }

	/** Make space for the complete example once, so the card stays steady while typing. */
	private chooseSide(): void {
		const bounds = editorBounds(this.editor);
		const source = lineRect(this.editor, this.line, bounds);
		this.placement = undefined;
		if (!source) { return; }
		const example = (this.guide.code || '').split('\n')[0];
		const columnWidth = this.editor.getOption(EditorOption.fontInfo).typicalHalfwidthCharacterWidth;
		const indent = Math.max(0, (this.editor.getModel()?.getLineFirstNonWhitespaceColumn(this.line) ?? 1) - 1);
		const anchor = { ...source, width: Math.max(source.width, (example.length + indent) * columnWidth) };
		const { width, height } = this.size;
		const rect = placeHint(bounds, width, height, anchor, nearbyText(this.editor, this.line, bounds, height), caretRect(this.editor));
		this.placement = { x: rect.x, offset: rect.y - source.y };
	}

	/** Keep the learner's insertion point visible when they move behind an open explanation. */
	private updateYield(): void {
		const caret = caretRect(this.editor);
		this.root.classList.toggle('yield', !!caret && !!this.rect && overlaps(caret, this.rect));
	}

	private layout(animateMove: boolean, snap = false, from?: Point): void {
		const model = this.editor.getModel();
		if (!model || this.gone) { return; }
		const bounds = editorBounds(this.editor);
		const line = Math.max(1, Math.min(this.line, model.getLineCount()));
		const source = lineRect(this.editor, line, bounds);
		const tip = !this.editing && source && lineTipPosition(this.editor, line, bounds, source);
		if (tip) { this.arrival = this.pointer.move(tip, this.guide.success || this.codeBlock.classList.contains('matched') ? 'cleared' : 'teach', snap, from); }
		else { this.pointer.hide(); }
		const { width, height } = this.size;
		if (!width || !height) { return; }
		if (source && !this.placement) { this.chooseSide(); }
		const bottom = bounds.y + bounds.height - height;
		const right = bounds.x + bounds.width - width;
		const origin = source?.y ?? this.editor.getTopForLineNumber(line) - this.editor.getScrollTop();
		const y = Math.max(bounds.y, Math.min(bottom, origin + (this.placement?.offset || 0)));
		const next = { x: source && this.placement ? this.placement.x : Math.max(bounds.x, right), y, width, height };
		const before = this.rect; this.rect = next;
		this.root.style.left = next.x + 'px'; this.root.style.top = next.y + 'px';
		this.root.classList.toggle('docked', !source);
		this.location.title = source ? '' : localize('margin.offscreen', "The hint’s source line is outside the current view. Click to jump to it.");
		if (animateMove && before && (before.x !== next.x || before.y !== next.y || before.width !== next.width || before.height !== next.height)) {
			this.stopAnimations('move');
			this.surface.style.transformOrigin = 'top left';
			this.animate(this.root, [{ transform: `translate(${before.x - next.x}px, ${before.y - next.y}px)` }, { transform: 'none' }], 340, settle, 0, 'move');
			this.animate(this.surface, [{ transform: `scale(${before.width / next.width}, ${before.height / next.height})` }, { transform: 'none' }], 340, settle, 0, 'move');
		}
		this.placeMarks(snap);
		this.updateYield();
	}

	private setFolded(folded: boolean, animate = true): void {
		if (folded === this.folded) { return; }
		const heldFocus = this.root.contains(this.root.ownerDocument.activeElement);
		const update = () => { this.folded = folded; this.render(); };
		if (animate) { this.transition(update); } else { this.stopAnimations(); update(); this.layout(false); }
		if (heldFocus) { (folded ? this.pill : this.fold).focus(); }
	}

	/** The backplate morphs independently; text crossfades at its final readable size. */
	private transition(update: () => void, moved = false): void {
		this.stopAnimations('content'); update(); this.chooseSide(); this.layout(true);
		this.animate(this.folded ? this.pill : this.content, [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], 200, 'cubic-bezier(.25,1,.5,1)', moved ? 120 : 40, 'content');
		if (this.guide.success) { this.animate(this.mark, [{ transform: 'scale(.5)' }, { transform: 'scale(1.15)', offset: .6 }, { transform: 'scale(1)' }], 420, settle, 80, 'content'); }
	}

	private animate(node: HTMLElement, frames: Keyframe[], duration: number, easing: string, delay = 0, group: AnimationGroup = 'content'): Animation | undefined {
		if (this.accessibility.isMotionReduced() || this.gone) { return; }
		const animation = node.animate(frames, { duration, easing, delay, fill: 'backwards' });
		this.animations.set(animation, group);
		const forget = () => this.animations.delete(animation);
		void animation.finished.then(forget, forget);
		return animation;
	}
	private stopAnimations(group?: AnimationGroup): void {
		for (const [animation, owner] of this.animations) {
			if (!group || owner === group) { animation.cancel(); this.animations.delete(animation); }
		}
	}
	private updateTransparency(): void { this.root.classList.toggle('opaque', this.accessibility.isTransparencyReduced()); }

	private copyCode(): void {
		const code = this.code.textContent || '';
		if (!code) { return; }
		void this.clipboard.writeText(code).then(() => {
			this.copy.classList.replace('codicon-copy', 'codicon-check');
			clearTimeout(this.copiedTimer);
			this.copiedTimer = setTimeout(() => this.copy.classList.replace('codicon-check', 'codicon-copy'), 1400);
		}, () => { /* Clipboard access can be refused; the code stays readable in the card. */ });
	}

	private exit(done: () => void): void {
		if (this.closing) { return; } this.closing = true; this.stopAnimations();
		if (this.root.contains(this.root.ownerDocument.activeElement)) { this.editor.focus(); }
		this.root.inert = true;
		this.pointer.hide(true);
		const animation = this.animate(this.root, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(3px) scale(.985)' }], 150, 'cubic-bezier(.4,0,1,1)', 0, 'exit');
		const finish = () => { if (!this.gone) { done(); } };
		if (animation) { void animation.finished.then(finish, finish); } else { finish(); }
	}
}
