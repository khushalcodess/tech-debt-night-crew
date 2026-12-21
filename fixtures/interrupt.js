// Offline test child: pause at a durable boundary until the test kills this process.
import { writeFileSync } from 'node:fs';
import { createCrew } from '../src/omega/crew.js';

const dir = process.cwd();
const record = {};

const model = {
  id: 'crew',
  supports: ['text'],
  generate: async () => ({ content: 'A' })
};

const decide = createCrew(dir, model, () => {
  if (record.checkpoint?.nextNodeIds.includes('final')) {
    writeFileSync('checkpoint.json', JSON.stringify(record), {
      flush: true
    });

    process.send('ready');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
  }
});

await decide('scout', { candidates: ['A'] }, record);