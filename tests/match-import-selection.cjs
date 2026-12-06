// Run against a local static server rooted at dist: node tests/match-import-selection.cjs [URL].
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const title = 'Кабель Vero X20';
const good = id => 'ID;TITLE;SKU\n'+id+';'+title+';00123';
const bad = 'id;description\n00018;broken';
const catalog = 'id;TITLE;title;sku\n00017;'+title+';Переходник Vero X20;00123';
const pair = 'LEFT;RIGHT;SAME\nКабель;Провод;1';
const ambiguous = 'left;right;SAME;same\nКабель;Переходник;0;1';
const mode = process.env.CSV_CASE || 'all';

(async()=>{
    const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN});
    try {
        const page=await browser.newPage({viewport:{width:430,height:900}});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.setDefaultTimeout(5000);
        await page.route('**/*',route=>new URL(route.request().url()).origin===base.origin?route.continue():route.abort());
        // Gate only designated File reads. The picker, parsing, UI and export are real.
        await page.addInitScript(()=>{
            const gates=new Map(), finished=new Set();
            for(const method of ['arrayBuffer','text']){
                const read=File.prototype[method];
                File.prototype[method]=async function(){
                    if(!this.name.startsWith('slow-'))return read.call(this);
                    await new Promise(resolve=>gates.set(this.name,resolve));
                    try{return await read.call(this);}finally{finished.add(this.name);}
                };
            }
            window.gated=name=>gates.has(name);
            window.finishedRead=name=>finished.has(name);
            window.release=name=>{ const done=gates.get(name); gates.delete(name); done(); };
        });
        await page.goto(new URL('match/',base).href);
        const locate=id=>page.locator('#'+id);
        const upload=(id,raw,name='fixture.csv')=>locate(id).setInputFiles({name,mimeType:'text/csv',buffer:Buffer.from(raw)});
        const waitText=(id,msg)=>page.waitForFunction(([id,msg])=>document.getElementById(id).textContent.includes(msg),[id,msg]);
        async function start(id,raw,name){
            await upload(id,raw,name);
            await page.waitForFunction(name=>window.gated(name),name);
        }
        async function finish(name){
            await page.evaluate(name=>window.release(name),name);
            await page.waitForFunction(name=>window.finishedRead(name),name);
        }
        async function review(){
            await locate('batch').click();
            const [file]=await Promise.all([page.waitForEvent('download'),locate('exportCsv').click()]);
            const chunks=[];
            for await(const part of await file.createReadStream())chunks.push(part);
            return Buffer.concat(chunks).toString('utf8');
        }
        const closed=async()=>{
            assert.equal(await locate('batch').isDisabled(),true);
            assert.equal(await locate('exportCsv').isDisabled(),true);
            assert.equal(await locate('candidates').locator('li').count(),0);
        };
        await locate('train').click();
        await waitText('status','Модель обучена');
        await upload('catalogB',good('00099'));
        await waitText('batchStatus','Каталог B:');
        if(mode==='all'||mode==='headers'){
            const before=await locate('pairs').inputValue();
            await upload('pairFile',ambiguous);
            await waitText('status','Повторяющаяся колонка без учёта регистра: same.');
            assert.equal(await locate('pairs').inputValue(),before);
            await upload('pairFile',pair);
            await waitText('status','Пары загружены');
            assert.equal(await locate('pairs').inputValue(),pair);
            await upload('catalogA',good('00018'));
            assert.match(await review(),/"00018","Кабель Vero X20","00099"/);
            await upload('catalogA',catalog);
            await waitText('batchStatus','Повторяющаяся колонка без учёта регистра: title.');
            await closed();
        }
        if(mode==='all'||mode==='race'){
            await start('catalogA',good('00017'),'slow-first.csv');
            await upload('catalogA',good('00018'));
            await waitText('batchStatus','Каталог A:');
            await finish('slow-first.csv');
            assert.match(await review(),/"00018","Кабель Vero X20","00099"/);
            await start('catalogA',good('00017'),'slow-valid.csv');
            await upload('catalogA',bad);
            await waitText('batchStatus','Нужны колонка title');
            await finish('slow-valid.csv');
            await closed();
            assert.match(await locate('batchStatus').textContent(),/Нужны колонка title/);
            await start('catalogA',bad,'slow-invalid.csv');
            await upload('catalogA',good('00018'));
            await waitText('batchStatus','Каталог A:');
            await finish('slow-invalid.csv');
            assert.match(await locate('batchStatus').textContent(),/Каталог A:/);
            assert.match(await review(),/"00018","Кабель Vero X20","00099"/);
            await start('catalogA',good('00021'),'slow-a.csv');
            await start('catalogB',good('00022'),'slow-b.csv');
            await finish('slow-b.csv');
            await waitText('batchStatus','Каталог B:');
            await closed();
            await finish('slow-a.csv');
            assert.match(await review(),/"00021","Кабель Vero X20","00022"/);
            await start('catalogA',good('00017'),'slow-demo-a.csv');
            await start('catalogB',bad,'slow-demo-b.csv');
            await locate('sampleCatalogs').click();
            await finish('slow-demo-a.csv');
            await finish('slow-demo-b.csv');
            assert.match(await locate('batchStatus').textContent(),/Демо: 3 позиции в A, 4 позиции в B/);
            assert.match(await review(),/"A1","Смартфон/);
        }
        assert.deepEqual(errors,[]);
        console.log('Passed NeuroMatch CSV selection: '+mode);
    } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
