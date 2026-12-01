const { readFileSync, writeFileSync, copyFileSync } = require('node:fs');
const { join } = require('node:path');

const dist = process.argv[2];
if (!dist) throw new Error('Supply the signalling server dist directory');
const entry = join(dist, 'index.js');
const source = readFileSync(entry, 'utf8');
const original = 'const signallingServer = new lib_pixelstreamingsignalling_ue5_7_1.SignallingServer(serverOpts);';
const mountPoint = 'const shouldServerStart = options.serve || options.rest_api;';
if (!source.includes('mountJackcityQueue')) {
    if (!source.includes(original) || !source.includes(mountPoint)) {
        throw new Error('Unsupported signalling server entry point');
    }
    copyFileSync(entry, entry + '.before-jackcity-queue');
    writeFileSync(entry, source
        .replace(mountPoint, `let queueServer;
const mountJackcityQueue = require('./jackcity-queue.cjs').mountQueue(app, serverOpts, () => queueServer);
${mountPoint}`)
        .replace(original, `${original}
queueServer = signallingServer;
mountJackcityQueue(signallingServer);`));
}
copyFileSync(join(__dirname, 'queue.cjs'), join(dist, 'jackcity-queue.cjs'));
