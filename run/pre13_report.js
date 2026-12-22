'use strict';
const fs=require('fs'),crypto=require('crypto'),assert=require('assert');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sizes=[128,256,512],seeds=Array.from({length:32},(_,i)=>47001+i);
function read(dir,num,arms){
 const ids=seeds.slice(0,num);
 const rows=ids.flatMap(s=>{
 const {meta,rows}=require('./'+dir+'/'+s+'.json');
 assert.deepStrictEqual(meta.seeds,ids);assert.equal(rows.length,arms);
 if(dir==='hex_dev')assert.equal(hash('hex_dev.js'),meta.hash);
 else for(const [f,h] of Object.entries(meta.files))assert.equal(hash(f),h);
 for(const [f,h] of Object.entries(meta.engine))assert.equal(hash('../js/'+f),h);
 for(const r of rows){
 assert.equal(s,r.seed);
 if(r.world==='K32'){
 assert.equal(r.T,256);assert.equal(r.diag[4].dw,0);
 assert.deepStrictEqual(r.cues,rows[0].cues);
 r.score=100*r.accuracy;r.rate=100*r.diag[4].rate;r.active=100*r.diag[4].active;r.concentration=100*r.diag[4].concentration;
 r.early=r.curve.slice(0,4).reduce((a,b)=>a+b)*100/64;r.late=r.curve.slice(-4).reduce((a,b)=>a+b)*100/64;
 }else{assert.equal(r.rounds.length,8);r.h2=r.rounds.slice(4).reduce((a,b)=>a+b.score,0)}
 assert([r.score,r.rate,r.active,r.concentration].every(Number.isFinite));
 }
 return rows;
 });
 return rows;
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
function writecsv(file,rows,cols){fs.writeFileSync(file,cols.join(',')+'\n'+rows.map(r=>cols.map(f=>r[f]??'').join(',')).join('\n'))}
const means=(a,cols)=>cols.map(k=>fmt(mean(a.map(r=>r[k])))).join('|');
function settling(){
 const data=read('settling',32,16);
 writecsv('settling.csv',data,['seed','world','N','mode','score','early','late','h2','rate','active','concentration','stkPct','stuck','contact','pinned','nan','clips']);
 let out='# Local settling · 32 paired seeds\n\nPositive differences favor the prototype for score, negative differences favor it for wall contact and immobility. Intervals are 95% paired percentiles, 20,000 draws. W-L-T counts larger, smaller and equal values respectively.\n';
 for(const world of ['K32','bug','beacon']){
 const k=world==='K32',ns=k?[256,512]:sizes;
 const cell=(n,m)=>data.filter(r=>r.world===world&&r.N===n&&r.mode===m);
 out+='\n## '+world+'\n\n'+(k?'|N|Mode|Accuracy %|Pass /32|Early %|Late %|Firing %|Active %|Motor share %|\n|---|---|---|---|---|---|---|---|---|\n':'|N|Mode|Reward|H2|Firing %|Active %|Motor share %|Wall %|Low displacement %|Legacy stkPct|\n|---|---|---|---|---|---|---|---|---|---|\n');
 for(const n of ns)for(const m of ['birth','fast']){
 const a=cell(n,m);assert.deepStrictEqual(a.map(r=>r.seed),seeds);
 out+='|'+n+'|'+m+'|'+means(a,['score'])+'|'+(k?a.filter(r=>r.score>=80).length+'|'+means(a,['early','late','rate','active','concentration']):means(a,['h2','rate','active','concentration','contact','stuck','stkPct']))+'|\n';
 }
 out+=header.replace('Mean pp','Mean Δ');
 for(const n of ns)for(const f of k?['score','early','late']:['score','contact','stuck']){
 const vals=m=>cell(n,m).map(x=>x[f]);out+=contrast(n+' fast − birth '+f,delta(vals('fast'),vals('birth')));
 }
 }
 out+='\nMovement NaN events '+data.reduce((a,r)=>a+(r.nan||0),0)+', clips '+data.reduce((a,r)=>a+(r.clips||0),0)+'.\n';
 fs.writeFileSync('settling_tables.md',out);
}
function hex(){
 const data=read('hex_dev',16,9),arms=['Full','NoLearn','Shuffle'];
 const cell=(n,m)=>data.filter(r=>r.N===n&&r.arm===m);
 const motor=[];
 for(const r of data){
 assert.equal(r.motors.length,6);
 const vals=f=>r.motors.map(v=>v[f].snr).filter(Number.isFinite);
 for(const f of ['elig','update'])r[f]=vals(f).length?mean(vals(f)):null;
 r.motors.forEach((v,i)=>motor.push({seed:r.seed,N:r.N,arm:r.arm,motor:i+1,spikes:r.mot[i],events:v.count,synapses:v.synapses,eligSNR:v.elig.snr,updateSNR:v.update.snr,eligRMS:v.elig.rms,updateRMS:v.update.rms}));
 assert(Math.abs(r.score-(r.food-r.hazard-.02*r.wall*120))<1e-5);
 }
 writecsv('hex_motor.csv',motor,Object.keys(motor[0]));
 writecsv('hex_dev.csv',data,['seed','N','arm','score','h2','food','hazard','wall','stuck','pinned','speed','resultant','rate','active','concentration','entropy','elig','update','nan','clips']);
 let out='# HexMotor forage · 16 paired seeds\n\n|N|Arm|Score|H2|Food|Hazards|Wall %|Low movement %|Both %|Speed|Net thrust %|Firing %|Active %|Max share %|Entropy|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms){
 const g=cell(n,a);assert.deepStrictEqual(g.map(r=>r.seed),seeds.slice(0,16));
 out+='|'+n+'|'+a+'|'+means(g,['score','h2','food','hazard','wall','stuck','pinned','speed','resultant','rate','active','concentration','entropy'])+'|\n';
 }
 out+=header.replace('Mean pp','Mean Δ');
 for(const n of sizes)for(const a of arms.slice(1)){
 const v=m=>cell(n,m).map(r=>r.score);
 out+=contrast(n+' Full − '+a,delta(v('Full'),v(a)));
 }
 for(const n of [128,256])for(const f of ['score','food','hazard','wall','stuck','pinned','speed','resultant','entropy','concentration','rate','elig','update']){
 const v=N=>cell(N,'Full').map(r=>r[f]);if([...v(512),...v(n)].every(Number.isFinite))out+=contrast('Full 512 − '+n+' '+f,delta(v(512),v(n)));
 }
 out+='\n## Per-motor event estimates\n\nEach row shows the mean across valid lives and the range of valid sample counts per motor. A dash indicates no defined ratio.\n\n|N|Arm|Metric|M1|M2|M3|M4|M5|M6|Valid n|\n|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)for(const metric of ['eligSNR','updateSNR','eligRMS','updateRMS']){
 const groups=[1,2,3,4,5,6].map(m=>motor.filter(r=>r.N===n&&r.arm===a&&m===r.motor).map(r=>r[metric]).filter(Number.isFinite)),counts=groups.map(g=>g.length);
 out+='|'+[n,a,metric,...groups.map(g=>g.length?mean(g).toPrecision(4):'—'),Math.min(...counts)+'–'+Math.max(...counts)].join('|')+'|\n';
 }
 out+='\nNaN events '+data.reduce((a,r)=>a+r.nan,0)+', clips '+data.reduce((a,r)=>a+r.clips,0)+'.\n';
 fs.writeFileSync('hex_tables.md',out);
}
if(process.argv[2]!=='hex')settling();
if(process.argv[2]!=='settling')hex();
if(process.argv[2]!=='settling'){
 const a=read('hex_dev',16,9);
 let text='\n## Reward components and time course\n\n|N|Arm|Food less hazard|Wall cost|First four wall %|Last four wall %|First four low movement %|Last four low movement %|First four score|Last four score|\n|---|---|---|---|---|---|---|---|---|\n';
 for(const r of a){
 r.net=r.food-r.hazard;r.cost=2.4*r.wall;r.other=r.stuck-r.pinned;
 const first=r.rounds.slice(0,4),last=r.rounds.slice(4);
 const sum=(p,k)=>p.reduce((s,t)=>s+t[k],0);
 r.w1=sum(first,'wall')/60;r.w2=sum(last,'wall')/60;r.s1=sum(first,'stuck')/60;r.s2=sum(last,'stuck')/60;r.h1=sum(first,'score');r.drift=r.w2-r.w1;
 }
 const group=(n,arm)=>a.filter(r=>r.N===n&&r.arm===arm);
 for(const n of sizes)for(const arm of ['Full','NoLearn','Shuffle'])text+='|'+n+'|'+arm+'|'+means(group(n,arm),['net','cost','w1','w2','s1','s2','h1','h2'])+'|\n';
 text+=header.replace('Mean pp','Mean Δ');
 for(const n of sizes){
 for(const arm of ['NoLearn','Shuffle'])for(const f of ['net','cost','wall','pinned','other','speed','resultant','concentration','entropy']){
 const v=m=>group(n,m).map(r=>r[f]);
 text+=contrast(n+' Full − '+arm+' '+f,delta(v('Full'),v(arm)));
 }
 text+=contrast(n+' Full wall late − early',group(n,'Full').map(r=>r.drift));
 }
 text+=contrast('Full 512 − 256 low movement without current wall contact',delta(...[512,256].map(n=>group(n,'Full').map(r=>r.other)))); text+='\nNet = food minus hazards. Cost = 0.02 × wall ticks (positive amount subtracted from net). Other = low displacement without current wall contact. Decomposition uses observed trajectories, so removing costs arithmetically cannot predict retrained behavior.\n';
 fs.appendFileSync('hex_tables.md',text);
}

