/**
 * The files of a built site, laid out the way BuildX stores them. Follows the rules of the upload
 * screen of BuildX-AI, so a site deploys the same either way.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const SKIPPED = new Set(['.git', '.github', 'node_modules', '.DS_Store', 'Thumbs.db', 'ehthumbs.db', 'desktop.ini']);
const TEXT_FILE = /^(html?|m?js|css|txt|json|map|xml|svg|webmanifest)$/i;
const SOURCE_FILE = /^package\.json$|\.(jsx|tsx|vue|svelte)$/i;
const MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
    svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', otf: 'font/otf',
    ttf: 'font/ttf', eot: 'application/vnd.ms-fontobject', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg',
    wav: 'audio/wav', pdf: 'application/pdf', json: 'application/json', map: 'application/json',
    webmanifest: 'application/manifest+json', wasm: 'application/wasm', js: 'text/javascript', mjs: 'text/javascript',
    css: 'text/css', html: 'text/html', htm: 'text/html', txt: 'text/plain', xml: 'application/xml',
};

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The server refuses a folder starting with `_`, so `_next` is stored as `next`. */
const storedFolder = folder => folder.replace(/^_+(?=.)/, '');

export const filePath = file => [file.path, file.extension ? `${file.name}.${file.extension}` : file.name].filter(Boolean).join('/');

const walk = async (root, below = '') => {
    const found = [];
    for (const entry of await readdir(path.join(root, below), { withFileTypes: true })) {
        if (SKIPPED.has(entry.name)) {
            continue;
        }
        const relative = below ? `${below}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) {
            throw new Error(`${relative} is a symbolic link. Put the real file in the built folder.`);
        }
        if (entry.isDirectory()) {
            found.push(...await walk(root, relative));
        } else if (entry.isFile()) {
            found.push(relative);
        }
    }
    return found;
};

const split = relative => {
    const folder = path.posix.dirname(relative);
    const base = path.posix.basename(relative);
    const dot = base.lastIndexOf('.');
    const whole = dot <= 0 || dot === base.length - 1;
    return { path: folder === '.' ? '' : folder, name: whole ? base : base.slice(0, dot), extension: whole ? '' : base.slice(dot + 1) };
};

const renameRules = files => {
    const renames = new Map();
    files.forEach(file => file.path.split('/').forEach((from, index, all) => {
        if (from !== storedFolder(from)) {
            const parent = index ? storedFolder(all[index - 1]) : '';
            renames.set(`${parent}/${from}`, { parent, from });
        }
    }));
    return [...renames.values()].map(({ parent, from }) => ({
        find: new RegExp(`(${parent ? `${escaped(parent)}\\\\?/` : '^|[^\\w.-]'})${escaped(from)}(?=\\\\?/)`, 'g'),
        to: `$1${storedFolder(from)}`,
    }));
};

const problemWith = files => {
    const seen = new Set();
    const refused = [];
    for (const file of files) {
        const at = filePath(file);
        const folders = file.path ? file.path.split('/') : [];
        if (seen.has(at) || /[^a-zA-Z0-9_.-]/.test(file.name) || /[^a-zA-Z0-9]/.test(file.extension)
            || folders.some(folder => /[^a-zA-Z0-9_.-]/.test(folder))) {
            refused.push(at);
        }
        seen.add(at);
    }
    return refused;
};

export const readSite = async folder => {
    const info = await lstat(folder).catch(() => null);
    if (!info?.isDirectory()) {
        throw new Error(`The folder "${folder}" was not found. Check the build command and the "folder" setting.`);
    }
    const found = (await walk(folder)).map(relative => ({ relative, ...split(relative) }));
    const source = found.find(file => SOURCE_FILE.test(file.relative));
    if (source) {
        throw new Error(`"${folder}" holds source code (${source.relative}), not a built site. Point "folder" at the built folder, such as dist, build or out.`);
    }
    if (!found.some(file => file.relative === 'index.html')) {
        throw new Error(`"${folder}" has no index.html, so there is nothing to open.`);
    }
    const rules = renameRules(found);
    const files = await Promise.all(found.map(async ({ relative, ...file }) => {
        const bytes = await readFile(path.join(folder, relative));
        const stored = { ...file, path: file.path.split('/').map(storedFolder).join('/'), type: MIME[file.extension.toLowerCase()] ?? 'application/octet-stream', bytes };
        if (!rules.length || !TEXT_FILE.test(file.extension)) {
            return stored;
        }
        const text = bytes.toString('utf8');
        const rewritten = rules.reduce((current, { find, to }) => current.replace(find, to), text);
        return rewritten === text ? stored : { ...stored, bytes: Buffer.from(rewritten) };
    }));
    const refused = problemWith(files);
    if (refused.length) {
        throw new Error(`BuildX can't store ${refused.slice(0, 5).join(', ')}${refused.length > 5 ? ` and ${refused.length - 5} more` : ''}. `
            + 'File and folder names can only use letters, numbers, dots, dashes and underscores, and each must be different.');
    }
    return files;
};
