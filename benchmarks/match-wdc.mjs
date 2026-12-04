import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {describe,decision,fit,matchCatalogs,vector} from "../dist/match/model.mjs";
const [trainPath,testPath,cutoff=".8"]=process.argv.slice(2);
const threshold=Number(cutoff);
if(!trainPath||!testPath||!Number.isFinite(threshold)||threshold<=.5||threshold>1){
  console.error("Usage: node benchmarks/match-wdc.mjs TRAIN.json.gz TEST.json.gz [threshold > .5 and <= 1]");
  process.exit(2);
}
const load=f=>gunzipSync(readFileSync(f),{maxOutputLength:64<<20}).toString().trim().split("\n").map(line=>{
  const r=JSON.parse(line);
  if(![0,1].includes(r.label)||typeof r.title_left!=="string"||typeof r.title_right!=="string"||
     [r.id_left,r.id_right,r.cluster_id_left,r.cluster_id_right].some(x=>x==null))throw Error("Invalid WDC pair");
  return r;
});
const train=load(trainPath),test=load(testPath);
const trainIds=new Set(train.flatMap(r=>[r.cluster_id_left,r.cluster_id_right]));
if(test.some(r=>trainIds.has(r.cluster_id_left)||trainIds.has(r.cluster_id_right)))throw Error("clusters overlap");
const {model,training}=fit(train.map(r=>({left:r.title_left,right:r.title_right,same:r.label})));
const rows=test.map(r=>{
 const a=describe(r.title_left), b=describe(r.title_right);
 return {r,score:decision(model,a,b).score,jaccard:vector(a,b)[0],exact:+(!!a.name&&a.name===b.name)};
});
function stats(rows,fn){
 let tp=0,fp=0,tn=0,fn0=0,review=0;
 for(const x of rows){const d=fn(x); if(d==="match")x.r.label?tp++:fp++; else if(d==="different")x.r.label?fn0++:tn++;else review++;}
 return {tp,fp,tn,fn:fn0,review,precision:tp/(tp+fp),recall:tp/rows.filter(x=>x.r.label).length,reviewRate:review/rows.length};
}
const groups=Map.groupBy(rows,x=>x.r.id_left);
const valid=[...groups.values()].filter(g=>g.some(x=>x.r.label)&&g.some(x=>!x.r.label));
const ranking=key=>{let correct=0,tie=0;for(const g of valid){const hi=Math.max(...g.map(x=>x[key]??-1));const top=g.filter(x=>(x[key]??-1)===hi);if(top.every(x=>x.r.label))correct++;else if(top.some(x=>x.r.label))tie++;}return {groups:valid.length,correct,tie};};
const band=score=>score==null?"review":score>=threshold?"match":score<=1-threshold?"different":"review";
const hard=rows.filter(x=>!x.r.label&&x.r.is_hard_negative);
async function batchStats(pools){
  const tally={pools:pools.length,correctMatch:0,wrongMatch:0,review:0,different:0};
  for(const g of pools){
    // A catalog has one row per listed offer.
    const candidates=[...new Map(g.map(x=>[x.r.id_right,x])).values()];
    if(candidates.length>250)throw Error("Labeled candidate pool exceeds the demo's limit");
    const [picked]=await matchCatalogs(model,[{title:g[0].r.title_left}],
      candidates.map(x=>({title:x.r.title_right,label:x.r.label})),threshold);
    if(picked.status==="match")tally[picked.b.label?"correctMatch":"wrongMatch"]++;
    else tally[picked.status]++;
  }
  return tally;
}
const onlyNegative=[...groups.values()].filter(g=>g.every(x=>!x.r.label));
const mixedWithoutCounterpart=valid.map(g=>g.filter(x=>!x.r.label));
const batch=await batchStats(valid);
const batchOnlyNegative=await batchStats(onlyNegative);
const batchRemovedPositive=await batchStats(mixedWithoutCounterpart);
console.log(JSON.stringify({
  threshold,training,rawTrain:train.length,test:test.length,positive:test.filter(r=>r.label).length,
  model:stats(rows,x=>band(x.score)),
  jaccard:stats(rows,x=>band(x.jaccard)),
  exactOrReview:stats(rows,x=>x.exact?"match":"review"),
  hardNegatives:{total:hard.length,falseMatches:hard.filter(x=>band(x.score)==="match").length},
  batchWithGapRule:batch,
  batchOnlyNegative,
  batchRemovedPositive,
  ranking:{model:ranking("score"),jaccard:ranking("jaccard"),exact:ranking("exact")}
},null,2));
