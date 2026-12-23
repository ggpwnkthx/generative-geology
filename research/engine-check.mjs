// Run with "node engine-check.mjs" and "bun engine-check.mjs", then compare the printed hashes.
import {createHash} from 'node:crypto';
const N=1000000;
let s=0x9e3779b9; const rnd=()=>{s=Math.imul(s^(s>>>15),0x85ebca6b);s=(s+0x6d2b79f5)|0;return (s>>>0)/4294967296};
const xs=new Float64Array(N);for(let i=0;i<N;i++)xs[i]=(rnd()-.5)*12;
const H=f=>{const o=new Float64Array(N);for(let i=0;i<N;i++)o[i]=f(xs[i],xs[(i+1)%N]);return createHash('sha256').update(new Uint8Array(o.buffer)).digest('hex').slice(0,16)};
// project-owned sine: + - * / % and floor only
const P=1.5707963267948966,PL=6.123233995736766e-17;
function sin(x){const k=Math.floor(x/P+.5);const r=(x-k*P)-k*PL,z=r*r;
 const a=r+r*z*(-1/6+z*(1/120+z*(-1/5040+z*(1/362880+z*(-1/39916800+z/6227020800)))));
 const c=1+z*(-.5+z*(1/24+z*(-1/720+z*(1/40320+z*(-1/3628800+z*(1/479001600))))));
 const q=((k%4)+4)%4;return q===0?a:q===1?c:q===2?-a:-c}
let e=0;for(const x of xs)e=Math.max(e,Math.abs(sin(x)-Math.sin(x)));
const t={'arithmetic + sqrt':(a,b)=>Math.sqrt(a*a+b*b)/(1+a*b*a*b),'own sine':a=>sin(a)};
for(const f of['sin','cos','tan','atan','exp','sinh','cbrt'])t['Math.'+f]=a=>Math[f](a);
t['Math.pow']=(a,b)=>Math.pow(Math.abs(a),b);t['Math.atan2']=(a,b)=>Math.atan2(a,b);t['Math.hypot']=(a,b)=>Math.hypot(a,b);t['Math.log']=a=>Math.log(Math.abs(a));
console.log(JSON.stringify({rt:process.versions.bun?'bun '+process.versions.bun:'node '+process.version,arch:process.arch,err:e,...Object.fromEntries(Object.entries(t).map(([k,f])=>[k,H(f)]))}));
