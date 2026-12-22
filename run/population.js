'use strict';
const fs=require('fs'),crypto=require('crypto'),path=require('path'),assert=require('assert');
const load=require('../js/node_load'),SA=load(),range=n=>Array.from({length:n},(_,i)=>i);
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const engine=Object.fromEntries(['node_load.js',...load.FILES].map(f=>[f,hash(path.join(__dirname,'../js',f))]));
const frozen=require('./univ_proof_v12_results.json').engineHashes;
for(const f of ['base','develop','net'])assert.equal(engine['core/'+f+'.js'],frozen[f]);
function rng(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}}
function perm(arr,r){let a=arr.slice();for(let i=a.length-1;i;i--){let j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
const spec=SA.makeSpec({inputs:range(32).map(i=>({name:'c'+i,group:'cue',tag:0,pos:[0,0]})),outputs:[0,1].map(i=>({name:'m'+i,group:'motor',tag:4,pos:[0,0],bias:3}))});
const meta={engine,harness:hash(__filename),node:process.version,params:SA.params,spec,rules:require('./univ_proof_v12_results.json').univRules,seeds:range(32).map(i=>46001+i),cueTicks:8,gap:4,gain:12,evalTrials:128,lifetime:256,matched:32};
function run(seed,N,K,mode,arm,source){
 const start=performance.now(),evalTie=rng(seed*379+99);let transmissions=0; const cues=perm(range(32),rng(seed*7919)).slice(0,K),T=mode==='short'?64:mode==='long'?1024:256;
 const schedule=(n,key)=>{const r=rng(seed*997+key);return range(n/K).flatMap(()=>perm(range(K),r))};
 const train=schedule(T,1),test=schedule(128,2),tie=rng(seed*379+3),shuf=source&&perm(source,rng(seed*391+7));
 SA.params.plasticity=arm!=='NoLearn';
 const g=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=new SA.SpikingNet(g),o=32+N; assert.equal(g.nHid,N);assert.equal(g.nIn,32);
 const counts=new Float64Array(N),byCue=range(K).map(()=>new Float64Array(N)),events=[],curve=[],diag=[];
 let strict=0;let motor=[0,0],tot=0,correct=0,second=0,dw=0,ties=0,steps=0;
 function snapshot(n){
 const active=counts.filter(x=>x>0).length;
 const d={n,spikes:tot,rate:tot/(steps*N),active:active/N,motor:[...motor],concentration:Math.max(...motor)/(motor[0]+motor[1]||1),ties,dw,rewired:net.univ.s2Rewired,live:net.ws.filter(x=>x!==0).length};
 assert([...net.ws,...net.v].every(Number.isFinite));diag.push(d);
 }
 function trial(c,i,evalOnly){
 let diff=0;
 for(let t=0;t<12;t++){
 net.ext.fill(0);if(t<8)net.ext[cues[c]]=12;net.ext[o]=net.ext[o+1]=3;
 for(let s=0;s<SA.params.substeps;s++){
 net.step();steps++;for(let h=0;h<o+2;h++)if(net.spiked[h])transmissions+=net.start[h+1]-net.start[h];
 if(t>=4&&t<8)diff+=net.spiked[o+1]-net.spiked[o];
 motor[0]+=net.spiked[o];motor[1]+=net.spiked[o+1];
 for(let j=0;j<N;j++)if(net.spiked[32+j]){counts[j]++;tot++;if(evalOnly&&t<8)byCue[c][j]++}
 }
 let r=0;
 if(t===7){
 const coin=evalOnly?evalTie():tie();if(!diff)ties++;
 const hit=Number(diff===0?coin<.5:diff>0)===(c%2);
 if(evalOnly&&diff&&!hit)strict++;correct+=+hit;
 if(!evalOnly){events.push(hit?1:-1);if(i>=T/2)second+=events[i];r=shuf?shuf[i]:events[i]}
 }
 net.modulate(+(r>0),+(r<0),0,r!==0);dw+=Math.abs(net.dwSum||0);
 }
 }

 const U=net.univ,orig=net.thr.slice(),w0=net.ws.slice();
 const duration=mode==='blocked'?768:0;
 const motorBlank=[0,0],seen=new Uint8Array(N);let spikes=0;
 SA.params.plasticity=mode!=='off';
 net.ext.fill(0);net.ext[o]=net.ext[o+1]=mode==='silent'?0:3;
 for(let t=0;t<12*duration;t++){
  for(let s=0;s<SA.params.substeps;s++){
   net.step();
   for(let j=0;j<N;j++)if(net.spiked[32+j]){seen[j]=1;spikes++}
   motorBlank[0]+=net.spiked[o];motorBlank[1]+=net.spiked[o+1];
  }
  net.modulate(0,0,0,false);
 }
 SA.params.plasticity=true;
 if(mode==='clock')net.tickNo+=9216;
 if(mode==='reset')net.thr.set(orig);
 if(mode==='blocked')donor={seed,N,orig,w0,theta:net.thr.slice()};
 if(mode==='transfer'){
  assert(donor.seed===seed&&donor.N===N);
  assert.deepStrictEqual(orig,donor.orig);assert.deepStrictEqual(w0,donor.w0);
  net.thr.set(donor.theta);
 }
 if(['interface','stage','both','uniform'].includes(mode)){
  if(mode!=='uniform'){
   assert(donor.seed===seed&&donor.N===N);
   assert.deepStrictEqual(orig,donor.orig);assert.deepStrictEqual(w0,donor.w0);
  }
  const selected=new Set();
  for(const [ids,shift,skip] of [[U.ifaceList,6,'stage'],[U.stage1A,4.3,'interface']]){
   if(mode===skip)continue;
   for(const id of ids){
    assert(!selected.has(id));selected.add(id);
    net.thr[id]=mode==='uniform'?orig[id]-shift:donor.theta[id];
   }
  }
  assert(orig.every((v,i)=>selected.has(i)||net.thr[i]===v));
 }
 const meanShift=ids=>Array.from(ids,i=>net.thr[i]-orig[i]).reduce((a,b)=>a+b,0)/ids.length;
 const pre={duration,tick:net.tickNo,spikes,active:seen.reduce((a,b)=>a+b,0)/N,motorBlank,rewires:U.s2Rewired,
 assoc:meanShift(U.assocList),iface:meanShift(U.ifaceList),motor:meanShift([o,o+1]),s1a:meanShift(U.stage1A),
 changed:net.ws.filter((v,i)=>v!==w0[i]).length,absChange:net.ws.reduce((a,b,i)=>a+Math.abs(b-w0[i]),0)};
 assert.equal(pre.tick,mode==='clock'?9216:duration*12);
train.forEach((c,i)=>{if(mode==='spaced')blanks(3);trial(c,i,false);if((i+1)%16===0)curve.push(correct-(curve.reduce((a,b)=>a+b,0)));if((i+1)%(T/4)===0)snapshot(i+1)});
 const reward=2*correct-T,weights=net.ws.slice();
 SA.params.plasticity=false;correct=steps=ties=tot=dw=0;motor=[0,0];counts.fill(0);
 test.forEach((c,i)=>trial(c,i,true));snapshot('test');assert(weights.every((w,i)=>w===net.ws[i]));
 let sel=0,respond=0;
 for(let j=0;j<N;j++){let x=byCue.map(a=>a[j]),sum=x.reduce((a,b)=>a+b);if(sum){respond++;sel+=(K*Math.max(...x)/sum-1)/(K-1)}}
 return {pre,strict,half:1-(strict+ties*.5)/128,transmissions,ms:performance.now()-start,seed,N,K,mode,arm,T,cues,accuracy:correct/128,reward,second,curve,diag,selectivity:sel/(respond||1),respond,wall:null,stuck:null,events};
}



let donor;
const dir=path.join(__dirname,'population'),modes=['fixed','interface','stage','both','uniform'];
function collect(seed,verify){
 const rows=[];
 for(const N of [256,512]){
 const warm=run(seed,N,32,'blocked','Full');
 assert(!warm.pre.rewires&&!warm.pre.changed);
 for(const mode of modes){
 const x=run(seed,N,32,mode,'Full');delete x.events;
 assert(!x.pre.tick&&!x.pre.changed&&!x.pre.rewires&&x.diag[4].dw===0);
 if(verify&&mode==='fixed'){
 const old=require('./readiness/45001.json').rows.find(a=>a.N===N&&a.mode===mode);
 assert.deepStrictEqual(x.diag,old.diag);assert.equal(x.accuracy,old.accuracy);
 }
 rows.push(x);
 }
 }
 if(!verify)fs.writeFileSync(path.join(dir,seed+'.json'),JSON.stringify({meta,rows}),{flag:'wx'});
}
if(process.argv[2]==='verify'){collect(45001,true);console.log('Baseline parity and population isolation passed')}
else if(process.argv[2]){for(const seed of meta.seeds.filter((s,i)=>i%8===+process.argv[2]))collect(seed,false)}
else{fs.mkdirSync(dir);for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1})}
