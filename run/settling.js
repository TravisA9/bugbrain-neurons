'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert'),crypto=require('crypto');
const load=require('../js/node_load'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const engine=Object.fromEntries(['node_load.js',...load.FILES].map(f=>[f,sha('../js/'+f)]));
const original=require('./univ_proof_v12_results.json').engineHashes;
for(const f of ['base','develop','net'])assert.equal(engine['core/'+f+'.js'],original[f]);
function build({fastInterface=false}={}){
 if(!fastInterface)return load();
 const ctx=vm.createContext({console,performance,Math,Date,JSON,setTimeout});
 for(const f of load.FILES){
 let p=path.resolve('../js',f),s=fs.readFileSync(p,'utf8');
 if(f==='core/net.js'){
 const old='if (rs < 0.05) th += 0.045 * (rs - 0.05);';
 assert.equal(s.split(old).length,2);
 s=s.replace(old,'if (rs < 0.05) { const silent = Math.max(0,1-rs/0.01); th += 0.045 * (1+11*silent*silent) * (rs-0.05); }');
 }
 vm.runInContext(s,ctx,{filename:p});
 }
 return ctx.SpikingArena;
}
const read=f=>fs.readFileSync(f,'utf8');
function runner(fastInterface){
 const SA=build({fastInterface});
 const prepare=(file,first,last,fun)=>new Function('require','__filename','__dirname','SA','range','fs','path','assert','hash','engine',
 read(file).slice(read(file).indexOf(first),read(file).indexOf(last))+';return '+fun)(require,path.resolve(file),__dirname,SA,n=>Array.from({length:n},(_,i)=>i),fs,path,assert,sha,engine);
 const test=prepare('population.js','function rng(','let donor;','run');
 const life=prepare('population_dev.js','const suite=','const dir=','life');
 return (seed,N,world)=>{
 let r=world==='K32'?test(seed,N,32,'fixed','Full'):life(seed,N,world,'fixed');
 delete r.events;delete r.ms;
 return {...r,world,mode:fastInterface?'fast':'birth'};
 };
}
const meta={engine,files:Object.fromEntries(['settling.js','population.js','population_dev.js','univ_proof_suite.js'].map(f=>[f,sha(f)])),seeds:Array.from({length:32},(_,i)=>47001+i),node:process.version};
const dir='settling';
if(process.argv[2]==='verify'){
 const base=runner(false),fast=runner(true);
 for(const world of ['K32','bug','beacon']){
 const old=require('./'+(world==='K32'?'population':'population_dev')+'/46001.json').rows.find(r=>r.N===256&&r.mode==='fixed'&&(r.world||'K32')===world);
 const r=base(46001,256,world);delete old.ms;delete old.events;
 assert.deepStrictEqual(JSON.parse(JSON.stringify(r)),{...old,world,mode:'birth'});
 console.log(world,'off parity');
 }
 const trial=fast(46001,256,'K32');assert(!trial.pre.tick&&trial.diag[4].dw===0);console.log('Opt-in smoke passed');
}else if(process.argv[2]){
 const base=runner(false),fast=runner(true);
 for(const seed of meta.seeds.filter((s,i)=>i%8===+process.argv[2])){
 const rows=[];
 for(const w of ['K32','bug','beacon'])for(const N of w==='K32'?[256,512]:[128,256,512]){
 rows.push(base(seed,N,w),fast(seed,N,w));
 }
 fs.writeFileSync(dir+'/'+seed+'.json',JSON.stringify({meta,rows}),{flag:'wx'});
 }
}else{
 fs.mkdirSync(dir);for(let i=0;i<8;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}
