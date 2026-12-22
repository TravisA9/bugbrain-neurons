'use strict';
const fs=require('fs'),assert=require('assert'),crypto=require('crypto'),load=require('../js/node_load'),SA=load();
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const meta=require('./stage_a_0.json').meta;
for(const [f,h] of Object.entries(meta.engine))assert.equal(hash('../js/'+f),h);
function clamp(x,a,b){return Math.max(a,Math.min(x,b))}
function makeConjunctiveContextWorld(SA,bank) {
  const W = 640, H = 460, R = 10, IR = 11, EYE_RANGE = 155, nEyes = 7, nCueTypes = 32;
  const eyeAngles = Array.from({ length: nEyes }, (_, k) => (k - 3) * 0.34);
  const walls = [[10, 10, 630, 10], [630, 10, 630, 450], [630, 450, 10, 450], [10, 450, 10, 10]];
  const chPerEye = 1 + nCueTypes; // wall + 8 cue types = 33 channels/eye
  const nIn = nEyes * chPerEye + 3, nOut = 2; // 234 sensors, 2 outputs
  const spec = SA.makeSpec({
    inputs: Array.from({ length: nIn }, (_, i) => ({ name: 'mc' + i, group: 'mc', tag: 0, pos: [0, 0] })),
    outputs: Array.from({ length: nOut }, (_, m) => ({ name: 'mw' + m, group: 'mw', tag: 4, pos: [0, 0], bias: 3.0 })),
  });
  function ptSeg2(px, py, s) {
    const dx = s[2] - s[0], dy = s[3] - s[1];
    let t = clamp(((px - s[0]) * dx + (py - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
    const ex = s[0] + t * dx - px, ey = s[1] + t * dy - py;
    return ex * ex + ey * ey;
  }
  function nearWall(x, y, r) { const r2 = r * r; for (const s of walls) if (ptSeg2(x, y, s) < r2) return true; return false; }

  return {
    spec,
    create(rSeed) {
      const rng = SA.mulberry32(rSeed);
      // Even cue types (1,3,5,7) rewarding (+1), odd cue types (2,4,6,8) toxic (-1) — all 8 distinct sensory channels!
      const isGoodType = tp => bank.indexOf(tp-1)%2===0;
      const items = [];
      const spawn = () => {
        let x, y;
        do { x = 25 + rng() * (W - 50); y = 25 + rng() * (H - 50); } while (nearWall(x, y, IR + 10));
        return { x, y, type: 1 + bank[Math.floor(rng()*bank.length)] };
      };
      for (let i = 0; i < 64; i++) items.push(spawn());
      let ax = 80 + rng() * (W - 160), ay = 80 + rng() * (H - 160), angle = rng() * Math.PI * 2;
      let good = 0, bad = 0, stuck = 0, t = 0;
      const histX = new Float32Array(30), histY = new Float32Array(30);
      const contact = [0, 0, 0];
      const eyes = Array.from({ length: nEyes }, () => ({ dist: EYE_RANGE, type: -1 }));

      function look() {
        for (let k = 0; k < nEyes; k++) {
          const ang = angle + eyeAngles[k], dx = Math.cos(ang), dy = Math.sin(ang);
          let best = EYE_RANGE, type = -1;
          for (const s of walls) {
            const sx = s[2] - s[0], sy = s[3] - s[1], den = dx * sy - dy * sx;
            if (Math.abs(den) < 1e-9) continue;
            const qx = s[0] - ax, qy = s[1] - ay;
            const tt = (qx * sy - qy * sx) / den, u = (qx * dy - qy * dx) / den;
            if (tt > 0 && tt < best && u >= 0 && u <= 1) { best = tt; type = 0; }
          }
          for (const it of items) {
            const fx = ax - it.x, fy = ay - it.y;
            if (fx * fx + fy * fy > (EYE_RANGE + IR * 2) ** 2) continue;
            const b = fx * dx + fy * dy, c = fx * fx + fy * fy - IR * IR, disc = b * b - c;
            if (disc < 0) continue;
            let tt = -b - Math.sqrt(disc); if (tt < 0) tt = 0;
            if (tt < best && -b + Math.sqrt(disc) > 0) { best = tt; type = it.type; }
          }
          eyes[k].dist = best; eyes[k].type = type;
        }
        contact[0] = contact[1] = contact[2] = 0;
        for (const s of walls) {
          if (ptSeg2(ax, ay, s) < (R + 4) ** 2) {
            const dx = s[2] - s[0], dy = s[3] - s[1];
            const u = clamp(((ax - s[0]) * dx + (ay - s[1]) * dy) / (dx * dx + dy * dy), 0, 1);
            const rel = Math.atan2(s[1] + u * dy - ay, s[0] + u * dx - ax) - angle;
            const wRel = Math.atan2(Math.sin(rel), Math.cos(rel));
            contact[wRel < -0.6 ? 0 : wRel > 0.6 ? 2 : 1] = 1;
          }
        }
      }
      look();

      return {
        get state() { return { ax, ay, angle, eyes, isGoodType }; },
        sense(ext) {
          for (let k = 0; k < nEyes; k++) {
            const e = eyes[k];
            if (e.type >= 0) ext[k * chPerEye + e.type] = (1 - e.dist / EYE_RANGE) * 11;
          }
          ext[nEyes * chPerEye + 0] = contact[0] * 14;
          ext[nEyes * chPerEye + 1] = contact[1] * 14;
          ext[nEyes * chPerEye + 2] = contact[2] * 14;
        },
        act(out) {
          const wl = clamp((out.rates[0] - 0.08) * 6, -1, 1);
          const wr = clamp((out.rates[1] - 0.08) * 6, -1, 1);
          angle += (wl - wr) * 0.12;
          const fwd = (wl + wr) * 0.5 * 3.2;
          const nx = ax + Math.cos(angle) * fwd, ny = ay + Math.sin(angle) * fwd;
          let bumped = 0;
          if (!nearWall(nx, ny, R)) { ax = nx; ay = ny; }
          else {
            bumped = 1;
            if (!nearWall(nx, ay, R)) ax = nx;
            else if (!nearWall(ax, ny, R)) ay = ny;
            else angle += 0.25;
          }
          const h = t % 30;
          if (t >= 30) { const ddx = ax - histX[h], ddy = ay - histY[h]; if (ddx * ddx + ddy * ddy < 100) stuck++; }
          histX[h] = ax; histY[h] = ay;
          let f0 = 0, p0 = 0;
          for (let i = 0; i < items.length; i++) {
            const it = items[i], dx = it.x - ax, dy = it.y - ay;
            if (dx * dx + dy * dy < (R + IR) ** 2) {
              if (isGoodType(it.type)) { good++; f0++; } else { bad++; p0++; }
              items[i] = spawn();
            }
          }
          t++;
          look();
          return { type:eyes[3].type, pos: f0, neg: p0, pain: bumped };
        },
        summary() { return { score: good - bad, extra1: good, extra2: bad, stuck }; },
      };
    },
  };
}
const R=2,L=1500;
function life(seed,N,bank,arm,src){
 const w=makeConjunctiveContextWorld(SA,bank),spec=w.spec,K=bank.length;
 SA.params.plasticity=arm!=='NoLearn';
 const g=SA.growCell({kind:'cell',seed,sc:{univGrow:1,univN:N},pl:{...SA.defaultPlasticity(),univLearn:1}},{seed,spec});
 const net=new SA.SpikingNet(g),o=g.nIn+N;assert.equal(g.nIn,234);assert.equal(g.nHid,N);
 const counts=new Float64Array(N),mot=[0,0],events=[],rounds=[],rng=SA.mulberry32(seed+99);
 let wall=0,spikes=0;
 const by=bank.map(()=>new Float64Array(N)),freq=bank.map(()=>0);
 for(let j=0;j<R;j++){
 const task=w.create(seed*1009+j*97+13),seq=src&&src[j].slice();events.push([]);
 if(seq)for(let i=L-1;i;i--){let k=Math.floor(rng()*(i+1));[seq[i],seq[k]]=[seq[k],seq[i]]}
 for(let t=0;t<L;t++){
 net.ext.fill(0);task.sense(net.ext);net.ext[o]=net.ext[o+1]=3;
 const cue=bank.findIndex(c=>net.ext[99+c+1]>0);if(cue>=0)freq[cue]++;
 for(let s=0;s<SA.params.substeps;s++){net.step();for(let h=0;h<N;h++)if(net.spiked[234+h]){counts[h]++;spikes++;if(cue>=0)by[cue][h]++}
 mot[0]+=net.spiked[o];mot[1]+=net.spiked[o+1]}
 const ev=task.act({rates:[net.rate(o),net.rate(o+1)]});wall+=ev.pain;events[j].push(ev);
 const r=seq?seq[t]:ev;net.modulate(r.pos,r.neg,r.pain,false);
 }
 rounds.push(task.summary());
 }
 let sel=[];
 for(let h=0;h<N;h++){let x=by.map((v,i)=>v[h]/(freq[i]||1)).filter((v,i)=>freq[i]);let sum=x.reduce((a,b)=>a+b,0);if(sum&&x.length>1)sel.push((x.length*Math.max(...x)/sum-1)/(x.length-1))}
 return {seed,N,K,arm,bank,rounds,events,score:rounds[0].score+rounds[1].score,wall:wall/(R*L),stuck:(rounds[0].stuck+rounds[1].stuck)/(R*L),rate:spikes/(N*R*L*SA.params.substeps),active:counts.filter(x=>x).length/N,concentration:Math.max(...mot)/(mot[0]+mot[1]),freq,selectivity:sel.length?sel.reduce((a,b)=>a+b)/sel.length:null,nan:net.univ.nanCount,clips:net.univ.hardClips};
}
if(process.argv[2]===undefined){
 for(let i=0;i<4;i++)require('child_process').fork(__filename,[String(i)]).on('exit',c=>{if(c)process.exitCode=1});
}else{
 let rows=[];
 for(let seed of meta.seeds.filter((_,i)=>i%4===+process.argv[2]))for(let K of [2,32]){
 const bank=require('./stage_a_'+process.argv[2]+'.json').rows.find(r=>r.seed===seed&&r.K===K).cues;
 const task=makeConjunctiveContextWorld(SA,bank).create(seed*1009+13),rng=SA.mulberry32(seed);
 let seen=0;
 for(let t=0;t<L;t++){const ext=new Float64Array(234);task.sense(ext);seen+=+(ext.some(v=>v>0));task.act({rates:[.23+.12*(rng()-.5),.23+.12*(rng()-.5)]})}
 const q=task.summary();assert(seen&&q.extra1+q.extra2>0&&q.stuck<L*.95);
 for(let N of [128,256,512]){
 const f=life(seed,N,bank,'Full');rows.push(f,life(seed,N,bank,'NoLearn'),life(seed,N,bank,'Shuffle',f.events));
 for(const r of rows)delete r.events;
 fs.writeFileSync('stage_a_free_'+process.argv[2]+'.json',JSON.stringify({meta:{...meta,freeHash:hash(__filename),R,L,nIn:234},rows}));
 }}
}
