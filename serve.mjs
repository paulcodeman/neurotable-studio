import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { predict, unpack } from './dist/model.mjs';

const MAX_BODY_BYTES = 16_384;
const MAX_INPUT_LENGTH = 2_000;

export function createInferenceServer(model) {
  function json(res, status, value) {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(value));
  }
  return http.createServer({ requestTimeout:10_000, headersTimeout:5_000, keepAliveTimeout:2_000 }, async (req,res)=>{
    const path = req.url?.split('?',1)[0];
    if(path==='/health'&&req.method==='GET')return json(res,200,{status:'ok'});
    if(path!=='/predict')return json(res,404,{error:'not_found'});
    if(req.method!=='POST'){res.setHeader('Allow','POST');return json(res,405,{error:'method_not_allowed'});}
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))return json(res,415,{error:'expected_application_json'});
    if(Number(req.headers['content-length'])>MAX_BODY_BYTES){res.setHeader('Connection','close');return json(res,413,{error:'body_too_large'});}
    try{
      const chunks=[];let size=0;
      // Do not destroy the stream before the error response is sent.
      for await(const chunk of req.iterator({destroyOnReturn:false})){
        size+=chunk.length;
        if(size>MAX_BODY_BYTES){res.setHeader('Connection','close');return json(res,413,{error:'body_too_large'});}
        chunks.push(chunk);
      }
      const {text,threshold=.65}=JSON.parse(Buffer.concat(chunks).toString('utf8'))??{};
      if(typeof text!=='string'||text.length>MAX_INPUT_LENGTH||!Number.isFinite(threshold)||threshold<0||threshold>1)return json(res,400,{error:'invalid_text_or_threshold'});
      const top=predict(model,text).slice(0,3);
      if(!top.length)return json(res,400,{error:'empty_text'});
      return json(res,200,{category:top[0].label,score:top[0].score,needs_review:top[0].score<threshold,top});
    }catch{if(!res.headersSent&&!res.destroyed)json(res,400,{error:'invalid_json'});}
  });
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const file=process.argv[2],port=Number(process.env.PORT??8080);
    if(!file||!Number.isInteger(port)||port<1||port>65535)throw Error('Usage: [PORT=8080] node serve.mjs model.json');
    const server=createInferenceServer(unpack(await readFile(file,'utf8')));
    server.on('error',e=>{console.error(e.message);process.exitCode=1;});
    server.listen(port,'127.0.0.1',()=>console.log('NeuroTable inference http://127.0.0.1:'+port));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
