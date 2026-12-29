/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { MarginMark, MarkBox } from './marginMarks.js';
import { Point, pointAtLine, PopupRect } from './marginPlacement.js';

/** Editor-local bounds exclude the gutter, minimap and scrollbars. */
export function editorBounds(editor: ICodeEditor): PopupRect {
	const info = editor.getLayoutInfo();
	return { x: info.contentLeft, y: 4, width: info.contentWidth - info.verticalScrollbarWidth - 8, height: info.height - info.horizontalScrollbarHeight - 8 };
}

export function caretRect(editor: ICodeEditor): PopupRect | undefined {
	const position = editor.getPosition();
	const caret = position && editor.getScrolledVisiblePosition(position);
	return caret ? { x: caret.left - 12, y: caret.top - 4, width: 32, height: caret.height + 8 } : undefined;
}

export function lineRect(editor: ICodeEditor, lineNumber: number, bounds: PopupRect): PopupRect | undefined {
	const model = editor.getModel();
	if (!model || lineNumber < 1 || lineNumber > model.getLineCount()) { return; }
	const start = editor.getScrolledVisiblePosition({ lineNumber, column: 1 });
	const end = editor.getScrolledVisiblePosition({ lineNumber, column: model.getLineMaxColumn(lineNumber) });
	if (!start || !end || end.top + end.height <= bounds.y || start.top >= bounds.y + bounds.height) { return; }
	const wrapped = end.top !== start.top;
	return { x: bounds.x, y: start.top, width: wrapped ? bounds.width : Math.max(0, end.left - bounds.x), height: end.top - start.top + end.height };
}

/** A wrapped line protects all of its rows, but the pointer belongs at the last character. */
export function lineTipPosition(editor: ICodeEditor, lineNumber: number, bounds: PopupRect, line: PopupRect): Point | undefined {
	const model = editor.getModel();
	if (model && line.width === bounds.width) {
		const end = editor.getScrolledVisiblePosition({ lineNumber, column: model.getLineMaxColumn(lineNumber) });
		if (end) { return pointAtLine(bounds, { x: bounds.x, y: end.top, width: end.left - bounds.x, height: end.height }); }
	}
	return pointAtLine(bounds, line);
}

/** Bounded to the rows close to the tip. Avoid covering the very next line while explaining a block. */
export function nearbyText(editor: ICodeEditor, line: number, bounds: PopupRect, height: number): PopupRect[] {
	const result: PopupRect[] = [];
	const model = editor.getModel();
	if (!model) { return result; }
	const rows = Math.min(14, Math.ceil(height / 15) + 1);
	for (let i = Math.max(1, line - rows); i <= Math.min(model.getLineCount(), line + rows); i++) {
		if (i === line || model.getLineMaxColumn(i) === 1) { continue; }
		const rect = lineRect(editor, i, bounds);
		if (rect) { result.push(rect); }
	}
	return result;
}

/** Resolve marks to editor-local boxes. A mark that is malformed, wrapped or outside the visible code is left out. */
export function markBoxes(editor: ICodeEditor, marks: readonly MarginMark[] | undefined, bounds: PopupRect): MarkBox[] {
	const model = editor.getModel();
	const boxes: MarkBox[] = [];
	for (const mark of Array.isArray(marks) ? marks.slice(0, 6) : []) {
		if (!model || !mark || !['keep', 'replace', 'insert'].includes(mark.kind) || !Number.isInteger(mark.line) || !Number.isInteger(mark.startColumn) || mark.line < 1 || mark.line > model.getLineCount()) { continue; }
		const max = model.getLineMaxColumn(mark.line);
		const startColumn = Math.min(Math.max(1, mark.startColumn), max);
		const endColumn = mark.kind === 'insert' ? startColumn : Math.min(Math.max(startColumn, Number.isInteger(mark.endColumn) ? mark.endColumn! : max), max);
		const start = editor.getScrolledVisiblePosition({ lineNumber: mark.line, column: startColumn });
		const end = editor.getScrolledVisiblePosition({ lineNumber: mark.line, column: endColumn });
		if (!start || !end || start.top !== end.top || start.top < bounds.y || start.top + start.height > bounds.y + bounds.height || start.left < bounds.x || end.left > bounds.x + bounds.width) { continue; }
		const label = typeof mark.label === 'string' ? mark.label.slice(0, 40) : undefined;
		boxes.push({ key: typeof mark.id === 'string' ? mark.id : `${mark.kind}:${mark.line}:${startColumn}:${endColumn}`, kind: mark.kind, label, x: start.left, y: start.top, width: end.left - start.left, height: start.height });
	}
	return boxes;
}
