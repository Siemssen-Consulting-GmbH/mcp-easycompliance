/**
 * Offline-Test des MCP-Servers: ohne API-Key, ohne Netz, ohne Produktions-API.
 *
 * Eine nachgebaute REST-API (Node-HTTP-Server auf 127.0.0.1) liefert feste
 * Antworten samt Antwort-Headern X-Notes und X-Rules50*. Geprüft wird das
 * GEBAUTE Paket (dist/) über den SDK-Client. Liegt im Monorepo daneben der
 * PHP-Endpunkt (../api/mcp.php) und gibt es das Programm php, laufen dieselben
 * Aufrufe auch gegen ihn: Werkzeuge und Ergebnisse müssen gleich sein.
 *
 * Aufruf:   npm run build && npm run test:offline
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createServer } from '../dist/server.js';

let passed = 0;
let failed = 0;
function check(label, condition, detail = '') {
	if (condition) {
		passed++;
	} else {
		failed++;
		console.log(`FAIL  ${label}${detail !== '' ? ` – ${detail}` : ''}`);
	}
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- Nachgebaute REST-API ---------------------------------------------------
const record = (name, extra = {}, header = {}) => ({
	percent: 100,
	data: { header: { source: 'Testliste', ...header }, name: [{ name }] },
	...extra,
});
const CHECKED = { 'X-Rules50': 'EU,OFAC', 'X-Rules50-Status': 'checked', 'X-Rules50-Data-Date': 'EU=2026-11-25,OFAC=2026-11-25' };
const OFF = { 'X-Rules50': 'none', 'X-Rules50-Status': 'off' };
const ANSWERS = {
	'Sauber GmbH': [204, OFF, null],
	Amtsblatt: [
		200,
		{ ...OFF, 'X-Notes': 'eu-listing-official-journal' },
		[record('Amtsblatt', { matchedName: 'Amtsblatt' }, { origin: 'eu-listing-official-journal', source: 'VO (EU) 2099/1' })],
	],
	'MÃ¼ller': [204, { ...OFF, 'X-Notes': 'name-double-encoded, neue-kennung' }, null],
	'Kette GmbH': [200, CHECKED, [record('Kette GmbH', { rules50: { classification: 'threshold_reached' } })]],
	'Nur Hinweis': [200, { ...CHECKED, 'X-Rules50-Limited': 'EU=1234' }, [record('Nur Hinweis', { rules50: { classification: 'note' } })]],
	'Treffer und Hinweis': [
		200,
		CHECKED,
		[record('Treffer und Hinweis'), record('Treffer und Hinweis', { rules50: { classification: 'note' } })],
	],
	Gestoert: [204, { 'X-Rules50': 'none', 'X-Rules50-Status': 'unavailable' }, null],
	Fehler403: [403, {}, { error: '50% rules are not booked for this account' }],
	Fehler503: [503, {}, { error: '50% rules temporarily unavailable, please retry later' }],
	Fehler503Html: [503, {}, '<html>Service Unavailable</html>'],
	Kaputt: [200, OFF, '<html>kein JSON</html>'],
};
const requests = [];
const api = createHttpServer((req, res) => {
	let raw = '';
	req.on('data', (chunk) => (raw += chunk));
	req.on('end', () => {
		const body = JSON.parse(raw);
		requests.push({ path: req.url, key: req.headers['x-api-key'], body });
		const [status, headers, answer] =
			body.method === 3
				? [
						200,
						{ ...CHECKED, 'X-Notes': 'eu-listing-official-journal' },
						[{ name: 'A', ref: '1', time: 1, result: [record('A', {}, { origin: 'eu-listing-official-journal' })] }],
					]
				: body.method === 4
					? [200, {}, '22.12.2026']
					: ANSWERS[body.name] ?? [204, {}, null];
		res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
		res.end(answer === null ? '' : typeof answer === 'string' ? answer : JSON.stringify(answer));
	});
});
await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
const apiUrl = `http://127.0.0.1:${api.address().port}`;

// ---- Aufrufwege ---------------------------------------------------------------
/** Paket über den SDK-Client mit InMemory-Transport. */
async function packageCaller() {
	const server = createServer({ apiKey: 'offline', sanctionsUrl: `${apiUrl}/easy.api`, pepUrl: `${apiUrl}/pep.api` });
	const client = new Client({ name: 'offline', version: '0.0.0' });
	const [a, b] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(b), client.connect(a)]);
	return {
		tools: async () => (await client.listTools()).tools,
		call: (name, args) => client.callTool({ name, arguments: args }),
	};
}

/** PHP-Endpunkt über den eingebauten Webserver; seine Ziel-URLs sind vorab definiert. */
async function phpCaller() {
	const script = fileURLToPath(new URL('../../api/mcp.php', import.meta.url));
	if (!existsSync(script) || spawnSync('php', ['-v']).status !== 0) {
		return null;
	}
	const dir = mkdtempSync(join(tmpdir(), 'ec-mcp-'));
	const router = join(dir, 'router.php');
	writeFileSync(
		router,
		`<?php ini_set('display_errors', '0'); ini_set('log_errors', '0');
define('EC_MCP_SANCTIONS_URL', '${apiUrl}/easy.api'); define('EC_MCP_PEP_URL', '${apiUrl}/pep.api');
require '${script}';`,
	);
	const port = 20000 + Math.floor(Math.random() * 20000);
	const php = spawn('php', ['-S', `127.0.0.1:${port}`, router], { stdio: 'ignore' });
	const url = `http://127.0.0.1:${port}/`;
	const rpc = async (method, params = {}) => {
		const response = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-API-Key': 'offline' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		});
		return response.json();
	};
	for (let i = 0; i < 50; i++) {
		try {
			await fetch(`${url}?status=check`);
			break;
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}
	return {
		tools: async () => (await rpc('tools/list')).result.tools,
		call: async (name, args) => {
			const answer = await rpc('tools/call', { name, arguments: args });
			return answer.result ?? { isError: true, content: [{ type: 'text', text: answer.error.message }] };
		},
		stop: () => {
			php.kill();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

// ---- Prüfungen je Aufrufweg -----------------------------------------------------
async function suite(label, { call }) {
	const sanctions = async (name, args = {}) => {
		requests.length = 0;
		const result = await call('check_sanctions_list', { name, ...args });
		return { result, out: result.structuredContent, text: result.content?.[0]?.text ?? '', request: requests[0] };
	};

	const clean = await sanctions('Sauber GmbH');
	check(`${label}: ohne Treffer hit=false, notes leer`, clean.out?.hit === false && same(clean.out.notes, []));
	check(`${label}: 50%-Regeln off, keine Regel geprüft`, same(clean.out?.rules50, { status: 'off', checkedRules: [] }));
	check(
		`${label}: Anfrage fordert matchedName, schickt rules50 nicht von selbst`,
		same(clean.request?.body, { method: 1, name: 'Sauber GmbH', show_matched_name: 1 }) && clean.request.key === 'offline',
		JSON.stringify(clean.request),
	);

	const journal = await sanctions('Amtsblatt');
	check(
		`${label}: Treffer aus dem Amtsblatt mit Hinweis`,
		journal.out?.hit === true &&
			journal.out.notes?.[0]?.code === 'eu-listing-official-journal' &&
			journal.out.notes[0].message.includes('not part of the official EU sanctions list') &&
			journal.out.hits[0].data.header.origin === 'eu-listing-official-journal' &&
			journal.out.hits[0].matchedName === 'Amtsblatt',
	);

	const encoded = await sanctions('MÃ¼ller');
	check(
		`${label}: doppelt kodierter Name ohne Treffer trägt den Hinweis, unbekannte Kennung verweist auf die Doku`,
		encoded.out?.hit === false &&
			same(encoded.out.notes.map((n) => n.code), ['name-double-encoded', 'neue-kennung']) &&
			encoded.out.notes[0].message.includes('does not cover the intended name') &&
			encoded.out.notes[1].message.includes('/schnittstellen/api/#hinweise'),
	);

	const chain = await sanctions('Kette GmbH', { rules50: true, accuracy: 90 });
	check(`${label}: rules50=true wird 1`, chain.request?.body.rules50 === 1 && chain.request.body.accuracy === 90);
	check(
		`${label}: geprüfte Regeln und Datenstand`,
		chain.out?.hit === true &&
			same(chain.out.rules50, { status: 'checked', checkedRules: ['EU', 'OFAC'], dataDate: 'EU=2026-11-25,OFAC=2026-11-25' }),
	);
	check(`${label}: rules50=false wird 0`, (await sanctions('Sauber GmbH', { rules50: false })).request?.body.rules50 === 0);

	const note = await sanctions('Nur Hinweis', { rules50_notes: true });
	check(
		`${label}: ein Hinweis der 50%-Regeln ist kein Treffer`,
		note.request?.body.rules50_notes === 1 &&
			note.out?.hit === false &&
			note.out.hitCount === 0 &&
			same(note.out.hits, []) &&
			note.out.rules50Notes?.length === 1 &&
			note.out.rules50.limited === 'EU=1234',
	);
	const both = await sanctions('Treffer und Hinweis', { rules50_notes: true });
	check(`${label}: Treffer und Hinweis getrennt`, both.out?.hitCount === 1 && both.out.rules50Notes?.length === 1);

	check(`${label}: Störung der 50%-Regeln sichtbar`, (await sanctions('Gestoert')).out?.rules50?.status === 'unavailable');

	for (const [name, needle] of [
		['Fehler403', '50% rules are not booked for this account (HTTP 403)'],
		['Fehler503', '50% rules temporarily unavailable, please retry later (HTTP 503) – no screening was performed'],
		['Fehler503Html', 'service temporarily unavailable, please retry later (HTTP 503)'],
		['Kaputt', 'HTTP 200 without a result array'],
		['   ', 'must not be empty'],
	]) {
		const failure = await sanctions(name, name === 'Fehler503' ? { rules50: true } : {});
		check(`${label}: Fehlerbild ${name}`, failure.result.isError === true && failure.text.includes(needle), failure.text);
	}
	check(`${label}: rules50 nur als Boolean`, (await call('check_sanctions_list', { name: 'X', rules50: 'ja' }).catch(() => ({ isError: true }))).isError === true);

	requests.length = 0;
	const pepRules = await call('check_and_add_to_monitoring', { list: 'pep', name: 'Sauber GmbH', rules50: true });
	check(`${label}: rules50 bei PEP abgelehnt, keine Anfrage`, pepRules.isError === true && requests.length === 0);
	const pep = await call('check_and_add_to_monitoring', { list: 'pep', name: 'Sauber GmbH', rules50: false });
	check(
		`${label}: PEP ohne rules50 in der Anfrage und ohne rules50 im Ergebnis`,
		requests[0]?.path === '/pep.api' && !('rules50' in requests[0].body) && requests[0].body.duplicate_by === 'name' && pep.structuredContent?.hit === false,
	);
	requests.length = 0;
	await call('check_and_add_to_monitoring', { list: 'sanctions', name: 'Sauber GmbH', ref: '7', rules50: true, rules50_notes: true });
	check(
		`${label}: Monitoring-Aufnahme mit beiden Parametern`,
		same(requests[0]?.body, { method: 2, name: 'Sauber GmbH', show_matched_name: 1, ref: '7', duplicate_by: 'name', rules50: 1, rules50_notes: 1 }),
		JSON.stringify(requests[0]?.body),
	);

	requests.length = 0;
	const recent = await call('get_hits_last_24h', { list: 'sanctions' });
	check(
		`${label}: Treffer der letzten 24 Stunden mit Hinweis und Stand der 50%-Regeln`,
		recent.structuredContent?.hitCount === 1 &&
			recent.structuredContent.notes[0].code === 'eu-listing-official-journal' &&
			recent.structuredContent.rules50.status === 'checked' &&
			requests[0].body.show_matched_name === 1,
	);
	check(`${label}: Listenstand`, (await call('get_list_status', { list: 'sanctions' })).structuredContent?.lastUpdate === '22.12.2026');
	check(`${label}: Entfernen`, (await call('remove_from_monitoring', { list: 'sanctions', by: 'name', value: 'X' })).structuredContent?.removed === false);
}

const pkg = await packageCaller();
await suite('Paket', pkg);

const php = await phpCaller();
if (php === null) {
	console.log('Hinweis: PHP-Endpunkt nicht verglichen (../api/mcp.php oder php fehlt).');
} else {
	try {
		await suite('PHP', php);

		// Werkzeuge vergleichen: Name, Titel, Beschreibung, Annotations und die Parameter mit Typ und Text.
		const reduce = (tools) =>
			tools.map((tool) => {
				const fields = (schema) =>
					Object.entries(schema?.properties ?? {}).map(([key, value]) => [key, value.type ?? null, value.description ?? '', (schema.required ?? []).includes(key)]);
				return { name: tool.name, title: tool.title, description: tool.description, annotations: tool.annotations, input: fields(tool.inputSchema), output: fields(tool.outputSchema) };
			});
		const [a, b] = [reduce(await pkg.tools()), reduce(await php.tools())];
		check('Paket und PHP: gleiche Werkzeuge in gleicher Reihenfolge', same(a.map((t) => t.name), b.map((t) => t.name)));
		for (const [i, tool] of a.entries()) {
			for (const part of ['title', 'description', 'annotations', 'input', 'output']) {
				check(`Paket und PHP: ${tool.name}.${part}`, same(tool[part], b[i]?.[part]), `\n   Paket ${JSON.stringify(tool[part])}\n   PHP   ${JSON.stringify(b[i]?.[part])}`);
			}
		}
	} finally {
		php.stop();
	}
}

api.close();
console.log(`${failed === 0 ? 'OK' : 'FEHLGESCHLAGEN'}: ${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
