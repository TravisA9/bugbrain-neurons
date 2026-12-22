'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto');
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const seeds=Array.from({length:32},(_,i)=>45001+i),rows=[];
const names={fixed:'Immediate',b64:'64 blanks',b256:'256 blanks',blocked:'Warm',off:'Plasticity off',reset:'Threshold reset',transfer:'Threshold transfer',clock:'Clock only',silent:'No motor bias'};
for(const seed of seeds){
 const x=require('./readiness/'+seed+'.json');
 assert.deepStrictEqual(x.meta.seeds,seeds);assert.equal(x.meta.harness,sha('readiness.js'));
 if(seed===45001)for(const [f,h] of Object.entries(x.meta.engine))assert.equal(sha('../js/'+f),h);
 assert.equal(x.rows.length,18);
 for(const r of x.rows){assert.equal(r.seed,seed);assert.deepStrictEqual(r.cues,x.rows[0].cues);assert.equal(r.diag[4].dw,0);assert.equal(r.T,256);rows.push(r)}
}
const delta=(x,y)=>x.map((v,i)=>v-y[i]),mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const fmt=x=>x.toFixed(2),pct=x=>fmt(mean(x)*100);
const summary=[];
function contrast(label,x){
 let state=45373;
 function rand(){let t=state+=0x6D2B79F5;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296}
 const b=new Float64Array(20000);
 for(let i=0;i<b.length;i++){let v=0;for(let j=0;j<x.length;j++)v+=x[Math.floor(rand()*x.length)];b[i]=v/x.length}
 b.sort();let w=x.filter(v=>v>0).length,l=x.filter(v=>v<0).length;
 let s={label,n:x.length,avg:mean(x),lo:b[500],hi:b[19499],w,l,t:x.length-w-l};summary.push(s);
 return '|'+[label,x.length,fmt(s.avg),fmt(s.lo)+' to '+fmt(s.hi),[w,l,s.t].join('-')].join('|')+'|\n';
}
const header='\n|Contrast|Seeds|Mean pp|95% interval|W-L-T|\n|---|---:|---:|---:|---:|\n';
let out='# Readiness controls · frozen v12\n\nEach row averages 32 paired seeds. Training columns show first and last 64 presentations. Test uses 128 balanced presentations with learning disabled.\n';
for(let n of [256,512]){
 const g=m=>rows.filter(r=>r.N===n&&r.mode===m);
 const acc=m=>g(m).map(r=>100*r.accuracy);
 out+='\n## '+n+' neurons\n\n|Condition|Test %|Early %|Late %|Ties %|Strict error %|Active %|Firing %|Motor share %|\n|---|---|---|---|---|---|---|---|---|\n';
 for(let [m,label] of Object.entries(names)){
 const a=g(m);assert.deepStrictEqual(a.map(r=>r.seed),seeds);
 const quarter=i=>pct(a.map(r=>r.curve.slice(i,i+4).reduce((v,b)=>v+b,0)/64));
 out+='|'+[label,fmt(mean(acc(m))),quarter(0),quarter(12),pct(a.map(r=>r.diag[4].ties/128)),pct(a.map(r=>r.strict/128)),...['active','rate','concentration'].map(f=>pct(a.map(r=>r.diag[4][f])))].join('|')+'|\n';
 }
 out+=header;
 for(const [a,b] of [['blocked','fixed'],['blocked','off'],['blocked','reset'],['transfer','fixed'],['clock','fixed'],['blocked','silent'],['b64','fixed'],['b256','fixed'],['blocked','b256'],['blocked','transfer'],['reset','fixed'],['off','fixed']]){
 out+=contrast(names[a]+' − '+names[b],delta(acc(a),acc(b)));
 }
 out+='\nPre-cue observations after intervention. Thresholds are mean shifts from birth in mV. Motor columns count spikes over the whole lead-in.\n\n|Condition|Ticks|Assoc|S1A|Interface|Motor|Changed weights|Rewires|Hidden spikes|Blank active %|L|R|\n|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(let [m,label] of Object.entries(names)){
 let a=g(m).map(r=>r.pre),v=f=>fmt(mean(a.map(f)));
 out+='|'+[label,a[0].tick,...['assoc','s1a','iface','motor','changed','rewires','spikes'].map(f=>v(p=>p[f])),pct(a.map(p=>p.active)),v(p=>p.motorBlank[0]),v(p=>p.motorBlank[1])].join('|')+'|\n';
 }
}
fs.writeFileSync('readiness_tables.md',out);fs.writeFileSync('readiness_intervals.json',JSON.stringify(summary,null,2));
console.log(rows.length);
