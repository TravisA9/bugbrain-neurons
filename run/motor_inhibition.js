'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert'),crypto=require('crypto');
const load=require('../js/node_load'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const engine=Object.fromEntries(['node_load.js',...load.FILES].map(f=>[f,sha('../js/'+f)]));
const original=require('./univ_proof_v12_results.json').engineHashes;
for(const f of ['base','develop','net'])assert.equal(engine['core/'+f+'.js'],original[f]);
const SA=load(),read=f=>fs.readFileSync(f,'utf8');
const strengths=[0,1.5,4,8],seeds=Array.from({length:16},(_,i)=>49001+i);
const meta={engine,strengths,seeds,node:process.version,files:Object.fromEntries(['motor_inhibition.js','hex_stall.js','population_dev.js','population.js','univ_proof_suite.js'].map(f=>[f,sha(f)]))};
// In-process opt-in only. With zero gain no hook runs in the substep loop.
function inhibit(sp,offset,count,syn,mark,gain){
 if(count<2)return;
 let total=0;for(let i=offset;i<offset+count;i++)total+=sp[i];
 if(!total)return;
 for(let i=offset;i<offset+count;i++){
 const others=total-sp[i];
 if(others){syn[i]-=gain*others/(count-1);if(mark)mark[i]=1}
 }
}
let current;
function makeNet(brain,gain=0){
 assert(strengths.includes(gain));
 const net=new SA.SpikingNet(brain);
 if(gain){
 const base=net.univSub,o=brain.nIn+brain.nHid;
 net.univSub=function(sp,spk,n,mk){
 base.call(this,sp,spk,n,mk);
 inhibit(sp,o,brain.nOut,this.syn,mk,gain);
 };
 }
 current=net;return net;
}
const seq=n=>Array.from({length:n},(_,i)=>i);
const source=read('hex_stall.js');
const world=new Function('seq','SA','assert','makeNet',source.slice(source.indexOf('six=seq(6)'),source.indexOf('const categories=')).replace('six=seq(6)','const six=seq(6)')+';return {arena,spec,angles,clamp,gate,six}')(seq,SA,assert,makeNet);
const {arena,spec,angles,clamp,gate,six}=world;
function run(seed,N,gain,arm,events){
 SA.params.plasticity=arm!=='NoLearn';
 const brain=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=makeNet(brain,gain),U=net.univ,o=18+N,mot=six.map(()=>0),rounds=[],rng=SA.mulberry32(seed*13+123);
 let spikes=0,off=0,cancel=0,thrust=0,result=0,ratio=0,zero=0,err=0;
 for(let j=0;j<8;j++){
 const w=arena(seed*1009+j*97+13),list=arm==='Shuffle'?events[j].slice():[];
 if(arm==='Shuffle')for(let i=1499;i>0;i--){const b=Math.floor(rng()*(i+1));[list[b],list[i]]=[list[i],list[b]]}
 if(arm==='Full')events.push(list);
 const a=six.map(()=>0);
 for(let t=0;t<1500;t++){
 w.sense(net.ext);for(let m=0;m<6;m++)net.ext[o+m]=3;
 let ms=0;
 for(let s=0;s<SA.params.substeps;s++){
 net.step();for(let m=0;m<6;m++){const b=net.spiked[o+m];mot[m]+=b;ms+=b}
 for(let i=18;i<o;i++)spikes+=net.spiked[i];
 }
 let x=0,y=0,sum=0;
 for(let m=0;m<6;m++){
 const v=a[m]=clamp((net.rate(o+m)-.08)*6,0,1);
 x+=v*Math.cos(angles[m]);y+=v*Math.sin(angles[m]);sum+=v;
 }
 const mag=Math.hypot(x,y),before=w.s.stuck,ev=w.step(a,t);
 result+=mag;thrust+=sum;ratio+=sum?mag/sum:0;zero+=+(sum<1/6);
 if(w.s.stuck>before&&!ev[2]){off++;if(ms&&sum>=1/6&&mag/sum<.35)cancel++}
 if(arm==='Full')list.push(ev);
 const f=arm==='Shuffle'?list[t]:ev,bump=f[2]?.02/(U.ur.painGain*(U.prevBump>0?.45:1)):0;
 net.modulate(f[0],f[1],bump,false);
 err=Math.max(err,Math.abs((f[0]-f[1])/(U.rMag*Math.max(1,U.rFreq*22))-net.reward-f[2]));
 }
 rounds.push(w.s);
 }
 const total=k=>rounds.reduce((s,r)=>s+r[k],0);
 assert(err<1e-6);assert.equal(off,total('stuck')-total('pinned'));
 return {seed,N,gain,arm,score:+total('score').toFixed(4),zeroCost:total('food')-total('hazard'),food:total('food'),hazard:total('hazard'),wall:total('wall')/120,stuck:total('stuck')/120,off:off/120,cancel:cancel/120,eff:100*result/thrust,meanRatio:ratio/120,thrust:thrust/12000,result:result/12000,weak:zero/120,rate:100*spikes/(N*12000*SA.params.substeps),motor:mot.reduce((a,b)=>a+b)/12000,err,nan:U.nanCount,clips:U.hardClips,mot,rounds};
}
const dir='motor_inhibition';
if(process.argv[2]==='verify'){
 for(const count of [1,2,6,8]){
 const test=seq(count).map(()=>1),syn=seq(count).map(()=>0);inhibit(test,0,count,syn,null,4);
 assert(syn.every(v=>v===(count===1?0:-4)));syn.fill(0);test.fill(0);test[0]=1;
 inhibit(test,0,count,syn,null,4);assert.equal(syn[0],0);assert(syn.slice(1).every(v=>v===-4/(count-1)));
 }
 gate();const events=[];
 for(const arm of ['Full','NoLearn','Shuffle']){
 const r=run(48001,128,0,arm,events),old=require('./hex_stall/48001.json').rows.find(x=>x.N===128&&x.arm===arm&&x.cal);
 for(const k of ['score','zeroCost','rounds','mot','wall','stuck','rate','nan','clips'])assert.deepStrictEqual(r[k],old[k]);
 assert.equal(r.cancel,old.halves.reduce((s,b)=>s+b.cancel,0)/120);
 console.log('off parity',arm);
 }
 const probe=run(48001,128,4,'Full',[]);assert(!probe.nan&&!probe.clips);console.log('on smoke passed');
}else if(process.argv[2]==='export'){module.exports={SA,meta,makeNet,seq,read,sha,engine,getNet:()=>current}}
else if(process.argv[2]){
 for(const seed of seeds.filter((s,i)=>i%8===+process.argv[2])){
 for(const gain of strengths){
 const rows=[];
 for(const N of [128,256,512]){
 const events=[];for(const arm of ['Full','NoLearn','Shuffle'])rows.push(run(seed,N,gain,arm,events));
 }
 fs.writeFileSync(dir+'/'+seed+'_'+gain+'.json',JSON.stringify({meta,rows}),{flag:'wx'});
 }
 }
}else{
 fs.mkdirSync(dir);for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}
