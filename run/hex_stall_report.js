'use strict';
const assert=require('assert'),fs=require('fs'),crypto=require('crypto');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const seeds=Array.from({length:16},(_,i)=>48001+i),sizes=[128,256,512],arms=['Full','NoLearn','Shuffle'],cats=['under','cancel','spin','drift'];
const data=seeds.flatMap(seed=>{
 const {rows,meta}=require('./hex_stall/'+seed+'.json');
 assert.equal(meta.hash,hash('hex_stall.js'));assert.deepStrictEqual(meta.seeds,seeds);
 for(const [f,h] of Object.entries(meta.engine))assert.equal(hash('../js/'+f),h);
 assert.equal(rows.length,18);
 for(const r of rows){
 assert.equal(r.seed,seed);assert(!r.nan&&!r.clips);assert.equal(r.rounds.length,8);
 assert.equal(r.halves[0].ticks+r.halves[1].ticks,12000);
 assert.equal(r.halves[0].spikes+r.halves[1].spikes,r.mot.reduce((a,b)=>a+b));
 assert(Math.abs(r.score-r.zeroCost+2.4*r.wall)<1e-6);assert(r.audit.maxErr<1e-6);
 for(const b of r.halves){
 assert.equal(b.alt.reduce((a,b)=>a+b),b.off);
 assert.equal(b.clean.reduce((a,b)=>a+b),b.free);
 }
 }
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
const sum=a=>a.reduce((x,y)=>x+y,0);
function combine(a){
 const d={};for(const k in a[0])d[k]=Array.isArray(a[0][k])?a[0][k].map((v,j)=>sum(a.map(t=>t[k][j]))):sum(a.map(t=>t[k]));return d;
}
function metrics(r,phase){
 const b=phase===2?combine(r.halves):r.halves[phase],s=phase===2?combine(r.off):r.off[phase];
 const d={seed:r.seed,cal:r.cal,N:r.N,arm:r.arm,phase:['early','late','all'][phase],score:sum(r.rounds.slice(phase===1?4:0,phase===0?4:8).map(t=>t.score)),zeroCost:b.food-b.hazard,food:b.food,hazard:b.hazard,wall:100*b.wall/b.ticks,
 off:100*b.off/b.ticks,free:100*b.free/b.ticks,nIface:r.nIface,nHidden:r.nHidden,nOut:r.nOut,fanIn:r.nHidden/r.nIface,plasticW:b.absW*50/b.ticks/r.nPl,weightBudget:b.absW*50/b.ticks/r.nIface};
 assert.equal(s.ticks,b.off);
 for(const k of [...cats,'tiny','zero','strongDrift'])d[k]=100*b[k]/b.ticks;
 cats.forEach((k,i)=>{d[k+'Share']=b.off?100*b[k]/b.off:null;d[k+'Alt']=100*b.alt[i]/b.ticks;d[k+'Clean']=100*b.clean[i]/b.ticks});
 for(const [p,v] of [['',b],['off_',s]]){
 const norm=v.ticks*4;
 const add=(key,x)=>d[p+key]=v.ticks?x:null;
 add('motorSpikes',v.spikes/v.ticks);add('motorRate',100*v.spikes/(6*norm));add('ifaceRate',100*v.ifaceSpikes/(norm*r.nIface));
 for(const k of ['exc','inh','netInput','hiddenExc','hiddenInh','absDrive'])add(k,v[k]/norm/r.nIface);
 for(const k of ['outputExc','outputInh'])add(k,v[k]/norm/6);
 add('outDrive',(v.outputExc+v.outputInh)/norm/6);
 for(const k of ['net','thrust','angular'])add(k,v[k]/v.ticks);
 }
 return d;
}
const table=data.flatMap(r=>[0,1,2].map(i=>metrics(r,i)));
const cols=Object.keys(table[0]);
fs.writeFileSync('hex_stall_metrics.csv',cols.join(',')+'\n'+table.map(r=>cols.map(k=>r[k]).join(',')).join('\n'));
function cell(cal,N,arm='Full',phase='all'){
 const rows=table.filter(r=>r.cal===cal&&r.N===N&&r.arm===arm&&r.phase===phase);
 assert.deepStrictEqual(rows.map(r=>r.seed),seeds);return rows;
}
function vals(a,k){return a.map(r=>r[k]).filter(Number.isFinite)}
const show=(a,keys,d=2)=>keys.map(k=>mean(vals(a,k)).toFixed(d)).join('|');
let md='# HexMotor results · 16 seed pairs per cell\n\nDifferences are first minus second. Positive means higher for all measures including costs. W-L-T counts positive, negative and equal differences. Intervals resample seeds. Off means low displacement with no current contact. Clean excludes contacts within the full window. S0 is score before contact costs.\n';
const compare=(label,a,b,keys)=>{
 for(const k of keys){const x=vals(a,k),y=vals(b,k);assert(x.length===16&&y.length===16);md+=contrast(label+' '+k,delta(x,y))}
};
const h=header.replace('Mean pp','Mean Δ');
for(const cal of [false,true]){
 md+='\n## '+(cal?'Calibrated':'Original')+' wall feedback\n\n|N|Arm|Score|S0|Food|Hazards|Wall %|Off %|Clean %|Under %|Cancel %|Spin %|Drift %|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)md+='|'+n+'|'+a+'|'+show(cell(cal,n,a),['score','zeroCost','food','hazard','wall','off','free',...cats])+'|\n';
 md+='\n### Regime shares within off-wall stalls and sensitivity checks\n\nShares average per-life percentages. All subsequent columns use all ticks as denominator. Alt classifies by thrust even between spikes. Strong drift counts residual ticks with instantaneous resultant ≥1/6.\n\n|N|Arm|Phase|Under share|Cancel share|Spin share|Drift share|No spikes %|Tiny thrust %|Strong drift %|Alt under %|Alt cancel %|Alt spin %|Alt drift %|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)for(const phase of n===512?['all','early','late']:['all']){
 const g=cell(cal,n,a,phase);md+='|'+n+'|'+a+'|'+phase+'|'+show(g,[...cats.map(k=>k+'Share'),'zero','tiny','strongDrift',...cats.map(k=>k+'Alt')])+'|\n';
 }
 md+='\n### Drive across all ticks and stalled ticks\n\n|N|Arm|Window|Spikes/tick|Motor rate %|Interface rate %|E|I|Net incl. modulation|Output E|Output I|Net output|Sum thrust|Resultant|\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)for(const p of ['','off_'])md+='|'+n+'|'+a+'|'+(p?'stall':'all')+'|'+show(cell(cal,n,a),['motorSpikes','motorRate','ifaceRate','exc','inh','netInput','outputExc','outputInh','outDrive','thrust','net'].map(k=>p+k),4)+'|\n';
 md+='\n|N|Arm|Interface cells|Hidden fan-in per cell|Mean abs plastic weight|Abs weight per cell|Hidden E|Hidden I|Abs drive|\n|---|---|---|---|---|---|---|---|---|\n';
 for(const n of sizes)for(const a of arms)md+='|'+n+'|'+a+'|'+show(cell(cal,n,a),['nIface','fanIn','plasticW','weightBudget','hiddenExc','hiddenInh','absDrive'],4)+'|\n';
 md+='\n### Paired contrasts\n'+h;
 for(const n of sizes)for(const a of arms.slice(1))compare(n+' Full − '+a,cell(cal,n),cell(cal,n,a),['score','zeroCost','food','wall','off']);
 for(const a of arms)compare(a+' 512 − 256',cell(cal,512,a),cell(cal,256,a),['score','zeroCost','food','wall','off','free',...cats]);
 compare('Full 512 − 256 sensitivity',cell(cal,512),cell(cal,256),[...cats.map(k=>k+'Alt'),...cats.map(k=>k+'Clean'),'zero','tiny','motorSpikes','ifaceRate','exc','inh','netInput','outDrive','thrust','net']);
 compare('Full 512 late − early',cell(cal,512,'Full','late'),cell(cal,512,'Full','early'),['score','zeroCost','food','wall','off','free',...cats,'motorSpikes','outDrive']);
}
md+='\n## Calibration minus original feedback\n'+h;
for(const n of sizes)for(const a of arms)compare(n+' '+a,cell(true,n,a),cell(false,n,a),['score','zeroCost','food','wall','off',...cats]);
md+='\n## Internal feedback audit\n\n|Calibration|Arm|Onsets|Pain/onset|Continued|Pain/continued|Abs primary units|Internal per unit|Worst error|\n|---|---|---|---|---|---|---|---|---|\n';
for(const cal of [false,true])for(const arm of arms){
 const a=data.filter(r=>r.cal===cal&&r.arm===arm).map(r=>r.audit),b=combine(a);
 md+='|'+[cal,arm,b.on,(b.onSum/b.on).toFixed(6),b.sustained,(b.sustainedSum/b.sustained).toFixed(6),b.primary,(b.primarySum/b.primary).toFixed(6),Math.max(...a.map(r=>r.maxErr)).toExponential(2)].join('|')+'|\n';
}
fs.writeFileSync('hex_stall_tables.md',md);
fs.writeFileSync('hex_stall_intervals.json',JSON.stringify(summary,null,2));
console.log('Verified',data.length,'lives;',table.length,'rows including halves');
const colors=['#476aa2','#ca591b','#705397','#438571'],labels=['Under-drive','Cancellation','Spin','Aligned drift'];
let html='<meta charset="utf-8"><title>HexMotor · frozen v12</title><style>body{max-width:950px;margin:3% auto;padding:12px;color:#20374b;font:16px/1.5 system-ui}p{color:#3e5669}h2{border-top:1px solid #c6d0db;padding-top:18px}.row{display:grid;grid-template-columns:135px 1fr 74px;align-items:center;margin:9px 0}.bar{background:#eff3f6;height:27px;display:flex}.bar div{height:100%}b{padding-left:8px}td,th{padding:7px;border-bottom:1px solid #ced8df;text-align:right}table{width:100%}span{display:inline-block;padding-right:18px}</style><small>COMPUTELAB · FROZEN v12 · 16 PAIRED SEEDS</small><h1>What happens during off-wall stalls?</h1><p>Full learner. Each bar shows the percentage of all ticks with low displacement and no current wall contact. The full width represents 50% of a life. Hover over a segment for its value.</p>';
html+=labels.map((l,i)=>'<span style="color:'+colors[i]+'">■ '+l+'</span>').join('');
function bars(suffix){
 for(const c of [false,true])for(const n of sizes){
 const g=cell(c,n);html+='<div class="row"><div>'+(c?'Calibrated':'Original')+' · '+n+'</div><div class="bar">';
 for(let i=0;i<4;i++){
 const v=mean(vals(g,cats[i]+suffix));html+='<div title="'+labels[i]+' '+fmt(v)+'%" style="background:'+colors[i]+';width:'+2*v+'%"></div>';
 }
 html+='</div><b>'+fmt(mean(vals(g,'off')))+'%</b></div>';
 }
}
html+='<h2>Spike and thrust criteria</h2>';bars('');
html+='<h2>Thrust-only sensitivity check</h2><p>Jets can keep firing between neural spikes. This view uses the actual thrust threshold alone to identify under-drive.</p>';bars('Alt');
html+='<h2>What changes with calibrated feedback?</h2><p>At 512 neurons. The zero-cost score uses the same encounters before wall costs. Parentheses show the paired 95% interval for the score change.</p><table><tr><th>Arm</th><th>Original score</th><th>Calibrated score</th><th>Change (95% CI)</th><th>Original zero cost</th><th>Calibrated zero cost</th></tr>';
for(const arm of arms){
 const x=cell(false,512,arm),y=cell(true,512,arm);
 contrast(arm,delta(vals(y,'score'),vals(x,'score')));const d=summary.at(-1);
 html+='<tr>'+[arm,show(x,['score']),show(y,['score']),fmt(d.avg)+' ('+fmt(d.lo)+', '+fmt(d.hi)+')',show(x,['zeroCost']),show(y,['zeroCost'])].map(t=>'<td>'+t+'</td>').join('')+'</tr>';
}
fs.writeFileSync('hex_stall.html',html+'</table>');
