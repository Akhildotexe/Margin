/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** A literal match is feedback about the example, never proof that the lesson passed. */
export interface StepMatch {
	matched: number;
	total: number;
	remaining: string;
}

/** Use the same indentation and prefix for the live card and Tab completion. Only inspect nearby lines. */
export function matchStep(code: string, anchor: number, line: number, column: number, readLine: (line: number) => string | undefined): StepMatch | undefined {
	const normalized = code.replace(/\r\n/g, '\n').trimEnd();
	if (!normalized || anchor < 0 || line < anchor - 1) { return; }
	const lines = normalized.split('\n');
	if (line > anchor + lines.length) { return; }
	const base = /^\s*/.exec(lines[0])![0];
	const relative = lines.map(text => text.startsWith(base) ? text.slice(base.length) : text.trimStart());
	if (!relative[0]) { return; }
	const lineText = readLine(line);
	if (lineText === undefined || column > lineText.length) { return; }
	const total = normalized.trimStart().length;
	const anchorComplete = readLine(anchor)?.includes(relative[0].trim());
	for (let start = Math.max(0, anchor - 1, line - lines.length + 1); start <= Math.min(line, anchor + 1); start++) {
		if (start !== anchor && anchorComplete) { continue; }
		const indent = /^\s*/.exec(readLine(start) ?? '')![0];
		const index = line - start;
		if (relative.slice(0, index).some((text, i) => readLine(start + i)?.trimEnd() !== (indent + text).trimEnd())) { continue; }
		const target = indent + relative[index];
		const typed = lineText.slice(0, column);
		const suffix = lineText.slice(column).trimEnd();
		const complete = lineText.trimEnd() === target.trimEnd();
		// A closer inserted by Monaco can stay in place. Never replace unrelated text mid-line.
		const beforeCloser = suffix && target.endsWith(suffix + ';') ? target.slice(0, -1) : target;
		if (!complete && (!target.startsWith(typed) || !/^[)\]}"']*$/.test(suffix) || !beforeCloser.slice(column).endsWith(suffix))) { continue; }
		const rest = relative.slice(index + 1).map(text => indent + text);
		const nextAlreadyPresent = rest.length && readLine(line + 1)?.trimEnd() === rest[0].trimEnd();
		const tail = !suffix && !nextAlreadyPresent && rest.length ? '\n' + rest.join('\n') : '';
		const remaining = (complete ? '' : beforeCloser.slice(column, beforeCloser.length - suffix.length)) + tail;
		const offset = lines.slice(0, index).reduce((size, text) => size + text.length + 1, 0);
		const matched = offset + (complete ? relative[index].length : Math.max(0, typed.length - indent.length));
		return { matched: Math.min(total, Math.max(0, matched)), total, remaining };
	}
	return;
}

/** Single-line callers can supply just the current and anchor text. */
export function stepCompletion(code: string, anchor: number, line: number, text: string, column: number, anchorText = ''): string | undefined {
	const match = matchStep(code, anchor, line, column, n => n === line ? text : n === anchor ? anchorText : undefined);
	return match?.remaining || undefined;
}

/** Model completions are plain text, bounded to three lines, and never repeat what is already typed. */
export function cleanCompletion(text: string, typedBefore: string): string {
	let value = text.replace(/^\s*```[^\n]*\n?/, '').replace(/\n?```\s*$/, '').replace(/\s+$/, '');
	if (!value.trim()) { return ''; }
	const typed = typedBefore.trimStart();
	if (typed && value.startsWith(typedBefore)) { value = value.slice(typedBefore.length); }
	else if (typed && value.startsWith(typed)) { value = value.slice(typed.length); }
	value = value.split('\n').slice(0, 3).join('\n').replace(/\s+$/, '');
	return value.length > 400 ? '' : value;
}
