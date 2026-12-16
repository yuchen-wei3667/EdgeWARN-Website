/** Live NOAA verification for the fixed HRRR 2026-10-29 12Z +1h sample.
 * Run with node --import ./tests/setup.mjs scripts/dev/models/verify-derived-fetches-live.mjs
 * Transfers about 25 MB and writes /tmp/edgewarn-derived-live.json.
 */
import assert from 'node:assert/strict';
import { ModelJobRunner } from '../../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../../src/utils/models/messageCache.ts';
import { writeFile } from 'node:fs/promises';
const rows=[];
for (const fieldId of ['HRRR_LAPSE_700_500', 'HRRR_IVT']) {
 const messages=[], requests=[];
 const runner=new ModelJobRunner({post:m=>messages.push(m),cache:new ModelMessageCache({memoryBytes:100e6,maxBytes:0,maxAgeMs:0,storage:null}),fetch:async(url,init)=>{
  const response=await fetch(url,{...init,signal:AbortSignal.timeout(30000)});
  requests.push({url,range:new Headers(init?.headers).get('range'),status:response.status});
  return response;
 }});
 for(const [i,scenario] of ['cold','warm'].entries()){
  const start=requests.length, before=runner.stats.bytesFetched;
  await runner.handle({type:'decode',jobId:i+1,model:'hrrr',product:'mean',fieldId,initMs:Date.parse('2026-10-29T12:00:00Z'),minutes:60,level:2,tiles:[{tx:0,ty:0}]});
  const err=messages.find(m=>m.type==='error');assert.ok(!err,JSON.stringify(err));
  assert.ok(messages.some(m=>m.type==='done'&&m.jobId===i+1));
  const calls=requests.slice(start);
  rows.push({fieldId,scenario,requests:calls.length,inventories:calls.filter(c=>!c.range).length,ranges:calls.filter(c=>c.range).length,bodyBytes:runner.stats.bytesFetched-before,calls});
  process.stdout.write(JSON.stringify(rows.at(-1)) + '\n');
 }
}
await writeFile('/tmp/edgewarn-derived-live.json',JSON.stringify(rows,null,2)+'\n');
