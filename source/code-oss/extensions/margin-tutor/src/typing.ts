/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type TypingTip = {
	id: 'colon' | 'compare' | 'indent' | 'iterable' | 'value' | 'initializer' | 'print' | 'log';
	example?: string;
} | {
	id: 'loop' | 'keys';
	item: string;
	collection: string;
	example?: never;
} | {
	id: 'range';
	item: string;
	stop: number;
	step: number;
	values: number[];
	more: boolean;
	example?: never;
} | {
	id: 'length' | 'update';
	name: string;
	value: string;
	example?: never;
};

/** Show the first few indices of a literal range. Never evaluate a learner's expression. */
function rangeTip(source: string): TypingTip | undefined {
	const match = /^for\s+([a-zA-Z_]\w*)\s+in\s+range\(\s*(-?(?:0|[1-9]\d{0,8}))(?:\s*,\s*(-?(?:0|[1-9]\d{0,8})))?(?:\s*,\s*(-?(?:0|[1-9]\d{0,8})))?\s*\)\s*:$/.exec(source);
	if (!match) { return; }
	const [, item, first, second, third] = match;
	const start = second === undefined ? 0 : Number(first);
	const stop = Number(second ?? first);
	const step = Number(third ?? 1);
	const count = step ? Math.max(0, Math.ceil((stop - start) / step)) : 0;
	const values = Array.from({ length: Math.min(5, count) }, (_, index) => start + index * step);
	return { id: 'range', item, stop, step, values, more: count > values.length };
}

/** Skip nearby docstrings, template text and block comments. Never scan the whole buffer per edit. */
export function inMultilineText(language: string, line: number, readLine: (line: number) => string): boolean {
	const python = language === 'python';
	let delimiter = '';
	for (let index = Math.max(0, line - 32); index < line; index++) {
		const text = readLine(index);
		if (text.length > 2000) { return true; }
		const tokens = python ? /"""|'''|#|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g
			: /\/\*|\*\/|\/\/|\\\x60|\x60|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
		for (const [token] of text.matchAll(tokens)) {
			if (delimiter) {
				if (token === delimiter) { delimiter = ''; }
			} else if (token === '#' || token === '//') { break; }
			else if (token === '/*') { delimiter = '*/'; }
			else if (token === '"""' || token === '\'\'\'' || token === '\x60') { delimiter = token; }
		}
	}
	return !!delimiter;
}

/** Leave incomplete bracketed expressions to the language service. */
function balanced(text: string): boolean {
	const closing: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
	const stack: string[] = [];
	for (const char of text) {
		if (closing[char]) { stack.push(closing[char]); }
		else if (')]}'.includes(char) && stack.pop() !== char) { return false; }
	}
	return stack.length === 0;
}

/** Fast, deliberately narrow prompts for constructs that are still being written. */
export function lineTip(language: string, text: string, nextLine = '', entered = false): TypingTip | undefined {
	if (text.length > 320 || !text.trim()) { return; }
	const python = language === 'python';
	const js = /^(?:java|type)script(?:react)?$/.test(language);
	if (!python && !js) { return; }
	// Only reason about whole, single-line statements. Ignore punctuation in strings and comments.
	const trimmed = text.trim();
	const masked = trimmed.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, match => 'x'.repeat(match.length));
	const code = masked.split(python ? '#' : '//', 1)[0].trimEnd();
	if (!code || /['"\x60]|\/\*|\*\/|\\$/.test(code) || /"""|'''/.test(trimmed)) { return; }
	const source = trimmed.slice(0, code.length);
	if (entered) {
		const length = python ? /^([a-zA-Z_]\w*)\s*=\s*len\(\s*([a-zA-Z_]\w*)\s*\)$/
			: /^(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*([a-zA-Z_$][\w$]*)\.length;?$/;
		const count = length.exec(source);
		if (count) { return { id: 'length', name: count[1], value: count[2] }; }
		const update = /^([a-zA-Z_]\w*)\s*\+=\s*([a-zA-Z_]\w*|\d{1,9});?$/.exec(source);
		if (update) { return { id: 'update', name: update[1], value: update[2] }; }
	}
	// Read identifiers from source, never from the masked text or inside a string literal.
	if (!nextLine.trim() || js && nextLine.trim() === '}') {
		const range = python && rangeTip(source);
		if (range) { return range; }
		const loop = python ? /^for\s+(?<item>\w+)\s+in\s+(?<collection>\w+)\s*:$/
			: /^for\s*\(\s*(?:const|let|var)\s+(?<item>[$\w]+)\s+(?<operator>of|in)\s+(?<collection>[$\w]+)\s*\)\s*\{$/;
		const parts = loop.exec(source)?.groups;
		if (parts) { return { id: parts.operator === 'in' ? 'keys' : 'loop', item: parts.item, collection: parts.collection }; }
	}
	if (!balanced(code)) { return; }
	if (python) {
		if (/^(?:async\s+)?for\s+\w+\s+in$/.test(code)) { return { id: 'iterable' }; }
		if (/^(?:if|elif|while)\s+\w+\s*=(?!=)\s*[^=:\s][^:=]*:?$/.test(code)) {
			return { id: 'compare', example: trimmed.replace('=', '==') };
		}
		const block = /^(?:(?:if|elif|while|(?:async\s+)?with)\s+\S.*|(?:async\s+)?for\s+.+\s+in\s+\S.*|(?:async\s+)?def\s+\w+\(.*\)|class\s+\w+(?:\(.*\))?|else|try|finally|except(?:\s+.+)?)$/.test(code.replace(/:$/, ''));
		if (block && code.endsWith(':') && !nextLine.trim()) { return { id: 'indent' }; }
		if (block && !code.includes(':') && !/[.,+\-*/%=<>|&^~!]$|\s(?:and|or|not|in|is|as)$/.test(code)) {
			return { id: 'colon', example: source + ':' + trimmed.slice(code.length) };
		}
		if (code === 'print()') { return { id: 'print' }; }
	}
	if (js && /^const\s+[$\w]+$/.test(code)) { return { id: 'initializer' }; }
	if (js && /^console\.log\(\);?$/.test(code)) { return { id: 'log' }; }
	const assignment = python ? /^\w+\s*[-+*/%]?=$/ : /^(?:(?:const|let|var)\s+)?[$\w]+(?:\s*:\s*[\w$.[\]]+)?\s*[-+*/%]?=$/;
	if (assignment.test(code) && (python || !nextLine.trim())) { return { id: 'value' }; }
	return;
}

interface Problem {
	range: { start: { line: number; character: number }; end: { line: number } };
	message: string;
	severity: number;
}

/** Only a problem at the edit belongs in a live note. Prioritize errors and the closest range. */
export function nearestProblem<T extends Problem>(items: readonly T[], line: number, column: number): T | undefined {
	let best: T | undefined;
	let distance = Infinity;
	for (const item of items) {
		const { start, end } = item.range;
		if (item.severity > 1 || !item.message.trim() || start.line > line || end.line < line || line - start.line > 1) { continue; }
		const score = item.severity * 1000000 + (line - start.line) * 100000 + Math.abs(start.character - column);
		if (score < distance) { best = item; distance = score; }
	}
	return best;
}

/** Keep the first explanation, dropping lengthy secondary details from the floating note. */
export function conciseProblem(message: string): string {
	const first = message.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, ' ');
	return first.length <= 140 ? first : first.slice(0, 137).trimEnd() + '…';
}

/** Only offer a concrete conversion when the diagnostic and the actual literal agree. */
export function numericExample(message: string, line: string): string | undefined {
	if (!/^Type 'string' is not assignable to type 'number'\.?$/.test(message) || line.length > 140) { return; }
	const literal = /^(?<prefix>\s*(?:const|let|var)\s+[$\w]+\s*:\s*number\s*=\s*)(?<quote>["'])(?<number>-?(?:0|[1-9]\d*)(?:\.\d+)?)\k<quote>(?<end>\s*;?\s*)$/;
	const match = literal.exec(line)?.groups;
	if (!match || match.number.length > 15) { return; }
	return (match.prefix + match.number + match.end).trim();
}
