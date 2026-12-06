import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { train, predict, pack } from '../../dist/model.mjs';

// Invented Cyrillic offers, not the Ru-ProductTaxonomy records. Some held-out
// aliases deliberately lack category words. All encoding modes reuse one split.
const families = {
  phone: ['Смартфон Орбита А', 'Телефон Точка Б', 'Смартфон Маяк', 'Вектор Пять'],
  laptop: ['Ноутбук Гармония К', 'Ноутбук Тихая линия', 'Лэптоп Дюна', 'Север Семь'],
  case: ['Чехол Неон для телефона', 'Накладка Шаг для смартфона', 'Чехол Волна', 'Луч Девять'],
};
const tags = {phone:'смартфоны мобильная связь', laptop:'ноутбуки портативные компьютеры', case:'чехлы защитные накладки'};
const trainSet=[], testSet=[];
for (const [label,titles] of Object.entries(families)) {
  titles.forEach((title,i)=>{
    const dest=i<2?trainSet:testSet;
    for (const n of i<2?[32,64,128,256]:[16,80,160,320]) dest.push({title:title+' '+n, label, family:label+':'+i});
  });
}
const trainingFamilies=new Set(trainSet.map(r=>r.family));
assert.ok(testSet.every(r=>!trainingFamilies.has(r.family)));
const labels=Object.keys(families).sort();
assert.deepEqual([...new Set(testSet.map(x=>x.label))].sort(),labels);

function summarize(rows) {
  const correct=rows.filter(r=>r.prediction===r.label).length;
  const macroF1=labels.reduce((s,l)=>{
    const actual=rows.filter(r=>r.label===l).length, predicted=rows.filter(r=>r.prediction===l).length;
    const tp=rows.filter(r=>r.label===l&&r.prediction===l).length;
    return s+(actual+predicted?2*tp/(actual+predicted):0);
  },0)/labels.length;
  const review = Object.fromEntries([.65,.8].map(t=>{
    const accepted=rows.filter(r=>r.score>=t);
    return [t,{accepted:accepted.length,coverage:accepted.length/rows.length,
      wrong:accepted.filter(r=>r.prediction!==r.label).length}];
  }));
  return {correct,total:rows.length,macroF1,review};
}

function grams(text) {
  const set=new Set();
  for(const word of text.toLowerCase().match(/\p{L}+/gu)||[]) {
    const w='^'+word+'$';
    for(let i=0;i+2<w.length;i++)set.add(w.slice(i,i+3));
  }
  return set;
}
const indexed=trainSet.map(r=>({...r,set:grams(r.title)}));
const nearest = r => {
  const set=grams(r.title);
  let best=null,similarity=-1;
  for(const t of indexed) {
    const shared=[...set].filter(g=>t.set.has(g)).length;
    const s=shared/(set.size+t.set.size-shared||1);
    if(s>similarity){best=t;similarity=s;}
  }
  return best.label;
};

const metrics={};
let phpCases=0;
for(const [mode,encode] of Object.entries({
  clean:r=>r.title,
  withTags:r=>r.title+' | '+tags[r.label],
  // Variant marker keeps the trainer from deduplicating each tag-only class into one row.
  tagsControl:r=>tags[r.label]+' | '+r.title.match(/\d+$/)[0],
})) {
  const {model}=train(trainSet.map(r=>[encode(r),r.label]),{holdout:0});
  const texts=testSet.map(encode);
  const predictions=texts.map(text=>predict(model,text));
  metrics[mode]=summarize(predictions.map(([p],i)=>({label:testSet[i].label,prediction:p.label,score:p.score})));
  if(process.env.PHP_BIN) for(const threshold of [.65,.8]) {
    const run=spawnSync(process.env.PHP_BIN,[fileURLToPath(new URL('../../tests/php_predict.php',import.meta.url))],{
      input:JSON.stringify({model:pack(model),texts,threshold}),encoding:'utf8',
    });
    assert.equal(run.status,0,run.error?.message??run.stderr);
    const out=JSON.parse(run.stdout);
    assert.equal(out.length,texts.length);
    for(const [i,row] of out.entries()){
      const js=predictions[i];
      assert.deepEqual(row.top.map(p=>p.label),js.map(p=>p.label));
      assert.equal(row.needs_review,js[0].score<threshold);
      for(const [j,p] of row.top.entries()) assert.ok(Math.abs(p.score-js[j].score)<1e-10);
      phpCases++;
    }
  }
}
const baseline=summarize(testSet.map(r=>({...r,prediction:nearest(r)})));
delete baseline.review; // Nearest-neighbor similarity is not comparable to model scores.
assert.equal(metrics.withTags.correct,testSet.length);
assert.equal(metrics.tagsControl.correct,testSet.length);
assert.ok(metrics.clean.correct<metrics.withTags.correct);
console.log(JSON.stringify({training:trainSet.length,heldOut:testSet.length,metrics,baseline,phpCases},null,2));
