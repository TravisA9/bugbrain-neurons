'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const seeds=Array.from({length:16},(_,i)=>49001+i),sizes=[128,256,512],arms=['Full','NoLearn','Shuffle'],gains=[0,1.5,4,8];
function load(file,count){
 const {meta,rows,script}=require('./'+file);
 assert.deepStrictEqual(meta.seeds,seeds);assert.deepStrictEqual(meta.strengths,gains);
 for(const [f,h] of Object.entries(meta.engine))assert.equal(hash('../js/'+f),h);
 for(const [f,h] of Object.entries(meta.files))assert.equal(hash(f),h);
 if(script)assert.equal(hash('motor_safety.js'),script);
 assert.equal(rows.length,count);
 for(const r of rows)assert(Number.isFinite(r.score));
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
const vals=(g,k)=>g.map(r=>r[k]);
const show=(g,cols)=>cols.map(k=>fmt(mean(vals(g,k)))).join('|');
const groups=(a)=>{assert.deepStrictEqual(vals(a,'seed'),seeds);return a};
const head=header.replace('Mean pp','Mean change');
function csv(name,rows,cols){
 fs.writeFileSync(name,cols.join(',')+'\n'+rows.map(r=>cols.map(k=>r[k]??'').join(',')).join('\n'));
}
const results=[];
function diff(label,a,b,k){
 const row=contrast(label+' '+k,delta(vals(a,k),vals(b,k)));
 results.push({...summary.at(-1),metric:k});
 return row;
}
function audit(rows){return 'NaN events '+sum(rows,'nan')+', hard clips '+sum(rows,'clips')+'.'}
function sum(a,k){return vals(a,k).reduce((v,w)=>v+w,0)}
const data=seeds.flatMap(s=>gains.flatMap(g=>load('motor_inhibition/'+s+'_'+g+'.json',9)));
for(const r of data){
 assert(r.err<1e-6);assert.equal(r.rounds.length,8);assert(Math.abs(r.score-r.zeroCost+2.4*r.wall)<1e-6);
 assert(r.cancel<=r.off&&r.off<=r.stuck);
 r.h2=r.rounds.slice(4).reduce((v,w)=>v+w.score,0);
}
csv('motor_inhibition.csv',data,['seed','gain','N','arm','score','zeroCost','food','hazard','h2','wall','stuck','off','cancel','eff','meanRatio','thrust','result','weak','rate','motor','nan','clips']);
const group=(g,n,a='Full')=>groups(data.filter(r=>r.gain===g&&r.N===n&&r.arm===a));
let text='# HexMotor lateral inhibition · 16 paired seeds per condition\n\n'+audit(data)+' All intervals are pointwise 95% paired bootstrap intervals with 20,000 resamples. W-L-T counts positive, negative and zero changes. Lower is better for wall and stalls. S0 is food minus hazards on the same paths. Efficiency is summed resultant magnitude divided by summed unsigned thrust. Off and cancel are percentages of all ticks. Weak means summed thrust below 1/6.\n';
const scores=[];
for(const g of gains){
 text+='\n## Gain '+g+'\n\n|N|Arm|Score|S0|Food|Hazard|H2|Wall %|Stuck %|Off %|Cancel %|Efficiency %|Mean tick ratio %|Unsigned|Resultant|Weak %|Spikes/tick|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)text+='|'+n+'|'+a+'|'+show(group(g,n,a),['score','zeroCost','food','hazard','h2','wall','stuck','off','cancel','eff','meanRatio','thrust','result','weak','motor'])+'|\n';
 text+=head;
 let bounds=[],scaling=true;
 for(const n of sizes)for(const a of arms.slice(1))for(const k of ['score','zeroCost']){
 text+=diff(n+' Full − '+a,group(g,n),group(g,n,a),k);
 if(n===512)bounds.push(summary.at(-1).lo);
 }
 for(const [n,b] of [[256,128],[512,256]])for(const k of ['score','zeroCost','cancel','eff']){
 text+=diff('Full '+n+' − '+b,group(g,n),group(g,b),k);
 if(['score','zeroCost'].includes(k)&&summary.at(-1).avg<0)scaling=false;
 }
 if(g){
 text+='\n### Full versus default at gain '+g+'\n'+head;
 for(const n of sizes)for(const k of ['score','zeroCost','wall','stuck','off','cancel','eff','thrust','result','weak','motor','food','hazard'])text+=diff(n+' gain '+g+' − birth',group(g,n),group(0,n),k);
 const change=k=>mean(vals(group(g,512),k))-mean(vals(group(0,512),k));
 const mechanical=change('cancel')<0&&change('eff')>0;
 const floor=Math.min(...bounds);
 scores.push({gain:g,bounds,floor,scaling,mechanical,priority:mechanical&&floor>0&&scaling?2:mechanical?1:0});
 }
}
scores.sort((a,b)=>b.priority-a.priority||b.floor-a.floor);
const selected=scores[0].gain;
fs.writeFileSync('motor_selection.json',JSON.stringify({scores,selected},null,2));
fs.writeFileSync('motor_inhibition_tables.md',text);
console.log(data.length,audit(data),scores);
if(process.argv.includes('--primary'))process.exit(0);
const safe=seeds.flatMap(s=>load('motor_safety/'+s+'.json',16));
let md='# Cross-world checks · gain '+selected+' compared with frozen v12\n\n'+audit(safe)+' K32 is held-out accuracy in percent. Movement scores sum eight rounds. Stuck measures displacement below ten pixels over 30 ticks. Beacon windows reset at trial boundaries.\n';
for(const r of safe){
 if(r.world==='K32'){r.early=r.curve.slice(0,4).reduce((a,b)=>a+b)*100/64;r.late=r.curve.slice(-4).reduce((a,b)=>a+b)*100/64}
 else r.h2=r.rounds.slice(4).reduce((s,t)=>s+t.score,0);
}
csv('motor_safety.csv',safe,['seed','world','N','gain','nOut','score','h2','early','late','stuck','contact','rate','active','concentration','nan','clips']);
for(const world of ['bug','beacon','K32']){
 const k=world==='K32',ns=k?sizes.slice(1):sizes;
 const cell=(g,n)=>groups(safe.filter(r=>r.gain===g&&r.N===n&&r.world===world));
 md+='\n## '+world+'\n\n|N|Outputs|Gain|Score|'+(k?'Early %|Late %|Pass /16':'H2|Wall %|Stuck %')+'|Firing %|Active %|Motor share %|\n|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of ns)for(const g of [0,selected]){
 const a=cell(g,n);
 md+='|'+[n,a[0].nOut,g,show(a,k?['score','early','late']:['score','h2','contact','stuck']),...(k?[a.filter(r=>r.score>=80).length]:[]),show(a,['rate','active','concentration'])].join('|')+'|\n';
 }
 md+=head;
 for(const n of ns)for(const f of k?['score','early','late']:['score','h2','contact','stuck'])md+=diff(world+' '+n+' candidate − birth',cell(selected,n),cell(0,n),f);
}
fs.writeFileSync('motor_safety_tables.md',md);
fs.writeFileSync('motor_intervals.json',JSON.stringify(results,null,2));
console.log(safe.length,audit(safe));

