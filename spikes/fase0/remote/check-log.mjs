// Task 7: prints how many times the service token appears in server.log (expected: 0).
import { readFileSync } from 'node:fs';

const { token } = JSON.parse(readFileSync('server.json', 'utf8'));
const log = readFileSync('server.log', 'utf8');
console.log(log.split(token).length - 1);
