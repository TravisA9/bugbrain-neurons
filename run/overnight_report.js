'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const dir=process.argv[2],first=fs.readdirSync(dir).find(f=>f.endsWith('.json'));
const meta=require('./'+dir+'/'+first).meta,{config,seeds}=meta;
assert.equal(seeds.length,16);assert.equal(config.dir,dir);
assert.equal(sha(config.file),meta.variant);assert.equal(sha('overnight_screen.js'),meta.hash);
assert.equal(sha('hex_stall.js'),meta.arena);assert.equal(sha('motor_inhibition.js'),meta.runner);assert.equal(sha(config.driver),meta.driver);
for(const [f,h] of Object.entries(meta.engine))assert.equal(sha('../js/'+f),h);
const gains=[0,...config.strengths],sizes=[128,256,512],arms=['Full','NoLearn','Shuffle'];
const rows=seeds.flatMap(seed=>gains.flatMap(g=>{
 const r=require('./'+dir+'/'+seed+'_'+g+'.json');assert.deepStrictEqual(r.meta,meta);assert.equal(r.rows.length,9);
 for(const x of r.rows){
 assert(x.seed===seed&&x.gain===g&&x.err<1e-6&&Math.abs(x.score-x.zeroCost+2.4*x.wall)<1e-6);
 x.share=100*x.food/(x.food+x.hazard);
 }
 return r.rows;
}));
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
const cell=(g,n,arm='Full')=>{const a=rows.filter(r=>r.N===n&&r.arm===arm&&r.gain===g);assert.deepStrictEqual(a.map(r=>r.seed),seeds);return a};
const vals=(a,k)=>a.map(r=>r[k]),avg=(a,k)=>mean(vals(a,k));
const display=(a,k)=>fmt(mean(vals(a,k).filter(Number.isFinite)));
const cols=['score','zeroCost','food','hazard','share','wall','off','cancel','eff','result','rate','motor'];
const csv=['seed','gain','N','arm',...cols,'nan','clips'];
fs.writeFileSync(dir+'_lives.csv',csv.join(',')+'\n'+rows.map(r=>csv.map(k=>r[k]).join(',')).join('\n'));
let text='# '+config.label+' · paired screen\n\nScore includes wall costs, net is food less hazards. Share is the average life percentage among lives with encounters. All intervals resample the 16 paired seeds 20,000 times. W-L-T counts positive, negative and zero changes.\n';
const selection=[];
for(const g of gains){
 const errors=rows.filter(x=>x.gain===g).reduce((s,r)=>s+r.nan+r.clips,0);
 text+='\n## Strength '+g+' · '+errors+' numerical errors or clips\n\n|N|Arm|Score|Net|Food|Hazards|Share %|Wall %|Off %|Cancel %|Efficiency %|Resultant|Firing %|Motor spikes/tick|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)text+='|'+[n,a,...cols.map(k=>display(cell(g,n,a),k))].join('|')+'|\n';
 text+=header.replace('Mean pp','Mean Δ');
 const control=[],scaling=[];
 function compare(name,a,b,k){text+=contrast(name+' '+k,delta(vals(a,k),vals(b,k)));return summary.at(-1)}
 for(const n of sizes)for(const a of arms.slice(1))for(const k of ['score','zeroCost'])control.push(compare(n+' Full minus '+a,cell(g,n),cell(g,n,a),k));
 for(let j=1;j<3;j++)for(const k of ['score','zeroCost'])scaling.push(compare('Full '+sizes[j]+' minus '+sizes[j-1],cell(g,sizes[j]),cell(g,sizes[j-1]),k));
 if(g)for(const n of sizes)for(const k of ['score','zeroCost','food','hazard','wall','off','cancel'])compare(n+' Full minus v12',cell(g,n),cell(0,n),k);
 const pass=g>0&&errors===0&&control.every(x=>x.lo>0)&&scaling.every(x=>x.avg>=0);
 selection.push({g,errors,pass,minLower:Math.min(...control.map(x=>x.lo)),control,scaling});
}
fs.writeFileSync(dir+'_tables.md',text);
fs.writeFileSync(dir+'_decision.json',JSON.stringify(selection,null,2));
console.log(rows.length,'verified');for(const r of selection)console.log(r.g,r.errors,r.pass,r.minLower,r.control.filter(a=>a.lo>0).length,'/12',r.scaling.map(a=>fmt(a.avg)));
