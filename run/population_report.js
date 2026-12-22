'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const seeds=Array.from({length:32},(_,i)=>46001+i);
const load=(dir,count)=>seeds.flatMap(seed=>{
 const {meta,rows}=require('./'+dir+'/'+seed+'.json');
 assert.deepStrictEqual(meta.seeds,seeds);assert.equal(meta.harness,hash(dir+'.js'));
 if(meta.suite)assert.equal(meta.suite,hash('univ_proof_suite.js'));
 if(seed===46001)for(const [f,h] of Object.entries(meta.engine))assert.equal(hash('../js/'+f),h);
 assert.equal(rows.length,count);assert(rows.every(r=>r.seed===seed));
 return rows;
});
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
const names={fixed:'Birth',interface:'Interface',stage:'Stage 1A',both:'Both donor',uniform:'Both fixed'};
const pop=load('population',10);
let text='# Population isolation · paired diagnostic tables\n\nAll means use 32 seeds. Early and late cover the first and last 64 training presentations. Test diagnostics use the 128 frozen presentations. Firing is spikes per 100 hidden neuron-substeps. Active is the percentage of hidden neurons firing at least once. Motor share is the percentage of all output spikes from the most active output.\n';
for(const N of [256,512]){
 text+='\n## N = '+N+'\n\n|Thresholds|Test %|Pass /32|Pass %|Early %|Late %|Firing|Active %|Motor share %|Ties %|\n|---|---|---|---|---|---|---|---|---|---|\n';
 const get=m=>pop.filter(r=>r.N===N&&r.mode===m);
 for(const [m,name] of Object.entries(names)){
 const a=get(m);assert.deepStrictEqual(a.map(r=>r.seed),seeds);
 for(const [i,r] of a.entries()){
 assert.deepStrictEqual(r.cues,get('fixed')[i].cues);assert(!r.pre.tick&&!r.pre.changed&&!r.pre.rewires);
 assert.equal(r.pre.iface,['fixed','stage'].includes(m)?0:-6);
 if(['fixed','interface'].includes(m))assert.equal(r.pre.s1a,0);
 if(m==='uniform')assert(Math.abs(r.pre.s1a+4.3)<.0001);
 assert.equal(r.diag[4].dw,0);
 }
 let p=a.filter(x=>x.accuracy>=.8).length;
 const quarter=i=>pct(a.map(r=>r.curve.slice(i,i+4).reduce((s,t)=>s+t)/64));
 text+='|'+[name,pct(a.map(r=>r.accuracy)),p,fmt(100*p/32),quarter(0),quarter(12),...['rate','active','concentration'].map(k=>pct(a.map(r=>r.diag[4][k]))),pct(a.map(r=>r.diag[4].ties/128))].join('|')+'|\n';
 }
 text+=header;
 const v=m=>get(m).map(r=>100*r.accuracy);
 for(const [a,b] of [['interface','fixed'],['stage','fixed'],['both','fixed'],['uniform','fixed'],['interface','stage'],['both','interface'],['uniform','interface'],['uniform','both']])text+=contrast(names[a]+' − '+names[b],delta(v(a),v(b)));
}
fs.writeFileSync('population_tables.md',text);
console.log(text);
if(process.argv.includes('--scheduled'))process.exit(0);
const dev=load('population_dev',18);
assert(dev.every(r=>r.nan===0&&r.clips===0&&r.rounds.length===8));
const modes=['fixed','interface','uniform'];
let report='# Development worlds · 32 paired seeds\n\nScores sum eight 1,500-tick rounds. H2 sums the last four. Original stkPct for Beacon is timeouts per 100 ticks. Stuck is movement under ten pixels over 30 ticks, excluding transitions between Beacon trials. Wall counts ticks with a contact signal. All percentages use all 12,000 ticks, firing and active use all hidden cells. Motor share is the maximum fraction of all output spikes.\n';
for(const world of ['bug','beacon']){
 const get=(n,m)=>dev.filter(r=>r.world===world&&r.N===n&&r.mode===m);
 const value=(n,m,k='score')=>get(n,m).map(r=>r[k]);
 report+='\n## '+world+'\n\n|N|Shift|Score|H2|Firing %|Active %|Motor share %|stkPct|Stuck %|Wall %|\n|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of [128,256,512])for(const m of modes){
 const group=get(n,m);assert.deepStrictEqual(group.map(r=>r.seed),seeds);
 for(const r of group)r.h2=r.rounds.slice(4).reduce((s,t)=>s+t.score,0);
 report+='|'+[n,names[m],...['score','h2','rate','active','concentration','stkPct','stuck','contact'].map(k=>fmt(mean(value(n,m,k))))].join('|')+'|\n';
 }
 report+=header.replace('Mean pp','Mean reward Δ');
 const dip=m=>delta(value(512,m),value(256,m));
 for(const n of [128,256,512])for(const [a,b] of [['interface','fixed'],['uniform','fixed'],['uniform','interface']])report+=contrast(n+' '+names[a]+' − '+names[b],delta(value(n,a),value(n,b)));
 for(const m of modes)report+=contrast(names[m]+' 512 − 256',dip(m));
 for(const m of modes.slice(1))report+=contrast(names[m]+' change in 512 − 256 gap',delta(dip(m),dip('fixed')));
 report+=header;
 for(const n of [128,256,512])for(const m of modes.slice(1))for(const k of ['stuck','contact'])report+=contrast(n+' '+names[m]+' − Birth '+k,delta(value(n,m,k),value(n,'fixed',k)));
}
fs.writeFileSync('population_dev_tables.md',report);
const cols=['seed','world','N','mode','score','h2','rate','active','concentration','stkPct','stuck','contact','pinned','nan','clips'];
fs.writeFileSync('population_dev.csv',cols.join(',')+'\n'+dev.map(r=>cols.map(k=>r[k]).join(',')).join('\n'));
console.log(report);
function intervalPanel(title,labels,limit,unit){
 const w=760,h=54+labels.length*38,at=x=>370+185*x/limit;
 let svg='<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="'+title+'">';
 const txt=(x,y,t,anchor='start')=>'<text x="'+x+'" y="'+y+'" font-size="14" text-anchor="'+anchor+'">'+t+'</text>';
 for(let j of [-limit,0,limit]){
 svg+='<path d="M'+at(j)+' 24V'+(h-12)+'" stroke="'+(j?'#dee5e7':'#53616e')+'" stroke-dasharray="3 3"/>'+txt(at(j),16,j,'middle');
 }
 labels.forEach(([name,s],i)=>{
 const y=46+38*i,c=s.lo>0?'#067469':s.hi<0?'#b94525':'#64748b';
 svg+=txt(0,y+5,name)+'<path stroke="'+c+'" stroke-width="3" d="M'+at(s.lo)+' '+y+'H'+at(s.hi)+'"/><circle fill="'+c+'" cx="'+at(s.avg)+'" cy="'+y+'" r="5"/>'+txt(584,y+5,fmt(s.avg)+' ['+fmt(s.lo)+', '+fmt(s.hi)+']');
 });
 return '<h2>'+title+'</h2><p>'+unit+'</p>'+svg+'</svg>';
}
let html='<meta charset="utf-8"><title>Threshold transfers · frozen v12</title><style>body{max-width:900px;margin:3% auto;padding:20px;color:#1d3449;font:16px/1.5 system-ui}h1,h2{line-height:1.2}h2{border-top:1px solid #bccad1;padding-top:22px}p{color:#41596c}svg{width:100%;font-family:system-ui;fill:#1d3449}</style><small>COMPUTELAB / UMSB v12 / 32 PAIRED SEEDS</small><h1>Which threshold shifts travel across tasks?</h1><p>Dots show mean change from birth thresholds. Lines show pointwise 95% paired bootstrap intervals. Green is above zero, rust below zero and grey includes zero. Higher scores are better.</p>';
let ix=0;
const test=[];
for(let n of [256,512]){
 for(let j=0;j<4;j++)test.push([n+' · '+summary[ix+j].label.split(' − ')[0],summary[ix+j]]);
 ix+=8;
}
html+=intervalPanel('Scheduled cue task',test,10,'Held-out accuracy change in percentage points. The first three conditions per size use donor thresholds.');
for(let world of ['Bug normal','Delayed Beacon']){
 const a=[];
 for(let n of [128,256,512]){
 for(let j=0;j<2;j++)a.push([n+' · '+(j?'Both fixed':'Interface'),summary[ix+j]]);
 ix+=3;
 }
 ix+=5+12;
 const lim=Math.ceil(Math.max(...a.flatMap(([,s])=>[Math.abs(s.lo),Math.abs(s.hi)]))/5)*5;
 html+=intervalPanel(world,a,lim,'Change in total reward over eight rounds. Both conditions use fixed thresholds at birth and normal learning thereafter.');
}
assert.equal(ix,summary.length);fs.writeFileSync('population.html',html);
