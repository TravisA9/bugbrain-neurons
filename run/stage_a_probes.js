'use strict';
const fs=require('fs'),assert=require('assert'),path=require('path');
const file=path.resolve('stage_a.js');
const code=fs.readFileSync(file,'utf8').split("if(process.argv.includes('--diag'))")[0]
.replace('function trial(c,i,evalOnly){','const probes=[];function trial(c,i,evalOnly){')
.replace('correct+=+hit;',`if(evalOnly){
 const margin=(2*(c%2)-1)*diff;
 const rate=(2*(c%2)-1)*(net.rate(o+1)-net.rate(o));
 probes.push({margin,rate,hit:+hit});
 }correct+=+hit;`)
.replace('return {transmissions','return {probes,transmissions');
const run=new Function('require','__filename','__dirname',code+';return run;')(require,file,__dirname);
const archived=[0,1,2,3].flatMap(i=>require('./stage_a_'+i+'.json').rows);
const rows=[];
for(const r of archived.filter(a=>a.arm==='Full'&&a.K!==8)){
 const {seed,N,K,mode,arm}=r;
 const x=run(seed,N,K,mode,arm);
 assert.equal(x.accuracy,r.accuracy);assert.deepStrictEqual(x.diag,r.diag);
 const p=x.probes,score=m=>m>0?1:m<0?0:.5;
 const pct=f=>100*p.reduce((s,v)=>s+f(v),0)/p.length;
 rows.push({seed,N,K,mode,original:100*r.accuracy,half:pct(v=>score(v.margin)),rate:pct(v=>score(v.rate)),ties:pct(v=>+(v.margin===0)),errors:pct(v=>+(v.margin<0)),early:p.slice(0,32).reduce((s,v)=>s+v.hit,0)*100/32,late:p.slice(-32).reduce((s,v)=>s+v.hit,0)*100/32,probes:p});
}
fs.writeFileSync('stage_a_probes.json',JSON.stringify(rows));
