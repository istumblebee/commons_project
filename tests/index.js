// Lets `node --test tests/` work: Node 22 loads a folder's index.js instead of
// looking for tests in it. Runs every *.test.js here, in parallel processes.
// (`node --test` with no folder finds the same files by itself.)
const test = require('node:test'), fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');

const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
test('engine', { concurrency: Math.max(2, require('node:os').availableParallelism()) }, async t => {
    await Promise.all(fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).map(f => t.test(f, () => new Promise((ok, no) => {
        const p = spawn(process.execPath, ['--test', '--test-reporter=spec', path.join(__dirname, f)], { env });
        let out = '';
        p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
        p.on('close', code => code ? no(new Error('\n' + out)) : ok());
    }))));
});
