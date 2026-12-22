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
const meta={engine,harness:hash(__filename),node:process.version,params:SA.params,spec,rules:require('./univ_proof_v12_results.json').univRules,seeds:range(104).map(i=>44001+i),cueTicks:8,gap:4,gain:12,evalTrials:128,lifetime:256,matched:32};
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
  function blanks(n){
  net.ext.fill(0);net.ext[o]=net.ext[o+1]=3;
  for(let t=0;t<12*n;t++){
   for(let s=0;s<SA.params.substeps;s++)net.step();
   net.modulate(0,0,0,false);
  }
 }
 if(mode==='blocked')blanks(768);
 train.forEach((c,i)=>{if(mode==='spaced')blanks(3);trial(c,i,false);if((i+1)%16===0)curve.push(correct-(curve.reduce((a,b)=>a+b,0)));if((i+1)%(T/4)===0)snapshot(i+1)});
 const reward=2*correct-T,weights=net.ws.slice();
 SA.params.plasticity=false;correct=steps=ties=tot=dw=0;motor=[0,0];counts.fill(0);
 test.forEach((c,i)=>trial(c,i,true));snapshot('test');assert(weights.every((w,i)=>w===net.ws[i]));
 let sel=0,respond=0;
 for(let j=0;j<N;j++){let x=byCue.map(a=>a[j]),sum=x.reduce((a,b)=>a+b);if(sum){respond++;sel+=(K*Math.max(...x)/sum-1)/(K-1)}}
 return {strict,half:1-(strict+ties*.5)/128,transmissions,ms:performance.now()-start,seed,N,K,mode,arm,T,cues,accuracy:correct/128,reward,second,curve,diag,selectivity:sel/(respond||1),respond,wall:null,stuck:null,events};
}

const dir=path.join(__dirname,'replication');
function collect(seed){
 const rows=[];
 for(const N of [128,256,512])for(const K of [2,32]){
 const full=run(seed,N,K,'fixed','Full');rows.push(full);
 if(seed<=44032){
 rows.push(run(seed,N,K,'fixed','NoLearn'),run(seed,N,K,'fixed','Shuffle',full.events));
 for(const m of ['short','long'])rows.push(run(seed,N,K,m,'Full'));
 if(K===32&&N>=256)for(const m of ['blocked','spaced'])rows.push(run(seed,N,K,m,'Full'));
 }
 }
 for(const r of rows){delete r.events;assert.equal(r.diag[4].dw,0)}
 fs.writeFileSync(path.join(dir,seed+'.json'),JSON.stringify({meta,rows}),{flag:'wx'});
}
if(process.argv[2]==='verify'){
 for(const x of require('./stage_a_0.json').rows.filter(x=>x.seed===41001&&x.K!==8&&x.arm==='Full')){
 const m=x.mode==='fixed'?'fixed':x.K===2?'short':'long';
 const y=run(x.seed,x.N,x.K,m,'Full');
 assert.equal(x.accuracy,y.accuracy);assert.deepStrictEqual(x.diag,y.diag);
 }
 console.log('12 pilot cells matched');
}else if(process.argv[2]){
 for(const seed of meta.seeds.slice().reverse().filter(s=>(s-44001)%8===+process.argv[2]))collect(seed);
}else{
 fs.mkdirSync(dir);
 for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}
