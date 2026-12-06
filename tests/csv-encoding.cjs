// Run against a local static server rooted at dist: node tests/csv-encoding.cjs [URL].
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const source = 'id;title;sku\r\n00017;Кабель Vero X20 2 м;00123';
const targets = 'id;title;sku\r\n00018;Переходник Vero X20 2 шт;00123\r\n00019;Кабель Vero X20 2 м;00123';
const trainPairs = 'left;right;same\r\nКабель;Провод;1';
const training = 'id;title;category\r\n00017;Кабель Vero;кабели\r\n00018;Кабель Triton;кабели\r\n00019;Адаптер Alto;адаптеры\r\n00020;Адаптер Quar;адаптеры';
const utf8 = s => Buffer.from('\uFEFF'+s);
function cp1251(s) {
    return Buffer.from([...s].map(c=>{
        const cp=c.codePointAt(0);
        if(cp<=127)return cp;
        assert.ok(cp>=0x410&&cp<=0x44f,'fixture encoder only supports ASCII and А–я');
        return cp-0x410+0xc0;
    }));
}

(async()=>{
    const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN});
    const errors=[];
    async function open(path){
        const page=await browser.newPage({viewport:{width:430,height:900}});
        page.setDefaultTimeout(5000);
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',route=>new URL(route.request().url()).origin===base.origin?route.continue():route.abort());
        await page.goto(new URL(path,base).href);
        return page;
    }
    const upload=(page,id,buffer)=>page.locator('#'+id).setInputFiles({name:'fixture.csv',mimeType:'text/csv',buffer});
    const waitText=(page,id,message)=>page.waitForFunction(([id,message])=>
        document.getElementById(id).textContent.includes(message),[id,message],{timeout:5000});
    const invalid=(page,id)=>waitText(page,id,'CSV UTF-8');
    async function readDownload(file){
        const chunks=[];
        for await(const part of await file.createReadStream())chunks.push(part);
        return Buffer.concat(chunks).toString('utf8');
    }
    try {
        const match=await open('match/');
        await match.locator('#train').click();
        await waitText(match,'status','Модель обучена');
        const text=await match.locator('#pairs').inputValue();
        await upload(match,'pairFile',cp1251(trainPairs));
        await invalid(match,'status');
        assert.equal(await match.locator('#pairs').inputValue(),text);
        async function runMatch() {
            await match.locator('#batch').click();
            const [file]=await Promise.all([match.waitForEvent('download'),match.locator('#exportCsv').click()]);
            return readDownload(file);
        }
        await upload(match,'catalogA',utf8(source));
        await upload(match,'catalogB',Buffer.from(targets));
        const first=await runMatch();
        assert.match(first,/"00017","Кабель Vero X20 2 м","00019","Кабель Vero X20 2 м"/);
        await upload(match,'catalogA',cp1251(source));
        await invalid(match,'batchStatus');
        assert.equal(await match.locator('#batch').isDisabled(),true);
        assert.equal(await match.locator('#exportCsv').isDisabled(),true);
        await upload(match,'catalogA',utf8(source));
        await waitText(match,'batchStatus','Каталог A: 1 позиций.');
        await upload(match,'catalogB',cp1251(targets));
        await invalid(match,'batchStatus');
        assert.equal(await match.locator('#batch').isDisabled(),true);
        await upload(match,'catalogB',utf8(targets));
        assert.match(await runMatch(),/"00019"/);
        await upload(match,'catalogA',Buffer.alloc(250001,0xff));
        await waitText(match,'batchStatus','250 КБ');
        await upload(match,'pairFile',utf8(trainPairs));
        await waitText(match,'status','Пары загружены');
        assert.equal(await match.locator('#pairs').inputValue(),trainPairs.replaceAll('\r\n','\n'));

        const table=await open('');
        const before=await table.locator('#csv').inputValue();
        await upload(table,'csvFile',cp1251(training));
        await invalid(table,'dataInfo');
        assert.equal(await table.locator('#csv').inputValue(),before);
        await upload(table,'csvFile',utf8(training));
        await waitText(table,'dataInfo','4 строк');
        assert.match(await table.locator('#csv').inputValue(),/00017;Кабель Vero;кабели/);
        await table.locator('#train').click();
        await waitText(table,'trainStatus','Проверены INT8-веса');
        const downloads=[];
        table.on('download',event=>downloads.push(event));
        await upload(table,'batch',cp1251(source));
        await invalid(table,'trainStatus');
        assert.equal(downloads.length,0);
        const [file]=await Promise.all([table.waitForEvent('download'),upload(table,'batch',utf8(source))]);
        assert.equal(file.suggestedFilename(),'neurotable-predictions.csv');
        assert.match(await readDownload(file),/"00017","Кабель Vero X20 2 м","00123"/);
        await upload(table,'csvFile',Buffer.alloc(4500001,0xff));
        await waitText(table,'dataInfo','4,5 МБ');
        assert.deepEqual(errors,[]);
        console.log('Passed: UTF-8/BOM recovery, rejection of Windows-1251, mixed catalogs, limits and intact CSV IDs.');
    } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
