/** Runs the Action as GitHub does, as its own process, against a stand-in for the BuildX API. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

const script = name => new URL(`../src/${name}.mjs`, import.meta.url).pathname;
let server; let state; let folder; let origin;

beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'site-'));
    state = { files: new Map(), stored: new Map(), live: null, leaked: false, next: 1, refuse: () => 0 };
    server = createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) { chunks.push(chunk); }
        const body = Buffer.concat(chunks);
        const url = new URL(req.url, 'http://x');
        const answer = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(value === undefined ? '' : JSON.stringify(value)); };
        if (url.pathname.startsWith('/storage/')) {
            state.leaked ||= Boolean(req.headers['bx-api-key']);
            state.stored.set(url.pathname.slice(9), { text: body.toString(), type: req.headers['content-type'] });
            return answer(200);
        }
        if (req.headers['bx-api-key'] !== 'test-key') { return answer(401, { message: 'Unknown key' }); }
        const refused = state.refuse(req.method, url.pathname);
        if (refused) { return answer(refused, { message: 'Refused' }); }
        const base = '/api/admin/application/app1';
        if (url.pathname === '/api/uploads/s3-url') {
            const key = `k${state.next++}`;
            return answer(200, { key, url: `${origin}/storage/${key}` });
        }
        if (url.pathname === `${base}/root-cloud-file` && req.method === 'GET') {
            const all = [...state.files.values()];
            const at = Number(url.searchParams.get('cursor') ?? 0);
            return answer(200, { items: all.slice(at, at + 2), hasMore: at + 2 < all.length, cursor: at + 2 < all.length ? String(at + 2) : null });
        }
        if (url.pathname === `${base}/root-cloud-file/bulk-delete`) {
            JSON.parse(body).ids.forEach(id => state.files.delete(id));
            return answer(204);
        }
        if (url.pathname.startsWith(`${base}/root-cloud-file`)) {
            const file = JSON.parse(body);
            const same = [...state.files.values()].find(other => other.path === file.path && other.name === file.name && other.extension === file.extension);
            if (req.method === 'POST' && same) { return answer(409, { message: 'Already exists' }); }
            const id = file.id ?? `f${state.next++}`;
            state.files.set(id, { ...file, id });
            return answer(200, state.files.get(id));
        }
        if (url.pathname === `${base}/publish`) {
            state.live = Object.fromEntries([...state.files.values()].filter(file => file.name !== 'buildx-ai-deploy').map(file => [`${file.path ? `${file.path}/` : ''}${file.name}.${file.extension}`, state.stored.get(file.url).text]));
            return answer(200, {});
        }
        return answer(404);
    });
    await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
    origin = `http://127.0.0.1:${server.address().port}`;
});
afterEach(async () => { server.closeAllConnections(); server.close(); await rm(folder, { recursive: true }); });

/** What the console would read. */
const shown = () => {
    const file = [...state.files.values()].find(({ name, path: at, extension }) => name === 'buildx-ai-deploy' && extension === 'json' && at === '');
    return file ? JSON.parse(state.stored.get(file.url).text) : null;
};
const siteFiles = () => [...state.files.values()].filter(({ name }) => name !== 'buildx-ai-deploy');

const site = async files => {
    await rm(folder, { recursive: true });
    for (const [at, text] of Object.entries(files)) {
        await mkdir(path.dirname(path.join(folder, at)), { recursive: true });
        await writeFile(path.join(folder, at), text);
    }
};
const run = (inputs, step = 'index', extra = {}) => new Promise(resolve => {
    const all = { 'app-id': 'app1', 'api-key': 'test-key', folder, publish: 'true', clean: 'true', 'api-url': `${origin}/api`, ...inputs };
    const child = spawn(process.execPath, [script(step)], { env: {
        ...Object.fromEntries(Object.entries(all).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value])),
        GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/site', GITHUB_RUN_ID: '7', GITHUB_SHA: 'abc', ...extra,
    } });
    let out = '';
    child.stdout.on('data', data => { out += data; });
    child.stderr.on('data', data => { out += data; });
    child.on('close', code => resolve({ code, out }));
});

test('a first deploy puts the site live and reports it', async () => {
    await site({ 'index.html': 'one', 'assets/app.js': 'js' });
    const { code, out } = await run();
    assert.equal(code, 0, out);
    assert.deepEqual(state.live, { 'index.html': 'one', 'assets/app.js': 'js' });
    assert.equal(shown().status, 'published');
    assert.equal(JSON.stringify(shown()).includes('acme'), false, 'anyone may read it, so it names no repository');
    assert.equal([...state.stored.values()].find(file => file.text === 'one').type, 'text/html');
    assert.equal(state.leaked, false, 'the API key must not reach storage');
});

test('a second deploy replaces changed files and removes old ones', async () => {
    await site({ 'index.html': 'one', 'assets/a.js': 'a', 'assets/b.js': 'b' });
    await run();
    await site({ 'index.html': 'two', 'assets/c.js': 'c' });
    const { code, out } = await run();
    assert.equal(code, 0, out);
    assert.deepEqual(state.live, { 'index.html': 'two', 'assets/c.js': 'c' });
});

test('clean: false keeps files the build does not have', async () => {
    await site({ 'index.html': 'one', 'old.txt': 'old' });
    await run();
    await site({ 'index.html': 'two' });
    await run({ clean: 'false' });
    assert.deepEqual(state.live, { 'index.html': 'two', 'old.txt': 'old' });
});

test('publish: false leaves the live app alone', async () => {
    await site({ 'index.html': 'one' });
    assert.equal((await run({ publish: 'false' })).code, 0);
    assert.equal(state.live, null);
    assert.equal(shown().status, 'draft');
});

test('an upload that fails is not published', async () => {
    await site({ 'index.html': 'one' });
    await run();
    await site({ 'index.html': 'two', 'x.js': 'x' });
    state.refuse = (method, at) => (method === 'POST' && at.endsWith('/root-cloud-file') ? 400 : 0);
    const { code, out } = await run();
    assert.equal(code, 1);
    assert.match(out, /::error::x\.js: BuildX answered 400/);
    assert.deepEqual(state.live, { 'index.html': 'one' });
    assert.equal(shown().status, 'failed');
});

test('a busy server is asked again', async () => {
    await site({ 'index.html': 'one' });
    let busy = 2;
    state.refuse = method => (method === 'GET' && busy-- > 0 ? 503 : 0);
    const { code, out } = await run();
    assert.equal(code, 0, out);
});

test('a publish BuildX fails at first is asked for again, and one it refuses is not', async () => {
    await site({ 'index.html': 'one' });
    let failures = 1;
    state.refuse = (method, at) => (at.endsWith('/publish') && failures-- > 0 ? 500 : 0);
    const { code, out } = await run();
    assert.equal(code, 0, out);
    assert.deepEqual(state.live, { 'index.html': 'one' });

    let asked = 0;
    state.refuse = (method, at) => (at.endsWith('/publish') ? (asked += 1, 400) : 0);
    assert.equal((await run()).code, 1);
    assert.equal(asked, 1);
});

test('each deploy replaces the status of the one before', async () => {
    await site({ 'index.html': 'one' });
    await run({}, 'start');
    await run();
    await run({}, 'start');
    assert.equal(shown().status, 'running');
    assert.equal([...state.files.values()].length, 2);
});

test('a status that can not be saved does not fail the deploy', async () => {
    await site({ 'index.html': 'one' });
    await run();
    state.refuse = (method, at) => (at.endsWith('/publish') ? (state.published = true, 0) : state.published ? 400 : 0);
    const { code, out } = await run();
    assert.equal(code, 0, out);
    assert.match(out, /::warning::The result could not be shown/);
});

test('a start is reported and uploads nothing', async () => {
    const { code } = await run({ folder: 'not-built-yet' }, 'start');
    assert.equal(code, 0);
    assert.equal(shown().status, 'running');
    assert.equal(siteFiles().length, 0);
});

test('a build that failed or was cancelled is reported, and uploads nothing', async () => {
    await run({}, 'start');
    assert.equal((await run({ folder: 'never-built' }, 'finish')).code, 0);
    assert.equal(shown().status, 'failed');
    assert.match(shown().message, /failed or was cancelled/);
    assert.equal(siteFiles().length, 0);
});

test('a later step that fails does not hide that the deploy went through', async () => {
    await site({ 'index.html': 'one' });
    const { readFile } = await import('node:fs/promises');
    const saved = path.join(folder, '..', `${path.basename(folder)}.state`);
    await run({}, 'index', { GITHUB_STATE: saved });
    assert.equal(await readFile(saved, 'utf8'), 'reported=true\n');
    await rm(saved);
    await run({}, 'finish', { STATE_reported: 'true' });
    assert.equal(shown().status, 'published');
});

test('a missing input stops the job before it builds', async () => {
    for (const name of ['app-id', 'api-key', 'folder']) {
        const { code, out } = await run({ [name]: '' }, 'start');
        assert.equal(code, 1);
        assert.match(out, new RegExp(`"${name}" is missing`));
    }
});

test('a wrong key is said plainly and never printed', async () => {
    await site({ 'index.html': 'one' });
    const { code, out } = await run({ 'api-key': 'wrong-key' });
    assert.equal(code, 1);
    assert.match(out, /did not accept the API key/);
    assert.equal(out.replace('::add-mask::wrong-key', '').includes('wrong-key'), false);
});

test('a Next.js export keeps its scripts working under the name BuildX stores', async () => {
    await site({ 'index.html': '<script src="/_next/static/app.js"></script>', '_next/static/app.js': 'load("/_next/static/b.js")' });
    const { code, out } = await run();
    assert.equal(code, 0, out);
    assert.deepEqual(state.live, { 'index.html': '<script src="/next/static/app.js"></script>', 'next/static/app.js': 'load("/next/static/b.js")' });
});

test('what is not a built site is refused before anything is uploaded', async () => {
    for (const [files, why] of [
        [{ 'index.html': '', 'src/App.tsx': '' }, /source code/],
        [{ 'about.html': '' }, /no index\.html/],
        [{ 'index.html': '', 'a b.png': '' }, /can't store a b\.png/],
    ]) {
        await site(files);
        assert.match((await run()).out, why);
    }
    await site({ 'index.html': '' });
    await symlink('/etc/hosts', path.join(folder, 'hosts.txt'));
    assert.match((await run()).out, /symbolic link/);
    assert.match((await run({ folder: '/nowhere' })).out, /was not found/);
    assert.equal(siteFiles().length, 0);
});

test('the key is not sent over plain http', async () => {
    await site({ 'index.html': '' });
    assert.match((await run({ 'api-url': 'http://example.com/api' })).out, /must start with https/);
});

test('the Marketplace listing is complete, and its README matches the inputs', async () => {
    const { readFile } = await import('node:fs/promises');
    const [metadata, readme] = await Promise.all(['action.yml', 'README.md'].map(name => readFile(new URL(`../${name}`, import.meta.url), 'utf8')));
    assert.match(metadata, /^name: Deploy to BuildX-AI$/m);
    assert.ok(metadata.match(/^description: (.+)$/m)[1].length <= 125);
    assert.match(metadata, /^branding:\n  icon: \S+\n  color: \S+$/m);
    const declared = [...metadata.split('\noutputs:')[0].split('\ninputs:')[1].matchAll(/^  ([\w-]+):$/gm)].map(([, name]) => name);
    const documented = [...readme.split('## Inputs')[1].split('## Output')[0].matchAll(/^\| `([\w-]+)`/gm)].map(([, name]) => name);
    // api-url is for BuildX-AI's own testing, so the guide leaves it out.
    assert.deepEqual(documented.sort(), declared.filter(name => name !== 'api-url').sort());
});
