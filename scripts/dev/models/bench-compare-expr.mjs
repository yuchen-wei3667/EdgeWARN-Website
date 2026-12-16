import { performance } from 'node:perf_hooks';
import { parseExpr, evaluate } from '@edgewarn/web-utils/models';
const size = 2_000_000;
const a = new Float32Array(size).fill(3), b = new Float32Array(size).fill(2);
const balanced = depth => depth ? `(${balanced(depth-1)} + ${balanced(depth-1)})` : '(a - b)';
const expr = balanced(4); // 63 nodes
const ast = parseExpr(expr), start = performance.now();
const result = evaluate(ast,{a,b},size);
process.stdout.write(`${JSON.stringify({cells:size,nodes:63,ms:performance.now()-start,value:result.data[0],overflow:result.overflow})}\n`);
