import { filePath, readSite } from './site.mjs';
import { isStatusFile } from './status.mjs';

const AT_ONCE = 10;

const inBatches = async (items, work) => {
    for (let start = 0; start < items.length; start += AT_ONCE) {
        // Waits for the whole batch, so nothing is still being written after a failure is reported.
        const results = await Promise.allSettled(items.slice(start, start + AT_ONCE).map(work));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) {
            throw failed.reason;
        }
    }
};

/**
 * Puts a built folder in the app's draft, then publishes it. Visitors are only ever served the
 * published copy, so any failure before the last step leaves the live app as it was.
 */
export const deploy = async ({ api, folder, publish, clean, log }) => {
    const site = await readSite(folder);
    const current = new Map((await api.listFiles()).filter(file => !isStatusFile(file)).map(file => [filePath({ ...file, path: file.path ?? '', extension: file.extension ?? '' }), file]));

    log(`Uploading ${site.length} files`);
    await inBatches(site, async file => {
        const at = filePath(file);
        try {
            const url = await api.upload(file);
            const payload = { name: file.name, extension: file.extension, path: file.path, url };
            const existing = current.get(at);
            await (existing ? api.update(existing.id, payload) : api.create(payload));
        } catch (error) {
            throw new Error(`${at}: ${error.message}`, { cause: error });
        }
    });

    const kept = new Set(site.map(filePath));
    const stale = clean ? [...current].filter(([at]) => !kept.has(at)).map(([, file]) => file.id) : [];
    for (let start = 0; start < stale.length; start += 100) {
        await api.remove(stale.slice(start, start + 100));
    }
    if (stale.length) {
        log(`Removed ${stale.length} old files`);
    }
    if (publish) {
        await api.publish().catch(error => {
            // Without an answer, the publish may have gone through.
            throw error.status ? error : new Error(`The files were uploaded, but BuildX did not confirm the publish. Check the app. ${error.message}`);
        });
        log('Published');
    } else {
        log('Draft updated, not published');
    }
    return { files: site.length, removed: stale.length, published: publish };
};
