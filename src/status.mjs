/**
 * How the last deploy went, kept as a file of the app's draft, where the BuildX console reads it.
 * It can be read by anyone who has the app's id, and a publish copies it with the site, so it holds
 * nothing about the repository.
 */
import { filePath } from './site.mjs';

const FILE = { path: '', name: 'buildx-ai-deploy', extension: 'json' };
export const STATUS_FILE = filePath(FILE);

export const isStatusFile = file => filePath({ ...file, path: file.path ?? '', extension: file.extension ?? '' }) === STATUS_FILE;

export const saveStatus = async (api, { status, message = null }) => {
    const bytes = Buffer.from(JSON.stringify({ status, message, at: new Date().toISOString() }));
    const url = await api.upload({ bytes, type: 'application/json' });
    const existing = (await api.listFiles()).find(isStatusFile);
    await (existing ? api.update(existing.id, { ...FILE, url }) : api.create({ ...FILE, url }));
};
