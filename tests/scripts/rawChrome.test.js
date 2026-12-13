import { expect, it } from 'vitest';
import { startServer } from '../../scripts/lib/rawChrome.mjs';

it('serves the raw app while keeping tooling and benchmark results off the server', async () => {
	const problems = [];
	const server = await startServer((where, message) => problems.push([where, message]));
	const origin = `http://127.0.0.1:${server.address().port}`;
	try {
		const page = await fetch(origin);
		expect(page.status).toBe(200);
		expect(page.headers.get('content-type')).toMatch(/text\/html/);
		expect((await fetch(`${origin}/src/services/performanceMarks.js`)).status).toBe(200);
		for (const file of ['scripts/runtime-manifest.mjs', 'bench-results/datasets/manifest.json']) {
			expect((await fetch(`${origin}/${file}`)).status).toBe(404);
			expect(problems).toContainEqual(['server', `404 /${file}`]);
		}
	} finally {
		server.close();
	}
});
