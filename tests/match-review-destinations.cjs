// Run against a local static server rooted at dist: node tests/match-review-destinations.cjs [URL].
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const csv = rows => [['id','title','sku'],...rows].map(row=>
    row.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\n');
const bottle='Вода негазированная питьевая СВЯТОЙ ИСТОЧНИК 0,5 л';
const caseTitle='Вода Святой Источник 0.5 литра, без газа, пэт, 12 шт. в уп.';
const correctCase='Вода питьевая негазированная минеральная 500мл пл/бут х12шт/кор Святой источник (КОР)(КОД 76420) (+18°С)';
const code='4603934000786', caseCode='4603934001189';
const right=[
    ['0001',bottle,code],
    ['0002',correctCase,caseCode],
    ['0001','Кабель Vento X21 2 м','sku-cable'], // Same ID, different row.
];
const trueBottle=['001',bottle,code];
const wrongCase=['002',caseTitle,code];
const cable=['003',right[2][1],right[2][2]];
const titleOnlyBottle=['006',bottle,''];
const unrelated=['004','Кастрюля 9 л',''];
const blankPunctuation=['005','!!!',''];

(async()=>{
    const url=new URL(process.argv[2]||'http://127.0.0.1:8000/match/');
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN});
    try{
        const page=await browser.newPage({viewport:{width:430,height:900}});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',route=>new URL(route.request().url()).origin===url.origin?route.continue():route.abort());
        await page.goto(url.href);
        await page.locator('#train').click();
        await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Модель обучена'));
        const upload=(which,rows)=>page.locator('#catalog'+which).setInputFiles({
            name:'catalog'+which+'.csv',mimeType:'text/csv',buffer:Buffer.from(csv(rows)),
        });
        await upload('B',right);
        async function run(rows) {
            await upload('A',rows);
            await page.locator('#batch').click();
            const btn=page.locator('#exportCsv');
            const [file]=await Promise.all([page.waitForEvent('download'),btn.click()]);
            const chunks=[];
            for await(const part of await file.createReadStream())chunks.push(part);
            const raw=Buffer.concat(chunks).toString('utf8');
            assert.equal(file.suggestedFilename(),'neuromatch-candidates.csv');
            const table=await page.evaluate(async data=>(await import('../model.mjs')).parseCSV(data),raw);
            assert.deepEqual(table.header,['left_id','left_title','right_id','right_title','score','status','right_source_row','right_candidate_count']);
            return table.rows;
        }
        let rows=await run([trueBottle,wrongCase,cable,titleOnlyBottle,unrelated,blankPunctuation]);
        assert.deepEqual(rows.slice(0,4).map(r=>[r[0],r[2],r[5],r[6],r[7]]), [
            ['001','0001','match','1','3'],['002','0001','match','1','3'],['003','0001','match','3','1'],['006','0001','review','1','3'],
        ]);
        assert.equal(rows[1][4],'0.90195');
        assert.equal(rows[4][5],'different');
        assert.equal(rows[4][7],'');
        assert.deepEqual(rows[5].slice(2),['','','','review','','']);
        assert.equal(await page.locator('#candidates li').filter({hasText:'кандидат для 3 строк'}).count(),3);
        assert.equal(await page.locator('#candidates li').filter({hasText:'003 ·'}).filter({hasText:'кандидат для'}).count(),0);
        rows=await run([trueBottle,['004','Святой Источник 0,5 л вода негазированная',code]]);
        assert.deepEqual(rows.map(r=>[r[5],r[7]]),[['match','2'],['match','2']]);
        rows=await run([wrongCase]);
        assert.deepEqual(rows.map(r=>[r[5],r[7]]),[['match','1']]);
        assert.equal(await page.locator('#candidates li').filter({hasText:'кандидат для'}).count(),0);
        assert.deepEqual(errors,[]);
        console.log('Passed: review export, duplicate IDs, valid shared offers, lone incorrect offer and recalculation.');
    }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
