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
function arena(seed,mode){
 const rand=SA.mulberry32(seed);
 let x=W/2,y=H/2,theta=rand()*Math.PI*2,vx=0,vy=0,omega=0;
 function spawn(i){
 let a,b;do{a=20+rand()*(W-40);b=20+rand()*(H-40)}while(Math.hypot(a-x,b-y)<40);
 return {x:a,y:b,good:i%2===0,first:[-1,-1],last:[-1,-1],start:[-1,-1],born:tick};
 }
 let tick=0;const winner=new Int32Array(18),approach=[null,null],lags=[];const targets=seq(mode==="dense"?72:24).map(spawn),history=[];
 const s={food:0,hazard:0,wall:0,stuck:0,pinned:0,score:0,speed:0};
 const C=new Float64Array(6),S=new Float64Array(6);
 function sense(e,t){tick=t;winner.fill(-1);approach.fill(null);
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
 const value=amp*u*u*u*u;if(value>e[k]){e[k]=value;winner[k]=i}p.radius=r;
 }
 }
 }
 function observe(e,t){
 for(let k=0;k<18;k++){
 if(winner[k]<0||e[k]<4)continue;
 const p=targets[winner[k]];
 for(let z=0;z<2;z++){
 if(e[k]<4+4*z)continue;
 if(p.first[z]<0)p.first[z]=t;
 if(p.last[z]<t-1||p.start[z]<0)p.start[z]=t;
 p.last[z]=t;
 }
 p.visible=t;
 if(p.bestTick!==t||p.strength<e[k]){p.bestTick=t;p.strength=e[k];p.ray=k}
 }
 }
 function step(a,t){
 let fx=0,fy=0,torque=0;
 for(let m=0;m<6;m++){fx+=C[m]*a[m];fy+=S[m]*a[m];torque+=(m%2?-1:1)*a[m]}
 omega=.8*omega+.005*torque;theta+=omega;
 vx=.82*vx+.36*fx;vy=.82*vy+.36*fy;
 const xx=x+vx,yy=y+vy;
 x=clamp(xx,R,W-R);y=clamp(yy,R,H-R);
 const wall=+(x!==xx||y!==yy);if(x!==xx)vx=mode==="elastic"?-vx:0;if(y!==yy)vy=mode==="elastic"?-vy:0;
 s.wall+=wall;s.speed+=Math.hypot(vx,vy);
 const q=history[t%30];if(q&&(q.x-x)**2+(q.y-y)**2<100){s.stuck++;s.pinned+=wall}
 history[t%30]={x,y};
 let food=0,hazard=0;
 for(let i=0;i<targets.length;i++){const p=targets[i];const dist=(p.x-x)**2+(p.y-y)**2,kind=p.good?0:1;
 if(p.visible===t&&p.radius<=40&&dist<p.radius*p.radius&&(!approach[kind]||approach[kind].strength<p.strength))approach[kind]={ray:p.ray,strength:p.strength,hit:dist<289};
 if(dist<289){
 lags.push({t,kind,first:p.first.map(v=>v<0?null:t-v),recent:p.start.map((v,i)=>p.last[i]===t?t-v:null),atStart:p.first[0]===0});
 if(p.good)food++;else hazard++;targets[i]=spawn(i);
 }}
 s.food+=food;s.hazard+=hazard;s.score+=food-hazard-(mode==="elastic"?0:.02*wall);
 return [food,hazard,mode==="elastic"?0:.02*wall];
 }

 return {sense,observe,step,s,approach,lags};
}
function probe(net){
 const U=net.univ,groups=seq(18).map(()=>[]);
 for(let q=0;q<U.nPl;q++){
 const k=U.pl[q],ch=U.s1Sens[net.pres[k]];
 if(ch<0||ch%3===2)continue;
 const post=net.posts[k],motor=U.outOf[post];
 assert(motor>=0&&motor<6);
 groups[ch].push({q,k,coef:U.outSign[post]*Math.cos(angles[motor]-angles[Math.floor(ch/3)]),prev:0});
 }
 assert(groups.every((g,i)=>i%3===2||g.length>0));
 const stats=seq(4).map(()=>({ticks:0,abs:0,dot:0,actions:0,force:0,fast:0,slow:0,samples:0}));
 function before(p,x,y){
 for(let kind=0;kind<2;kind++){
 const b=p[kind];if(!b)continue;
 const r=stats[kind*2+Number(b.hit)],angle=angles[Math.floor(b.ray/3)];
 r.ticks++;r.actions+=(kind?-1:1)*(x*Math.cos(angle)+y*Math.sin(angle));r.force+=Math.hypot(x,y);
 for(const edge of groups[b.ray]){
 edge.prev=net.ws[edge.k];
 if(b.hit){r.fast+=(U.eFast[edge.q]*U.dE1)**2;r.slow+=(U.eSlow[edge.q]*U.dE2)**2;r.samples++}
 }
 }
 }
 function after(p){
 for(let kind=0;kind<2;kind++){
 const b=p[kind];if(!b)continue;
 const r=stats[kind*2+Number(b.hit)];
 for(const edge of groups[b.ray]){
 const d=net.ws[edge.k]-edge.prev;
 r.dot+=(kind?-1:1)*d*edge.coef;r.abs+=Math.abs(d);
 }
 }
 }
 return {stats,before,after};
}
function run(seed,N,mode,arm,events){
 SA.params.plasticity=arm!=='NoLearn';
 const brain=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=new SA.SpikingNet(brain),U=net.univ,o=18+N,mot=six.map(()=>0),rounds=[],lags=[],rng=SA.mulberry32(seed*13+123);
 const P=probe(net);let err=0;
 for(let j=0;j<8;j++){
 const w=arena(seed*1009+j*97+13,mode),list=arm==='Shuffle'?events[j].slice():[];
 if(arm==='Shuffle')for(let i=1499;i>0;i--){const b=Math.floor(rng()*(i+1));[list[b],list[i]]=[list[i],list[b]]}
 if(arm==='Full')events.push(list);
 const a=six.map(()=>0);
 for(let t=0;t<1500;t++){
 w.sense(net.ext,t);w.observe(net.ext,t);for(let m=0;m<6;m++)net.ext[o+m]=3;
 for(let s=0;s<SA.params.substeps;s++){
 net.step();for(let m=0;m<6;m++)mot[m]+=net.spiked[o+m];
 }
 let x=0,y=0;
 for(let m=0;m<6;m++){
 const v=a[m]=clamp((net.rate(o+m)-.08)*6,0,1);
 x+=v*Math.cos(angles[m]);y+=v*Math.sin(angles[m]);
 }
 const ev=w.step(a,t);if(arm==='Full')list.push(ev);
 const f=arm==='Shuffle'?list[t]:ev,bump=f[2]?.02/(U.ur.painGain*(U.prevBump>0?.45:1)):0;
 P.before(w.approach,x,y);
 net.modulate(f[0],f[1],bump,false);
 P.after(w.approach);
 err=Math.max(err,Math.abs((f[0]-f[1])/(U.rMag*Math.max(1,U.rFreq*22))-net.reward-f[2]));
 }
 rounds.push(w.s);lags.push(w.lags);
 }
 const total=k=>rounds.reduce((s,r)=>s+r[k],0);
 assert(err<1e-6&&lags.flat().length===total('food')+total('hazard'));
 return {seed,N,mode,arm,rounds,lags,score:+total('score').toFixed(4),zeroCost:total('food')-total('hazard'),food:total('food'),hazard:total('hazard'),wall:total('wall')/120,stuck:total('stuck')/120,mot,alignment:P.stats,fast:U.dE1,slow:U.dE2,err,nan:U.nanCount,clips:U.hardClips};
}
const modes=['base','elastic','dense'],arms=['Full','NoLearn','Shuffle'];
const meta={engine,hash:sha(__filename),modes,arms,seeds:seq(16).map(i=>50001+i),rounds:8,ticks:1500,node:process.version,substeps:SA.params.substeps};
function gate(){
 for(const mode of modes){
 let count=0,hits=0;const e=new Float64Array(18);
 for(let j=0;j<4;j++){
 const w=arena(49001*1009+j*97+13,mode);
 for(let t=0;t<1500;t++){w.sense(e,t);w.observe(e,t);assert(e.every(Number.isFinite));
 w.step(six.map(m=>clamp((e[m*3]-.5*e[m*3+1]-e[m*3+2])/10,0,1)),t)}
 count+=w.s.food;hits+=w.s.hazard;
 }
 assert(count>hits);console.log(mode,count,hits);
 }
}
if(process.argv[2]==='verify'){
 gate();const events=[];
 for(const arm of arms){
 const r=run(49001,128,'base',arm,events),old=require('./motor_inhibition/49001_0.json').rows.find(x=>x.N===128&&x.arm===arm);
 for(const k of ['score','zeroCost','rounds','mot','wall','stuck','nan','clips'])assert.deepStrictEqual(r[k],old[k]);
 console.log('baseline parity',arm,r.alignment.map(x=>x.ticks));
 }
}else if(process.argv[2]){
 for(const seed of meta.seeds.filter((s,i)=>i%8===+process.argv[2]))for(const mode of modes){
 const rows=[];
 for(const N of [128,256,512]){
 const events=[];for(const arm of arms)rows.push(run(seed,N,mode,arm,events));
 }
 fs.writeFileSync('hex_credit/'+seed+'_'+mode+'.json',JSON.stringify({meta,rows}),{flag:'wx'});
 }
}else{
 fs.mkdirSync('hex_credit');for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}

