const fs=require('fs'),assert=require('assert');
const parts=[0,1,2,3].map(i=>require('./stage_a_'+i+'.json')),rows=parts.flatMap(p=>p.rows);
assert.equal(rows.length,432);parts.forEach(p=>assert.deepStrictEqual(p.meta,parts[0].meta));
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length,fmt=x=>x.toFixed(2),diff=(x,y)=>x.map((v,i)=>v-y[i]);
let state=173;
function stats(x){
 const boot=Array.from({length:20000},()=>mean(x.map(()=>x[(state=(Math.imul(state,1664525)+1013904223)>>>0)>>>29]))).sort((a,b)=>a-b);
 return [mean(x),boot[500],boot[19499],x.filter(v=>v>0).length,x.filter(v=>v<0).length,x.filter(v=>!v).length];
}
let out='# Stage A scheduled pilot\n\n',html='<meta charset="utf-8"><title>Stage A</title><style>body{font:16px system-ui;color:#153049;max-width:980px;margin:auto}td,th{padding:8px;text-align:center}section{display:flex;gap:20px}svg{background:#f5f7fa}</style><h1>Frozen v12 · Stage A</h1><p>Mean held-out accuracy (%) · eight paired seeds per cell. Curves show training accuracy per 16 presentations. Dashed line = chance.</p>';
const Ns=[128,256,512],colors=['#2960ac','#ae4b04','#00816d'];
for(const mode of ['fixed','matched']){
 const get=(N,K,arm='Full')=>rows.filter(r=>r.mode===mode&&r.K===K&&r.N===N&&r.arm===arm).sort((a,b)=>a.seed-b.seed);
 const acc=(...args)=>get(...args).map(r=>r.accuracy*100);
 const title=mode==='fixed'?'256 presentations':'32 presentations per association';
 html+='<h2>'+title+'</h2><table><tr><th>K / N</th>'+Ns.map((n,i)=>'<th style="color:'+colors[i]+'">'+n+'</th>').join('')+'</tr>';
 out+='\n## '+title+'\n\n|K|N|Full %|Median|≥80% lives|NoLearn %|Shuffle %|Wins NL / Sh|Rate %|Active %|Motor share %|Tie %|Selectivity|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 let curves='',d=[];
 for(let K of [2,8,32]){
 html+='<tr><th>'+K+'</th>';
 const T=get(128,K)[0].T;
 curves+='<div><h3>K = '+K+'</h3><svg width="300" height="185"><path d="M32 10V150H290 M32 80H290" stroke="#aaa" stroke-dasharray="4 3" fill="none"/><g font-size="11"><text x="2" y="15">100</text><text x="6" y="84">50</text><text x="12" y="150">0</text><text x="32" y="170">16</text><text x="260" y="170">'+T+'</text></g>';
 for(let [i,n] of Ns.entries()){
 const a=get(n,K),x=acc(n,K),y=acc(n,K,'NoLearn'),z=acc(n,K,'Shuffle'),m=mean(x),diag=f=>fmt(mean(a.map(r=>100*f(r.diag[4]))));
 for(let arm of ['Full','NoLearn','Shuffle']){
 const lives=get(n,K,arm);assert.deepStrictEqual(lives.map(r=>r.seed),parts[0].meta.seeds);
 lives.forEach((r,j)=>{assert.deepStrictEqual(r.cues,a[j].cues);assert(Number.isFinite(r.transmissions));assert.equal(r.curve.reduce((p,q)=>p+q)*2-T,r.reward);
 if(K===8)assert.deepStrictEqual({...r,mode:null,ms:null},{...rows.find(b=>b.mode!==mode&&b.seed===r.seed&&b.N===n&&b.K===8&&b.arm===arm),mode:null,ms:null})});
 }
 html+='<td style="background:hsl(168 52% '+(97-(m-50)*.62)+'%)">'+fmt(m)+'</td>';
 out+='|'+[K,n,fmt(m),fmt(mean([...x].sort((a,b)=>a-b).slice(3,5))),x.filter(v=>v>=80).length,fmt(mean(y)),fmt(mean(z)),[y,z].map(b=>diff(x,b).filter(v=>v>0).length).join(' / '),diag(t=>t.rate),diag(t=>t.active),diag(t=>t.concentration),diag(t=>t.ties/128),fmt(mean(a.map(r=>r.selectivity)))].join('|')+'|\n';
 curves+='<polyline stroke="'+colors[i]+'" stroke-width="2" fill="none" points="'+a[0].curve.map((_,j)=>[32+258*j/(T/16-1),150-140*mean(a.map(r=>r.curve[j]))/16].join(',')).join(' ')+'"/>';
 }
 curves+='</svg></div>';html+='</tr>';d.push(diff(acc(512,K),acc(256,K)));
 }
 html+='</table><section>'+curves+'</section>';
 out+='\n|512 minus 256|Mean pp|95% paired CI|W-L-T|\n|---|---|---|---|\n';
 [...d,diff(d[2],d[0])].forEach((x,i)=>{const s=stats(x);out+='|'+['K2','K8','K32','K32 minus K2'][i]+'|'+fmt(s[0])+'|'+s.slice(1,3).map(fmt).join(' to ')+'|'+s.slice(3).join('-')+'|\n'});
}
fs.writeFileSync('stage_a_results.md',out);fs.writeFileSync('stage_a.html',html);
console.log(out);
const free=[0,1,2,3].flatMap(i=>require('./stage_a_free_'+i+'.json').rows);
assert.equal(free.length,144);
assert(free.every(r=>r.nan===0&&r.clips===0));
let ext='\n## Free movement, two 1,500-tick rounds\n\n|K|N|Full reward|NoLearn|Shuffle|Wall %|Stuck %|\n|---|---|---|---|---|---|---|\n';
for(let k of [2,32]){
 const group=(n,arm='Full')=>free.filter(r=>r.K===k&&r.N===n&&r.arm===arm).sort((a,b)=>a.seed-b.seed);
 const score=(n,a)=>group(n,a).map(r=>r.score);
 for(let n of Ns)ext+='|'+[k,n,...['Full','NoLearn','Shuffle'].map(a=>fmt(mean(score(n,a)))),...['wall','stuck'].map(f=>fmt(mean(group(n).map(r=>r[f]))*100))].join('|')+'|\n';
}
for(let k of [2,32]){
 const y=n=>free.filter(r=>r.K===k&&r.N===n&&r.arm==='Full').sort((a,b)=>a.seed-b.seed).map(r=>r.score);
 const s=stats(diff(y(512),y(256)));ext+='\nK='+k+' reward difference (512 minus 256) '+fmt(s[0])+', 95% CI ['+s.slice(1,3).map(fmt).join(', ')+'], W-L-T '+s.slice(3).join('-')+'.\n';
}
ext+='\n## Additional scheduled contrasts in percentage points\n\n|Regime|K|N minus 128|Mean|95% CI|W-L-T|\n|---|---|---|---|---|---|\n';
for(let m of ['fixed','matched'])for(let k of [2,8,32])for(let n of [256,512]){
const a=N=>rows.filter(r=>r.mode===m&&r.K===k&&r.N===N&&r.arm==='Full').sort((a,b)=>a.seed-b.seed).map(r=>100*r.accuracy);
let s=stats(diff(a(n),a(128)));ext+='|'+[m,k,n,fmt(s[0]),s.slice(1,3).map(fmt).join(' to '),s.slice(3).join('-')].join('|')+'|\n';
}
fs.appendFileSync('stage_a_results.md',ext);console.log(ext);
