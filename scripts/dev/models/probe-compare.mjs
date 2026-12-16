/** Read-only live-bucket smoke: node --import ./tests/setup.mjs scripts/dev/models/probe-compare.mjs --a model:product:field --b model:product:field --expr 'a - b' --init 2026-10-25T00:00Z --minutes 360 */
import { parseArgs } from 'node:util';
import { ModelJobRunner } from '../../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../../src/utils/models/messageCache.ts';
import { fromHalf } from '@edgewarn/web-utils/grib2';
const { values } = parseArgs({ options: { a: {type:'string'}, b: {type:'string'}, expr: {type:'string',default:'a - b'}, init: {type:'string'}, minutes: {type:'string',default:'360'} } });
const initMs = Date.parse(values.init), minutes = Number(values.minutes);
if (!values.a || !values.b || !Number.isFinite(initMs) || !Number.isFinite(minutes)) throw new Error('Supply --a, --b and --init; times must be finite');
const operands = ['a','b'].map(id => {
    const [model,product,fieldId] = values[id].split(':');
    return { id,model,product,fieldId,samples:[{initMs,minutes,weight:1}] };
});
const runner = new ModelJobRunner({cache:new ModelMessageCache({ memoryBytes: 16e6, maxBytes:0, maxAgeMs:0, storage:null }),post:message => {
    if (message.type === 'error') { process.exitCode = 1; console.error(message); }
    if (message.type === 'done') process.stdout.write(`${JSON.stringify(message,null,2)}\n`);
    if (message.type === 'tile') {
        const data = new Uint16Array(message.data);
        let min = Infinity, max = -Infinity, sum = 0, count = 0;
        for (const half of data) { const value = fromHalf(half); if (Number.isFinite(value)) { min = Math.min(min,value); max = Math.max(max,value); sum += value; count++; } }
        process.stdout.write(`${JSON.stringify({tile:message.key,min,max,mean:count ? sum/count : null,coverage:count/data.length})}\n`);
    }
}});
await runner.handle({type:'decode',jobId:1,model:operands[0].model,product:'mean',fieldId:'cmp~probe',initMs:initMs+minutes*60000,minutes:0,level:1,tiles:[{tx:0,ty:0}],compare:{v:1,expr:values.expr,reference:operands[0].model,alignment:'native',operands}});
