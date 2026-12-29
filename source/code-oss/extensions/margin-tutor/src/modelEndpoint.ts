// Accept API bases only. Credentials are stored separately, never in a URL.
export function apiBase(input: string): string | undefined {
	try {
		const url = new URL(input.trim());
		const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
		if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) { return; }
		if (url.username || url.password || url.search || url.hash || /[?#]/.test(input)) { return; }
		return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
	} catch { return; }
}

export type Protocol = 'chat' | 'responses' | 'anthropic' | 'gemini';
interface ChatBody { model: string; stream?: boolean; messages?: { role: string; content: string }[] }

function requestFor(protocol: Protocol, body?: ChatBody): { path: string; data?: object } {
	if (!body) { return { path: '/models' }; }
	const system = body.messages?.[0].content;
	const input = body.messages?.[1].content;
	switch (protocol) {
		case 'responses':
			return { path: '/responses', data: { model: body.model, instructions: system, input, store: false } };
		case 'anthropic':
			return { path: '/messages', data: { model: body.model, system, max_tokens: 4096, messages: [{ role: 'user', content: input }] } };
		case 'gemini': {
			const id = body.model.replace(/^models\//, '');
			if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)) { throw new Error('Invalid model ID'); }
			return { path: '/models/' + id + ':generateContent', data: {
				systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: input }] }]
			} };
		}
		default: return { path: '/chat/completions', data: body };
	}
}

export async function modelRequest(base: string, key: string | undefined, signal: AbortSignal, body?: ChatBody, protocol: Protocol = 'chat'): Promise<string[]> {
	if (apiBase(base) !== base) { throw new Error('Invalid model address'); }
	const { path, data } = requestFor(protocol, body);
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	if (protocol === 'anthropic') { headers['anthropic-version'] = '2023-06-01'; }
	if (key) {
		if (protocol === 'gemini') { headers['x-goog-api-key'] = key; }
		else if (protocol === 'anthropic') { headers['x-api-key'] = key; }
		else { headers.Authorization = 'Bearer ' + key; }
	}
	const response = await fetch(base + path, {
		method: body ? 'POST' : 'GET', redirect: 'error', signal,
		headers,
		body: data ? JSON.stringify(data) : undefined
	});
	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw new Error('Model request failed');
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let bytes = 0;
	for (;;) {
		const chunk = await reader.read();
		if (chunk.done) { break; }
		bytes += chunk.value.byteLength;
		if (bytes > 4_000_000) { await reader.cancel(); throw new Error('Response too large'); }
		chunks.push(chunk.value);
	}
	const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
	if (!body) {
		const ids = new Set<string>();
		for (const item of result.data ?? result.models ?? []) {
			if (protocol === 'gemini') {
				if (item.supportedGenerationMethods && !item.supportedGenerationMethods.includes('generateContent')) { continue; }
				if (typeof item.name === 'string') { ids.add(item.name.replace(/^models\//, '')); }
				continue;
			}
			if (typeof item?.id === 'string' && /^[^\x00-\x1f]{1,200}$/.test(item.id)) { ids.add(item.id); }
		}
		return Array.from(ids);
	}
	let text: unknown = result.choices?.[0]?.message?.content;
	if (protocol === 'gemini') {
		text = result.candidates?.[0]?.content?.parts?.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text).join('');
	} else if (protocol === 'anthropic') {
		text = result.content?.filter((p: { type: string }) => p.type === 'text').map((p: { text: string }) => p.text).join('');
	} else if (protocol === 'responses') {
		text = result.output?.filter((p: { type: string }) => p.type === 'message').flatMap((m: { content: unknown[] }) => m.content)
			.filter((p: { type: string }) => p.type === 'output_text').map((p: { text: string }) => p.text).join('');
	}
	if (typeof text !== 'string' || !text.trim()) { throw new Error('Empty response'); }
	return [text];
}
