const rows=require('./stage_a_probes.json'),mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
let out='# Stage A diagnostic follow-up\n\nSame eight pilot seeds. Exploratory comparisons only. Each value is a seed mean in percent.\n\n|K|Budget|N|Original|Half credit for ties|Rate choice|Ties|Wrong without ties|First 32|Last 32|\n|---|---|---|---|---|---|---|---|---|---|\n';
const get=(k,m,n)=>rows.filter(r=>r.K===k&&r.N===n&&r.mode===m).sort((a,b)=>a.seed-b.seed);
for(let k of [2,32])for(let m of ['fixed','matched'])for(let n of [128,256,512]){
let a=get(k,m,n);out+='|'+[k,m,n,...['original','half','rate','ties','errors','early','late'].map(f=>mean(a.map(r=>r[f])).toFixed(2))].join('|')+'|\n'}
out+='\n## Paired contrasts\n\n|Contrast|Mean pp|Median pp|W-L-T|Exact two-sided sign p|Individual differences (41001–41008)|\n|---|---|---|---|---|---|\n';
function contrast(label,a,b,f='original'){
const d=a.map((x,i)=>x[f]-b[i][f]),w=d.filter(x=>x>0).length,l=d.filter(x=>x<0).length;
let p=0,c=1;for(let i=0;i<=Math.min(w,l);i++){p+=c;c*= (w+l-i)/(i+1)}
out+='|'+[label,mean(d).toFixed(2),mean([...d].sort((a,b)=>a-b).slice(3,5)).toFixed(2),[w,l,8-w-l].join('-'),Math.min(1,2*p/2**(w+l)).toFixed(4),d.map(v=>v.toFixed(1)).join(', ')].join('|')+'|\n'}
for(let n of [128,256,512])contrast('K32 longer minus shorter, N'+n,get(32,'matched',n),get(32,'fixed',n));
for(let f of ['original','half','rate'])contrast('K2 fixed 256 minus 128, '+f,get(2,'fixed',256),get(2,'fixed',128),f);
for(let m of ['fixed','matched'])contrast('K32 '+m+' 512 minus 256',get(32,m,512),get(32,m,256));
out+='\nRate choice uses the larger engine motor rate at cue offset. Half credit removes coin-flip variance from scoring. Both rescore the same frozen trials. Wrong without ties counts strict errors as a percentage of all decisions. First and last columns use original scoring. Sign tests drop ties and are unadjusted for exploratory comparisons.\n';
console.log(out);require('fs').writeFileSync('stage_a_diagnostics.md',out);
