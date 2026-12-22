const runs=require('fs');
const records=runs.readFileSync('motor_inhibition.csv','utf8').trim().split(/\r?\n/);
const keys=records.shift().split(',');
const rows=records.map(line=>Object.fromEntries(line.split(',').map((v,i)=>[keys[i],keys[i]==='arm'?v:+v])));
const selected=require('./motor_selection.json').selected;
const gs=[0,1.5,4,8],ns=[128,256,512],colors=['#536471','#006b74','#a84c09','#6b50a7'];
function mean(g,n,k,a='Full'){
 const r=rows.filter(x=>x.gain===g&&x.N===n&&x.arm===a);if(r.length!==16)throw Error('missing cell');
 return r.reduce((s,x)=>s+x[k],0)/16;
}
function panel(k,title){
 const v=gs.flatMap(g=>ns.map(n=>mean(g,n,k))),min=Math.min(0,Math.floor(Math.min(...v))),max=Math.max(0,Math.ceil(Math.max(...v))),y=x=>188-(x-min)*155/(max-min);
 let svg='<svg viewBox="0 0 440 227" role="img" aria-label="'+title+'">';
 for(let value of [...new Set([min,0,max])])svg+='<path stroke="#bac9d0" d="M55 '+y(value)+'H400"/><text x="45" text-anchor="end" y="'+(y(value)+4)+'">'+value+'</text>';
 ns.forEach((n,j)=>{svg+='<text text-anchor="middle" x="'+(112+j*115)+'" y="214">'+n+'</text>';
 gs.forEach((g,i)=>{
 let num=mean(g,n,k),b=y(num);
 svg+='<rect x="'+(68+j*115+i*23)+'" y="'+Math.min(b,y(0))+'" width="20" height="'+Math.abs(b-y(0))+'" fill="'+colors[i]+'"><title>'+g+' · N'+n+' · '+num.toFixed(2)+'</title></rect>';
 })});
 return '<article><h3>'+title+'</h3>'+svg+'</svg></article>';
}
let doc='<meta charset="utf-8"><title>Motor inhibition</title><style>body{font:16px/1.5 system-ui;color:#193443;max-width:960px;margin:3% auto;padding:15px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(370px,100%),1fr));gap:16px}article{background:#f5f8fa;padding:8px}h3{margin:10px}span{margin-right:24px}svg{width:100%;font-size:13px;fill:#375362}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ccd6da;padding:8px;text-align:right}</style><small>COMPUTELAB · HEXMOTOR · 16 PAIRED SEEDS</small><h1>Local inhibition and motor coordination</h1><p>Each group shows the Full learner at one brain size. Hover over a bar for its exact mean. The selected safety candidate has gain '+selected+'.</p><p>'+gs.map((g,i)=>'<span style="color:'+colors[i]+'">■ '+(g?'Gain '+g:'Frozen v12')+'</span>').join('')+'</p><section>';
for(const item of [['cancel','Off-wall cancellation (% of all ticks)'],['eff','Thrust efficiency (%)'],['result','Mean resultant thrust'],['food','Food collected'],['zeroCost','Food minus hazards'],['score','Total score with wall costs']])doc+=panel(...item);
doc+='</section><h2>512 neurons · paired controls</h2><table><tr><th>Gain</th><th>Arm</th><th>Score</th><th>Food − hazards</th><th>Wall %</th><th>Stall %</th></tr>';
for(const g of gs)for(const a of ['Full','NoLearn','Shuffle'])doc+='<tr>'+[g,a,...['score','zeroCost','wall','off'].map(k=>mean(g,512,k,a).toFixed(2))].map(t=>'<td>'+t+'</td>').join('')+'</tr>';
runs.writeFileSync('motor_comparison.html',doc+'</table>');
