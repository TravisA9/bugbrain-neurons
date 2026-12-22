// Run from lanes/umsb/run. Test the original harness in memory, then compare
// every emitted record against the archived pilot without overwriting it.
const fs=require('fs'),assert=require('assert'),path=require('path');
if(require.main===module){
 const file=path.resolve('stage_a.js');
 const src=fs.readFileSync(file,'utf8').split("if(process.argv.includes('--diag'))")[0]
 .replace('net.step();steps++;',`
 if(s===0){
 const input=Array.from(net.ext.slice(0,32)),power=input.reduce((a,b)=>a+b);
 assert.equal(power,t<8?12:0);
 if(t<8){
 const decoded=cues.indexOf(input.indexOf(12));
 assert.equal(decoded,c);
 if(t===0){audit.delivered++;audit.correct+=+(decoded%2===c%2)}
 }
 }
 net.step();steps++;
 if(t<8&&net.spiked[cues[c]])audit.spikes++;
 `)
 .replace('train.forEach((c,i)=>',`
 assert.equal(new Set(cues).size,K);
 for(const block of [train,test]){
 assert.equal(block.filter(c=>c%2).length,block.length/2);
 for(let j=0;j<K;j++)assert.equal(block.filter(c=>c===j).length,block.length/K);
 }
 train.forEach((c,i)=>`);
 const results=[];
 for(const N of [128,512])for(const K of [2,32])for(const mode of ['fixed','matched']){
 const audit={N,K,mode,delivered:0,correct:0,spikes:0};
 new Function('require','__filename','__dirname','audit','N','K','mode',src+'\nrun(41001,N,K,mode,"Full");')(require,file,__dirname,audit,N,K,mode);
 assert.equal(audit.delivered,128+(mode==='fixed'?256:32*K));assert.equal(audit.correct,audit.delivered);assert(audit.spikes>0);results.push(audit);
 }
 console.table(results);fs.writeFileSync('stage_a_preflight.json',JSON.stringify(results,null,2));
}else{
 const write=fs.writeFileSync;
 fs.writeFileSync=function(file,data,...args){
 if(!/^stage_a_(free_)?[0-3]\.json$/.test(file))return write.call(fs,file,data,...args);
 const omit=(k,v)=>k==='ms'?undefined:v;
 const original=JSON.parse(fs.readFileSync(file,'utf8'),omit),fresh=JSON.parse(data,omit);
 assert.deepStrictEqual(fresh.meta,original.meta);
 assert.deepStrictEqual(fresh.rows,original.rows.slice(0,fresh.rows.length));
 if(fresh.rows.length===original.rows.length)console.log(file,fresh.rows.length,'records matched');
 };
}
