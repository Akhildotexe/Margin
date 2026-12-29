/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Ghost text for the current step: the answer appears where the learner is typing.
 * It is only offered on the step's line or its neighbours, only at the end of a line,
 * and only when what is already typed is a prefix of the step's code. Once the step's line
 * already holds the answer, neighbours are left alone so nothing is duplicated. Nothing is
 * inserted until the learner accepts it.
 */
export function stepCompletion(code: string, anchorLine: number, cursorLine: number, lineText: string, column: number, anchorText = ''): string | undefined {
	if (!code.trim() || Math.abs(cursorLine - anchorLine) > 1) { return undefined; }
	const lines = code.replace(/\s+$/, '').split('\n');
	if (cursorLine !== anchorLine && anchorText.includes(lines[0].trim())) { return undefined; }
	const before = lineText.slice(0, column);
	if (lineText.slice(column).trim()) { return undefined; }
	const typed = before.trimStart();
	const indent = before.slice(0, before.length - typed.length);
	const base = /^\s*/.exec(lines[0])![0];
	const candidate = lines.map((line, index) => {
		const relative = line.startsWith(base) ? line.slice(base.length) : line.trimStart();
		return index === 0 ? relative : indent + relative;
	}).join('\n');
	if (!typed) { return candidate; }
	if (!candidate.startsWith(typed) || candidate.length === typed.length) { return undefined; }
	return candidate.slice(typed.length);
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
