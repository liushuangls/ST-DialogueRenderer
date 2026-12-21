import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PNG } from 'pngjs';
import { default as decodeWebP, init } from '@jsquash/webp/decode.js';
import { toWebP } from "../server/webp.mjs?v=2.22.0";
import { registerImages } from "../server/index.mjs?v=2.22.0";

const id='a'.repeat(64);
const payload={id,description:'日出',participants:[],references:[]};
const prefs={mode:'manual',model:'gpt-image-2.6',references:true};
const png=await readFile(new URL('../assets/portraits/s01.png',import.meta.url));
const b64=png.toString('base64');
const webp=await toWebP(png,'image/png');

async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'huijing-test-'));
  const upstream=[];
  const server=createServer(async(req,res)=>{
    const parts=[];
    for await (const chunk of req) parts.push(chunk);
    const data=Buffer.concat(parts);
    upstream.push({url:req.url,headers:req.headers,data});
    await wait(50);
    if (data.includes('限流')) {
      res.writeHead(429);
      res.end('private upstream details');
    } else res.end(JSON.stringify({data:[{b64_json:b64}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{ server.close(); server.closeAllConnections(); await rm(dir,{recursive:true,force:true}); });
  const connection={base:'http://127.0.0.1:'+server.address().port+'/v1',provider:'openai',
    models:[prefs.model],secretId:'fixture-id',secretKey:'api_key_custom'};
  for (const account of ['one','two']) {
    const folder=join(dir,account,'huijing-images');
    await mkdir(folder,{recursive:true});
    await writeFile(join(folder,'connection.json'),JSON.stringify(connection));
  }
  const mount=()=>{
    const routes=new Map();
    const add=(path,fn)=>routes.set(path,fn);
    registerImages({post:add,get:add},(dirs,key,sid)=>key===connection.secretKey && sid===connection.secretId?'private-token':'');
    return async (account,route,body={})=>{
      const req={user:account?{directories:{root:join(dir,account)}}:null,params:{id:body.id},body};
      const res={code:200,set(){},status(code){this.code=code;return this;},type(mime){this.mime=mime;return this;},
        send(bytes){this.body=bytes;},json(data){this.body=data;}};
      await routes.get('/'+route)(req,res);
      return res;
    };
  };
  const api=mount();
  const send=(route,body)=>api('one',route,body);
  const result=async (imageId=id)=>{
    for (let i=0;i<100;i++) {
      const state=(await send('status',{id:imageId})).body;
      if (state.state!=='pending') return state;
      await wait(10);
    }
    throw new Error('job did not finish');
  };
  return {api,send,result,upstream,dir,mount};
}

test('server settings are account scoped, only accept preferences and never return the connection',async t=>{
  const {api,send,dir}=await fixture(t);
  assert.equal((await api(null,'settings')).code,401);
  assert.equal((await send('generate',payload)).code,409);
  const saved=(await send('settings',{save:{...prefs,base:'https://invalid.example',key:'untrusted'}})).body;
  assert.deepEqual(saved,{...prefs,provider:'OpenAI 兼容',models:[prefs.model]});
  assert.equal((await api('two','settings')).body.mode,'off');
  assert.equal((await api('one','settings')).body.mode,'manual');
  const disk=JSON.parse(await readFile(join(dir,'one','huijing-images','settings.json'),'utf8'));
  assert.deepEqual(disk,prefs);
  assert.equal((await send('settings',{save:{...prefs,model:'unsupported'}})).code,400);
  assert.equal((await send('generate',{...payload,automatic:true})).code,409);
  assert.equal((await send('file/:id',{id:'../settings.json'})).code,400);
  assert.equal((await send('status',{id:'../bad'})).code,400);
  assert.equal((await send('generate',{...payload,references:[{name:'陌生人',data:b64}]})).code,400);
});

test('concurrent devices join one job, completed output survives restart and stale regeneration',async t=>{
  const {api,send,mount,upstream,result}=await fixture(t);
  await send('settings',{save:{...prefs,mode:'auto'}});
  const start=()=>send('generate',{...payload,automatic:true,base:'https://ignored.invalid',key:'bad'});
  const jobs=await Promise.all([start(),start(),start()]);
  assert.ok(jobs.every(r=>r.code===202));
  const ready=await result();
  assert.equal(ready.state,'ready');
  assert.equal(upstream.length,1);
  assert.equal(upstream[0].headers.authorization,'Bearer private-token');
  assert.equal(upstream[0].url,'/v1/images/generations');
  assert.deepEqual(JSON.parse(upstream[0].data),{model:prefs.model,prompt:'日出'});
  const other=mount();
  assert.deepEqual((await other('one','status',{id})).body,ready);
  assert.equal((await other('one','settings')).body.mode,'auto');
  assert.deepEqual((await other('one','file/:id',{id})).body,webp);
  assert.equal((await api('two','file/:id',{id})).code,404);
  assert.equal((await api('two','status',{id})).body.state,'empty');
  assert.equal((await start()).body.version,ready.version);
  await send('generate',{...payload,replace:ready.version});
  const second=await result();
  assert.notEqual(second.version,ready.version);
  assert.equal((await send('generate',{...payload,replace:ready.version})).body.version,second.version);
  assert.equal(upstream.length,2);
});

test('multipart generation preserves reference order, and failed redraw keeps original without leaking upstream details',async t=>{
  const {send,result,upstream}=await fixture(t);
  await send('settings',{save:prefs});
  const names=['甲','乙'];
  await send('generate',{...payload,participants:names,references:names.map(name=>({name,data:b64}))});
  const ready=await result();
  assert.equal(upstream[0].url,'/v1/images/edits');
  const text=upstream[0].data.toString();
  assert.equal(text.match(/name="image\[\]"/g).length,2);
  assert.match(text,/参考图 1 对应「甲」.*\r?\n参考图 2 对应「乙」/);
  await send('generate',{...payload,replace:ready.version,description:'限流'});
  const failed=await result();
  assert.equal(failed.version,ready.version);
  assert.match(failed.error,/额度不足/);
  assert.doesNotMatch(JSON.stringify(failed),/private/);
  assert.deepEqual((await send('file/:id',{id})).body,webp);
});

test('old results can migrate without overwriting shared pictures or contacting the provider',async t=>{
  const {send,upstream}=await fixture(t);
  assert.equal((await send('import',{id,data:'invalid'})).code,422);
  assert.equal((await send('import',{id,data:b64})).body.imported,true);
  const changed=(await readFile(new URL('../assets/portraits/s02.png',import.meta.url))).toString('base64');
  assert.equal((await send('import',{id,data:changed})).body.imported,false);
  assert.deepEqual((await send('file/:id',{id})).body,webp);
  assert.equal(upstream.length,0);
});

test('saved WebP preserves dimensions and transparent pixels and existing WebP is never recompressed',async()=>{
  const source=PNG.sync.read(png);
  for(let i=3;i<source.data.length;i+=4) source.data[i]=i%256;
  const out=await toWebP(PNG.sync.write(source),'image/png');
  await init(await WebAssembly.compile(await readFile(new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm')))));
  const bitmap=await decodeWebP(new Uint8Array(out).buffer);
  assert.deepEqual([bitmap.width,bitmap.height],[source.width,source.height]);
  for (let i=3;i<source.data.length;i+=4) assert.equal(bitmap.data[i],source.data[i]);
  assert.equal(await toWebP(out,'image/webp'),out);
  const {default:jpeg}=await import('jpeg-js');
  const jpg=jpeg.encode(source,92).data;
  const converted=await toWebP(jpg,'image/jpeg');
  assert.equal(converted.toString('ascii',8,12),'WEBP');
});
