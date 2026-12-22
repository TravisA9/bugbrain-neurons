'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert'),crypto=require('crypto');
const load=require('../js/node_load'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const engine=Object.fromEntries(['node_load.js',...load.FILES].map(f=>[f,sha('../js/'+f)]));
const original=require('./univ_proof_v12_results.json').engineHashes;
for(const f of ['base','develop','net'])assert.equal(engine['core/'+f+'.js'],original[f]);
// Six independent thrusters on a planar body. Opposite nozzles form three pairs.
const SA=load(),seq=n=>Array.from({length:n},(_,i)=>i),six=seq(6),angles=six.map(m=>m*Math.PI/3);
const spec=SA.makeSpec({inputs:seq(18).map(i=>({name:'ray'+i,group:'ray',tag:0,pos:[0,0]})),outputs:six.map(i=>({name:'jet'+i,group:'jet',tag:4,pos:[0,0],bias:3}))});
const R=8,W=400,H=300,clamp=(x,l,h)=>Math.max(l,Math.min(x,h));
function arena(seed){
 const rand=SA.mulberry32(seed);
 let x=W/2,y=H/2,theta=rand()*Math.PI*2,vx=0,vy=0,omega=0;
 function spawn(i){
 let a,b;do{a=20+rand()*(W-40);b=20+rand()*(H-40)}while(Math.hypot(a-x,b-y)<40);
 return {x:a,y:b,good:i%2===0};
 }
 const targets=seq(24).map(spawn),history=[];
 const s={food:0,hazard:0,wall:0,stuck:0,pinned:0,score:0,speed:0};
 const C=new Float64Array(6),S=new Float64Array(6);
 function sense(e){
 e.fill(0);
 for(let m=0;m<6;m++){
 const a=theta+angles[m],c=C[m]=Math.cos(a),d=S[m]=Math.sin(a);
 const dist=Math.min((c>=0?W-R-x:x-R)/Math.max(1e-9,Math.abs(c)),(d>=0?H-R-y:y-R)/Math.max(1e-9,Math.abs(d)));
 e[m*3+2]=13*Math.exp(-dist/45);
 }
 for(let i=0;i<targets.length;i++){
 const p=targets[i],dx=p.x-x,dy=p.y-y,r=Math.max(1e-4,Math.hypot(dx,dy)),amp=14/(1+(r/95)**2);
 for(let m=0;m<6;m++){
 const u=Math.max(0,(C[m]*dx+S[m]*dy)/r),k=3*m+(p.good?0:1);
 e[k]=Math.max(e[k],amp*u*u*u*u);
 }
 }
 }
 function step(a,t){
 let fx=0,fy=0,torque=0;
 for(let m=0;m<6;m++){fx+=C[m]*a[m];fy+=S[m]*a[m];torque+=(m%2?-1:1)*a[m]}
 omega=.8*omega+.005*torque;theta+=omega;
 vx=.82*vx+.36*fx;vy=.82*vy+.36*fy;
 const xx=x+vx,yy=y+vy;
 x=clamp(xx,R,W-R);y=clamp(yy,R,H-R);
 const wall=+(x!==xx||y!==yy);if(x!==xx)vx=0;if(y!==yy)vy=0;
 s.wall+=wall;s.speed+=Math.hypot(vx,vy);
 const q=history[t%30];if(q&&(q.x-x)**2+(q.y-y)**2<100){s.stuck++;s.pinned+=wall}
 history[t%30]={x,y};
 let food=0,hazard=0;
 for(let i=0;i<targets.length;i++){const p=targets[i];if((p.x-x)**2+(p.y-y)**2<17**2){
 if(p.good)food++;else hazard++;targets[i]=spawn(i);
 }}
 s.food+=food;s.hazard+=hazard;s.score+=food-hazard-.02*wall;
 return [food,hazard,.02*wall];
 }
 return {sense,step,s,get position(){return [x,y,theta]}};
}
function gate(){
 const result=[];
 for(const kind of ['random','reflex']){
 const total={food:0,hazard:0,wall:0,stuck:0,score:0};
 for(let j=0;j<8;j++){
 const task=arena(45001*1009+j*97+13),rng=SA.mulberry32(45001+j),e=new Float64Array(18);
 let action=six.map(()=>0);
 for(let t=0;t<1500;t++){
 task.sense(e);assert(e.every(Number.isFinite));
 if(kind==='random'){if(t%7===0)action=six.map(()=>rng())}
 else action=six.map(m=>clamp((e[m*3]-.5*e[m*3+1]-e[m*3+2])/10,0,1));
 task.step(action,t);
 }
 for(const k in total)total[k]+=task.s[k];
 }
 result.push({kind,...total});
 }
 for(let m=0;m<6;m++){
 const task=arena(45001),e=new Float64Array(18),[x,y,h]=task.position;
 task.sense(e);assert(e.every(v=>v>0));task.step(six.map(i=>+(i===m)),0);
 const [a,b]=task.position;assert((a-x)*Math.cos(h+angles[m])+(b-y)*Math.sin(h+angles[m])>.35);
 }
 const probe=arena(45002),e=new Float64Array(18);
 for(let t=0;t<500;t++){probe.sense(e);probe.step(six.map(i=>+(i===0||i===1)),t)}
 assert(probe.s.wall>0);let hits=probe.s.wall;
 for(let t=500;t<530;t++){probe.sense(e);probe.step(six.map(i=>+(i===3||i===4)),t)}
 assert(probe.s.wall-hits<12);
 assert(result[0].stuck<6000&&result[1].score>result[0].score&&result[1].food>0);
 return result;
}
// Within one life, pool each motor's synapse-wise event means and residuals.
// Eligibility is the outcome-signed fast trace at the input to the update.
function monitor(net){
 const U=net.univ,n=U.nPl,vec=()=>new Float64Array(n),dw=vec(),dw2=vec(),el=vec(),el2=vec(),prev=vec(),ee=vec();
 const groups=six.map(()=>[]);
 for(let j=0;j<U.ifaceList.length;j++){
 const motor=U.outOf[U.ifaceList[j]];assert(motor>=0&&motor<6);
 for(let i=U.recStart[j];i<U.recStart[j+1];i++)groups[motor].push(U.recQ[i]);
 }
 assert(groups.every(a=>a.length>0));
 let count=0;
 function apply(ev){
 const sign=Math.sign(ev[0]-ev[1]);
 if(sign)for(let q=0;q<n;q++){prev[q]=net.ws[U.pl[q]];ee[q]=sign*U.dE1*U.eFast[q]}
 net.modulate(...ev,false);
 if(!sign)return;
 count++;
 for(let q=0;q<n;q++){
 const d=net.ws[U.pl[q]]-prev[q];dw[q]+=d;dw2[q]+=d*d;el[q]+=ee[q];el2[q]+=ee[q]**2;
 }
 }
 function report(){
 return groups.map(ids=>{
 function stat(x,x2){
 if(count<2)return {snr:null,rms:null};
 let s=0,p=0;for(const i of ids){s+=(x[i]/count)**2;p+=x2[i]/count}
 return {snr:p>s?Math.sqrt(s/(p-s)):null,rms:Math.sqrt(p/ids.length)};
 }
 return {count,synapses:ids.length,update:stat(dw,dw2),elig:stat(el,el2)};
 });
 }
 return {apply,report};
}
function life(seed,N,arm,events){
 SA.params.plasticity=arm!=='NoLearn';
 const brain=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=new SA.SpikingNet(brain),o=18+N,U=net.univ,mon=monitor(net),mot=six.map(()=>0),act=new Uint8Array(N);
 assert.equal(brain.nHid,N);assert.equal(brain.nIn,18);assert.equal(brain.nOut,6);
 let spikes=0,balance=0;const rounds=[],rng=SA.mulberry32(seed*13+123);
 for(let j=0;j<8;j++){
 const world=arena(seed*1009+j*97+13),seq=arm==='Shuffle'?events[j].slice():[];
 if(arm==='Shuffle')for(let i=1499;i>0;i--){const b=Math.floor(rng()*(i+1));[seq[b],seq[i]]=[seq[i],seq[b]]}
 if(arm==='Full')events.push(seq);
 const a=six.map(()=>0);
 for(let t=0;t<1500;t++){
 world.sense(net.ext);for(let m=0;m<6;m++)net.ext[o+m]=3;
 for(let l=0;l<SA.params.substeps;l++){
 net.step();for(let m=0;m<6;m++)mot[m]+=net.spiked[o+m];
 for(let i=0;i<N;i++)if(net.spiked[18+i]){act[i]=1;spikes++}
 }
 let x=0,y=0,sum=0;
 for(let m=0;m<6;m++){
 const v=a[m]=clamp((net.rate(o+m)-.08)*6,0,1);
 x+=v*Math.cos(angles[m]);y+=v*Math.sin(angles[m]);sum+=v;
 }
 balance+=sum?Math.hypot(x,y)/sum:0;
 const ev=world.step(a,t);if(arm==='Full')seq.push(ev);
 mon.apply(arm==='Shuffle'?seq[t]:ev);
 }
 rounds.push(world.s);
 }
 const total=k=>rounds.reduce((s,r)=>s+r[k],0),p=mot.map(x=>x/mot.reduce((a,b)=>a+b));
 return {seed,N,arm,rounds,score:+total('score').toFixed(4),food:total('food'),hazard:total('hazard'),wall:total('wall')/120,stuck:total('stuck')/120,pinned:total('pinned')/120,speed:total('speed')/12000,resultant:100*balance/12000,mot,concentration:100*Math.max(...p),entropy:-p.reduce((s,v)=>s+(v?v*Math.log(v):0),0)/Math.log(6),rate:100*spikes/(N*12000*SA.params.substeps),active:100*act.reduce((s,v)=>s+v)/N,motors:mon.report(),nan:U.nanCount,clips:U.hardClips};
}
const meta={engine,hash:sha(__filename),spec,seeds:seq(16).map(i=>47001+i),rounds:8,ticks:1500,node:process.version,substeps:SA.params.substeps};
if(process.argv[2]==='gate'){
 console.log(gate());
 const r=life(45001,128,'Full',[]);console.log(r.score,r.wall,r.stuck,r.motors[0]);assert(!r.nan&&!r.clips);
}else if(process.argv[2]){
 for(const seed of meta.seeds.filter((s,i)=>i%4===+process.argv[2])){
 const rows=[];
 for(const N of [128,256,512]){
 const events=[];
 for(const arm of ['Full','NoLearn','Shuffle'])rows.push(life(seed,N,arm,events));
 }
 fs.writeFileSync('hex_dev/'+seed+'.json',JSON.stringify({meta,rows}),{flag:'wx'});
 }
}else{
 fs.mkdirSync('hex_dev');fs.writeFileSync('hex_dev/gate.json',JSON.stringify(gate()));
 for(let i=0;i<4;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}
