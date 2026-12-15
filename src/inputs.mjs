import { createApi } from './api.mjs';
import { saveStatus } from './status.mjs';

export const input = name => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
export const commandText = text => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export const flag = name => {
    const value = input(name).toLowerCase();
    if (value !== 'true' && value !== 'false') {
        throw new Error(`"${name}" must be true or false.`);
    }
    return value === 'true';
};

const secureUrl = name => {
    const url = new URL(input(name));
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
        throw new Error(`"${name}" must start with https://, so the API key is never sent in the open.`);
    }
    return url.href.replace(/\/+$/, '');
};

export const appApi = () => {
    for (const name of ['app-id', 'api-key', 'folder']) {
        if (!input(name)) {
            throw new Error(`"${name}" is missing.${name === 'api-key' ? ' Add it as a secret of this repository.' : ''}`);
        }
    }
    console.log(`::add-mask::${input('api-key')}`);
    return createApi({ apiUrl: secureUrl('api-url'), apiKey: input('api-key'), appId: input('app-id') });
};

/** Shows in BuildX-AI how it went. A deploy never fails because this could not be saved. */
export const report = async (api, result) => {
    try {
        await saveStatus(api, result);
    } catch (error) {
        console.log(`::warning::The result could not be shown in BuildX-AI: ${commandText(error.message)}`);
    }
};
