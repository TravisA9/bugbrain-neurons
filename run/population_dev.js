'use strict';
const fs=require('fs'),crypto=require('crypto'),path=require('path'),assert=require('assert');
const load=require('../js/node_load'),SA=load(),range=n=>Array.from({length:n},(_,i)=>i);
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const engine=Object.fromEntries(['node_load.js',...load.FILES].map(f=>[f,hash(path.join(__dirname,'../js',f))]));
const frozen=require('./univ_proof_v12_results.json').engineHashes;
for(const f of ['base','develop','net'])assert.equal(engine['core/'+f+'.js'],frozen[f]);
const suite=path.join(__dirname,'univ_proof_suite.js'),src=fs.readFileSync(suite,'utf8');
const extract=(a,b)=>src.slice(src.indexOf('function '+a+'('),src.indexOf('function '+b+'('));
const factories=new Function(extract('clamp','scrambleBrainWiring')+extract('makeBugWorldFactory','makeAlienBodyFactory')+extract('makeDelayedBeaconWorld','makeSwitchingHazardWorld')+';return [makeFrozenUnivGenome,makeBugWorldFactory,makeDelayedBeaconWorld]')();
const [genome,bug,beacon]=factories;
const meta={engine,suite:hash(suite),harness:hash(__filename),seeds:range(32).map(i=>46001+i),rounds:8,ticks:1500,node:process.version,substeps:SA.params.substeps};
function life(seed,N,world,mode){
 SA.params.plasticity=true;
 const wf=world==='bug'?bug(SA,'normal'):beacon(SA),spec=wf.spec;
 const g=genome(N,seed);g.pl=Object.assign(SA.defaultPlasticity(),{univLearn:1});
 const brain=SA.growCell(g,{seed,spec}),net=new SA.SpikingNet(brain),U=net.univ;
 const o=brain.nIn+brain.nHid,M=brain.nOut,inputs=brain.nIn;
 assert.equal(brain.nHid,N);
 const groups=[[U.ifaceList,6],[U.stage1A,4.3]];
 if(mode!=='fixed'){if(mode==='interface')groups.pop();
 const seen=new Set();
 for(const [ids,d] of groups)for(const id of ids){assert(!seen.has(id));seen.add(id);net.thr[id]-=d}
 }
 const out={rates:new Float64Array(M),spikes:new Uint16Array(M),input:new Float64Array(M)};
 const mot=range(M).fill(0),active=new Uint8Array(N),rounds=[];
 let contact=0,immobile=0,pinned=0,spikes=0;
 for(let j=0;j<8;j++){
 const task=wf.create((seed*1009+j*97+13)>>>0,j,8),history=[];
 for(let t=0;t<1500;t++){
 net.ext.fill(0);task.sense(net.ext);
 for(let m=0;m<M;m++){net.ext[o+m]=spec.outputs[m].bias;out.spikes[m]=0;out.input[m]=0}
 for(let s=0;s<SA.params.substeps;s++){
 net.step();
 for(let i=0;i<N;i++)if(net.spiked[inputs+i]){active[i]=1;spikes++}
 for(let m=0;m<M;m++){out.spikes[m]+=net.spiked[o+m];out.input[m]+=net.syn[o+m]}
 }
 for(let m=0;m<M;m++){out.rates[m]=net.rate(o+m);mot[m]+=out.spikes[m]}
 const ev=task.act(out)||{};
 if(ev.pain)contact++;
 if(world==='beacon'){
 const p=task.state;
 if(!p.tInTrial)history.length=0;
 else{
 history.push(p);
 if(history.length>30){
 const q=history.shift();
 if((p.ax-q.ax)**2+(p.ay-q.ay)**2<100){immobile++;if(ev.pain)pinned++}
 }
 }
 }
 net.modulate(ev.pos||0,ev.neg||0,ev.pain||0,!!ev.outcome);
 }
 rounds.push(task.summary());
 }
 const total=f=>rounds.reduce((s,r)=>s+r[f],0),sum=mot.reduce((a,b)=>a+b,0);
 const score=total('score'),stkPct=total('stuck')/120;
 return {seed,N,world,mode,score,rounds,stkPct,stuck:world==='bug'?stkPct:immobile/120,contact:contact/120,pinned:world==='beacon'?pinned/120:null,rate:100*spikes/(N*12000*SA.params.substeps),active:100*active.reduce((a,b)=>a+b,0)/N,concentration:100*Math.max(...mot)/(sum||1),mot,nan:U.nanCount,clips:U.hardClips};
}
const dir=path.join(__dirname,'population_dev');
if(process.argv[2]==='verify'){
 for(const w of ['bug','beacon']){
 const old=require('./univ_proof_v12_results.json').rows.find(r=>r.tag==='P3_scale_'+w+'_N256'&&r.seed===7433);
 const r=life(7433,256,w,'fixed');assert.equal(r.score,old.score);assert.equal(+r.stkPct.toFixed(2),old.stkPct);
 assert.equal(r.rounds.slice(0,4).reduce((a,b)=>a+b.score,0),old.rFirst);
 console.log(w,r.score,r.stkPct,'archived dev baseline matched');
 }
}else if(process.argv[2]){
 for(const seed of meta.seeds.filter((s,i)=>i%8===+process.argv[2])){
 const rows=[];
 for(const w of ['bug','beacon'])for(const N of [128,256,512])for(const mode of ['fixed','interface','uniform'])rows.push(life(seed,N,w,mode));
 fs.writeFileSync(path.join(dir,seed+'.json'),JSON.stringify({meta,rows}),{flag:'wx'});
 }
}else{
 fs.mkdirSync(dir);for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}

