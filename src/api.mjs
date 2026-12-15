/** The BuildX calls a deploy makes, signed with an API key. */
const ATTEMPTS = 4;
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });

export class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

const reasonIn = async response => {
    const text = await response.text().catch(() => '');
    try {
        const body = JSON.parse(text);
        return String(body.message ?? body.errorMessage ?? body.error ?? '').slice(0, 300);
    } catch {
        return '';
    }
};

const explain = (status, reason) => {
    const why = reason ? ` BuildX said: ${reason}` : '';
    if (status === 401) {
        return `BuildX did not accept the API key.${why}`;
    }
    if (status === 403) {
        return `This API key may not do that.${why}`;
    }
    return `BuildX answered ${status}.${why}`;
};

/** Sends again after a dropped connection, a busy server or a rate limit; any other refusal is final. */
const send = async (url, init, { waitMs, retry = true }) => {
    for (let attempt = 1; ; attempt += 1) {
        let response;
        try {
            response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(120_000) });
        } catch (error) {
            if (!retry || attempt === ATTEMPTS) {
                throw new ApiError(`Could not reach ${new URL(url).host}: ${error.cause?.message ?? error.message}`, 0);
            }
            await sleep(waitMs * 2 ** (attempt - 1));
            continue;
        }
        if (response.ok) {
            return response;
        }
        if (!retry || attempt === ATTEMPTS || (response.status !== 429 && response.status < 500)) {
            throw new ApiError(explain(response.status, await reasonIn(response)), response.status);
        }
        await response.body?.cancel();
        const asked = Number(response.headers.get('retry-after')) * 1000;
        await sleep(asked > 0 ? Math.min(asked, 60_000) : waitMs * 2 ** (attempt - 1));
    }
};

export const createApi = ({ apiUrl, apiKey, appId, waitMs = 600 }) => {
    const base = apiUrl.replace(/\/+$/, '');
    const files = `/admin/application/${encodeURIComponent(appId)}/root-cloud-file`;
    const call = async (method, path, body, retry = true) => {
        const response = await send(`${base}${path}`, {
            method,
            headers: { 'bx-api-key': apiKey, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        }, { waitMs, retry });
        const text = await response.text();
        if (!text) {
            return null;
        }
        try {
            return JSON.parse(text);
        } catch {
            throw new ApiError(`${new URL(base).host} did not answer as the BuildX API. Check "api-url".`, response.status);
        }
    };

    return {
        async listFiles() {
            const all = [];
            let cursor = '';
            do {
                const page = await call('GET', `${files}?strategy=detailed&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
                if (!Array.isArray(page?.items)) {
                    throw new ApiError('BuildX did not list the app\'s files.', 0);
                }
                all.push(...page.items);
                const next = page.hasMore === false ? '' : page.cursor;
                if (next && next === cursor) {
                    throw new ApiError('BuildX repeated a page of the app\'s files.', 0);
                }
                cursor = next ?? '';
            } while (cursor);
            return all;
        },
        async upload(file) {
            const { key, url } = await call('GET', `/uploads/s3-url?size=${file.bytes.length}`);
            // The address is signed already: the API key must not travel with it.
            await send(url, { method: 'PUT', headers: { 'content-type': file.type }, body: file.bytes }, { waitMs });
            return key;
        },
        create: payload => call('POST', files, payload),
        update: (id, payload) => call('PUT', `${files}/${encodeURIComponent(id)}`, { id, ...payload }),
        remove: ids => call('DELETE', `${files}/bulk-delete`, { ids }),
        /**
         * Right after files were replaced or removed, BuildX can fail to copy them (500) and manage it
         * moments later, so a publish it says failed is asked for again. One whose answer was lost is
         * not: it may have gone through.
         */
        async publish() {
            for (let attempt = 1; ; attempt += 1) {
                try {
                    return await call('POST', `/admin/application/${encodeURIComponent(appId)}/publish`, undefined, false);
                } catch (error) {
                    if (attempt === ATTEMPTS || (error.status !== 500 && error.status !== 503)) {
                        throw error;
                    }
                    await sleep(waitMs * 5 * 2 ** (attempt - 1));
                }
            }
        },
    };
};
