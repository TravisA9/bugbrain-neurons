'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto');
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const all=Array.from({length:104},(_,i)=>44001+i),sub=all.slice(0,32),sizes=[128,256,512];
const db=new Map(),key=(...args)=>args.join('_');
const h=sha('replication.js');
for(const s of all){
 const {meta,rows}=JSON.parse(fs.readFileSync('replication/'+s+'.json'));
 assert.equal(meta.harness,h);assert.deepStrictEqual(meta.seeds,all);
 if(s===44001)for(let [f,v] of Object.entries(meta.engine))assert.equal(sha('../js/'+f),v);
 assert.equal(rows.length,s<=44032?34:6);
 for(const r of rows){
 assert.equal(r.seed,s);assert.equal(r.T,r.mode==='long'?1024:r.mode==='short'?64:256);
 const k=key(s,r.N,r.K,r.mode,r.arm);assert(!db.has(k));db.set(k,r);
 assert(r.accuracy>=0&&r.accuracy<=1&&r.diag[4].dw===0);
 assert.equal(r.curve.reduce((x,y)=>x+y)*2-r.T,r.reward);
 assert.deepStrictEqual(r.cues,rows.find(a=>a.K===r.K).cues);
 }
}
const cell=(n,k,m='fixed',a='Full',set=all)=>set.map(s=>db.get(key(s,n,k,m,a)));
const acc=(...args)=>cell(...args).map(x=>100*x.accuracy);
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
let out='# Targeted v12 replication · data tables\n\nAll intervals resample paired seeds 20,000 times. W-L-T compares the first condition to the second. Positive interaction means the advantage of 512 over 256 increases with demand. Failures are scores below 80%.\n\n## Fixed lifetime, 256 presentations\n'+header;
const gap=k=>delta(acc(512,k),acc(256,k));
out+=contrast('Primary interaction, K32 minus K2',delta(gap(32),gap(2)));
for(let k of [2,32])for(let [n,b] of [[512,256],[256,128],[512,128]])out+=contrast('K'+k+' · '+n+' minus '+b,delta(acc(n,k),acc(b,k)));
out+='\n|K|N|Mean %|Failures /104|Ties %|Strict errors %|Half-credit %|Active %|Firing %|Motor share %|Selectivity|\n|---|---|---|---|---|---|---|---|---|---|---|\n';
for(let k of [2,32])for(let n of sizes){
 let a=cell(n,k),diag=f=>pct(a.map(r=>f(r.diag[4])));
 out+='|'+[k,n,pct(a.map(x=>x.accuracy)),a.filter(x=>x.accuracy<.8).length,diag(d=>d.ties/128),pct(a.map(x=>x.strict/128)),pct(a.map(x=>x.half)),diag(d=>d.active),diag(d=>d.rate),diag(d=>d.concentration),fmt(mean(a.map(r=>r.selectivity)))].join('|')+'|\n';
}
const val=(n,k,m,a='Full')=>acc(n,k,m,a,sub);
out+='\n## First 32 seeds · mean held-out accuracy (%)\n\n|K|N|64|256|1,024|Blanks first|Blanks spaced|NoLearn 256|Shuffle 256|\n|---|---|---|---|---|---|---|---|---|\n';
for(let k of [2,32])for(let n of sizes){
 const v=(m,a)=>fmt(mean(val(n,k,m,a)));
 out+='|'+[k,n,...['short','fixed','long'].map(m=>v(m)),...['blocked','spaced'].map(m=>k===32&&n>128?v(m):'—'),v('fixed','NoLearn'),v('fixed','Shuffle')].join('|')+'|\n';
}
out+=header;
for(let k of [2,32])for(let n of sizes){
 const v=m=>val(n,k,m);
 out+=contrast('K'+k+' N'+n+' · 1024 minus 256',delta(v('long'),v('fixed')));
 if(k===32&&n>128)for(let m of ['blocked','spaced']){
 out+=contrast('N'+n+' · '+m+' minus 256',delta(v(m),v('fixed')));
 out+=contrast('N'+n+' · 1024 minus '+m,delta(v('long'),v(m)));
 }
}
for(let m of ['short','fixed','long'])for(let k of [2,32])out+=contrast(m+' K'+k+' · 512 minus 256',delta(val(512,k,m),val(256,k,m)));
for(let n of sizes)for(let k of [2,32])for(let a of ['NoLearn','Shuffle'])out+=contrast('K'+k+' N'+n+' · Full minus '+a,delta(val(n,k,'fixed'),val(n,k,'fixed',a)));
fs.writeFileSync('replication_tables.md',out);
const columns=['seed','N','K','mode','arm','T','accuracy','strict','half','reward','selectivity'];
fs.writeFileSync('replication_lives.csv',columns.join(',')+',ties,rate,active,concentration\n'+[...db.values()].map(r=>[...columns.map(f=>r[f]),...['ties','rate','active','concentration'].map(f=>r.diag[4][f])].join(',')).join('\n'));
console.log(db.size,'verified records');console.log(out.split('K2 N128 · Full')[0]);
const colors=['#247078','#97501a','#534897'];
function plot(k){
 const y=v=>215-(v-40)*3;
 const label=(x,y,t,c='#263847',anchor='middle')=>'<text font-size="12" x="'+x+'" y="'+y+'" fill="'+c+'" text-anchor="'+anchor+'">'+t+'</text>';
 let svg='<svg viewBox="0 0 440 270" role="img" aria-label="Held-out accuracy by training budget for '+k+' cues">';
 for(let v of [40,60,80,100])svg+='<path d="M40 '+y(v)+'h292" stroke="#ccd7dd"/>'+label(34,y(v)+4,v+'%','#475563','end');
 const names=['short','fixed','long'];
 names.forEach((m,i)=>svg+=label(48+i*138,240,[64,256,1024][i]));
 svg+=label(185,262,'Training presentations');
 let last=[];
 sizes.forEach((n,j)=>{
 const pts=names.map((m,i)=>[48+i*138,y(mean(val(n,k,m)))]);
 svg+='<polyline fill="none" stroke-width="2.5" stroke="'+colors[j]+'" points="'+pts.map(p=>p.join(',')).join(' ')+'"/>';
 for(let [x,z] of pts)svg+='<circle fill="'+colors[j]+'" cx="'+x+'" cy="'+z+'" r="4"><title>'+n+' neurons, '+fmt((215-z)/3+40)+'%</title></circle>';
 last.push({n,j,y:pts[2][1]});
 });
 let prev=6;
 for(let p of last.sort((a,b)=>a.y-b.y)){prev=Math.max(prev+16,p.y);svg+='<path d="M329 '+p.y+'L346 '+prev+'" stroke="'+colors[p.j]+'"/>'+label(350,prev+4,p.n+' · '+fmt((215-p.y)/3+40)+'%',colors[p.j],'start')}
 return svg+'</svg>';
}
let page='<meta charset="utf-8"><title>Brain size and practice · v12</title><style>body{max-width:1000px;margin:4% auto;padding:0 18px;color:#203545;font:16px/1.5 system-ui}h1,h2{line-height:1.16}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:18px}article{background:#f5f8fa;padding:12px}table{width:100%;border-collapse:collapse}th,td{padding:8px;border-bottom:1px solid #d4dce2;text-align:right}th:first-child,td:first-child{text-align:left}small{color:#47636e}svg{width:100%}</style><small>COMPUTELAB / FROZEN UMSB v12</small><h1>Brain size and practice</h1><h2>Same 256 presentations · 104 paired seeds</h2><table><tr><th>Associations</th><th>128 neurons</th><th>256 neurons</th><th>512 neurons</th></tr>';
for(let k of [2,32])page+='<tr><td>'+k+'</td>'+sizes.map(n=>'<td>'+fmt(mean(acc(n,k)))+'%</td>').join('')+'</tr>';
page+='</table><p>Mean held-out accuracy. Each seed receives 128 balanced test presentations with learning disabled.</p><table><tr><th>Paired comparison</th><th>Points</th><th>95% interval</th></tr>';
for(let i of [1,4,0]){let r=summary[i];page+='<tr><td>'+r.label+'</td><td>'+fmt(r.avg)+'</td><td>'+fmt(r.lo)+' to '+fmt(r.hi)+'</td></tr>'}
page+='</table><h2>Training budget · first 32 paired seeds</h2><section>'+[2,32].map(k=>'<article><b>'+k+' associations</b>'+plot(k)+'</article>').join('')+'</section><p>Labels show neuron count and final accuracy. Each step quadruples training. These curves use the same 32 seeds at all three checkpoints.</p>';
page+='<h2>Same elapsed time · 32 associations</h2><table><tr><th>Training schedule</th><th>256 neurons</th><th>512 neurons</th></tr>';
for(let [m,l] of [['blocked','768 blanks then 256 cues'],['spaced','3 blanks before each of 256 cues'],['long','1,024 cues']])page+='<tr><td>'+l+'</td>'+[256,512].map(n=>'<td>'+fmt(mean(val(n,32,m)))+'%</td>').join('')+'</tr>';
fs.writeFileSync('replication.html',page+'</table>');
let extra='\n## Additional exploratory comparisons\n'+header;
extra+=contrast('256 minus 128, hard minus easy',delta(delta(acc(256,32),acc(128,32)),delta(acc(256,2),acc(128,2))));
for(const n of [256,512])extra+=contrast('K32 N'+n+' · blanks first minus spaced',delta(val(n,32,'blocked'),val(n,32,'spaced')));
extra+=contrast('K32 long · 512 minus 256, fraction reaching 80%',delta(...[512,256].map(n=>val(n,32,'long').map(x=>100*+(x>=80)))));
extra+='\n|K|N|Budget|Lives ≥80% /32|Mean rewires|Ties %|Strict errors %|\n|---|---|---|---|---|---|---|\n';
for(let k of [2,32])for(let n of sizes)for(let m of ['short','fixed','blocked','spaced','long']){
 if((k===2||n===128)&&['blocked','spaced'].includes(m))continue;
 let a=cell(n,k,m,'Full',sub);
 extra+='|'+[k,n,m,a.filter(x=>x.accuracy>=.8).length,fmt(mean(a.map(x=>x.diag[4].rewired))),pct(a.map(x=>x.diag[4].ties/128)),pct(a.map(x=>x.strict/128))].join('|')+'|\n';
}
fs.appendFileSync('replication_tables.md',extra);
