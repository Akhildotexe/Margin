/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { GuideStep } from './guidance';
import { matchStep, StepMatch } from './suggest';
import { conciseProblem, inMultilineText, lineTip, nearestProblem, numericExample, teachingMarks, TypingMark, TypingTip } from './typing';

interface Note {
	kind: 'tip' | 'problem' | 'cleared';
	line: number;
	message: string;
	detail?: string;
	example?: string;
	source?: string;
	marks?: TypingMark[];
}

interface Feedback {
	uri: string;
	version: number;
	note?: Note;
	matched?: number;
}

interface Edit {
	document: vscode.TextDocument;
	version: number;
	position: vscode.Position;
	line: number;
	changedAt: number;
	tip?: TypingTip;
	match?: StepMatch;
	correction?: { note: Note; kind: 'colon' | 'compare' | 'number'; indent: number };
	selecting?: boolean;
	indent?: number;
}

/** Compare against the short example only. Avoid re-reading and splitting the whole file on each key. */
export function stepAt(document: vscode.TextDocument, position: vscode.Position, step?: GuideStep): StepMatch | undefined {
	if (step?.target !== 'code' || !step.code || step.check === 'run') { return; }
	return matchStep(step.code, step.line - 1, position.line, position.character, index =>
		index >= 0 && index < document.lineCount ? document.lineAt(index).text : undefined);
}

function describe(tip: TypingTip): Pick<Note, 'message' | 'detail'> {
	switch (tip.id) {
		case 'colon': return {
			message: vscode.l10n.t('Add a colon to start the block.'),
			detail: vscode.l10n.t('In Python, a colon introduces a block. Indent the lines that belong to it.')
		};
		case 'compare': return {
			message: vscode.l10n.t('Use == to compare two values.'),
			detail: vscode.l10n.t('A single = assigns a value. The == operator tests whether two values are equal.')
		};
		case 'indent': return {
			message: vscode.l10n.t('Indent the next line to put it inside this block.'),
			detail: vscode.l10n.t('Python groups statements by indentation. Return to the previous indent when the block is finished.')
		};
		case 'iterable': return {
			message: vscode.l10n.t('After “in”, name the collection to loop over.'),
			detail: vscode.l10n.t('Each pass takes the next item from an iterable, such as a list, a string or a file.')
		};
		case 'loop': return {
			message: vscode.l10n.t('Each pass gives {0} the next value from {1}.', tip.item, tip.collection),
			detail: vscode.l10n.t('Use {0} inside the loop to work with one item. Code after the loop runs once the loop finishes.', tip.item)
		};
		case 'keys': return {
			message: vscode.l10n.t('{0} gets a property name from {1} on each pass.', tip.item, tip.collection),
			detail: vscode.l10n.t('In JavaScript, for…in visits property names. To loop over the values of an array, use for…of.')
		};
		case 'range': {
			if (!tip.step) {
				return { message: vscode.l10n.t('Use a nonzero step in range().'), detail: vscode.l10n.t('Use a positive step to count up or a negative step to count down. Python rejects a step of zero.') };
			}
			const values = tip.values.join(', ') + (tip.more ? ', …' : '');
			return {
				message: values ? vscode.l10n.t('{0} takes the values {1} in order.', tip.item, values) : vscode.l10n.t('This range is empty. The loop body will be skipped.'),
				detail: vscode.l10n.t('The step is {0}. Python stops before {1}. To count down, start above the stop value and use a negative step.', String(tip.step), String(tip.stop))
			};
		}
		case 'length': return {
			message: vscode.l10n.t('{0} stores the length of {1}.', tip.name, tip.value),
			detail: vscode.l10n.t('Indexes start at zero. For a nonempty list or array, the last index is {0} − 1.', tip.name)
		};
		case 'subtract': return {
			message: vscode.l10n.t('This subtracts {0} from {1}.', tip.value, tip.name),
			detail: vscode.l10n.t('For numbers, {0} -= {1} works like {0} = {0} - {1}. The result replaces the old value of {0}.', tip.name, tip.value)
		};
		case 'update': return {
			message: vscode.l10n.t('This updates {0} using its previous value and {1}.', tip.name, tip.value),
			detail: vscode.l10n.t('For numbers, {0} += {1} works like {0} = {0} + {1}. Inside a loop this can build a running total.', tip.name, tip.value)
		};
		case 'value': return {
			message: vscode.l10n.t('Put a value or expression after the equals sign.'),
			detail: vscode.l10n.t('The expression on the right is evaluated first. Its result is used to update the variable on the left.')
		};
		case 'initializer': return {
			message: vscode.l10n.t('Give this constant a starting value with =.'),
			detail: vscode.l10n.t('A const declaration needs its value right away. Use let if you need to assign a value later.')
		};
		case 'print': return {
			message: vscode.l10n.t('To display a value, put it inside print(…).'),
			detail: vscode.l10n.t('Quotes print literal text. A variable name without quotes prints its current value.')
		};
		case 'log': return {
			message: vscode.l10n.t('Put the value you want to inspect inside console.log(…).'),
			detail: vscode.l10n.t('You can pass a label and a variable together, separated by a comma, to identify the output.')
		};
	}
}

function tipNote(tip: TypingTip, document: vscode.TextDocument, line: number): Note {
	let label: string | undefined;
	switch (tip.id) {
		case 'print': case 'log': case 'iterable': case 'initializer': case 'value': label = vscode.l10n.t('Type here'); break;
		case 'colon': label = vscode.l10n.t('Add :'); break;
		case 'compare': label = vscode.l10n.t('Use =='); break;
		case 'subtract': label = vscode.l10n.t('Takes {0} off', tip.value); break;
		case 'range': if (!tip.step) { label = vscode.l10n.t('Zero step'); } break;
	}
	const marks = teachingMarks(tip, document.languageId, document.lineAt(line).text, line + 1, label);
	return { kind: 'tip', line: line + 1, ...describe(tip), example: tip.example, marks };
}

/** Mark only the part a diagnostic actually identifies. */
function diagnosticMark(problem: vscode.Diagnostic, text: string, numeric: boolean): TypingMark[] {
	const { start, end } = problem.range;
	if (start.line !== end.line || text.length > 400) { return []; }
	const literal = numeric ? /['"][^'"]+['"]/.exec(text) : null;
	const from = literal?.index ?? start.character;
	const to = literal ? from + literal[0].length : end.character;
	if (to <= from || to - from > 40 || to > text.length) { return []; }
	return [{ id: 'problem:' + start.line + ':' + from, kind: 'replace', line: start.line + 1, startColumn: from + 1, endColumn: to + 1,
		label: literal ? vscode.l10n.t('Remove quotes') : undefined }];
}

/** Pair the language service's evidence with a specific next action when the diagnosis is clear. */
function diagnosticNote(problem: vscode.Diagnostic, document: vscode.TextDocument): Note {
	const line = problem.range.start.line;
	const message = conciseProblem(problem.message);
	const source = problem.source === 'ts' ? 'TypeScript' : problem.source?.slice(0, 40);
	const note: Note = { kind: 'problem', line: line + 1, message, source };
	const types = /^Type '(?<actual>[^']{1,40})' is not assignable to type '(?<expected>[^']{1,40})'\.?$/.exec(message)?.groups;
	if (types) {
		note.message = vscode.l10n.t('Expected {0}, but this value is {1}.', types.expected, types.actual);
		note.example = numericExample(message, document.lineAt(line).text);
		note.detail = types.actual === 'string' && types.expected === 'number'
			? vscode.l10n.t('Quotes turn digits into text. Use an unquoted number for arithmetic, or change the declared type if you meant to store text.')
			: vscode.l10n.t('Check the value being assigned and the type of the variable receiving it. They need to agree.');
	} else if (/Cannot find name | is not defined\b| is not declared\b/i.test(message)) {
		note.detail = vscode.l10n.t('Check the spelling and capitalization. If the name is new, define or import it where this line can use it.');
	} else if (/unterminated string|string literal is unterminated/i.test(message)) {
		note.detail = vscode.l10n.t('Find where the text begins and close it with the same kind of quote. Escape any matching quotes inside the text.');
	} else if (/expected an indented block|expected indented block/i.test(message)) {
		note.detail = describe({ id: 'indent' }).detail;
	}
	if (line < document.lineCount) { note.marks = diagnosticMark(problem, document.lineAt(line).text, !!note.example); }
	return note;
}

/**
 * One short-lived note per active edit. Local hints and fresh language diagnostics work
 * without a goal, a network connection, or a model request. No document text is stored.
 */
export class TypingFeedback implements vscode.Disposable {
	private timer?: ReturnType<typeof setTimeout>;
	private edit?: Edit;
	private feedback?: Feedback;
	private readonly explained = new WeakMap<vscode.TextDocument, Set<string>>();

	constructor(private readonly publish: (feedback: Feedback) => void) { }

	get current(): Feedback | undefined { return this.feedback; }
	get line(): number | undefined { return this.edit?.line; }
	get cursorLine(): number | undefined { return this.edit?.position.line; }
	get partial(): boolean { return !!this.edit?.match?.remaining; }

	restore(document: vscode.TextDocument, position: vscode.Position, match: StepMatch): void {
		this.clear();
		this.edit = { document, version: document.version, position, line: position.line, changedAt: Date.now(), match };
		this.send(this.edit);
	}

	edited(event: vscode.TextDocumentChangeEvent, step?: GuideStep): void {
		clearTimeout(this.timer);
		const { document, contentChanges } = event;
		const change = contentChanges[0];
		if (contentChanges.length !== 1 || change.text.length > 2000 || change.rangeLength > 2000) { this.clear(); return; }
		const position = document.positionAt(change.rangeOffset + change.text.length);
		const match = stepAt(document, position, step);
		const newline = change.text.includes('\n') && document.lineAt(position.line).isEmptyOrWhitespace && position.line > 0;
		const line = newline && !match ? position.line - 1 : position.line;
		const text = document.lineAt(line).text;
		const next = line + 1 < document.lineCount ? document.lineAt(line + 1).text : '';
		let tip = match ? undefined : lineTip(document.languageId, text, next, newline && !step);
		if (tip && inMultilineText(document.languageId, line, n => document.lineAt(n).text)) { tip = undefined; }
		if (tip?.id === 'length' || tip?.id === 'update' || tip?.id === 'subtract') {
			// Introduce a concept once per open file. Repeated assignments should stay quiet.
			const seen = this.explained.get(document) ?? new Set<string>();
			if (seen.has(tip.id)) { tip = undefined; }
			else { seen.add(tip.id); this.explained.set(document, seen); }
		}
		const previous = this.edit;
		const edit: Edit = this.edit = { document, version: document.version, position, line, changedAt: Date.now(), tip, match, indent: text.length - text.trimStart().length };
		const lastNote = this.feedback?.note;
		const sameLine = previous?.document === document && previous.line === line;
		const correction = sameLine ? this.expected(previous) : undefined;
		if (correction && correction.note.example === text.trim()) {
			const message = correction.kind === 'compare' ? vscode.l10n.t('Now you’re comparing the values.')
				: correction.kind === 'colon' ? vscode.l10n.t('Colon added. Indent the next line.') : vscode.l10n.t('That value is now a number.');
			const changed = correction.note.marks?.find(mark => mark.kind === 'insert' || mark.kind === 'replace');
			const marks: TypingMark[] = [];
			if (changed) {
				const length = correction.kind === 'colon' ? 1 : correction.kind === 'compare' ? 2 : (changed.endColumn ?? 0) - changed.startColumn - 2;
				const indent = text.length - text.trimStart().length;
				const startColumn = changed.startColumn + indent - correction.indent;
				if (length > 0) { marks.push({ id: 'cleared:' + line, kind: 'keep', line: line + 1, startColumn, endColumn: startColumn + length }); }
			}
			this.send(edit, { kind: 'cleared', line: line + 1, message, marks });
			this.timer = setTimeout(() => this.send(edit), 1600);
			return;
		}
		// Replacing a selection can arrive as one edit per character. Preserve a
		// pending fix only while its text still matches the example on this line.
		if (!newline && correction?.note.example?.startsWith(text.trimStart())) { edit.correction = correction; }
		if (tip && (newline || (sameLine && previous.tip?.id === tip.id && lastNote?.kind === 'tip'))) {
			this.send(edit, tipNote(tip, document, line));
			return;
		}
		// Never keep a diagnostic from the previous version on screen. Matching text is immediate.
		if (match || this.feedback) { this.send(edit); }
		if (tip) { this.schedule(edit); }
	}

	/** Ignore previously cached problems until the language service publishes for the edited file. */
	diagnostics(document: vscode.TextDocument): void {
		const edit = this.edit;
		if (!edit || edit.selecting || edit.document !== document || edit.version !== document.version || this.feedback?.note?.kind === 'cleared') { return; }
		this.schedule(edit, true);
	}

	private schedule(edit: Edit, withDiagnostics = false): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			const { document, position, version, tip, line } = edit;
			if (edit !== this.edit || document.isClosed || document.version !== version) { return; }
			const problem = withDiagnostics ? nearestProblem(vscode.languages.getDiagnostics(document.uri), line, position.character) : undefined;
			if (tip && (!problem || !['print', 'log', 'length', 'update', 'subtract'].includes(tip.id))) {
				this.send(edit, tipNote(tip, document, line));
			} else if (problem && !edit.match?.remaining) {
				this.send(edit, diagnosticNote(problem, document));
			} else {
				this.send(edit);
			}
		}, Math.max(0, edit.changedAt + 220 - Date.now()));
	}

	private send(edit: Edit, note?: Note): void {
		if (edit !== this.edit || edit.document.isClosed || edit.document.version !== edit.version) { return; }
		const matched = edit.match?.matched || undefined;
		const feedback = { uri: edit.document.uri.toString(), version: edit.version, note, matched };
		if (!this.feedback && !note && !matched) { return; }
		if (this.feedback?.version === feedback.version && this.feedback?.matched === matched && this.feedback.note?.message === note?.message) { return; }
		this.feedback = note || matched ? feedback : undefined;
		this.publish(feedback);
	}

	private expected(edit: Edit): Edit['correction'] {
		if (edit.correction) { return edit.correction; }
		const note = this.feedback?.note;
		if (!note?.example) { return; }
		const kind = edit.tip?.id;
		return { note, kind: kind === 'colon' || kind === 'compare' ? kind : 'number', indent: edit.indent ?? 0 };
	}

	/** Hide the note during selection, retaining just the expected fix while typing. */
	selectOnLine(): void {
		const edit = this.edit;
		if (edit?.selecting) { return; }
		const correction = edit && this.expected(edit);
		if (!edit || !correction) { this.clear(); return; }
		clearTimeout(this.timer);
		edit.selecting = true;
		edit.correction = correction;
		this.send(edit);
	}

	clear(): void {
		clearTimeout(this.timer);
		const document = this.edit?.document;
		this.edit = undefined;
		if (this.feedback && document) { this.publish({ uri: document.uri.toString(), version: document.version }); }
		this.feedback = undefined;
	}

	dispose(): void { this.clear(); }
}
