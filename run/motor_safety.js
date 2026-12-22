'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert');
const arg=process.argv[2];process.argv[2]='export';
const {SA,meta,makeNet,seq,read,sha,engine,getNet}=require('./motor_inhibition');
const dir='motor_safety';
function prepare(file,first,last,fun){
 const source=read(file).slice(read(file).indexOf(first),read(file).indexOf(last));
 return new Function('require','__filename','__dirname','SA','range','fs','path','assert','hash','engine','create',
 source.replace('new SA.SpikingNet(','create(')+';return '+fun)(require,path.resolve(file),__dirname,SA,seq,fs,path,assert,sha,engine,brain=>makeNet(brain,gain));
}
let gain=0;
const test=prepare('population.js','function rng(','let donor;','run');
const life=prepare('population_dev.js','const suite=','const dir=','life');
function measure(seed,N,world,g){
 gain=g;
 const r=world==='K32'?test(seed,N,32,'fixed','Full'):life(seed,N,world,'fixed'),net=getNet();
 delete r.events;delete r.ms;
 if(world==='K32'){
 assert.equal(r.diag[4].dw,0);
 Object.assign(r,{score:r.accuracy*100,rate:r.diag[4].rate*100,active:r.diag[4].active*100,concentration:r.diag[4].concentration*100});
 }
 return {...r,world,gain,mode:gain?'inhibit':'birth',nan:net.univ.nanCount,clips:net.univ.hardClips,nOut:net.g.nOut};
}
if(arg==='verify'){
 for(const w of ['K32','bug','beacon']){
 const r=measure(47001,256,w,0),prev=require('./settling/47001.json').rows.find(a=>a.N===256&&a.world===w&&a.mode==='birth');
 for(const [k,v] of Object.entries(prev))assert.deepStrictEqual(JSON.parse(JSON.stringify(r[k])),v);
 console.log(w,r.nOut,'off parity');
 }
}else{
 const selected=require('./motor_selection.json').selected;
 assert(meta.strengths.includes(selected)&&selected>0);
 if(arg){
 for(const seed of meta.seeds.filter((s,i)=>i%8===+arg)){
 const rows=[];
 for(const world of ['K32','bug','beacon'])for(const N of world==='K32'?[256,512]:[128,256,512])for(const g of [0,selected])rows.push(measure(seed,N,world,g));
 fs.writeFileSync(dir+'/'+seed+'.json',JSON.stringify({meta,selected,script:sha(__filename),rows}),{flag:'wx'});
 }
 }else{
 fs.mkdirSync(dir);for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
 }
}
