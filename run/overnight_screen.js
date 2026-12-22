'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert'),crypto=require('crypto');
const load=require('../js/node_load'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const source=f=>fs.readFileSync(f,'utf8'),seq=n=>Array.from({length:n},(_,i)=>i);
const engine=Object.fromEntries(['node_load.js',...load.FILES].map(f=>[f,sha('../js/'+f)]));
assert(engine['core/net.js'].startsWith('b32371953fff00c5'));
const a=source('hex_stall.js'),b=source('motor_inhibition.js');
const arena=a.slice(a.indexOf('six=seq(6)'),a.indexOf('const categories=')).replace('six=seq(6)','const six=seq(6)');
const runner=b.slice(b.indexOf('function run('),b.indexOf("const dir='motor_inhibition'")).replace('makeNet(brain,gain)','new SA.SpikingNet(brain)');
const hex=SA=>new Function('seq','SA','assert',arena+runner+';return run;')(seq,SA,assert);
function parity(build){
 const plain=load(),off=build();
 function bench(SA,seed){
 const nOut=[2,3,6,8][seed%4],N=[128,256,512][seed%3],spec=SA.makeSpec({inputs:seq(18).map(i=>({name:'in_'+i,group:'s',tag:0,pos:[0,0]})),outputs:seq(nOut).map(i=>({name:'out_'+i,group:'m',tag:4,pos:[0,0],bias:3}))});
 const brain=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=new SA.SpikingNet(brain),hash=crypto.createHash('sha256'),U=net.univ;
 SA.params.plasticity=true;
 for(let t=0;t<96;t++){
 net.ext.fill(0);net.ext[(seed+t%7)%18]=12;
 for(let i=0;i<nOut;i++)net.ext[18+N+i]=3;
 for(let i=0;i<SA.params.substeps;i++){net.step();hash.update(net.spiked)}
 net.modulate(+(t%23===5),+(t%29===7),t%11===0?.4:0,false);
 }
 assert(!U.nanCount&&!U.hardClips&&net.ws.every(Number.isFinite)&&net.v.every(Number.isFinite));
 for(const x of [net.ws,net.syn,net.v,net.thr,U.eFast,U.eSlow])hash.update(x);
 return hash.digest('hex');
 }
 for(let i=0;i<32;i++){const seed=900001+i;assert.equal(bench(plain,seed),bench(off,seed))}
 console.log('OFF bitwise parity on 32 synthetic seeds, 2/3/6/8 outputs');
 return bench;
}
function screen(cfg){
 const build=require('./'+cfg.file),id=process.argv[2];
 const meta={engine,config:cfg,hash:sha(__filename),variant:sha(cfg.file),driver:sha(cfg.driver),arena:sha('hex_stall.js'),runner:sha('motor_inhibition.js'),node:process.version,seeds:seq(16).map(i=>cfg.start+i)};
 if(id==='verify'){
 const bench=parity(build);
 for(const strength of cfg.strengths){const sa=build({strength});for(let i=0;i<32;i++)bench(sa,900001+i)}
 console.log('Enabled finite checks passed');
 }else if(id){
 const runs=[0,...cfg.strengths].map(strength=>({strength,run:hex(build({strength}))}));
 for(const seed of meta.seeds.filter((s,i)=>i%8===+id))for(const {strength,run} of runs){
 const rows=[];
 for(const N of [128,256,512]){
 const events=[];
 for(const arm of ['Full','NoLearn','Shuffle'])rows.push(run(seed,N,strength,arm,events));
 }
 fs.writeFileSync(cfg.dir+'/'+seed+'_'+strength+'.json',JSON.stringify({meta,rows}),{flag:'wx'});
 }
 }else{
 fs.mkdirSync(cfg.dir);for(let i=0;i<8;i++)require('child_process').fork(path.resolve(cfg.driver),[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
 }
}
module.exports={screen,parity,hex};
