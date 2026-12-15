/** Runs before the job's first step: shows in BuildX-AI that an update is on its way. */
import { appApi, commandText, report } from './inputs.mjs';

try {
    await report(appApi(), { status: 'running' });
} catch (error) {
    console.log(`::error::${commandText(error.message)}`);
    process.exitCode = 1;
}
