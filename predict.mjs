import {readFile} from 'node:fs/promises';
import {predict,unpack} from './dist/model.mjs';
const [, , file, ...words]=process.argv;
if(!file||!words.length){console.error('Usage: node predict.mjs model.json "text"');process.exitCode=2;}
else { try{console.log(JSON.stringify(predict(unpack(await readFile(file,'utf8')),words.join(' ')),null,2));}catch(e){console.error(e.message);process.exitCode=1;} }
