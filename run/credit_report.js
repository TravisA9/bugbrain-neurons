'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sizes=[128,256,512],modes=['base','elastic','dense'],arms=['Full','NoLearn','Shuffle'],seeds=Array.from({length:16},(_,i)=>50001+i);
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
const csv=f=>{const [h,...rows]=fs.readFileSync(f,'utf8').trim().split(/\r?\n/);return rows.map(r=>Object.fromEntries(r.split(',').map((v,i)=>[h.split(',')[i],isNaN(+v)?v:+v])))};
const write=(f,rows,cols=Object.keys(rows[0]))=>fs.writeFileSync(f,cols.join(',')+'\n'+rows.map(r=>cols.map(k=>r[k]??'').join(',')).join('\n'));
const raw=require('./univ_proof_v12_results.json').rows;
const h=header.replace('Mean pp','Mean change');
const sum=x=>x.reduce((s,v)=>s+v,0);
const finite=x=>x.filter(Number.isFinite);
const median=a=>{const b=finite(a).sort((a,b)=>a-b);return b.length?(b[Math.floor((b.length-1)/2)]+b[Math.floor(b.length/2)])/2:null};
const m=x=>fmt(mean(finite(x)));
const ratio=(a,b)=>b?100*a/b:null;
let past='# Paired checks on earlier development records\n\n';
const archive=['population_dev.csv','settling.csv','motor_safety.csv'].flatMap(f=>csv(f).filter(r=>r.mode==='fixed'||r.mode==='birth'||r.gain===0));
for(const world of ['bug','beacon']){
 const get=tag=>raw.filter(r=>r.tag===tag).sort((a,b)=>a.seed-b.seed);
 const base=n=>get('P3_scale_'+world+'_N'+n);
 const groups=sizes.map(n=>base(n).concat(archive.filter(r=>r.world===world&&r.N===n)).sort((a,b)=>a.seed-b.seed));
 const ids=groups[0].map(r=>r.seed);assert.equal(new Set(ids).size,96);
 for(const g of groups)assert.deepStrictEqual(g.map(r=>r.seed),ids);
 const lists=groups.map(g=>g.map(r=>r.score));
 past+='\n## '+world+' · 96 paired seeds, 128/256/512 means '+lists.map(m).join(' / ')+'\n'+h;
 for(const i of [1,2])past+=contrast(world+' '+sizes[i]+' minus '+sizes[i-1],delta(lists[i],lists[i-1]));
 for(const arm of ['noLearn','shuffle']){
 const g=get((world==='bug'?'P2_ctrl_normal_':'P5_task_delayed_beacon_')+arm);
 assert.deepStrictEqual(g.map(r=>r.seed),base(256).map(r=>r.seed));
 past+=contrast('N256 original minus '+arm,delta(base(256).map(r=>r.score),g.map(r=>r.score)));
 }
}
const pilot=[0,1,2,3].flatMap(i=>require('./stage_a_'+i+'.json').rows).filter(r=>r.K===8&&r.mode==='fixed').sort((a,b)=>a.seed-b.seed);
past+='\n## K8 · 8 pilot seeds\n'+h;
for(const n of sizes)for(const a of ['NoLearn','Shuffle']){
 const score=arm=>pilot.filter(t=>t.N===n&&t.arm===arm).map(t=>100*t.accuracy);
 past+=contrast(n+' Full minus '+a,delta(score('Full'),score(a)));
}
fs.writeFileSync('credit_history.md',past);console.log(past);
if(process.argv.includes('--history'))process.exit(0);
const data=seeds.flatMap(seed=>modes.flatMap(mode=>{
 const {meta,rows}=require('./hex_credit/'+seed+'_'+mode+'.json');
 assert.equal(meta.hash,sha('hex_credit.js'));assert.deepStrictEqual(meta.seeds,seeds);
 for(const [f,v] of Object.entries(meta.engine))assert.equal(sha('../js/'+f),v);
 assert.equal(rows.length,9);
 for(const r of rows){
 assert(r.seed===seed&&r.mode===mode&&!r.nan&&!r.clips&&r.err<1e-6);
 assert.equal(r.rounds.length,8);assert.equal(r.food+r.hazard,r.lags.flat().length);
 assert.equal(r.fast,.55);assert(Math.abs(r.slow-Math.exp(-1/24))<1e-9);
 assert(Math.abs(r.score-(r.zeroCost-(mode==='elastic'?0:2.4*r.wall)))<1e-6);
 r.contacts=r.food+r.hazard;r.share=ratio(r.food,r.contacts);
 for(let i=0;i<2;i++){
 const g=r.rounds.slice(i*4,i*4+4),f=sum(g.map(x=>x.food)),b=sum(g.map(x=>x.hazard));
 r['share'+i]=ratio(f,f+b);r['net'+i]=f-b;
 }
 for(const [i,x] of r.alignment.entries()){
 r['align'+i]=ratio(x.dot,x.abs);r['action'+i]=ratio(x.actions,x.force);
 }
 }
 return rows;
}));
const cell=(mode,N,arm='Full')=>{
 const g=data.filter(r=>r.mode===mode&&r.N===N&&r.arm===arm);assert.deepStrictEqual(g.map(r=>r.seed),seeds);return g;
};
const v=(a,k)=>a.map(r=>r[k]);
const paired=(label,a,b,k,j=k)=>{const d=a.flatMap((r,i)=>Number.isFinite(r[k])&&Number.isFinite(b[i][j])?[r[k]-b[i][j]]:[]);return d.length?contrast(label+' '+k,d):''};
const cols=['mode','N','arm','seed','food','hazard','contacts','share','zeroCost','score','wall','stuck','share0','share1','net0','net1',...Array.from({length:4},(_,i)=>['align'+i,'action'+i]).flat()];
write('credit_lives.csv',data,cols);
const rounds=[];
let out='# Development foraging · all 16 paired seeds\n\nShares in descriptive rows pool encounters. Paired comparisons weight seeds equally, omit undefined shares, and resample whole seed pairs 20,000 times. S0 = food minus hazards. Early and late are rounds 1–4 and 5–8. Intervals are pointwise 95% percentiles.\n';
let curve='# Round-level performance\n\nEach cell shows pooled percent food / mean net food per life. Counts include zero-contact rounds. Exact denominators are in credit_rounds.csv.\n';
for(const mode of modes){
 out+='\n## '+mode+'\n\n|N|Arm|Contacts|Food %|S0|Score|Wall %|Early %|Late %|Early S0|Late S0|\n|---|---|---|---|---|---|---|---|---|---|\n';
 curve+='\n## '+mode+'\n\n|N|Arm|1|2|3|4|5|6|7|8|\n|---|---|---|---|---|---|---|---|---|---|\n';
 for(const N of sizes)for(const arm of arms){
 const g=cell(mode,N,arm),points=[];
 for(let j=0;j<8;j++){
 const rs=g.map(r=>r.rounds[j]),food=sum(v(rs,'food')),hazard=sum(v(rs,'hazard')),share=ratio(food,food+hazard),net=(food-hazard)/16;
 rounds.push({mode,N,arm,round:j+1,food,hazard,share,net});
 points.push((share===null?'—':fmt(share))+' / '+fmt(net));
 }
 const half=i=>{const s=rounds.slice(-8).slice(4*i,4*i+4),f=sum(v(s,'food'));return fmt(ratio(f,f+sum(v(s,'hazard'))))};
 out+='|'+[N,arm,m(v(g,'contacts')),fmt(ratio(sum(v(g,'food')),sum(v(g,'contacts')))),m(v(g,'zeroCost')),m(v(g,'score')),m(v(g,'wall')),half(0),half(1),m(v(g,'net0')),m(v(g,'net1'))].join('|')+'|\n';
 curve+='|'+[N,arm,...points].join('|')+'|\n';
 }
 out+=h;
 for(const n of sizes){
 const a=cell(mode,n);
 out+=paired(n+' Full late − early',a,a,'share1','share0')+paired(n+' Full late − early',a,a,'net1','net0');
 for(const arm of arms.slice(1))for(const k of ['share','zeroCost','score'])out+=paired(n+' Full − '+arm,a,cell(mode,n,arm),k);
 if(mode!=='base')for(const k of ['contacts','share','zeroCost','wall'])out+=paired(n+' Full − base world',a,cell('base',n),k);
 }
 for(const k of ['share','zeroCost','score'])out+=paired('Full 512 minus 256',cell(mode,512),cell(mode,256),k);
}
write('credit_rounds.csv',rounds);fs.writeFileSync('credit_curves.md',curve);fs.writeFileSync('credit_tables.md',out);
let timing='# Latency to contact · observed ticks\n\nFirst = first visible win in any same-class sector after spawn. Recent = current continuous visibility across sectors. Medians exclude missing lags, including targets occluded at contact for Recent. At start counts contacts whose target was visible on the very first tick at threshold 4. The 24-tick comparison is one slow time constant.\n\n|World|N|Arm|Item|Cutoff|Contacts|Seen|Visible at hit|First median|Recent median|First ≤24 %|Recent ≤24 %|At start (4)|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
const timingRows=[];
let align='# Motor update alignment\n\nValues are seed means of normalized signed projections ×100. Positive favors the requested action. A dash denotes no measurable update. Early approach excludes contact with the tracked target. Contact covers the final closing tick. RMS values refer to the decayed traces available on contact.\n';
const alignment=[];
for(const mode of modes){
 align+='\n## '+mode+'\n\n|N|Arm|Food approach|Food hit|Hazard approach|Hazard hit|Food thrust|Hazard thrust|Food fast RMS|Food slow RMS|Haz fast RMS|Haz slow RMS|\n|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const arm of arms){
 const a=cell(mode,n,arm),all=a.flatMap(r=>r.lags.flat());
 for(const kind of [0,1,2])for(const z of [0,1]){
 const g=all.filter(r=>kind===2||r.kind===kind),first=finite(g.map(x=>x.first[z])),last=finite(g.map(x=>x.recent[z]));
 const row={mode,n,arm,kind:['Food','Hazard','Both'][kind],cut:z?8:4,contacts:g.length,seen:first.length,visible:last.length,first:median(first),recent:median(last),first24:ratio(first.filter(x=>x<=24).length,first.length),recent24:ratio(last.filter(x=>x<=24).length,last.length),atStart:g.filter(x=>x.atStart).length};
 timingRows.push(row);
 timing+='|'+Object.values(row).map(x=>x===null?'—':typeof x==='number'&&!Number.isInteger(x)?fmt(x):x).join('|')+'|\n';
 }
 const metric=k=>finite(v(a,k)).length?m(v(a,k)):'—';
 const energy=(idx,k)=>Math.sqrt(sum(a.map(r=>r.alignment[idx][k]))/sum(a.map(r=>r.alignment[idx].samples))).toFixed(4);
 align+='|'+[n,arm,...['align0','align1','align2','align3','action0','action2'].map(metric),energy(1,'fast'),energy(1,'slow'),energy(3,'fast'),energy(3,'slow')].join('|')+'|\n';
 for(const r of a)for(const [i,x] of r.alignment.entries())alignment.push({mode,n,arm,seed:r.seed,group:['foodApproach','foodHit','hazardApproach','hazardHit'][i],...x,projectedUpdate:r['align'+i],projectedThrust:r['action'+i]});
 }
 align+=h;
 for(const n of sizes)for(const k of ['align0','align1','align2','align3','action0','action2']){
 const a=cell(mode,n),b=cell(mode,n,'Shuffle'),x=finite(v(a,k));
 if(x.length)align+=contrast(n+' Full '+k+' vs zero',x);
 align+=paired(n+' Full − Shuffle',a,b,k);
 }
}
write('credit_latency.csv',timingRows);write('credit_alignment.csv',alignment);
fs.writeFileSync('credit_latency.md',timing);fs.writeFileSync('credit_alignment.md',align);
const pooled=(mode,arm)=>seeds.map((seed,i)=>{
 const g=sizes.map(n=>cell(mode,n,arm)[i]),a=g.flatMap(r=>r.rounds.slice(0,4)),b=g.flatMap(r=>r.rounds.slice(4));
 const share=x=>ratio(sum(v(x,'food')),sum(v(x,'food'))+sum(v(x,'hazard')));
 const total=x=>sum(v(x,'food'))-sum(v(x,'hazard'));
 return {seed,share:share([...a,...b]),early:share(a),late:share(b),net:(total(a)+total(b))/3,firstNet:total(a)/3,lastNet:total(b)/3,contacts:mean(v(g,'contacts')),...Object.fromEntries(['align0','align1','align2','align3','action0','action2'].map(k=>[k,mean(finite(v(g,k)))]))};
});
let joint='# Across sizes · exploratory seed-clustered summary\n\nFor each of 16 seeds pool contacts across three sizes for shares, average counts per life and average alignment indices over sizes. Intervals resample the 16 seeds, never the 48 lives.\n';
for(const mode of modes){
 const a=pooled(mode,'Full');
 joint+='\n## '+mode+' · mean contacts '+m(v(a,'contacts'))+', share '+m(v(a,'share'))+'%, early '+m(v(a,'early'))+'%, late '+m(v(a,'late'))+'%, net '+m(v(a,'net'))+'\n'+h;
 joint+=paired('late − early',a,a,'late','early')+paired('late − early',a,a,'lastNet','firstNet');
 for(const arm of arms.slice(1))for(const k of ['share','net'])joint+=paired('Full − '+arm,a,pooled(mode,arm),k);
 for(const k of ['align0','align1','align2','align3','action0','action2']){
 joint+=contrast('Full '+k+' vs zero',finite(v(a,k)))+paired('Full − Shuffle',a,pooled(mode,'Shuffle'),k);
 }
 if(mode!=='base')for(const k of ['contacts','share','net'])joint+=paired('Full − base',a,pooled('base','Full'),k);
}
fs.writeFileSync('credit_pooled.md',joint);fs.writeFileSync('credit_intervals.json',JSON.stringify(summary,null,2));
console.log('Checked '+data.length+' lives, '+sum(v(data,'contacts'))+' contacts');

