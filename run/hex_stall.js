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
 return {sense,step,s,get omega(){return omega},get position(){return [x,y,theta]}};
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

const categories=['under','cancel','spin','drift'];
function bin(){
 return {ticks:0,under:0,cancel:0,spin:0,drift:0,alt:[0,0,0,0],clean:[0,0,0,0],zero:0,tiny:0,strongDrift:0,spikes:0,thrust:0,net:0,angular:0,exc:0,inh:0,netInput:0,absW:0,absDrive:0,hiddenExc:0,hiddenInh:0,outputExc:0,outputInh:0,ifaceSpikes:0,free:0,off:0,food:0,hazard:0,wall:0};
}
function life(seed,N,arm,events,cal){
 SA.params.plasticity=arm!=='NoLearn';
 const brain=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=new SA.SpikingNet(brain),o=18+N,U=net.univ,mot=six.map(()=>0),I=U.ifaceList;
 const rounds=[],rng=SA.mulberry32(seed*13+123),halves=[bin(),bin()],off=[bin(),bin()];
 const isI=new Uint8Array(o+6);for(const i of I)isI[i]=1;
 const edges=seq(o+6).map(()=>[]);let nHidden=0,nOut=0;
 for(let i=0;i<o+6;i++)for(let k=net.start[i];k<net.start[i+1];k++){
 const j=net.posts[k];if(isI[j]){edges[i].push(k);if(i>=18&&i<o)nHidden++}
 else if(j>=o&&i>=18&&i<o){edges[i].push(k);nOut++}
 }
 const audit={on:0,sustained:0,onSum:0,sustainedSum:0,primary:0,primarySum:0,maxErr:0};
 let spikes=0;
 for(let j=0;j<8;j++){
 const world=arena(seed*1009+j*97+13),seq=arm==='Shuffle'?events[j].slice():[];
 if(arm==='Shuffle')for(let i=1499;i>0;i--){const b=Math.floor(rng()*(i+1));[seq[b],seq[i]]=[seq[i],seq[b]]}
 if(arm==='Full')events.push(seq);
 const a=six.map(()=>0),half=halves[j>>2],stall=off[j>>2];
 let prevTorque=0,lastWall=-100;
 for(let t=0;t<1500;t++){
 world.sense(net.ext);for(let m=0;m<6;m++)net.ext[o+m]=3;
 let ms=0,ips=0,exc=0,inh=0,he=0,hi=0,oe=0,oi=0,ni=0;
 for(let l=0;l<SA.params.substeps;l++){
 net.step();
 for(let m=0;m<6;m++){const b=net.spiked[o+m];mot[m]+=b;ms+=b}
 for(let r=0;r<I.length;r++){ips+=net.spiked[I[r]];ni+=net.syn[I[r]]}
 for(let i=0;i<o+6;i++)if(net.spiked[i]){
 const h=i>=18&&i<o;if(h)spikes++;
 const list=edges[i];for(let z=0;z<list.length;z++){
 const k=list[z],v=net.ws[k];
 if(net.posts[k]>=o){if(v>0)oe+=v;else oi+=v}
 else if(v>0){exc+=v;if(h)he+=v}else{inh+=v;if(h)hi+=v}
 }
 }
 }
 let x=0,y=0,sum=0,torque=0;
 for(let m=0;m<6;m++){
 const v=a[m]=clamp((net.rate(o+m)-.08)*6,0,1);
 x+=v*Math.cos(angles[m]);y+=v*Math.sin(angles[m]);sum+=v;torque+=(m%2?-1:1)*v;
 }
 const netF=Math.hypot(x,y),old=world.s.stuck;
 const ev=world.step(a,t);if(arm==='Full')seq.push(ev);
 const wall=ev[2]>0;if(wall)lastWall=t;
 const isOff=world.s.stuck>old&&!wall,spin=Math.abs(world.omega)>=.035||(prevTorque*torque<0&&Math.min(Math.abs(prevTorque),Math.abs(torque))>=.5);
 prevTorque=torque;
 const alt=sum<1/6?0:netF/sum<.35?1:spin?2:3,idx=ms===0?0:alt;
 if(isOff){
 half[categories[idx]]++;half.off++;half.alt[alt]++;half.zero+=+(ms===0);half.tiny+=+(sum<1/6);
 if(idx===3&&netF>=1/6)half.strongDrift++;
 if(t-lastWall>=30){half.free++;half.clean[idx]++}
 }
 half.wall+=+wall;half.food+=ev[0];half.hazard+=ev[1];
 for(let k=0;k<1+isOff;k++){
 const b=k?stall:half;
 b.ticks++;b.spikes+=ms;b.ifaceSpikes+=ips;b.thrust+=sum;b.net+=netF;b.angular+=Math.abs(world.omega);
 b.exc+=exc;b.inh+=inh;b.netInput+=ni;b.hiddenExc+=he;b.hiddenInh+=hi;b.outputExc+=oe;b.outputInh+=oi;b.absDrive+=he-hi;
 }
 if(t%50===0){for(let q=0;q<U.nPl;q++)half.absW+=Math.abs(net.ws[U.pl[q]])}
 const f=arm==='Shuffle'?seq[t]:ev,cont=U.prevBump>0;
 const pain=f[2]?(cal?.02:.02*U.ur.painGain*(cont?.45:1)):0;
 const bump=cal&&f[2]?.02/(U.ur.painGain*(cont?.45:1)):f[2];
 net.modulate(f[0],f[1],bump,false);
 const raw=f[0]-f[1],primary=raw/(U.rMag*Math.max(1,U.rFreq*22)),actual=primary-net.reward;
 audit.maxErr=Math.max(audit.maxErr,Math.abs(actual-pain));
 if(f[2]){const k=cont?'sustained':'on';audit[k]++;audit[k+'Sum']+=actual}
 if(raw){audit.primary+=Math.abs(raw);audit.primarySum+=Math.abs(primary)}
 }
 rounds.push(world.s);
 }
 const total=k=>rounds.reduce((s,r)=>s+r[k],0);
 assert(audit.maxErr<1e-6,'pain mismatch '+audit.maxErr);
 assert.equal(halves[0].off+halves[1].off,total('stuck')-total('pinned'));
 for(const b of halves)assert.equal(categories.reduce((s,k)=>s+b[k],0),b.off);
 return {seed,N,arm,cal,rounds,score:+total('score').toFixed(4),zeroCost:total('food')-total('hazard'),food:total('food'),hazard:total('hazard'),wall:total('wall')/120,stuck:total('stuck')/120,pinned:total('pinned')/120,mot,rate:100*spikes/(N*12000*SA.params.substeps),halves,off,audit,nIface:I.length,nPl:U.nPl,nHidden,nOut,nan:U.nanCount,clips:U.hardClips};
}
const meta={engine,hash:sha(__filename),seeds:seq(16).map(i=>48001+i),categories,rounds:8,ticks:1500,node:process.version,substeps:SA.params.substeps};
if(process.argv[2]==='verify'){
 const events=[];
 for(const arm of ['Full','NoLearn','Shuffle']){
 const r=life(47001,128,arm,events,false),old=require('./hex_dev/47001.json').rows.find(a=>a.N===128&&a.arm===arm);
 for(const key of ['score','mot','rounds','rate'])assert.deepStrictEqual(r[key],old[key]);
 console.log(arm,'baseline parity',r.nIface,r.nPl,r.nHidden,r.nOut,r.audit.maxErr);
 }
 console.log(life(47001,128,'Full',[],true).audit);
}else if(process.argv[2]){
 for(const seed of meta.seeds.filter((s,i)=>i%8===+process.argv[2])){
 const rows=[];
 for(const N of [128,256,512])for(const cal of [false,true]){
 const events=[];
 for(const arm of ['Full','NoLearn','Shuffle'])rows.push(life(seed,N,arm,events,cal));
 }
 fs.writeFileSync('hex_stall/'+seed+'.json',JSON.stringify({meta,rows}),{flag:'wx'});
 }
}else{
 fs.mkdirSync('hex_stall');fs.writeFileSync('hex_stall/gate.json',JSON.stringify(gate()));
 for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}
