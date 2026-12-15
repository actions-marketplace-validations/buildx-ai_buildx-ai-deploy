/** Runs last, only when the job failed or was cancelled. Says so in BuildX-AI, unless the deploy itself ran and already has. */
import { appApi, report } from './inputs.mjs';

if (process.env.STATE_reported !== 'true') {
    let api;
    try {
        api = appApi();
    } catch {
        // The first step has already said which input is wrong.
    }
    if (api) {
        await report(api, { status: 'failed', message: 'The build failed or was cancelled. The run on GitHub says why.' });
    }
}
