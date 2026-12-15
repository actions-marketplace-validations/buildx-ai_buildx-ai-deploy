/** Sends the built folder to BuildX-AI. */
import { appendFile } from 'node:fs/promises';
import { deploy } from './deploy.mjs';
import { appApi, commandText, flag, input, report } from './inputs.mjs';

const write = async (file, line) => {
    if (process.env[file]) {
        await appendFile(process.env[file], `${line}\n`);
    }
};

let api;
try {
    api = appApi();
    const result = await deploy({
        api,
        folder: input('folder'),
        publish: flag('publish'),
        clean: flag('clean'),
        log: message => console.log(message),
    });
    await write('GITHUB_OUTPUT', `files=${result.files}`);
    await report(api, { status: result.published ? 'published' : 'draft' });
} catch (error) {
    console.log(`::error::${commandText(error.message)}`);
    if (api) {
        await report(api, { status: 'failed', message: error.message.slice(0, 300) });
    }
    process.exitCode = 1;
}
await write('GITHUB_STATE', 'reported=true');
