// Offline test child: pause at a durable boundary until the test kills this process.
import { writeFileSync } from 'node:fs';
import { createCrew } from '../src/omega/crew.js';

const [, , dir, file] = process.argv;
const record = {};
const decide = createCrew(dir, { model: 'fixture', baseUrl: 'https://example.invalid',
  fetch: async () => new Response('data: {"choices":[{"index":0,"delta":{"content":"A"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } }) }, () => {
  if (record.checkpoint?.nextNodeIds.includes('final')) {
    writeFileSync(file, JSON.stringify(record), { flush: true });
    process.send('ready');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
  }
});
await decide('scout', { candidates: ['A'] }, record);
