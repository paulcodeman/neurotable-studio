import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogFrom,parsePairs} from '../dist/match/csv.mjs';
import {parseCSV} from '../dist/model.mjs';

test('rejects case-folded catalog and training header collisions', () => {
  assert.throws(()=>catalogFrom('id,title,Title,sku\n0001,Чай с мятой,Внутреннее имя,00017'),/колонка.*title/);
  assert.throws(()=>catalogFrom('id,title,sku,SKU\n0001,Чай с мятой,00017,00071'),/колонка.*sku/);
  assert.throws(()=>parsePairs('left,right,same,Same\nТовар А,Товар А,1,0'),/колонка.*same/);
  assert.deepEqual(parseCSV('title,Title\nПервый,Второй').header,['title','Title']);
});

test('accepts distinct uppercase fields, UTF-8 BOM, semicolon, TSV and exact IDs', () => {
  assert.deepEqual(catalogFrom('\uFEFFID;TITLE;SKU\r\n0001;"Чай, мята ""Свежая""\n250 г";00017\r\n'),[
    {id:'0001',title:'Чай, мята "Свежая"\n250 г',sku:'00017'},
  ]);
  assert.deepEqual(parsePairs('LEFT\tRIGHT\tSAME\tLEFT_SKU\tRIGHT_SKU\tGROUP\nЧай\tЧай с мятой\t1\t00017\t00017\ta'),[
    {left:'Чай',right:'Чай с мятой',same:1,leftSku:'00017',rightSku:'00017',group:'a'},
  ]);
});
