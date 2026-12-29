/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { autorun } from '../../../../base/common/observable.js';
import { ICodeEditor, IOverlayWidget, MouseTargetType } from '../../../../editor/browser/editorBrowser.js';
import { EditorMouseEvent } from '../../../../editor/browser/editorDom.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { InlineCompletionsController } from '../../../../editor/contrib/inlineCompletions/browser/controller/inlineCompletionsController.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { localize } from '../../../../nls.js';
import { caretRect, editorBounds, lineRect, lineTipPosition, markBoxes, nearbyText } from './marginEditorGeometry.js';
import { MarginMarks } from './marginMarks.js';
import { MarginNote, MarginTyping } from './marginNote.js';
import { overlaps, placeHint, Point, pointAtLine } from './marginPlacement.js';
import { MarginPointer } from './marginPointer.js';

export type MarginState = 'idle' | 'watching' | 'thinking' | 'paused' | 'offline';
export interface MarginStatus { state: MarginState; checking?: boolean; follow?: boolean; quietUntil?: number }
export const marginStates: readonly MarginState[] = ['idle', 'watching', 'thinking', 'paused', 'offline'];

/** The dock, pointer and local explanations belong to just the active source editor. */
export class MarginPill extends Disposable {
	private readonly root = $<HTMLButtonElement>('button.margin-pill');
	private readonly glyph = append(this.root, $('span.margin-pill-glyph'));
	private readonly label = append(this.root, $('span.margin-pill-label'));
	private readonly key = append(this.root, $('kbd.margin-key'));
	private readonly note: MarginNote;
	private readonly pointer: MarginPointer;
	private readonly marks: MarginMarks;
	/** The buddy stays beside the learner. After a quiet moment it dims instead of leaving. */
	private readonly idle = this._register(new RunOnceScheduler(() => this.pointer.rest(), 1800));
	private feedback?: MarginTyping;
	private status: MarginStatus = { state: 'idle' };
	private hidden = false;
	private ghost = false;
	private size?: { width: number; height: number };

	constructor(
		readonly editor: ICodeEditor,
		commands: ICommandService,
		hover: IHoverService,
		private readonly accessibility: IAccessibilityService,
	) {
		super();
		this.root.type = 'button';
		this.key.textContent = '⌥⌘J';
		this.glyph.setAttribute('aria-hidden', 'true');
		this._register(hover.setupDelayedHover(this.root, { content: localize('margin.pillHover', "Tell Margin what you want to do. It points at the line and shows you what to write.") }));
		this._register(addDisposableListener(this.root, EventType.CLICK, () => { void commands.executeCommand(this.status.state === 'offline' ? 'margin.settings' : 'margin.ask'); }));
		this.note = this._register(new MarginNote(commands, hover, () => editor.focus(), accessibility, () => { this.size = undefined; this.layout(); }));
		this.pointer = this._register(new MarginPointer(accessibility));
		this.marks = this._register(new MarginMarks(accessibility));
		this.widget('margin.typing-marks', this.marks.root);
		this.widget('margin.typing-note', this.note.root);
		this.widget('margin.typing-pointer', this.pointer.root);
		this.widget('margin.companion-pill', this.root);
		const inline = InlineCompletionsController.get(editor);
		if (inline) {
			this._register(autorun(reader => {
				const ghost = inline.model.read(reader)?.primaryGhostText.read(reader);
				const visible = !!ghost && !ghost.isEmpty();
				if (visible === this.ghost) { return; }
				this.ghost = visible;
				if (this.feedback) { this.layout(true); } else if (visible) { this.pointer.hide(); }
			}));
		}
		this._register(editor.onDidLayoutChange(() => { this.size = undefined; this.layout(true); }));
		this._register(editor.onDidScrollChange(event => {
			if (!event.scrollTopChanged && !event.scrollLeftChanged) { return; }
			if (this.feedback) { this.layout(true); }
			else { this.pointer.hide(); this.avoidCursor(); }
		}));
		this._register(editor.onDidChangeCursorPosition(event => {
			if (this.hidden) { return; }
			if (this.feedback) { this.layout(); return; }
			this.avoidCursor();
			if (event.source === 'keyboard' || event.source === 'mouse') { this.followLine(); }
		}));
		this._register(editor.onDidChangeModelContent(() => {
			if (this.feedback && this.feedback.version !== editor.getModel()?.getVersionId()) { this.setTyping(undefined); }
		}));
		this._register(editor.onDidChangeModel(() => { this.setTyping(undefined); this.pointer.hide(); this.note.hide(); }));
		this._register(editor.onDidBlurEditorWidget(() => { if (!this.feedback) { this.pointer.hide(); } }));
		this._register(editor.onDidCompositionStart(() => this.pointer.hide()));
		this._register(editor.onMouseMove(({ event, target }) => {
			if (!this.canFollow() || !(event instanceof EditorMouseEvent)) { return; }
			if (event.buttons || (target.type !== MouseTargetType.CONTENT_TEXT && target.type !== MouseTargetType.CONTENT_EMPTY)) {
				this.pointer.hide(true); return;
			}
			const { x, y } = event.relativePos;
			const bounds = editorBounds(editor);
			if (x < bounds.x || x > bounds.x + bounds.width || y < bounds.y || y > bounds.y + bounds.height) { this.pointer.hide(true); return; }
			// Below and to the right of the mouse, clear of the text cursor. Flip near an edge.
			this.follow({ x: x + 46 < bounds.x + bounds.width ? x + 18 : x - 34, y: y + 42 < bounds.y + bounds.height ? y + 16 : y - 32 });
		}));
		this._register(editor.onMouseLeave(() => { if (!this.feedback) { this.pointer.hide(true); } }));
		this.render(); this.layout();
	}

	get pointerPosition(): Point | undefined { return this.pointer.position; }

	private widget(id: string, node: HTMLElement): void {
		const widget: IOverlayWidget = { getId: () => id, getDomNode: () => node, getPosition: () => null };
		this.editor.addOverlayWidget(widget);
		this._register(toDisposable(() => this.editor.removeOverlayWidget(widget)));
	}

	private canFollow(): boolean {
		return !this.hidden && !this.feedback && !!this.status.follow && this.status.state !== 'paused' && Date.now() >= (this.status.quietUntil || 0)
			&& !this.ghost && !this.editor.inComposition && this.editor.hasTextFocus() && !this.accessibility.isMotionReduced()
			&& !this.editor.getOption(EditorOption.readOnly) && ['file', 'untitled'].includes(this.editor.getModel()?.uri.scheme ?? '');
	}

	private followLine(): void {
		if (!this.canFollow()) { return; }
		const selections = this.editor.getSelections();
		if (!selections || selections.length !== 1 || !selections[0].isEmpty()) { this.pointer.hide(); return; }
		const bounds = editorBounds(this.editor);
		const line = lineRect(this.editor, selections[0].positionLineNumber, bounds);
		const at = line && lineTipPosition(this.editor, selections[0].positionLineNumber, bounds, line);
		if (at) { this.follow({ x: at.x + (at.x >= bounds.x ? 8 : 0), y: at.y }); } else { this.pointer.hide(); }
	}

	private follow(point: Point): void { this.pointer.move(point, 'follow'); this.idle.schedule(); }

	setStatus(status: MarginStatus): void {
		this.status = status;
		if (!this.feedback && !this.canFollow()) { this.pointer.hide(); }
		this.pointer.setBusy(status.state === 'thinking');
		this.render(); this.layout();
	}

	setHidden(hidden: boolean): void {
		this.hidden = hidden;
		if (hidden) { this.pointer.hide(); this.note.hide(); }
		this.layout();
	}

	setTyping(feedback: MarginTyping | undefined): void {
		if (!this.feedback && !feedback?.note) { return; }
		this.idle.cancel();
		this.feedback = feedback?.note ? feedback : undefined;
		this.size = undefined;
		if (feedback?.note) {
			const original = this.editor.getModel()?.getLineContent(feedback.note.line).trim();
			this.note.render(feedback.note, original);
		} else {
			// The explanation tucks away and the buddy goes back to keeping the learner company.
			this.note.hide(true);
			if (this.canFollow()) { this.followLine(); } else { this.pointer.hide(true); }
		}
		this.layout();
	}

	private render(): void {
		const { state } = this.status;
		this.root.className = 'margin-pill ' + state;
		this.glyph.textContent = state === 'idle' || state === 'offline' ? '✦' : '';
		const labels: Record<MarginState, string> = {
			idle: localize('margin.pill.idle', "Ask Margin"),
			watching: localize('margin.pill.watching', "Watching"),
			thinking: localize('margin.pill.thinking', "Thinking…"),
			paused: localize('margin.pill.paused', "Paused"),
			offline: localize('margin.pill.offline', "Sign in to ask"),
		};
		this.label.textContent = labels[state];
		this.key.hidden = state === 'thinking';
		this.root.setAttribute('aria-label', localize('margin.pill.label', "Ask Margin how to do something (Option Command J). Status: {0}", labels[state]));
	}

	private layout(snap = false): void {
		const info = this.editor.getLayoutInfo();
		const cramped = info.width - info.contentLeft < 380 || info.height < 120;
		const showingNote = !this.hidden && this.feedback && this.layoutNote(snap);
		if (!showingNote) { this.marks.clear(snap || !!this.feedback); }
		if (!showingNote && this.feedback) { this.note.root.hidden = true; this.pointer.hide(); }
		this.root.classList.toggle('hidden', !!(this.hidden || cramped || showingNote));
		if (this.hidden || cramped || showingNote) { return; }
		const width = this.root.offsetWidth;
		this.root.style.left = Math.max(info.contentLeft + 8, info.width - info.verticalScrollbarWidth - info.minimap.minimapWidth - width - 12) + 'px';
		this.root.style.top = '8px';
		this.avoidCursor();
	}

	private avoidCursor(): void {
		if (this.root.classList.contains('hidden')) { return; }
		const caret = caretRect(this.editor);
		this.root.classList.toggle('yield', !!caret && caret.y < 40 && caret.y + caret.height > 4 && caret.x + caret.width >= this.root.offsetLeft);
	}

	private layoutNote(snap: boolean): boolean {
		const note = this.feedback?.note;
		const bounds = editorBounds(this.editor);
		if (!note || bounds.width < 192 || bounds.height < 80) { return false; }
		const line = lineRect(this.editor, note.line, bounds);
		if (!line) { return false; }
		this.note.root.hidden = false;
		this.size ??= this.note.measure(bounds.width, bounds.height - 4);
		const { width, height } = this.size;
		if (!width || !height || height > bounds.height) { return false; }
		const caret = caretRect(this.editor);
		const anchor = this.ghost ? { ...line, width: bounds.width } : line;
		const nearby = nearbyText(this.editor, note.line, bounds, height);
		const rect = placeHint(bounds, width, height, anchor, nearby, caret);
		if ((caret && overlaps(rect, caret)) || overlaps(rect, anchor)) { return false; }
		const tip = this.ghost ? pointAtLine(bounds, anchor) : lineTipPosition(this.editor, note.line, bounds, line);
		let arrival = 0;
		if (tip) { arrival = this.pointer.move(tip, note.kind === 'tip' ? 'teach' : note.kind, snap); }
		else { this.pointer.hide(); }
		this.note.place(rect, tip, snap, arrival);
		const blocked = [...nearby, rect];
		if (tip) { blocked.push({ ...tip, width: 24, height: 25 }); }
		if (caret) { blocked.push(caret); }
		this.marks.place(markBoxes(this.editor, note.marks, bounds), snap, arrival, bounds, blocked);
		return true;
	}
}
