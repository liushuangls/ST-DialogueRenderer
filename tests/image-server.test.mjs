import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { artistTags, defaultNegative, inspectStyle, mergeStyleChoices, portraitParameters, separateWeightEnds, styleFromMetadata } from "../server/nai-metadata.mjs?v=2.46.0";
import { novelaiImages } from "../server/novelai-images.mjs?v=2.46.0";
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PNG } from 'pngjs';
import { default as decodeWebP, init } from '@jsquash/webp/decode.js';
import { portraitDownload, toWebP } from "../server/webp.mjs?v=2.46.0";
import { registerImages } from "../server/index.mjs?v=2.46.0";
import { createImageQueue } from "../server/image-queue.mjs?v=2.46.0";
import { geminiImages } from "../server/gemini-images.mjs?v=2.46.0";
import { openaiImages } from "../server/openai-images.mjs?v=2.46.0";
import { publicError } from "../server/errors.mjs?v=2.46.0";

const id='a'.repeat(64);
const payload={id,description:'日出',participants:[],references:[]};
const prefs={mode:'manual',model:'gpt-image-2.6',references:true};
const png=await readFile(new URL('../assets/portraits/s01.png',import.meta.url));
const b64=png.toString('base64');
const webp=await toWebP(png,'image/png',95);

async function fixture(t,output=b64,onNovelRequest) {
  const dir=await mkdtemp(join(tmpdir(),'huijing-test-'));
  const upstream=[];
  const server=createServer(async(req,res)=>{
    const parts=[];
    for await (const chunk of req) parts.push(chunk);
    const data=Buffer.concat(parts);
    upstream.push({url:req.url,headers:req.headers,data});
    if (typeof output==='function') return output(res,req,data);
    await wait(50);
    if (data.includes('限流')) {
      res.writeHead(429);
      res.end('private upstream details');
    } else res.end(JSON.stringify({data:[{b64_json:output}]}));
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
  const stored=new Map();
  const network=[];
  const mount=()=>{
    const routes=new Map();
    const add=(path,fn)=>routes.set(path,fn);
    registerImages({post:add,get:add},(dirs,key,sid)=>key===connection.secretKey && sid===connection.secretId
      ?'private-token':stored.get(dirs.root+key+sid),{
      vault:dirs=>({
        writeSecret(key,value){
          const id='secret-'+(stored.size+1);
          stored.set(dirs.root+key+id,value);
          return id;
        },
        deleteSecret(key,id){stored.delete(dirs.root+key+id);},
      }),
      prepareReference:async bytes=>bytes.toString('base64'),
      publicRequest:async(url,options)=>{
        network.push({url,options});
        if (url.endsWith('/user/subscription')) return Response.json({active:true,tier:3});
        if (url.endsWith('/ai/generate-image')) {
          await onNovelRequest?.(JSON.parse(options.body));
          return new Response(zipSync({'image_0.png':png}),{headers:{'Content-Type':'application/zip'}});
        }
        if (url.includes('fail.example')) return new Response('secret upstream response',{status:401});
        if (url.endsWith('/models')) return Response.json({data:[{id:'test-image'},{id:'gpt-text'}]});
        return Response.json({data:[{b64_json:output}]});
      },
    });
    return async (account,route,body={})=>{
      const req={user:account?{directories:{root:join(dir,account)}}:null,params:{id:body.id},query:{v:body.version,parameters:body.parameters},body};
      const res={code:200,headers:{},set(key,value){this.headers[key]=value;},status(code){this.code=code;return this;},type(mime){this.mime=mime;return this;},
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
  return {api,send,result,upstream,dir,mount,network,stored};
}

test('server settings expose only display metadata and ignore unscoped connection fields',async t=>{
  const {api,send,dir}=await fixture(t);
  assert.equal((await api(null,'settings')).code,401);
  assert.equal((await send('generate',payload)).code,409);
  const saved=(await send('settings',{save:{...prefs,base:'https://invalid.example',key:'untrusted'}})).body;
  const {api:metadata,...other}=saved;
  const expected={...prefs,naiStrength:'balanced',naiSameOutfit:false,naiUseSheet:true};
  assert.deepEqual(other,{...expected,provider:'OpenAI 兼容',models:[prefs.model],routes:null});
  assert.equal(metadata.source,'host');
  assert.equal(metadata.hasKey,true);
  assert.doesNotMatch(JSON.stringify(saved),/fixture-id|private-token|untrusted|invalid.example/);
  assert.equal((await api('two','settings')).body.mode,'off');
  assert.equal((await api('one','settings')).body.mode,'manual');
  const disk=JSON.parse(await readFile(join(dir,'one','huijing-images','settings.json'),'utf8'));
  assert.deepEqual(disk,expected);
  assert.equal((await send('settings',{save:{...prefs,model:'unsupported'}})).code,400);
  assert.equal((await send('generate',{...payload,automatic:true})).code,409);
  assert.equal((await send('file/:id',{id:'../settings.json'})).code,400);
  assert.equal((await send('status',{id:'../bad'})).code,400);
  assert.equal((await send('generate',{...payload,references:[{name:'陌生人',data:b64}]})).code,400);
});

async function disableAndDelete(send,item) {
  const disabled=await send('nai-status',{id:item.id,revision:item.revision,disabled:true});
  assert.equal(disabled.code,200);
  return send('nai-delete',disabled.body);
}

test('per-picture routing uses account profiles, fails closed on unknown or stale ratings and keeps avatars independent',async t=>{
  const {send,network,upstream,result,mount,stored}=await fixture(t);
  const cfg=(await send('settings')).body;
  const base='https://image.novelai.net';
  const style=(await send('nai-save',{model:naiV5,artists:'artist:first',name:'清风',preview:webp.toString('base64')})).body;
  const routes={sfw:{format:'openai',model:prefs.model},nsfw:{format:'novelai',styleId:style.id}};
  const save={...prefs,mode:'auto',api:{base,format:'novelai',key:'nai-account-only'},styleId:style.id,
    revision:cfg.api.revision,routes};
  for (const sfw of [{format:'openai',model:'fake'},{format:'gemini',model:'missing'},null]) {
    assert.equal((await send('settings',{save:{...save,routes:{...routes,sfw}}})).code,400);
  }
  assert.equal(stored.size,0);
  const split=(await send('settings',{save})).body;
  assert.deepEqual(split.routes,routes);
  const current=(await mount()('one','settings')).body;
  assert.deepEqual(current.routes,routes);
  assert.doesNotMatch(JSON.stringify(current),/nai-account-only|private-token|fixture-id/);
  assert.equal((await mount()('two','settings')).body.routes,null);
  const revision=current.api.revision;
  const request={...payload,automatic:true,format:'openai',revision,rating:'sfw'};
  for (const patch of [{rating:undefined},{rating:'unknown'},{rating:'nsfw'},{format:'gemini'},{revision:'stale'}]) {
    assert.equal((await send('generate',{...request,...patch})).code,409);
  }
  assert.equal(network.length+upstream.length,0);
  const secondId='e'.repeat(64);
  assert.equal((await send('generate',request)).code,202);
  assert.equal((await send('generate',{...request,id:secondId,rating:'nsfw',format:'novelai',naiTags:['no humans. Rain falls.']})).code,202);
  assert.equal((await result()).state,'ready');
  assert.equal((await result(secondId)).state,'ready');
  assert.equal(upstream.length,1);
  assert.equal(upstream[0].headers.authorization,'Bearer private-token');
  assert.equal(JSON.parse(upstream[0].data).model,prefs.model);
  assert.equal(network.length,1);
  assert.equal(network[0].url,base+'/ai/generate-image');
  assert.equal(network[0].options.headers.Authorization,'Bearer nai-account-only');
  assert.match(JSON.parse(network[0].options.body).input,/artist:first.*Rain falls/);
  const gallery=(await send('gallery')).body.items;
  assert.equal(gallery.find(i=>i.id===id).rating,'sfw');
  assert.equal(gallery.find(i=>i.id===secondId).rating,'nsfw');
  // An upstream failure must never send the same picture to the other connection.
  const failed='b'.repeat(64);
  assert.equal((await send('generate',{...request,id:failed,description:'限流'})).code,202);
  assert.match((await result(failed)).error,/频繁|额度/);
  assert.equal(upstream.length,2);
  assert.equal(network.length,1);
  const avatar=await send('avatar',{...payload,participants:['林雪']});
  assert.equal(avatar.code,200);
  assert.equal(network.length,2);
  const next=(await send('settings',{save:{...prefs,revision,api:{format:'openai',base:cfg.api.base,models:cfg.models}}})).body;
  assert.deepEqual(next.routes,routes);
  assert.equal((await send('nai-status',{...style,disabled:true})).code,409);
  const other='f'.repeat(64);
  assert.equal((await send('generate',{...payload,id:other,rating:'nsfw',format:'novelai',revision:next.api.revision})).code,202);
  assert.equal((await result(other)).state,'ready');
  assert.equal(network.at(-1).options.headers.Authorization,'Bearer nai-account-only');
  const disabled=(await send('settings',{save:{...prefs,routes:null,revision:next.api.revision}})).body;
  assert.equal(disabled.routes,null);
  assert.equal((await send('generate',{...request,automatic:false})).code,409);
  assert.equal((await disableAndDelete(send,style)).code,200);
});

test('following NAI routes resolve the latest saved style on generation and redraw, even with GPT as default',async t=>{
  const {send,network,result,dir,mount}=await fixture(t);
  const cfg=(await send('settings')).body;
  assert.equal(cfg.api.followNaiStyle,true);
  const template=async (name,model)=>(await send('nai-save',{name,model,artists:'artist:'+name,
    negative:'avoid '+name,preview:webp.toString('base64')})).body;
  const old=await template('first',naiV45), next=await template('second',naiV5);
  const follow={format:'novelai',followStyle:true};
  const fixed={format:'novelai',styleId:old.id};
  const save={...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:cfg.api.revision,styleId:old.id,routes:{sfw:fixed,nsfw:follow}};
  for (const nsfw of [{...follow,format:'openai',model:prefs.model},{...follow,followStyle:'true'}]) {
    assert.equal((await send('settings',{save:{...save,routes:{sfw:fixed,nsfw}}})).code,400);
  }
  const first=(await send('settings',{save})).body;
  assert.deepEqual(first.routes.nsfw,{...follow,styleId:old.id});
  const job={...payload,format:'novelai',rating:'nsfw',revision:first.api.revision};
  assert.equal((await send('generate',job)).code,202);
  const image=await result();
  assert.equal(image.state,'ready');
  assert.equal(JSON.parse(network.at(-1).options.body).model,naiV45);
  const changed=(await send('settings',{save:{...prefs,revision:first.api.revision,styleId:next.id}})).body;
  assert.deepEqual(changed.routes,{sfw:fixed,nsfw:{...follow,styleId:next.id}});
  const disk=JSON.parse(await readFile(join(dir,'one','huijing-images','settings.json'),'utf8'));
  assert.deepEqual(disk.routes.nsfw,follow);
  assert.deepEqual((await mount()('one','settings')).body.routes,changed.routes);
  const redraw={...job,replace:image.version,keepOriginal:true};
  assert.equal((await send('generate',redraw)).code,409);
  assert.equal((await send('generate',{...redraw,revision:changed.api.revision})).code,202);
  assert.equal((await result()).state,'ready');
  const actual=JSON.parse(network.at(-1).options.body);
  assert.equal(actual.model,naiV5);
  assert.match(actual.input,/artist:second/);
  assert.equal(actual.parameters.negative_prompt,'avoid second');
  const album=(await send('gallery')).body.items;
  assert.equal(album.find(i=>i.id===id).styleId,next.id);
  assert.equal(album.find(i=>i.id!==id).styleId,old.id);
  const primary=(await send('settings',{save:{...prefs,revision:changed.api.revision,
    api:{format:'openai',base:cfg.api.base,models:cfg.models}}})).body;
  assert.equal(primary.styleId,undefined);
  assert.deepEqual(primary.routes,changed.routes);
  assert.equal((await send('nai-status',{...next,disabled:true})).code,409);
  for (const [rating,expected] of [['sfw',old],['nsfw',next]]) {
    const key=(rating==='sfw'?'b':'c').repeat(64);
    assert.equal((await send('generate',{...job,id:key,rating,revision:primary.api.revision})).code,202);
    assert.equal((await result(key)).state,'ready');
    assert.equal(JSON.parse(network.at(-1).options.body).model,expected.model);
  }
  const both=(await send('settings',{save:{...prefs,revision:primary.api.revision,routes:{sfw:follow,nsfw:follow}}})).body;
  assert.deepEqual(both.routes.sfw,{...follow,styleId:next.id});
  assert.equal((await disableAndDelete(send,old)).code,200);
});

test('avatar model overrides use saved profiles and templates without changing defaults or story routing',async t=>{
  const {send,network,upstream,dir}=await fixture(t,(res,req)=>{
    res.end(JSON.stringify(req.url.startsWith('/v1beta/') ? geminiResult : {data:[{b64_json:b64}]}));
  });
  const file=join(dir,'one','huijing-images','connection.json');
  const connection=JSON.parse(await readFile(file));
  connection.alternate={provider:'gemini',base:connection.base.replace(/v1$/,'v1beta'),models:[banana]};
  await writeFile(file,JSON.stringify(connection));
  const saved=(await send('settings')).body;
  assert.equal(saved.api.avatarModel,true);
  const make=async (name,model)=>(await send('nai-save',{name,model,artists:'artist:'+name,preview:webp.toString('base64')})).body;
  const first=await make('first',naiV5),second=await make('second',naiV45);
  const gpt={format:'openai',model:prefs.model};
  const primary=(await send('settings',{save:{...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'nai-avatar'},
    revision:saved.api.revision,styleId:first.id,routes:{sfw:gpt,nsfw:{format:'novelai',followStyle:true}}}})).body;
  const input={...payload,participants:['林雪'],revision:primary.api.revision};
  const nai={format:'novelai',styleId:second.id,styleRevision:second.revision};
  const gemini={format:'gemini',model:banana};
  for (const avatarRoute of [null,{}, {...gpt,model:'unsupported'}, {...nai,styleRevision:'stale'}, {format:'novelai'}]) {
    assert.ok((await send('avatar',{...input,avatarRoute})).code>=400);
  }
  assert.equal((await send('avatar',{...input,revision:'old',avatarRoute:gpt})).code,409);
  assert.equal(upstream.length+network.length,0);
  const avatarAppearance={tags:'short hair, green eyes',summary:'短发，绿色眼睛'};
  for (const bad of [{tags:'bad;@image:private'},{tags:'1girl, artist:abc'},{tags:1},{tags:'a'.repeat(601)}]) {
    assert.equal((await send('avatar',{...input,avatarRoute:nai,avatarAppearance:bad})).code,400);
  }
  assert.equal((await send('avatar',{...input,avatarRoute:gpt,avatarAppearance})).code,400);
  assert.equal(upstream.length+network.length,0);
  const create=async (avatarRoute,refs=[],appearance)=>{
    const r=await send('avatar',{...input,avatarRoute,references:refs,avatarAppearance:appearance});
    assert.equal(r.code,200);
    const {items}= (await send('gallery',{type:'avatar'})).body;
    return items.find(i=>i.id===r.headers['X-Huijing-Image-Id']);
  };
  assert.equal((await create({...gpt,base:'https://unused.invalid',key:'ignored'})).model,prefs.model);
  assert.equal(upstream[0].url,'/v1/images/generations');
  assert.equal(upstream[0].headers.authorization,'Bearer private-token');
  assert.equal(JSON.parse(upstream[0].data).background,'transparent');
  const refs=[{name:'林雪',data:b64}];
  assert.equal((await create(gemini,refs)).model,banana);
  assert.equal(upstream[1].url,'/v1beta/models/'+banana+':generateContent');
  assert.equal(JSON.parse(upstream[1].data).contents[0].parts[0].inlineData.data,b64);
  const alternate=await create(nai,refs,avatarAppearance);
  assert.deepEqual(alternate.avatarAppearance,avatarAppearance);
  assert.doesNotMatch(network[0].options.body,/avatarAppearance|绿色眼睛|short hair, green eyes/);
  assert.equal(alternate.styleId,second.id);
  assert.equal(alternate.model,naiV45);
  assert.match(JSON.parse(network[0].options.body).input,/artist:second/);
  assert.deepEqual(JSON.parse(network[0].options.body).parameters.director_reference_images,[b64]);
  assert.equal((await create()).styleId,first.id);
  assert.deepEqual((await send('settings')).body,primary);
});

test('character sheets default to seven views and use the selected layout for GPT and Banana',async t=>{
  const {send,upstream,dir}=await fixture(t,(res,req)=>{
    res.end(JSON.stringify(req.url.startsWith('/v1beta/') ? geminiResult : {data:[{b64_json:b64}]}));
  });
  const file=join(dir,'one','huijing-images','connection.json');
  const host=JSON.parse(await readFile(file));
  host.alternate={provider:'gemini',base:host.base.replace(/v1$/,'v1beta'),models:[banana]};
  await writeFile(file,JSON.stringify(host));
  const cfg=(await send('settings',{save:prefs})).body;
  assert.deepEqual(cfg.api.sheetLayouts,['seven','four']);
  const name='阿遥';
  const request={name,card:'global',description:'头发及腰',references:[{name,source:'avatar',data:b64}],revision:cfg.api.revision};
  for (const sheetRoute of [{format:'openai',model:prefs.model},{format:'gemini',model:banana}]) {
    for (const sheetLayout of [undefined,'seven','four']) {
      const made=await send('character-sheet',{...request,sheetRoute,sheetLayout});
      assert.equal(made.code,200);
      const seven=sheetLayout!=='four';
      const data=upstream.at(-1).data;
      if (sheetRoute.format==='gemini') {
        assert.equal(JSON.parse(data).generationConfig.imageConfig.aspectRatio,seven?'16:9':'3:2');
      } else assert.match(data.toString(),seven?/1536x864/:/1536x1024/);
      const item=(await send('gallery',{type:'sheet'})).body.items.find(i=>i.id===made.headers['X-Huijing-Image-Id']);
      assert.equal(item.sheetLayout,sheetLayout ?? 'seven');
      assert.match(item.prompt,seven?/七个视图.*左侧.*四张.*头肩特写.*2×2.*正面.*纯侧面.*斜侧面.*背面.*右侧.*三张并排的全身图/:/左侧约三分之一.*正面头肩特写/);
      assert.doesNotMatch(item.prompt,seven?/左侧约三分之一|六个视图/:/七个视图|四宫格/);
      assert.ok(data.toString().includes(item.prompt.split('\n')[0]));
    }
  }
});

test('character sheets have a separate gallery filter, use a single portrait, and cannot be overwritten by story redraw',async t=>{
  const {send,upstream,api,result}=await fixture(t);
  const cfg=(await send('settings',{save:prefs})).body;
  assert.equal(cfg.api.characterSheets,true);
  const name='阿遥',card='card:test.png';
  const ref={name,source:'avatar',data:b64};
  const request={sheetRoute:{format:'openai',model:prefs.model},name,card,description:'头发及腰',sheetLayout:'four',outfit:'dress',keepAccessories:true,references:[ref],revision:cfg.api.revision};
  for (const patch of [{sheetLayout:'six'},{sheetLayout:'eight'},{sheetLayout:null},{outfit:'unknown'},{keepAccessories:1},{references:[]},{references:[ref,ref]},{references:[{...ref,name:'其他人'}]},
    {references:[{...ref,source:'sheet'}]},{card:'unknown'},{name:''},{sheetRoute:null}]) {
    assert.equal((await send('character-sheet',{...request,...patch})).code,400);
  }
  assert.equal((await send('character-sheet',{...request,revision:'stale'})).code,409);
  assert.equal(upstream.length,0);
  const made=await send('character-sheet',request);
  assert.equal(made.code,200);
  assert.equal(made.mime,'image/webp');
  assert.deepEqual(made.body,await toWebP(png,'image/png',98));
  const param=upstream.at(-1);
  assert.match(param.url,/images\/edits$/);
  assert.match(param.data.toString(),/1536x1024/);
  assert.doesNotMatch(param.data.toString(),/transparent/);
  const query={type:'sheet',card,actor:name,model:prefs.model};
  const {items:[item],total}= (await send('gallery',query)).body;
  assert.equal(total,1);
  assert.equal(item.id,made.headers['X-Huijing-Image-Id']);
  assert.equal(item.frame,'landscape');
  assert.equal(item.type,'sheet');
  assert.equal(item.references[0].source,'avatar');
  assert.match(item.prompt,/面部|头肩特写/);
  assert.match(item.prompt,/正面、侧面、背面/);
  assert.match(item.prompt,/连衣裙/);
  assert.match(item.prompt,/保留头像里可见的发饰/);
  assert.doesNotMatch(item.prompt,/直筒长裤|省去临时头饰/);
  assert.ok(item.prompt.includes(request.description));
  for (const type of ['avatar','story']) assert.equal((await send('gallery',{type})).body.total,0);
  assert.equal((await api('two','gallery',{type:'sheet'})).body.total,0);
  assert.equal((await send('gallery',{...query,favorite:true})).body.total,0);
  assert.equal((await send('favorite',{id:item.id,version:item.version,favorite:true})).code,200);
  assert.equal((await send('gallery',{...query,favorite:true})).body.total,1);
  assert.equal((await send('generate',{...payload,id:item.id,replace:item.version})).code,409);
  assert.equal(upstream.length,1);
  assert.equal((await send('generate',{...payload,participants:[name],references:[{...ref,source:'sheet'}]})).code,202);
  assert.equal((await result()).state,'ready');
  const story=(await send('gallery',{type:'story'})).body.items[0];
  assert.equal(story.references[0].source,'sheet');
  assert.match(story.prompt,/同一人，只画一次/);
  const off=(await send('settings',{save:{...prefs,references:false,revision:cfg.api.revision}})).body;
  assert.equal((await send('character-sheet',{...request,revision:off.api.revision})).code,400);
  assert.equal(upstream.length,2);
});

test('NAI prefers sheets for missing preferences and keeps a saved opt-out across restarts and other changes',async t=>{
  const {send,dir,mount}=await fixture(t);
  const read=async()=> (await mount()('one','settings')).body;
  assert.equal((await read()).naiUseSheet,true);
  await writeFile(join(dir,'one','huijing-images','settings.json'),JSON.stringify(prefs));
  const legacy=await read();
  assert.equal(legacy.naiUseSheet,true);
  const off=await send('settings',{save:{...prefs,revision:legacy.api.revision,naiUseSheet:false}});
  assert.equal(off.code,200);
  assert.equal((await read()).naiUseSheet,false);
  const other=await send('settings',{save:{...prefs,revision:off.body.api.revision,naiStrength:'strict'}});
  assert.equal(other.code,200);
  assert.equal((await read()).naiUseSheet,false);
});

test('NAI sheet generation is independent of story routes and disables copying an avatar outfit',async t=>{
  const {send,network}=await fixture(t);
  const style=(await send('nai-save',{name:'漫画',artists:'artist:test',model:naiV5,preview:webp.toString('base64')})).body;
  const initial=(await send('settings')).body;
  assert.equal(initial.naiUseSheet,true);
  assert.equal((await send('settings',{save:{...prefs,naiUseSheet:'true'}})).code,400);
  const saved=(await send('settings',{save:{...prefs,styleId:style.id,naiUseSheet:true,naiSameOutfit:true,revision:initial.api.revision,
    api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai-key'}}})).body;
  const request={sheetRoute:{format:'novelai',styleId:style.id,styleRevision:style.revision},name:'阿遥',card:'global',
    description:'long hair, brown eyes',references:[{name:'阿遥',source:'avatar',data:b64}],revision:saved.api.revision};
  assert.equal((await send('character-sheet',request)).code,200);
  const r=JSON.parse(network.at(-1).options.body);
  assert.match(r.input,/reference sheet.*multiple views.*long hair/);
  assert.deepEqual([r.parameters.width,r.parameters.height],[1344,768]);
  assert.match(r.input,/seven views.*Left 40%.*four head and shoulders.*2x2.*front, left profile.*three-quarter view, back of head.*Right 60%.*three full body/);
  assert.doesNotMatch(r.input,/face close-up on the left/);
  assert.equal(r.parameters.director_reference_descriptions[0].caption.base_caption,'character');
  assert.equal((await send('gallery',{type:'sheet',styleId:style.id})).body.total,1);
  assert.match(r.input,/t-shirt/);
  assert.equal((await send('character-sheet',{...request,sheetLayout:'four',outfit:'original',keepAccessories:true})).code,200);
  const retained=JSON.parse(network.at(-1).options.body);
  assert.equal(retained.parameters.director_reference_descriptions[0].caption.base_caption,'character_mainoutfit');
  assert.deepEqual([retained.parameters.width,retained.parameters.height],[1216,832]);
  assert.match(retained.input,/face close-up on the left/);
  assert.doesNotMatch(retained.input,/seven views|2x2/);
  assert.match(retained.input,/same hair ornaments/);
  assert.doesNotMatch(retained.input,/trousers/);
  assert.deepEqual((await send('settings')).body,saved);
  assert.equal(saved.naiUseSheet,true);
});

test('portrait trials validate the reference, use avatar settings for both variants and archive only its digest',async t=>{
  const {send,network}=await fixture(t);
  const style=(await send('nai-save',{model:naiV5,artists:'artist:first',name:'A',preview:webp.toString('base64')})).body;
  const initial=(await send('settings')).body;
  const saved=(await send('settings',{save:{...prefs,revision:initial.api.revision,styleId:style.id,naiStrength:'strict',naiSameOutfit:true,
    api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai-key'}}})).body;
  assert.equal(saved.api.trialPortrait,true);
  const ref={name:'林雪',data:b64,source:'custom'};
  const trial={name:ref.name,card:'card:card.png',trial:'original',subject:'girl',tags:'black hair, long hair',seed:42,
    revision:saved.api.revision,styleId:style.id,styleRevision:style.revision,references:[ref]};
  for (const references of [null,[ref,ref],[{...ref,name:'其他人'}]]) {
    assert.equal((await send('appearance-preview',{...trial,references})).code,400);
  }
  assert.equal(network.length,0);
  for (const request of [trial,{...trial,trial:'proposal',tags:'black hair, short hair'}]) {
    assert.equal((await send('appearance-preview',request)).code,200);
    const p=JSON.parse(network.at(-1).options.body).parameters;
    assert.equal(p.seed,trial.seed);
    assert.deepEqual(p.director_reference_images,[b64]);
    assert.deepEqual(p.director_reference_strength_values,[1.5]);
    assert.equal(p.director_reference_descriptions[0].caption.base_caption,'character_mainoutfit');
    assert.match(p.v4_prompt.caption.base_caption,/transparent background/);
    assert.ok(p.v4_prompt.caption.char_captions[0].char_caption.includes(request.tags));
    assert.doesNotMatch(JSON.stringify(p.v4_prompt),/plain crew neck shirt|plain background/);
  }
  const {items}=(await send('gallery',{type:'avatar'})).body;
  assert.equal(items.length,2);
  for (const item of items) {
    assert.equal(item.references[0].source,'custom');
    assert.match(item.references[0].digest,/^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(item).includes(b64));
  }
  const off=(await send('settings',{save:{...prefs,references:false,model:naiV5,revision:saved.api.revision}})).body;
  assert.equal((await send('appearance-preview',{...trial,revision:off.api.revision})).code,400);
  assert.equal(network.length,2);
});

test('appearance trials pin NAI template and seed, save each avatar and keep the original tags out of the other record',async t=>{
  const {send,network,upstream,mount}=await fixture(t);
  const saved=(await send('settings')).body;
  const style=(await send('nai-save',{name:'素描',model:naiV5,style:'pencil (medium)',sampling:{steps:24},preview:webp.toString('base64')})).body;
  const nai=(await send('settings',{save:{...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'nai-trial'},
    styleId:style.id,revision:saved.api.revision}})).body;
  const primary=(await send('settings',{save:{...prefs,api:{format:'openai',models:saved.models,base:saved.api.base},revision:nai.api.revision}})).body;
  assert.equal(primary.api.trialGallery,true);
  const trial={name:'测试人物',card:'group:7',trial:'original',subject:'girl',tags:'black hair, long hair',seed:42,revision:primary.api.revision,styleId:style.id,styleRevision:style.revision};
  for (const patch of [{tags:'bad;tag'},{subject:'invalid'},{seed:-1},{seed:1.5},{tags:'x'.repeat(601)},{trial:'invalid'},{card:'bad'},{name:''}]) {
    assert.equal((await send('appearance-preview',{...trial,...patch})).code,400);
  }
  assert.equal((await send('appearance-preview',{...trial,styleRevision:'stale'})).code,409);
  assert.equal((await send('appearance-preview',{...trial,revision:'stale'})).code,409);
  assert.equal(network.length,0);
  const ids=new Set();
  for (const [variant,tags] of [['original',trial.tags],['proposal','black hair, short hair']]) {
    const r=await send('appearance-preview',{...trial,trial:variant,tags});
    assert.equal(r.code,200);
    assert.equal(r.mime,'image/webp');
    assert.deepEqual(r.body,await toWebP(png,'image/png',98));
    const id=r.headers['X-Huijing-Image-Id'];
    ids.add(id);
    const {items}= (await send('gallery',{type:'avatar',card:trial.card,actor:trial.name})).body;
    const item=items.find(row=>row.id===id);
    assert.equal(item.version,r.headers['X-Huijing-Image-Version']);
    assert.deepEqual(item.avatarAppearance,{tags});
    assert.equal(item.trial,variant);
    assert.equal(item.seed,trial.seed);
    assert.equal(item.model,naiV5);
    assert.equal(item.styleId,style.id);
    assert.equal(item.naiSettings.style,'pencil (medium)');
    assert.equal(item.naiSettings.steps,24);
    assert.equal(item.frame,'square');
    assert.equal(item.format,'novelai');
    assert.ok(item.naiTags[1].includes(tags));
    assert.ok(item.prompt.includes(tags));
    assert.match(item.prompt,/whole head.*top 5%/);
    assert.doesNotMatch(item.prompt,/\bcrown\b|\baccessory\b/i);
    assert.ok(item.description.includes(tags));
    assert.deepEqual(item.references,[]);
    assert.deepEqual(item.naiSettings.positive,JSON.parse(network.at(-1).options.body).parameters.v4_prompt);
    assert.doesNotMatch(JSON.stringify(item),/nai-trial|private-token|director_reference_images/);
    assert.doesNotMatch(network.at(-1).options.body,/测试人物|group:7/);
    const file=await send('file/:id',{id,version:item.version,parameters:'1'});
    assert.equal(file.code,200);
    assert.match(file.headers['Content-Disposition'],/attachment/);
    const detail=portraitParameters(file.body);
    assert.equal(detail.seed,42);
    assert.equal(detail.huijing.trial,variant);
    assert.deepEqual(detail.huijing.avatarAppearance,{tags});
    assert.deepEqual(detail.v4_prompt,item.naiSettings.positive);
    assert.equal(detail.v4_negative_prompt.caption.base_caption,item.negative);
    assert.doesNotMatch(JSON.stringify(detail),/测试人物|group:7|nai-trial|private-token|director_reference_images/);
    const imported=await inspectStyle(file.body,'image/webp');
    assert.equal(imported.model,naiV5);
    assert.equal(imported.style,'pencil (medium)');
    assert.equal(imported.sampling.steps,24);
    assert.equal(imported.negative,item.negative);
    assert.deepEqual((await send('file/:id',{id})).body,r.body);
    assert.equal((await send('file/:id',{id,version:'1',parameters:'1'})).code,409);
  }
  assert.equal(network.length,2);
  assert.equal(upstream.length,0);
  const requests=network.map(r=>JSON.parse(r.options.body));
  for (const {model,parameters:p} of requests) {
    assert.equal(model,naiV5);
    assert.equal(p.steps,24);
    assert.equal(p.seed,42);
    assert.equal(p.width,1024);
    assert.equal(p.height,1024);
    assert.equal(p.director_reference_images,undefined);
  }
  const [a,b]=requests.map(r=>r.parameters.v4_prompt.caption.char_captions[0]);
  assert.match(a.char_caption,/long hair/);
  assert.match(b.char_caption,/short hair/);
  a.char_caption=b.char_caption;
  assert.deepEqual(requests[0],requests[1]);
  assert.equal(ids.size,2);
  assert.equal((await mount()('one','gallery',{type:'avatar'})).body.total,2);
  assert.equal((await send('gallery',{type:'story'})).body.total,0);
  assert.equal((await send('nai-templates')).body.items[0].imageCount,2);
  const off=(await send('settings',{save:{...prefs,mode:'off'}})).body;
  assert.equal((await send('appearance-preview',{...trial,revision:off.api.revision})).code,409);
  assert.equal(network.length,2);
});

test('image queue serializes a resolved endpoint and model, isolates accounts and releases on errors',async()=>{
  const enqueue=createImageQueue(),events=[];
  const connection={base:'https://one.example/v1',model:'test-image'};
  let release;
  const blocked=new Promise(resolve=>{release=resolve;});
  const a=enqueue('user',connection,async()=>{events.push('first');await blocked;throw new Error('test failure');});
  const b=enqueue('user',{...connection,style:{id:42}},()=>{events.push('second');throw new Error('sync failure');});
  const c=enqueue('user',connection,()=>events.push('third'));
  const other=[
    enqueue('user',{...connection,base:'https://two.example/v1'},()=>events.push('endpoint')),
    enqueue('user',{...connection,model:'other-image'},()=>events.push('model')),
    enqueue('other',connection,()=>events.push('account')),
  ];
  await Promise.all(other.map(job=>job.done));
  assert.deepEqual(events,['first','endpoint','model','account']);
  assert.deepEqual([a.ahead,b.ahead,c.ahead],[0,1,2]);
  const errors=Promise.all([assert.rejects(a.done,/test failure/),assert.rejects(b.done,/sync failure/)]);
  release();
  await Promise.all([errors,c.done]);
  assert.deepEqual(events.slice(-2),['second','third']);
  const fresh=enqueue('user',connection,()=>123);
  assert.equal(fresh.ahead,0);
  assert.equal(await fresh.done,123);
});

async function fetchResult(send,ticket) {
  for (let i=0;i<150;i++) {
    const r=await send('image-result',{ticket});
    if (r.code!==202) return r;
    await wait(10);
  }
  throw new Error('preview did not finish');
}

test('story, avatar and automatic jobs share a FIFO across devices, including pending duplicates and failures',async t=>{
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const first=new Promise(resolve=>{started=resolve;});
  const seen=[];
  const {send,api,result}=await fixture(t,async(res,req,data)=>{
    const {prompt}=JSON.parse(data);
    seen.push(prompt);
    if (seen.length===1) {started();await gate;res.writeHead(429);res.end('busy');return;}
    res.end(JSON.stringify({data:[{b64_json:webp.toString('base64')}]}));
  });
  t.after(release);
  await send('settings',{save:{...prefs,mode:'auto'}});
  assert.deepEqual((await send('generate',payload)).body,{state:'pending',ahead:0});
  await first;
  const avatar=await send('avatar',{...payload,participants:['甲'],description:'头像测试',poll:true});
  assert.equal(avatar.code,202);
  const {ticket}=avatar.body;
  assert.equal(avatar.body.ahead,1);
  assert.equal((await api('two','image-result',{ticket})).code,410);
  assert.equal((await send('image-result',{ticket})).body.ahead,1);
  const next={...payload,automatic:true,id:'b'.repeat(64),description:'自动出图'};
  for (const route of ['generate','generate','status']) {
    assert.deepEqual((await send(route,next)).body,{state:'pending',ahead:2});
  }
  assert.equal((await send('generate',{...next,edited:true})).code,409);
  assert.equal((await send('delete',next)).code,409);
  assert.deepEqual(seen,['日出']);
  release();
  assert.match((await result()).error,/频繁|额度/);
  assert.equal((await result(next.id)).state,'ready');
  const delivered=await fetchResult(send,ticket);
  assert.equal(delivered.mime,'image/webp');
  assert.deepEqual(delivered.body,webp);
  const portrait=delivered.headers['X-Huijing-Image-Id'];
  assert.ok(portrait && delivered.headers['X-Huijing-Image-Version']);
  assert.equal((await send('image-result',{ticket})).code,410);
  assert.equal((await send('gallery',{type:'avatar'})).body.items[0].id,portrait);
  assert.equal(seen.length,3);
  assert.match(seen[1],/头像测试/);
  assert.equal(seen[2],'自动出图');
});

test('NAI queues by final model and stores trial portraits before the result is collected',async t=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const {send,network,result}=await fixture(t,b64,async body=>{
    if (body.model===naiV5) await gate;
  });
  t.after(release);
  const template=async(name,model)=>(await send('nai-save',{model,name,artists:'artist:'+name,preview:webp.toString('base64')})).body;
  const a=await template('one',naiV5),b=await template('two',naiV5),c=await template('three',naiV45);
  const cfg=(await send('settings')).body;
  const saved=(await send('settings',{save:{...prefs,revision:cfg.api.revision,styleId:a.id,
    api:{format:'novelai',base:'https://image.novelai.net',key:'test-key'}}})).body;
  const {revision}=saved.api;
  const request={...payload,format:'novelai',revision};
  assert.equal((await send('generate',request)).body.ahead,0);
  const trial=await send('appearance-preview',{subject:'girl',tags:'black hair',seed:42,trial:'proposal',name:'甲',card:'global',
    revision,styleId:b.id,styleRevision:b.revision,poll:true});
  assert.equal(trial.body.ahead,1);
  const secondId='c'.repeat(64);
  assert.equal((await send('generate',{...request,id:secondId,edited:true,styleId:c.id})).body.ahead,0);
  assert.equal((await result(secondId)).state,'ready');
  assert.equal(network.length,2);
  assert.equal((await send('image-result',{ticket:trial.body.ticket})).body.ahead,1);
  release();
  assert.equal((await result()).state,'ready');
  for(let i=0;i<100 && !(await send('gallery',{type:'avatar'})).body.total;i++) await wait(10);
  const {items}= (await send('gallery',{type:'avatar'})).body;
  assert.equal(items.length,1);
  assert.equal(items[0].card,'global');
  const preview=await fetchResult(send,trial.body.ticket);
  assert.equal(preview.mime,'image/webp');
  assert.equal(preview.headers['X-Huijing-Image-Id'],items[0].id);
  assert.equal(network.length,3);
  assert.match(JSON.parse(network.at(-1).options.body).input,/artist:two/);
  assert.equal((await send('gallery')).body.total,3);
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
  assert.doesNotMatch(text,/name="(background|output_format)"/);
  assert.equal(text.match(/name="image\[\]"/g).length,2);
  assert.match(text,/参考图 1 对应「甲」.*\r?\n参考图 2 对应「乙」/);
  assert.equal(text.match(/保持其五官、脸型和核心外貌特征一致/g).length,2);
  assert.equal(text.match(/服装、发型、表情、姿态及场景以本次画面描述为准/g).length,1);
  assert.match(text,/避免照搬参考图的构图和背景。多人出镜时严格区分各自的外貌特征/);
  const [saved]=(await send('gallery')).body.items;
  assert.ok(text.replaceAll('\r\n','\n').includes(saved.prompt));
  assert.ok(saved.prompt.endsWith('出镜人物为甲、乙。\n日出'));
  await send('generate',{...payload,replace:ready.version,description:'限流'});
  const failed=await result();
  assert.equal(failed.version,ready.version);
  assert.match(failed.error,/额度不足/);
  assert.doesNotMatch(JSON.stringify(failed),/private/);
  assert.deepEqual((await send('file/:id',{id})).body,webp);
});

test('input and output moderation survive polling, redraw and avatar errors without disclosing upstream data',async t=>{
  let stage='input';
  const {send,result,api,upstream}=await fixture(t,res=>{
    if (stage==='success') return res.end(JSON.stringify({data:[{b64_json:b64}]}));
    res.writeHead(400,{'Content-Type':'application/json'});
    res.end(JSON.stringify({error:{message:'Your request was rejected by the safety system. private-token',
      type:'image_generation_user_error',code:'moderation_blocked',
      moderation_details:{moderation_stage:stage,categories:['private-category']}}}));
  });
  await send('settings',{save:prefs});
  const withRef={...payload,participants:['甲'],references:[{name:'甲',data:b64}]};
  await send('generate',withRef);
  const blocked=await result();
  assert.equal(blocked.state,'empty');
  assert.match(blocked.error,/输入审核未通过.*提示词或参考图/);
  assert.doesNotMatch(blocked.error,/private|磁盘|输出审核/);
  assert.equal((await api('two','status',{id})).body.error,undefined);
  assert.deepEqual((await send('gallery')).body.items,[]);
  stage='success';
  await send('generate',payload);
  const ready=await result();
  assert.equal(ready.state,'ready');
  assert.equal(ready.error,undefined);
  stage='output';
  await send('generate',{...withRef,replace:ready.version});
  const redraw=await result();
  assert.equal(redraw.version,ready.version);
  assert.match(redraw.error,/输出审核未通过.*生成的图片/);
  assert.doesNotMatch(redraw.error,/private|输入审核/);
  assert.deepEqual((await send('file/:id',{id})).body,webp);
  const avatar=await send('avatar',withRef);
  assert.equal(avatar.code,502);
  assert.equal(avatar.body.error,redraw.error);
  stage='input';
  const textOnly=await send('avatar',{...withRef,references:[]});
  assert.match(textOnly.body.error,/输入审核未通过/);
  assert.doesNotMatch(textOnly.body.error,/参考图/);
  stage=undefined;
  const unknown=await send('avatar',withRef);
  assert.match(unknown.body.error,/未说明审核阶段/);
  assert.doesNotMatch(unknown.body.error,/private|输入审核|输出审核/);
  assert.equal((await send('gallery')).body.items.length,1);
  assert.equal(upstream.length,6);
});

test('upstream failures identify the cause without relaying arbitrary JSON, HTML or network errors',async()=>{
  const generate=request=>openaiImages.generate({base:'https://example.org',model:prefs.model,key:'private',request},
    payload,AbortSignal.timeout(10000));
  for (const [status,body,pattern] of [
    [400,{error:{code:'content_policy_violation'}},/未说明审核阶段/],
    [400,{error:{code:'moderation_blocked',moderation_details:{moderation_stage:'private'}}},/未说明审核阶段/],
    [400,{error:{message:'Your request was rejected by the safety system. private'}},/未说明审核阶段/],
    [400,{error:{moderation_details:{categories:['private']}}},/未说明审核阶段/],
    [400,{error:{message:'private',type:'image_generation_user_error',code:'invalid_value'}},/请求参数/],
    [400,{error:{code:'invalid_image'}},/参考图无效/],
    [401,'private',/密钥验证失败/],[403,'private',/拒绝访问/],[404,'private',/接口或模型/],
    [404,{error:{code:'model_not_found'}},/模型不存在/],
    [413,'private',/请求过大/],
    [429,{error:{code:'insufficient_quota',message:'private'}},/额度不足/],
    [429,{error:{code:'rate_limit_exceeded'}},/过于频繁/],
    [502,'<html>private</html>',/服务暂时不可用.*502/],
    [503,'private'.repeat(10000),/服务暂时不可用.*503/],[504,'private',/响应超时/],
    [200,{error:{code:'moderation_blocked',moderation_details:{moderation_stage:'output'}}},/输出审核/],
    [200,'<html>private</html>',/JSON/],[200,{data:[]},/未返回图片数据/],
  ]) {
    await assert.rejects(generate(async()=>new Response(typeof body==='string'?body:JSON.stringify(body),{status})),error=>{
      assert.match(error.message,pattern);
      assert.doesNotMatch(error.message,/private|<html>|磁盘/);
      return true;
    });
  }
  for (const [code,pattern] of [['ECONNREFUSED',/拒绝连接/],['ETIMEDOUT',/超时/],['ENOTFOUND',/域名/],['ECONNRESET',/中断/]]) {
    await assert.rejects(generate(async()=>{throw new TypeError('private',{cause:{code}});}),pattern);
  }
  for (const [code,pattern] of [['ENOSPC',/空间/],['EDQUOT',/配额/],['EACCES',/权限/],['EROFS',/只读/]]) {
    assert.match(publicError({code,message:'private'}).message,pattern);
  }
});

test('invalid image bytes and failed WebP conversion have distinct messages',async t=>{
  const {send,result}=await fixture(t,'aW52YWxpZA==');
  await send('settings',{save:prefs});
  await send('generate',payload);
  assert.match((await result()).error,/图片格式无效/);
  const broken=await fixture(t,png.subarray(0,26).toString('base64'));
  await broken.send('settings',{save:prefs});
  const error=await broken.send('avatar',{...payload,participants:['甲']});
  assert.match(error.body.error,/图片解码或 WebP 转换失败/);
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
  const out=await toWebP(PNG.sync.write(source),'image/png',95);
  await init(await WebAssembly.compile(await readFile(new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm')))));
  const bitmap=await decodeWebP(new Uint8Array(out).buffer);
  assert.deepEqual([bitmap.width,bitmap.height],[source.width,source.height]);
  for (let i=3;i<source.data.length;i+=4) assert.equal(bitmap.data[i],source.data[i]);
  assert.equal(await toWebP(out,'image/webp',98),out);
  const {default:jpeg}=await import('jpeg-js');
  const jpg=jpeg.encode(source,92).data;
  const converted=await toWebP(jpg,'image/jpeg',95);
  assert.equal(converted.toString('ascii',8,12),'WEBP');
});

test('the same input uses quality 95 for story pictures and 98 for avatars',async t=>{
  const {send,result}=await fixture(t);
  await send('settings',{save:prefs});
  await send('generate',{...payload,quality:98});
  assert.equal((await result()).state,'ready');
  const story=await send('file/:id',{id});
  const portrait=await send('avatar',{...payload,participants:['林雪'],quality:95});
  assert.notDeepEqual(story.body,portrait.body);
  assert.deepEqual(story.body,webp);
  assert.deepEqual(portrait.body,await toWebP(png,'image/png',98));
});

test('test models without paying for a generation, reject address changes with old keys, bind a dedicated secret and restore',async t=>{
  const {api,send,dir,network,stored,mount,upstream,result}=await fixture(t);
  const config=(await send('settings',{})).body;
  const {revision}=config.api;
  const base='https://images.example';
  const draft={base,models:['test-image'],key:'fixture-new-key'};
  assert.equal((await send('test',{revision,base})).code,400);
  assert.equal((await send('settings',{save:{...prefs,revision,api:{base,models:[prefs.model]}}})).code,400);
  for (const address of ['http://localhost','file:///root/file','https://other:token@example.org/','https://example.org/v1?key=123']) {
    assert.equal((await send('test',{revision,...draft,base:address})).code,400);
  }
  assert.equal(network.length,0);
  const checked=await send('test',{...draft,revision});
  assert.deepEqual(checked.body,{models:['test-image']});
  assert.equal(network[0].url,'https://images.example/v1/models');
  assert.equal(network[0].options.redirect,'error');
  assert.equal(network[0].options.headers.Authorization,'Bearer fixture-new-key');
  assert.equal(stored.size,0);
  const broken=await send('test',{...draft,revision,base:'https://fail.example'});
  assert.equal(broken.code,502);
  assert.doesNotMatch(broken.body.error,/secret upstream|fixture-new-key/);
  const next=await send('settings',{save:{...prefs,revision,model:'test-image',api:draft}});
  assert.equal(next.code,200);
  assert.equal(next.body.api.base,base+'/v1');
  assert.equal(next.body.api.source,'custom');
  assert.equal(next.body.api.canRestore,true);
  assert.equal(stored.size,1);
  assert.doesNotMatch(JSON.stringify(next.body),/fixture-new-key|secret-1|private-token/);
  assert.doesNotMatch(await readFile(join(dir,'one','huijing-images','settings.json'),'utf8'),/fixture-new-key|private-token/);
  assert.equal((await api('two','settings')).body.api.source,'host');
  const client2=mount();
  assert.deepEqual((await client2('one','settings')).body,next.body);
  assert.equal((await send('settings',{save:{...prefs,revision,api:draft}})).code,409);
  await send('generate',payload);
  assert.equal((await result()).state,'ready');
  assert.equal(upstream.length,0);
  assert.equal(network.at(-1).url,base+'/v1/images/generations');
  assert.equal(network.at(-1).options.headers.Authorization,'Bearer fixture-new-key');
  const changed=await send('settings',{save:{...prefs,revision:next.body.api.revision,api:{base,models:[prefs.model]}}});
  assert.equal(changed.body.api.hasKey,true);
  assert.equal(stored.size,1);
  const reverted=await send('settings',{save:{...prefs,revision:changed.body.api.revision,restore:true}});
  assert.equal(reverted.body.api.source,'host');
  assert.equal(stored.size,0);
  assert.equal(reverted.body.api.base,config.api.base);
});

test('a new account can configure its provider with no existing connection file',async t=>{
  const {api,stored}=await fixture(t);
  const state=(await api('new','settings')).body;
  assert.equal(state.mode,'off');
  assert.equal(state.api.hasKey,false);
  const response=await api('new','settings',{save:{...prefs,revision:state.api.revision,
    api:{base:'https://new.example/v1/images/generations',models:[prefs.model],key:'new-key'}}});
  assert.equal(response.body.api.base,'https://new.example/v1');
  assert.equal(response.body.api.hasKey,true);
  assert.equal(stored.size,1);
});

test('every successful avatar preview is saved separately before adoption, even with identical pixels',async t=>{
  const portrait=PNG.sync.read(png);
  portrait.data[3]=0;
  portrait.data[7]=112;
  const {send,upstream,mount}=await fixture(t,PNG.sync.write(portrait).toString('base64'));
  const input={card:'card:相册卡.png',description:'短发，穿米白色夹克',participants:['林雪'],references:[]};
  assert.equal((await send('avatar',input)).code,409);
  assert.equal(upstream.length,0);
  await send('settings',{save:prefs});
  assert.equal((await send('avatar',{...input,participants:[]})).code,400);
  assert.equal((await send('avatar',{...input,card:'bad-card'})).code,400);
  assert.equal(upstream.length,0);
  const preview=await send('avatar',input);
  assert.equal(preview.mime,'image/webp');
  const firstId=preview.headers['X-Huijing-Image-Id'];
  assert.match(firstId,/^[a-f0-9]{64}$/);
  const first=(await send('gallery')).body.items[0];
  assert.equal(first.id,firstId);
  assert.equal(first.type,'avatar');
  assert.equal(first.fileSize,preview.body.length);
  assert.equal(first.card,input.card);
  assert.deepEqual(first.participants,input.participants);
  assert.equal(first.model,prefs.model);
  assert.equal(first.description,input.description);
  assert.deepEqual((await send('file/:id',{id:firstId})).body,preview.body);
  assert.equal((await send('generate',{...payload,id:firstId,replace:first.version})).code,409);
  await init(await WebAssembly.compile(await readFile(new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm')))));
  const decoded=await decodeWebP(new Uint8Array(preview.body).buffer);
  assert.deepEqual([decoded.data[3],decoded.data[7],decoded.data[11]],[0,112,255]);
  const data=JSON.parse(upstream[0].data);
  assert.equal(data.size,'1024x1024');
  assert.equal(data.background,'transparent');
  assert.equal(data.output_format,'png');
  assert.match(data.prompt,/背景完全透明/);
  assert.doesNotMatch(data.prompt,/参考图|核心外貌特征/);
  assert.equal(first.prompt,data.prompt);
  const portable=await send('file/:id',{id:firstId,version:first.version,parameters:'1'});
  const info=portraitParameters(portable.body);
  assert.equal(info.huijing.description,input.description);
  assert.equal(info.huijing.model,prefs.model);
  assert.equal(info.prompt,data.prompt);
  assert.equal((await inspectStyle(portable.body,'image/webp')).issue,'missing');
  assert.equal(portable.body.readUInt32LE(4),portable.body.length-8);
  assert.equal(portable.body[20]&8,8);
  assert.deepEqual((await decodeWebP(new Uint8Array(portable.body).buffer)).data,decoded.data);
  assert.equal(data.model,prefs.model);
  assert.match(data.prompt,/短发，穿米白色夹克/);
  const references=[{name:'林雪',data:b64}];
  await send('settings',{save:{...prefs,mode:'auto'}});
  const next=await send('avatar',{...input,card:'global',references});
  const nextId=next.headers['X-Huijing-Image-Id'];
  assert.notEqual(nextId,firstId);
  assert.deepEqual(next.body,preview.body);
  assert.match(upstream[1].data.toString(),/name="background"\r?\n\r?\ntransparent/);
  assert.match(upstream[1].data.toString(),/name="output_format"\r?\n\r?\npng/);
  assert.equal(upstream[1].url,'/v1/images/edits');
  assert.match(upstream[1].data.toString(),/name="size"\r?\n\r?\n1024x1024/);
  assert.match(upstream[1].data.toString(),/参考图 1 对应「林雪」/);
  await send('settings',{save:{...prefs,references:false}});
  assert.equal((await send('avatar',{...input,references})).code,400);
  assert.equal(upstream.length,2);
  const failed=await send('avatar',{...input,description:'限流'});
  assert.equal(failed.code,502);
  assert.match(failed.body.error,/额度不足/);
  assert.doesNotMatch(JSON.stringify(failed.body),/private/);
  const afterRestart=mount();
  const items=(await afterRestart('one','gallery')).body.items;
  assert.equal(items.length,2);
  assert.deepEqual(items.find(i=>i.id===firstId),first);
  const second=items.find(i=>i.id===nextId);
  assert.equal(second.type,'avatar');
  assert.equal(second.card,'global');
  assert.match(second.prompt,/参考图 1 对应「林雪」，保持其五官、脸型和核心外貌特征一致/);
  assert.match(second.prompt,/服装、发型、表情、姿态及场景以本次画面描述为准/);
  assert.ok(second.prompt.endsWith(input.description));
  assert.ok(upstream[1].data.toString().replaceAll('\r\n','\n').includes(second.prompt));
  assert.doesNotMatch(JSON.stringify(items),/private-token|iVBOR/);
  assert.deepEqual((await afterRestart('two','gallery')).body.items,[]);
  assert.equal((await afterRestart('two','file/:id',{id:nextId})).code,404);
  assert.equal((await send('delete',{id:firstId,version:first.version})).code,200);
  assert.deepEqual((await send('gallery')).body.items,[second]);
});

test('favorites are private versioned metadata, survive restart and stay with the original on redraw',async t=>{
  const {send,api,mount,result,upstream}=await fixture(t);
  const cfg=(await send('settings',{save:prefs})).body;
  assert.equal(cfg.api.imageFavorites,true);
  const first=(await send('import',{...payload,data:b64,card:'card:test.png'})).body;
  const star={id,version:first.version,favorite:true};
  const favorites=async()=> (await send('gallery',{favorite:true})).body.items;
  assert.deepEqual(await favorites(),[]);
  assert.equal((await api(null,'favorite',star)).code,401);
  assert.equal((await api('two','favorite',star)).code,409);
  for (const patch of [{id:'../'},{version:null},{favorite:'true'},{favorite:1}]) {
    assert.equal((await send('favorite',{...star,...patch})).code,400);
  }
  assert.equal((await send('gallery',{favorite:'false'})).code,400);
  assert.deepEqual((await send('favorite',star)).body,{favorite:true});
  assert.deepEqual((await send('favorite',star)).body,{favorite:true});
  const [marked]=await favorites();
  assert.equal(marked.version,first.version);
  assert.equal(marked.description,payload.description);
  assert.equal((await send('status',{id,details:true})).body.item.favorite,true);
  assert.deepEqual((await mount()('one','gallery',{favorite:true})).body.items,[marked]);
  assert.equal(upstream.length,0);
  assert.equal((await send('generate',{...payload,description:'日落',replace:first.version,keepOriginal:true})).code,202);
  assert.equal((await send('favorite',{...star,favorite:false})).code,409);
  const latest=await result();
  assert.equal(latest.state,'ready');
  assert.equal((await send('favorite',star)).code,409);
  assert.equal((await send('status',{id,details:true})).body.item.favorite,false);
  const archived=await favorites();
  assert.equal(archived.length,1);
  assert.notEqual(archived[0].id,id);
  assert.deepEqual(archived[0],{...marked,id:archived[0].id});
  assert.equal((await send('favorite',{...archived[0],favorite:false})).code,200);
  assert.deepEqual(await favorites(),[]);
  assert.equal((await send('gallery')).body.total,2);
  const portrait=await send('avatar',{...payload,participants:['甲']});
  const avatar={id:portrait.headers['X-Huijing-Image-Id'],version:portrait.headers['X-Huijing-Image-Version']};
  assert.equal((await send('favorite',{...avatar,favorite:true})).code,200);
  assert.equal((await favorites())[0].id,avatar.id);
  assert.equal((await send('delete',avatar)).code,200);
  assert.deepEqual(await favorites(),[]);
});

test('gallery counts by template identity and filters by recorded style and model across pages',async t=>{
  const {send,api,dir,mount}=await fixture(t);
  const folder=join(dir,'one','huijing-images','pictures');
  await mkdir(folder);
  const create=async name=>(await send('nai-save',{name,model:naiV5,artists:'artist:first',preview:webp.toString('base64')})).body;
  const first=await create('同名'),popular=await create('同名'),unused=await create('空白');
  const seed=async (i,meta)=>{
    const id=String(i).padStart(64,'0');
    const path=join(folder,id+'.webp');
    await writeFile(path,webp);
    const {mtimeNs}=await stat(path,{bigint:true});
    await writeFile(path+'.'+mtimeNs+'.json',JSON.stringify(meta));
  };
  await Promise.all(Array.from({length:27},(_,i)=>seed(i,{model:i===0?naiV45:naiV5,styleId:popular.id,
    styleName:popular.name,type:i%2?'avatar':'story',card:'group:7',participants:['甲'],favorite:i===1})));
  await seed(27,{model:naiV5,styleId:first.id,styleName:first.name});
  await seed(28,{model:naiV5,styleName:popular.name});
  await seed(29,{model:prefs.model});
  await seed(30,{});
  const counts=async ()=>(await send('nai-templates')).body.items.map(t=>[t.id,t.imageCount]);
  assert.deepEqual(await counts(),[[popular.id,27],[first.id,1],[unused.id,0]]);
  assert.equal((await send('nai-save',{...popular,name:'新版'})).code,200);
  const filters={model:naiV5,styleId:popular.id};
  const page=(await send('gallery',filters)).body;
  assert.equal(page.total,26);
  assert.equal(page.items.length,24);
  assert.deepEqual(new Set(page.models),new Set([naiV5,naiV45,prefs.model,'-']));
  assert.equal(page.styles[0].name,'新版');
  assert.equal(page.styles[0].count,27);
  assert.deepEqual(new Set(page.styles[0].models),new Set([naiV5,naiV45]));
  const last=(await send('gallery',{...filters,cursor:page.nextCursor})).body;
  assert.equal(last.items.length,2);
  assert.equal(last.styles,undefined);
  assert.equal(last.models,undefined);
  assert.equal((await send('gallery',{...filters,type:'avatar',actor:'甲',card:'group:7',favorite:true})).body.total,1);
  assert.equal((await send('gallery',{model:'-'})).body.total,1);
  assert.equal((await send('gallery',{styleId:'-'})).body.total,2);
  assert.equal((await send('gallery',{styleId:'name:同名'})).body.total,1);
  assert.equal((await send('gallery',{model:prefs.model,styleId:popular.id})).body.total,0);
  assert.equal((await send('delete',page.items[0])).code,200);
  assert.equal((await counts())[0][1],26);
  assert.equal((await send('nai-delete',popular)).code,409);
  assert.equal((await disableAndDelete(send,first)).code,200);
  const history=(await mount()('one','gallery',{styleId:first.id})).body;
  assert.equal(history.total,1);
  assert.equal(history.styles.find(s=>s.id===first.id).deleted,true);
  assert.deepEqual(await counts(),[[popular.id,26],[unused.id,0]]);
  assert.deepEqual((await api('two','gallery',filters)).body.styles,[]);
});

test('gallery pages use a stable cursor and filter the whole account before slicing',async t=>{
  const {send,api,dir}=await fixture(t);
  const folder=join(dir,'one','huijing-images','pictures');
  await mkdir(folder);
  const key=n=>n.toString(16).padStart(64,'0');
  async function seed(n,timestamp=1700000000) {
    const path=join(folder,key(n)+'.webp');
    await writeFile(path,webp);
    await utimes(path,timestamp,timestamp);
    if (!n) return; // Unclassified legacy file.
    const {mtimeNs}=await stat(path,{bigint:true});
    const card=n===1 ? 'global' : n<=8 ? 'group:7' : 'card:常用.png';
    await writeFile(path+'.'+mtimeNs+'.json',JSON.stringify({
      card,type:n%2 ? 'avatar' : 'story',participants:n<=5 ? ['乙','稀有'] : ['甲'],prompt:'prompt-'+n,
    }));
  }
  await Promise.all(Array.from({length:52},(_,i)=>seed(i)));
  const first=(await send('gallery')).body;
  assert.equal(first.total,52);
  assert.equal(first.items.length,24);
  assert.equal(first.items[0].id,key(51));
  assert.equal(first.items.at(-1).id,key(28));
  assert.ok(first.nextCursor);
  assert.deepEqual(new Set(first.cards),new Set(['card:常用.png','global','group:7','-']));
  assert.deepEqual(new Set(first.actors),new Set(['甲','乙','稀有']));
  assert.deepEqual((await api('two','gallery')).body,{items:[],total:0,nextCursor:null,cards:[],actors:[],models:[],styles:[]});
  const filters={type:'avatar',card:'group:7',actor:'稀有',limit:1};
  const filtered=(await send('gallery',filters)).body;
  assert.equal(filtered.total,2);
  assert.deepEqual(filtered.items.map(i=>i.id),[key(5)]);
  const last=(await send('gallery',{...filters,cursor:filtered.nextCursor})).body;
  assert.deepEqual(last.items.map(i=>i.id),[key(3)]);
  assert.equal(last.nextCursor,null);
  assert.deepEqual((await send('gallery',{card:'card:常用.png'})).body.actors,['甲']);
  assert.equal((await send('gallery',{card:'-',type:'story'})).body.items[0].id,key(0));
  assert.equal((await send('gallery',{card:'global'})).body.total,1);
  assert.equal((await send('gallery',{actor:'稀'})).body.total,0);
  assert.equal((await send('gallery',{type:'story',card:'global'})).body.total,0);
  for (const n of [0,2,3,5,50]) {
    assert.equal((await send('favorite',{id:key(n),version:first.items[0].version,favorite:true})).code,200);
  }
  const starred={...filters,favorite:true};
  const match=(await send('gallery',starred)).body;
  assert.equal(match.total,2);
  assert.equal(match.items[0].id,key(5));
  assert.equal((await send('gallery',{...starred,cursor:match.nextCursor})).body.items[0].id,key(3));
  assert.equal((await send('gallery',{favorite:true,card:'-'})).body.items[0].id,key(0));
  assert.equal((await send('gallery',{favorite:true})).body.total,5);
  // A newer insert and deletion of the cursor row must not shift the next page.
  await seed(52,1700000001);
  const {id,version}=first.items.at(-1);
  assert.equal((await send('delete',{id,version})).code,200);
  const next=(await send('gallery',{cursor:first.nextCursor})).body;
  assert.equal(next.items.length,24);
  assert.equal(next.items[0].id,key(27));
  assert.equal(next.cards,undefined);
  const end=(await send('gallery',{cursor:next.nextCursor})).body;
  assert.equal(end.items.length,4);
  assert.equal(end.nextCursor,null);
  assert.deepEqual([...first.items,...next.items,...end.items].map(i=>i.id),Array.from({length:52},(_,i)=>key(51-i)));
  assert.equal((await send('gallery')).body.items[0].id,key(52));
  for (const invalid of [{type:'other'},{limit:0},{limit:25},{limit:1.5},{card:'../'},
    {card:[]},{actor:42},{actor:'a'.repeat(129)},{model:42},{styleId:[]},{model:'a'.repeat(129)},{cursor:'invalid'},{cursor:{}}]) {
    assert.equal((await send('gallery',invalid)).code,400);
  }
});

test('gallery is private, lists newest first, replaces metadata, guards stale deletes and accepts legacy images',async t=>{
  const {send,api,dir,result}=await fixture(t);
  await send('settings',{save:prefs});
  assert.deepEqual((await send('gallery')).body.items,[]);
  await send('generate',{...payload,card:'card:相册卡.png',participants:['甲'],references:[{name:'甲',data:b64}]});
  await result();
  const first=(await send('gallery')).body.items[0];
  assert.equal(first.id,id);
  assert.equal(first.type,'story');
  assert.equal(first.fileSize,(await send('file/:id',{id})).body.length);
  assert.equal(first.card,'card:相册卡.png');
  assert.equal(first.model,prefs.model);
  assert.deepEqual(first.participants,['甲']);
  assert.match(first.prompt,/参考图 1 对应「甲」/);
  assert.match(first.prompt,/日出/);
  assert.doesNotMatch(JSON.stringify(first),/private-token|iVBOR/);
  assert.deepEqual((await api('two','gallery')).body.items,[]);
  assert.equal((await api(null,'gallery')).code,401);
  assert.equal((await send('delete',{id:'../',version:first.version})).code,400);
  const folder=join(dir,'one','huijing-images','pictures');
  const legacy='e'.repeat(64);
  await writeFile(join(folder,legacy+'.webp'),webp);
  const items=(await send('gallery')).body.items;
  assert.equal(items.length,2);
  assert.equal(items[0].id,legacy);
  assert.equal(items[0].type,'story');
  assert.equal(items[0].fileSize,webp.length);
  assert.equal(items[0].card,'');
  assert.equal(items[0].model,'');
  await send('generate',{...payload,card:first.card,replace:first.version,description:'夜色'});
  assert.equal((await send('delete',{id,version:first.version})).code,409);
  const latest=await result();
  assert.equal((await send('gallery')).body.items[0].description,'夜色');
  await assert.rejects(readFile(join(folder,id+'.webp.'+first.version+'.json')),e=>e.code==='ENOENT');
  assert.equal((await send('delete',{id,version:first.version})).code,409);
  assert.equal((await send('delete',{id,version:latest.version})).code,200);
  assert.equal((await send('file/:id',{id})).code,404);
  assert.equal((await send('status',{id})).body.state,'empty');
  assert.equal((await send('generate',{...payload,replace:latest.version})).code,409);
  await assert.rejects(readFile(join(folder,id+'.webp.'+latest.version+'.json')),e=>e.code==='ENOENT');
  assert.deepEqual((await send('gallery')).body.items.map(i=>i.id),[legacy]);
});

const banana='gemini-nano-banana-3';
const geminiResult={candidates:[{finishReason:'STOP',content:{parts:[
  {thought:true,inlineData:{mimeType:'image/png',data:'invalid'}},
  {text:'ignored'}, {inlineData:{mimeType:'image/png',data:b64}},
]}}]};

test('one CPA allows Banana via OpenAI Images and its explicitly paired Gemini endpoint without changing GPT defaults',async t=>{
  const {send,dir,upstream,result,mount,stored}=await fixture(t,(res,req)=>{
    if (req.url==='/v1/models') return res.end(JSON.stringify({data:[{id:prefs.model},{id:banana},{id:'gpt-text'}]}));
    if (req.url.startsWith('/v1beta/models?')) return res.end(JSON.stringify({models:[
      {name:'models/'+prefs.model},{name:'models/'+banana,supportedGenerationMethods:['generateContent']},
      {name:'models/gemini-3-pro-image'},{name:'models/imagen-4.0-generate-001'},{name:'models/gemini-3-flash'},
    ]}));
    res.end(JSON.stringify(req.url.startsWith('/v1/') ? {data:[{b64_json:b64}]} : geminiResult));
  });
  const path=join(dir,'one','huijing-images','connection.json');
  const host=JSON.parse(await readFile(path));
  const base=host.base.replace(/v1$/,'v1beta');
  const native={format:'gemini',base,models:[banana]};
  const initial=(await send('settings')).body;
  assert.equal(initial.api.format,'openai');
  assert.equal((await send('test',{...native,revision:initial.api.revision})).code,400);
  host.alternate={provider:'gemini',base,models:[banana]};
  await writeFile(path,JSON.stringify(host));
  const config=(await send('settings')).body;
  const revision=config.api.revision;
  assert.equal(config.model,prefs.model);
  assert.equal(config.api.formats.find(f=>f.id==='gemini').base,base);
  const compatible={base:host.base,format:'openai',models:[prefs.model,banana]};
  assert.deepEqual((await send('test',{revision,...compatible})).body.models,compatible.models);
  assert.deepEqual((await send('test',{revision,...native})).body.models,[banana,'gemini-3-pro-image']);
  assert.equal(upstream[0].headers.authorization,'Bearer private-token');
  assert.equal(upstream[1].headers['x-goog-api-key'],'private-token');
  assert.equal(upstream[1].headers.authorization,undefined);
  assert.equal(upstream.length,2);
  assert.equal((await send('settings')).body.api.revision,revision);
  const saved=(await send('settings',{save:{...prefs,model:banana,revision,api:compatible}})).body;
  await send('generate',payload);
  assert.equal((await result()).state,'ready');
  assert.equal(upstream[2].url,'/v1/images/generations');
  assert.equal(JSON.parse(upstream[2].data).model,banana);
  const refs=[{name:'甲',data:b64},{name:'乙',data:webp.toString('base64')}];
  const input={...payload,participants:['甲','乙'],references:refs};
  await send('generate',{...input,id:'b'.repeat(64)});
  assert.equal((await result('b'.repeat(64))).state,'ready');
  assert.equal(upstream[3].url,'/v1/images/edits');
  assert.match(upstream[3].data.toString(),/name="image\[\]"/);
  const next=(await send('settings',{save:{...prefs,mode:'auto',model:'models/'+banana,
    revision:saved.api.revision,api:{...native,models:['models/'+banana]}}})).body;
  assert.equal(next.api.format,'gemini');
  assert.equal(next.model,banana);
  assert.equal(next.api.source,'host');
  assert.equal(stored.size,0);
  assert.deepEqual((await mount()('one','settings')).body,next);
  assert.doesNotMatch(JSON.stringify(next),/private-token|fixture-id/);
  const another='c'.repeat(64);
  await send('generate',{...input,id:another,automatic:true});
  assert.equal((await result(another)).state,'ready');
  assert.equal(upstream[4].url,'/v1beta/models/'+banana+':generateContent');
  assert.equal(upstream[4].headers['x-goog-api-key'],'private-token');
  const story=JSON.parse(upstream[4].data);
  assert.deepEqual(story.generationConfig,{responseModalities:['IMAGE']});
  const parts=story.contents[0].parts;
  assert.deepEqual(parts.slice(0,2).map(p=>p.inlineData),[{mimeType:'image/png',data:b64},{mimeType:'image/webp',data:refs[1].data}]);
  assert.match(parts[2].text,/参考图 1 对应「甲」.*\n参考图 2 对应「乙」/);
  const [item]=(await send('gallery')).body.items;
  assert.equal(item.prompt,parts[2].text);
  assert.equal(item.model,banana);
  assert.deepEqual((await send('file/:id',{id:another})).body,webp);
  const avatar=await send('avatar',{...payload,participants:['甲'],references:[refs[0]]});
  assert.equal(avatar.code,200);
  assert.deepEqual(avatar.body,await toWebP(png,'image/png',98));
  const portrait=JSON.parse(upstream[5].data);
  assert.deepEqual(portrait.generationConfig.imageConfig,{imageSize:'1K',aspectRatio:'1:1',background:'TRANSPARENT'});
  assert.match(portrait.contents[0].parts[1].text,/背景完全透明/);
  assert.match(portrait.contents[0].parts[1].text,/约 5%/);
  assert.equal((await send('gallery',{type:'avatar'})).body.items[0].model,banana);
  const restored=(await send('settings',{save:{...prefs,restore:true,revision:next.api.revision}})).body;
  assert.equal(restored.api.format,'openai');
  assert.equal(restored.model,prefs.model);
  assert.equal(restored.api.base,host.base);
});

test('Gemini public endpoints normalize Google URLs, reject unsafe model paths and never reuse a secret outside its binding',async t=>{
  const {api,send,network,stored,dir}=await fixture(t);
  const state=(await api('new','settings')).body;
  const base='https://generativelanguage.googleapis.com';
  const config={base,format:'gemini',models:[banana],key:'new-google-key'};
  const save={...prefs,model:banana,revision:state.api.revision,api:config};
  for (const model of ['../admin','bad/../admin','models/..','a:b','foo?key=xyz','a//b','x%2fy']) {
    assert.equal((await api('new','settings',{save:{...save,model,api:{...config,models:[model]}}})).code,400);
  }
  assert.equal((await api('new','settings',{save:{...save,api:{...config,format:'other'}}})).code,400);
  assert.equal(stored.size,0);
  const saved=(await api('new','settings',{save})).body;
  assert.equal(saved.api.base,base+'/v1beta');
  assert.equal(saved.api.source,'custom');
  assert.doesNotMatch(JSON.stringify(saved),/new-google-key/);
  const revision=saved.api.revision;
  assert.equal((await api('new','test',{format:'openai',revision,base:saved.api.base})).code,400);
  assert.equal((await api('new','test',{format:'gemini',revision,base:'https://unrelated.example'})).code,400);
  assert.equal(network.length,0);
  await api('new','avatar',{...payload,participants:['甲']});
  assert.equal(network[0].url,base+'/v1beta/models/'+banana+':generateContent');
  assert.equal(network[0].options.headers['x-goog-api-key'],'new-google-key');
  assert.equal(network[0].options.redirect,'error');
  const url=saved.api.base+'/models/'+banana+':generateContent';
  const next=await api('new','settings',{save:{...save,revision,api:{...config,base:url,key:''}}});
  assert.equal(next.body.api.base,saved.api.base);
  const path=join(dir,'one','huijing-images','connection.json');
  const host=JSON.parse(await readFile(path));
  await writeFile(path,JSON.stringify({...host,alternate:{provider:'gemini',base}}));
  assert.equal((await send('settings')).code,503);
});

test('native Gemini paginates, ignores thought images, and distinguishes input, output and no-image responses',async()=>{
  const seen=[];
  const connection={base:'https://example.org/v1beta',key:'key',model:banana,
    request:async(url,options)=>{
      seen.push(url);
      assert.equal(options.headers['x-goog-api-key'],'key');
      return Response.json(seen.length===1 ? {models:[{name:'models/first'}],nextPageToken:'a&b'} : {models:[{name:'models/'+banana}]});
    }};
  assert.deepEqual(await geminiImages.models(connection),['first',banana]);
  assert.equal(new URL(seen[1]).searchParams.get('pageToken'),'a&b');
  const generate=(body,status=200)=>geminiImages.generate({...connection,request:async()=>Response.json(body,{status})},payload);
  for (const [body,status,message] of [
    [{promptFeedback:{blockReason:'SAFETY',blockReasonMessage:'private'}},200,/输入审核/],
    [{candidates:[{finishReason:'IMAGE_SAFETY',finishMessage:'private'}]},200,/输出审核/],
    [{candidates:[{finishReason:'NO_IMAGE',content:{parts:[{thought:true,inlineData:{data:b64}},{text:'private'}]}}]},200,/未返回图片/],
    [{error:{details:[{reason:'API_KEY_INVALID'}],message:'private'}},400,/密钥验证失败/],
    [{error:{message:'private'}},429,/过于频繁/],
  ]) await assert.rejects(generate(body,status),error=>message.test(error.message) && !error.message.includes('private'));
  assert.deepEqual(await generate({candidates:[{content:{parts:[{inline_data:{mime_type:'image/png',data:b64}}]}}]}),png);
  const request=async(url,options)=>{
    const data=JSON.parse(options.body);
    assert.deepEqual(data.generationConfig.imageConfig,{aspectRatio:'1:1'});
    assert.deepEqual(data.contents[0].parts,[{text:payload.description}]);
    return Response.json(geminiResult);
  };
  await geminiImages.generate({...connection,request,model:'gemini-2.5-flash-image'},{...payload,transparent:true});
});

const naiV5='nai-diffusion-5-full';
const naiV45='nai-diffusion-4-5-full';
function hiddenTemplate() {
  const image=new PNG({width:128,height:128});
  image.data.fill(255);
  const prompt='indoor, 1.2::artist:one, artist:two, mixed media::, 0.5::artist:three::, private subject, year 2025';
  const compressed=gzipSync(JSON.stringify({Source:'NovelAI Diffusion V4.5 4BDE2A90',Comment:JSON.stringify({
    prompt,uc:'lowres, blurry',sampler:'k_dpmpp_2m',noise_schedule:'exponential',steps:24,scale:6.25,cfg_rescale:0.2,
    model_hash:'4BDE2A90',prefer_brownian:false,uncond_scale:1,ignored:'raw-provider',director_reference_images:['private-photo'],
    v4_prompt:{caption:{base_caption:prompt,char_captions:[{char_caption:'private actor'}]}},
  })}));
  const raw=Buffer.alloc(19+compressed.length);
  raw.write('stealth_pngcomp');
  raw.writeUInt32BE(compressed.length*8,15);
  compressed.copy(raw,19);
  for (let i=0;i<raw.length*8;i++) {
    const pos=4*((i%128)*128+Math.floor(i/128))+3;
    image.data[pos]=254+((raw[i>>3]>>(7-i%8))&1);
  }
  return PNG.sync.write(image);
}

test('avatar export preserves WebP pixels, alpha and a scoped recipe, with native PNG metadata read before conversion',async()=>{
  const input=hiddenTemplate(),settings={};
  const converted=await toWebP(input,'image/png',98,settings);
  assert.deepEqual(settings.native,{model_hash:'4BDE2A90',prefer_brownian:false,uncond_scale:1});
  await init(await WebAssembly.compile(await readFile(new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm')))));
  const decoded=await decodeWebP(new Uint8Array(converted).buffer);
  assert.equal((await inspectStyle(converted,'image/webp',decoded)).model,naiV45);
  const recipe={format:'novelai',model:naiV45,trial:'proposal',seed:42,
    styleName:'淡彩',prompt:'portrait, black hair',description:'black hair',negative:'blurry',
    avatarAppearance:{tags:'black hair',summary:'黑色头发'},naiSettings:{...settings,steps:24,artists:'artist:abc',style:'watercolor (medium)'},
    card:'card:private.png',participants:['private-actor'],references:[{digest:'private-digest'}],key:'private-key'};
  for (const original of [converted,webp]) {
    const file=portraitDownload(original,recipe);
    const detail=portraitParameters(file);
    assert.equal(detail.model_hash,'4BDE2A90');
    assert.equal(detail.huijing.styleName,recipe.styleName);
    assert.equal(detail.huijing.referenceCount,1);
    assert.deepEqual(detail.huijing.avatarAppearance,recipe.avatarAppearance);
    assert.doesNotMatch(JSON.stringify(detail),/private|raw-provider/);
    assert.equal((await inspectStyle(file,'image/webp')).artists,'artist:abc');
    assert.deepEqual(portraitDownload(file,recipe),file);
    const [before,after]=await Promise.all([original,file].map(bytes=>decodeWebP(new Uint8Array(bytes).buffer)));
    assert.deepEqual(after.data,before.data);
  }
});

test('NAI imports hidden PNG style, global UC and sampler without retaining source scenes or actors',async t=>{
  const {api,send,dir,network}=await fixture(t);
  const input=hiddenTemplate();
  const parsed=await send('nai-inspect',{data:input.toString('base64')});
  assert.equal(parsed.code,200);
  assert.equal(parsed.body.model,naiV45);
  assert.equal(parsed.body.artists,'1.2::artist:one, artist:two::, 0.5::artist:three::');
  assert.equal(parsed.body.style,'1.2::mixed media::, year 2025');
  assert.equal(parsed.body.negative,'lowres, blurry');
  assert.deepEqual(parsed.body.sampling,{sampler:'k_dpmpp_2m',noise_schedule:'exponential',steps:24,scale:6.25,cfg_rescale:0.2});
  assert.doesNotMatch(JSON.stringify(parsed.body),/private subject|private actor/);
  assert.equal((await send('nai-templates')).body.items.length,0);
  const item=(await send('nai-save',{...parsed.body,name:'暖光'})).body;
  assert.equal(item.preview,undefined);
  assert.equal((await send('nai-templates')).body.items[0].name,'暖光');
  assert.equal((await api('two','nai-templates')).body.items.length,0);
  assert.equal((await api('two','nai-preview/:id',item)).code,404);
  assert.equal((await send('nai-preview/:id',{id:'../settings'})).code,400);
  const preview=await send('nai-preview/:id',item);
  assert.equal(preview.mime,'image/webp');
  assert.equal(preview.body.toString('base64'),parsed.body.preview);
  const stored=await readFile(join(dir,'one','huijing-images','novelai-templates',item.id+'.json'),'utf8');
  assert.doesNotMatch(stored,/private actor|private subject/);
  assert.equal(JSON.parse(stored).negative,'lowres, blurry');
  assert.ok(!stored.includes(input.toString('base64')));
  assert.equal((await send('nai-save',{...item,model:naiV5})).code,400);
  const renamed=(await send('nai-save',{...item,name:'傍晚',model:naiV5,sampling:{...item.sampling,noise_schedule:'karras'}})).body;
  assert.equal(renamed.id,item.id);
  assert.equal(renamed.name,'傍晚');
  assert.equal(renamed.style,parsed.body.style);
  assert.equal((await send('nai-status',{...item,disabled:true})).code,409);
  assert.equal((await disableAndDelete(send,renamed)).code,200);
  const plain=(await send('nai-inspect',{data:b64})).body;
  assert.equal(plain.artists,'');
  assert.equal(plain.model,'');
  assert.equal((await send('nai-save',{...plain,name:'照片'})).code,400);
  assert.equal((await send('nai-save',{...plain,name:'照片',artists:'artist:one',model:naiV5})).code,200);
  assert.equal(network.length,0);
});

test('NAI import extracts only artist tags, preserving weighted and wrapped groups',async()=>{
  assert.equal(artistTags('2::best quality::,0.7::artist:a::, [artist:b], {{artist:c}}, dark,1.3::film grain, artist:d::'),
    '0.7::artist:a::, [artist:b], {{artist:c}}, 1.3::artist:d::');
  assert.equal(artistTags('a portrait, <artist>artist:abc, artist:xyz</artist>, private details'),'artist:abc, artist:xyz');
  assert.equal(artistTags('1.5::semi-realistic_anime::, 1.2::artist:one::, ::artist:two::, 0.7::artist:three::, ::illustration::'),
    '1.2::artist:one::, ::artist:two::, 0.7::artist:three::');
  const exif=Buffer.from('NovelAI Diffusion V5 DB276663 '+JSON.stringify({Comment:JSON.stringify({prompt:'artist:w, water'})}));
  assert.deepEqual(await inspectStyle(exif,'image/webp'),{artists:'artist:w',model:'nai-diffusion-5-curated'});
});

test('NAI assigns normalized cast positions and excludes only conflicting known traits',async()=>{
  async function render(actors,model=naiV5,scene='2girls, indoors') {
    let actual;
    await novelaiImages.generate({model,style:{model,artists:'artist:first',style:'',negative:'blur'},base:'https://example.org',
      request:async(url,request)=>{actual=JSON.parse(request.body);return new Response(webp);}},
    {participants:['甲','乙'],references:[],naiTags:[scene,...actors]});
    assert.doesNotMatch(JSON.stringify(actual),/pos:/);
    const p=actual.parameters;
    assert.equal(p.use_coords,p.v4_prompt.use_coords);
    assert.equal(p.v4_negative_prompt.caption.base_caption,'blur');
    assert.deepEqual(p.v4_prompt.caption.char_captions.map(c=>c.centers),p.v4_negative_prompt.caption.char_captions.map(c=>c.centers));
    return {p,coords:p.v4_prompt.caption.char_captions.map(c=>c.centers[0]),uc:p.v4_negative_prompt.caption.char_captions.map(c=>c.char_caption)};
  }
  const cast=['girl, long blonde hair, blue eyes, white shirt, pos:28/47','girl, short red hair, blue eyes, red shirt, pos:74/55'];
  const {p,coords,uc}=await render(cast);
  assert.equal(p.use_coords,true);
  assert.deepEqual(coords,[{x:0.28,y:0.47},{x:0.74,y:0.55}]);
  assert.deepEqual(uc,['short hair, red hair, red shirt','long hair, blonde hair, white shirt']);
  assert.deepEqual((await render(cast,naiV45)).coords,[{x:0.3,y:0.5},{x:0.7,y:0.5}]);
  assert.equal((await render(['girl, on the left','girl, on the right'])).p.use_coords,true);
  assert.equal((await render(cast,naiV5,'They are hugging.')).p.use_coords,false);
  for (const actors of [
    ['girl, source#hug, pos:20/50','girl, target#hug, pos:80/50'],
    ['girl, looking left','girl, looking right'],['girl, pos:20/30','girl, pos:21/31'],
    ['girl, pos:70/50','girl, pos:20/50'],['girl, pos:35/48','girl, pos:105/33'],
    ['girl, pos:30/50','girl, on the right'],['girl, pos:20/30'],
  ]) assert.equal((await render(actors)).p.use_coords,false);
  assert.deepEqual((await render(['girl, blonde hair, green eyes','girl, blond hair'])).uc,['','']);
  assert.deepEqual((await render(['girl, blue eyes, heterochromia, pink hair, two-tone hair','girl, brown eyes, brown hair'])).uc,['','']);
});

test('NAI quality defaults respect model, explicit tags and literal text, and V5 can request alpha',()=>{
  const prompt=(model,scene,style='',transparent=false)=>novelaiImages.prompt({description:scene,participants:[],transparent},{artists:'',model,style});
  assert.equal(prompt(naiV5,'1girl, portrait'),'1girl, portrait, very aesthetic, masterpiece, no text');
  assert.equal(prompt(naiV5,'1girl, text. Text: HELLO','2::top aesthetic, amazing quality::'),'2::top aesthetic, amazing quality::, 1girl, text. Text: HELLO');
  assert.match(prompt(naiV45,'1girl'),/location, very aesthetic, masterpiece, no text$/);
  assert.match(prompt('nai-diffusion-4-5-curated','1girl'),/location, masterpiece, no text, -0.8::feet::, rating:general$/);
  assert.match(prompt(naiV5,'girl','',true),/2.1::transparent background::/);
  assert.match(prompt(naiV5,'girl','',true),/cropped head.*top 5%/);
  assert.doesNotMatch(prompt(naiV5,'girl','',true),/\bcrown\b|\baccessory\b/i);
  assert.match(prompt(naiV5,'girl, golden crown','',true),/golden crown/);
  assert.match(prompt(naiV45,'girl','',true),/cropped head.*headroom/);
  assert.doesNotMatch(prompt(naiV5,'girl'),/cropped head|top 5%/);
  assert.doesNotMatch(prompt(naiV45,'girl','',true),/transparent background|location/);
  const metadata={Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:{prompt:'1girl, city, private subject, 1.4::ultra complexity, top aesthetic::, meta:novel era, meta:golden era, 1.1::frosted shading::, text. Text: secret style'}};
  const found=styleFromMetadata(metadata,{suggest:true});
  assert.equal(found.style,'1.4::ultra complexity, top aesthetic::, meta:novel era, meta:golden era');
  assert.deepEqual(found.suggestions,['1.1::frosted shading::']);
  assert.equal(styleFromMetadata(metadata).suggestions,undefined);
  assert.doesNotMatch(JSON.stringify(found),/private subject|secret style/);
});

test('NAI reference presets persist and affect the selected model only for a single reference',async t=>{
  const {send,network,mount}=await fixture(t);
  const template=(await send('nai-save',{model:naiV5,artists:'artist:first',name:'A',preview:webp.toString('base64')})).body;
  const initial=(await send('settings')).body;
  assert.equal(initial.naiStrength,'balanced');
  assert.equal(initial.naiSameOutfit,false);
  const save={...prefs,revision:initial.api.revision,styleId:template.id,
    api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai-key'}};
  for (const option of [{naiStrength:1.2},{naiStrength:'invalid'},{naiSameOutfit:'yes'}]) {
    assert.equal((await send('settings',{save:{...save,...option}})).code,400);
  }
  const settings=(await send('settings',{save:{...save,naiStrength:'strict',naiSameOutfit:true}})).body;
  const stored=(await mount()('one','settings')).body;
  assert.equal(stored.naiStrength,'strict');
  assert.equal(stored.naiSameOutfit,true);
  const request={...payload,participants:['甲'],references:[{name:'甲',data:b64}]};
  assert.equal((await send('avatar',request)).code,200);
  const strict=JSON.parse(network.at(-1).options.body).parameters;
  assert.deepEqual(strict.director_reference_strength_values,[1.5]);
  assert.equal(strict.director_reference_descriptions[0].caption.base_caption,'character_mainoutfit');
  assert.equal((await send('settings',{save:{...prefs,model:naiV5,revision:settings.api.revision,naiStrength:'free',naiSameOutfit:false}})).code,200);
  assert.equal((await send('avatar',request)).code,200);
  const free=JSON.parse(network.at(-1).options.body).parameters;
  assert.deepEqual(free.director_reference_strength_values,[0.6]);
  assert.equal(free.director_reference_descriptions[0].caption.base_caption,'character');
});

test('NAI keeps numeric tag endings separate from closing markers for imports and existing templates',async()=>{
  const raw='mixed media, 5::masterpiece, best quality::, 2::year 2025, year 2026::, very aesthetic';
  const safe=raw.replace('2026::','2026 ::');
  assert.equal(separateWeightEnds(raw),safe);
  assert.equal(separateWeightEnds(safe),safe);
  assert.equal(separateWeightEnds('1.5::tag::, -3::test::, 1::foo::, 2::year_2026 ::'),'1.5::tag::, -3::test::, 1::foo::, 2::year_2026 ::');
  assert.equal(artistTags('0.8::artist:studio 24 ::, -1.5::artist:art03::'),'0.8::artist:studio 24 ::, -1.5::artist:art03 ::');
  const sample={Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:JSON.stringify({prompt:safe})};
  assert.equal(styleFromMetadata(sample).style,safe);
  assert.equal((await inspectStyle(Buffer.from(sample.Source+' '+JSON.stringify(sample)),'image/webp')).style,safe);
  let actual;
  const input={participants:[],references:[],naiTags:['no humans, lake']};
  const style={style:raw,artists:'',model:naiV5};
  await novelaiImages.generate({style,model:naiV5,base:'https://example.org',key:'test',request:async(url,request)=>{
    actual=JSON.parse(request.body);return new Response(webp);
  }},input);
  assert.equal(actual.input,safe+', no humans, lake, no text');
  assert.equal(actual.parameters.v4_prompt.caption.base_caption,actual.input);
  assert.equal(novelaiImages.prompt(input,style),actual.input);
});

test('NAI extracts both artists and style with weights, excluding characters and scene',async()=>{
  const read=prompt=>inspectStyle(Buffer.from('NovelAI Diffusion V5 0ADF9AB7 '+JSON.stringify({
    Comment:JSON.stringify({v4_prompt:{caption:{base_caption:prompt}}}),
  })),'image/webp');
  const style='mixed media, painting (medium), anime coloring, 2::year 2025, year 2026 ::';
  const parsed=await read('1girl, city, mixed media, painting (medium), anime coloring, 2::year 2025, private subject, year 2026 ::, best quality');
  assert.deepEqual(parsed,{model:naiV5,artists:'',style:style+', best quality'});
  assert.deepEqual(await read('0.8::artist:one, forest::, '+style),{model:naiV5,artists:'0.8::artist:one::',style});
  assert.deepEqual(await read('night, forest, blue hair'),{model:naiV5,artists:'',issue:'tags'});
  assert.deepEqual(await read('1.5::artist:a, anime_coloring, sunrise::, {{oil painting (medium), artist:b, forest}}, [artist:c, sketch]'),
    {model:naiV5,artists:'1.5::artist:a::, {{artist:b}}, [artist:c]',style:'1.5::anime_coloring::, {{oil painting (medium)}}, [sketch]'});
  assert.deepEqual(await read('<artist>artist:a, anime coloring</artist>, 5::masterpiece, best quality, amazing quality, absurdres::, 1girl'),
    {model:naiV5,artists:'artist:a',style:'anime coloring, 5::masterpiece, best quality, amazing quality, absurdres::'});
  const art='<style>clean_lineart, 1.2::soft cel shading, white shirt, rim lighting::, film color grading</style>';
  assert.deepEqual(await read('1girl, full body, eye level, workshop, '+art+', holding book, blonde hair'),
    {model:naiV5,artists:'',style:'clean_lineart, 1.2::soft cel shading, rim lighting::, film color grading'});
  assert.deepEqual(await read('1boy, artist:a, close-up, dramatic lighting, city, 1.3::delicate linework, blue eyes::'),
    {model:naiV5,artists:'artist:a',style:'dramatic lighting, 1.3::delicate linework::'});
});

test('NAI uses only global UC, distinguishes missing and empty, and keeps independent supported settings',()=>{
  const read=detail=>styleFromMetadata({Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:JSON.stringify(detail)});
  const parsed=read({v4_negative_prompt:{caption:{base_caption:'film grain',char_captions:[{char_caption:'not global'}]}},
    uc:'fallback',negative_prompt:'fallback two',sampler:'k_euler',noise_schedule:'exponential',steps:31,scale:7,cfg_rescale:0,
    seed:42,n_samples:9,director_reference_images:['private'],reference_image_multiple:['vibe']});
  assert.equal(parsed.negative,'film grain');
  assert.deepEqual(parsed.sampling,{sampler:'k_euler',steps:31,scale:7,cfg_rescale:0});
  assert.doesNotMatch(JSON.stringify(parsed),/not global|fallback|private|vibe|seed|n_samples/);
  assert.equal(read({uc:'',negative_prompt:'fallback'}).negative,'');
  assert.equal(read({negative_prompt:'bad quality'}).negative,'bad quality');
  assert.equal(read({}).negative,undefined);
  assert.equal(read({uc:'x'.repeat(16001)}).negative,undefined);
  assert.deepEqual(read({steps:23,sampler:'custom',scale:99,cfg_rescale:-1}).sampling,{steps:23});
});

test('NAI templates support either field, preserve legacy text on read and reject edits that would silently lose styles',async t=>{
  const {send,dir,network,result}=await fixture(t);
  const preview=webp.toString('base64');
  const base={name:'笔触',model:naiV5,preview};
  assert.equal((await send('nai-save',{...base,artists:' ',style:' '})).code,400);
  assert.equal((await send('nai-save',{...base,artists:'artist:one',style:42})).code,400);
  assert.equal((await send('nai-save',{...base,style:'x'.repeat(4001)})).code,400);
  const style='mixed media, 1.4::very_aesthetic::, year 2025';
  const item=(await send('nai-save',{...base,style})).body;
  assert.equal(item.style,style);
  assert.equal(item.artists,'');
  const path=join(dir,'one','huijing-images','novelai-templates',item.id+'.json');
  const old=JSON.stringify({...item,preview,artists:style+', custom tag',style:undefined});
  await writeFile(path,old);
  const list=(await send('nai-templates')).body;
  assert.equal(list.separateStyle,true);
  assert.equal(list.items[0].artists,'');
  assert.equal(list.items[0].style,style+', custom tag');
  assert.equal(await readFile(path,'utf8'),old);
  assert.equal((await send('nai-save',{...item,artists:'artist:x',style:undefined})).code,409);
  const save={...prefs,revision:(await send('settings')).body.api.revision,styleId:item.id,
    api:{format:'novelai',base:'https://image.novelai.net',key:'private-nai-key'}};
  assert.equal((await send('settings',{save})).code,200);
  await send('generate',{...payload,naiTags:['no humans, lake']});
  assert.equal((await result()).state,'ready');
  const {input,parameters}=JSON.parse(network.at(-1).options.body);
  assert.equal(input,style+', custom tag, no humans, lake, masterpiece, no text');
  assert.equal(parameters.negative_prompt,defaultNegative);
  assert.equal(parameters.sampler,'k_euler_ancestral');
  assert.equal(parameters.noise_schedule,'karras');
  const cleared=(await send('nai-save',{...item,artists:'artist:x',style:''})).body;
  assert.equal(cleared.artists,'artist:x');
  assert.equal(cleared.style,'');
});

test('story frame hints route to the requested OpenAI size or Gemini aspect ratio',async t=>{
  const {send,upstream,result}=await fixture(t);
  await send('settings',{save:prefs});
  await send('generate',{...payload,frame:'portrait'});
  await result();
  assert.equal(JSON.parse(upstream[0].data).size,'1024x1536');
  for (const [frame,aspectRatio] of [['square','1:1'],['portrait','2:3'],['landscape','3:2']]) {
    let data;
    const request=async(url,options)=>{
      data=JSON.parse(options.body);
      return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:b64}}]}}]});
    };
    await geminiImages.generate({request,base:'https://example.org',model:'gemini-2.5-flash-image',key:'test'}, {...payload,frame});
    assert.equal(data.generationConfig.imageConfig.aspectRatio,aspectRatio);
  }
});

test('per-picture NAI edits switch frame, model, UC and seed without changing defaults or deleting earlier versions',async t=>{
  const {send,network,result,mount}=await fixture(t);
  const preview=webp.toString('base64');
  const a=(await send('nai-save',{name:'蓝',artists:'artist:blue',model:naiV5,preview})).body;
  const b=(await send('nai-save',{name:'绿',style:'watercolor',model:naiV45,negative:'text',preview})).body;
  const save={...prefs,revision:(await send('settings')).body.api.revision,styleId:a.id,
    api:{format:'novelai',base:'https://image.novelai.net',key:'test-only'}};
  assert.equal((await send('settings',{save})).code,200);
  const base={...payload,participants:['甲'],card:'card:test.png',format:'novelai',naiTags:['1girl, street','girl, walking']};
  for (const bad of [{seed:-1},{seed:2**32},{seed:'7'},{negative:42},{frame:'bad'},{styleId:'../bad'},{format:'gemini'}]) {
    assert.ok((await send('generate',{...base,...bad})).code>=400);
  }
  assert.equal(network.length,0);
  await send('generate',{...base,frame:'portrait'});
  const first=await result();
  const firstParams=JSON.parse(network[0].options.body).parameters;
  assert.deepEqual([firstParams.width,firstParams.height],[832,1216]);
  const original=(await send('status',{id,details:true})).body.item;
  assert.equal(original.seed,firstParams.seed);
  const edit={...base,frame:'square',seed:0,negative:'film grain',styleId:b.id,keepOriginal:true,
    replace:first.version,description:'近景',edited:true,naiTags:['1girl, close-up','girl, smile']};
  await send('generate',edit);
  const second=await result();
  assert.notEqual(first.version,second.version);
  assert.equal((await send('generate',edit)).code,409);
  const edited=JSON.parse(network[1].options.body);
  assert.equal(edited.model,naiV45);
  assert.deepEqual([edited.parameters.width,edited.parameters.height,edited.parameters.seed],[1024,1024,0]);
  assert.equal(edited.parameters.negative_prompt,'film grain');
  assert.equal(edited.parameters.v4_negative_prompt.caption.base_caption,'film grain');
  const {items}= (await mount()('one','gallery')).body;
  assert.equal(items.length,2);
  const current=items.find(r=>r.id===id),backup=items.find(r=>r.id!==id);
  assert.deepEqual({...backup,id},original);
  assert.deepEqual(current.naiTags,edit.naiTags);
  assert.equal(current.negative,edit.negative);
  assert.equal(current.frame,'square');
  assert.equal(current.seed,0);
  assert.equal(current.styleId,b.id);
  assert.equal((await send('settings')).body.styleId,a.id);
  assert.equal((await send('nai-templates')).body.items.find(r=>r.id===b.id).negative,'text');
  assert.equal((await send('delete',backup)).code,200);
  assert.equal((await result()).version,second.version);
});

test('NAI verifies credentials without generating, binds the selected model server-side, and switches back to CPA safely',async t=>{
  const {send,network,stored,upstream,result,mount}=await fixture(t);
  const config=(await send('settings')).body;
  const base='https://image.novelai.net';
  const draft={base:base+'/ai/generate-image',format:'novelai',key:'private-nai-key'};
  assert.equal((await send('test',{base,format:'novelai',revision:config.api.revision})).code,400);
  assert.equal((await send('test',{...draft,revision:config.api.revision})).code,200);
  assert.equal(network.length,1);
  assert.equal(network[0].url,base+'/user/subscription');
  assert.equal(network[0].options.headers.Authorization,'Bearer private-nai-key');
  assert.equal(stored.size,0);
  const preview=webp.toString('base64');
  const a=(await send('nai-save',{name:'夜景',model:naiV5,artists:'artist:one',style:'anime coloring, 5::masterpiece, best quality::',
    negative:'watermark, film grain',sampling:{sampler:'k_euler',steps:28,scale:5,cfg_rescale:0},preview})).body;
  const b=(await send('nai-save',{name:'街拍',model:naiV45,artists:'0.8::artist:two::',style:'watercolor (medium)',negative:'',
    sampling:{sampler:'k_dpmpp_2m',noise_schedule:'exponential',steps:24,scale:7.5,cfg_rescale:0.39,n_samples:5},preview})).body;
  for (const sampling of [{sampler:'__proto__'},{steps:51},{steps:1.5},{scale:11},{cfg_rescale:-1},{noise_schedule:'native'}]) {
    assert.equal((await send('nai-save',{...b,sampling})).code,400);
  }
  for (const negative of [false,null,{},'x'.repeat(16001)]) assert.equal((await send('nai-save',{...a,negative})).code,400);
  const settings={...prefs,model:naiV45,api:draft,revision:config.api.revision};
  assert.equal((await send('settings',{save:settings})).code,400);
  const first=(await send('settings',{save:{...settings,styleId:a.id}})).body;
  assert.equal(first.model,naiV5);
  assert.equal(first.styleName,a.name);
  assert.equal(first.api.base,base);
  assert.equal((await send('nai-status',{...a,disabled:true})).code,409);
  assert.equal((await mount()('one','settings')).body.styleId,a.id);
  const scene='2girls, two-shot. At dusk, the woman on the left offers a book to her friend. Her friend reaches for it.';
  const naiTags=[scene,'woman, red hair, holding book','woman, dark hair, reaching out'];
  await send('generate',{...payload,participants:['甲','乙'],naiTags});
  assert.equal((await result()).state,'ready');
  assert.deepEqual((await send('file/:id',{id})).body,webp);
  assert.equal(network[1].url,base+'/ai/generate-image');
  const body=JSON.parse(network[1].options.body);
  assert.equal(body.model,naiV5);
  assert.equal(body.input,'artist:one, anime coloring, 5::masterpiece, best quality::, '+scene+' very aesthetic, no text');
  assert.ok(!body.input.includes(preview));
  assert.equal(body.parameters.director_reference_images,undefined);
  assert.deepEqual(body.parameters.v4_prompt.caption.char_captions.map(x=>x.char_caption),naiTags.slice(1));
  assert.equal(body.parameters.v4_prompt.caption.base_caption,body.input);
  assert.equal(body.parameters.v4_negative_prompt.caption.char_captions.length,2);
  assert.equal(body.parameters.negative_prompt,'watermark, film grain');
  assert.equal(body.parameters.v4_negative_prompt.caption.base_caption,body.parameters.negative_prompt);
  assert.equal(body.parameters.sampler,'k_euler');
  assert.equal(body.parameters.noise_schedule,'karras');
  assert.equal(body.parameters.n_samples,1);
  assert.equal(body.parameters.steps,28);
  const [gallery]=(await send('gallery')).body.items;
  assert.equal(gallery.styleName,'夜景');
  assert.equal(gallery.prompt,[body.input,...naiTags.slice(1)].join('\n'));
  assert.deepEqual(gallery.naiTags,naiTags);
  const second=(await send('settings',{save:{...prefs,revision:first.api.revision,styleId:b.id}})).body;
  assert.equal(second.model,naiV45);
  const avatar=await send('avatar',{...payload,description:'short brown hair',participants:['甲'],references:[{name:'甲',data:b64}]});
  assert.equal(avatar.code,200);
  const portrait=JSON.parse(network[2].options.body);
  assert.equal(portrait.model,naiV45);
  assert.equal(portrait.parameters.steps,24);
  assert.equal(portrait.parameters.scale,7.5);
  assert.equal(portrait.parameters.cfg_rescale,0.39);
  assert.equal(portrait.parameters.sampler,'k_dpmpp_2m');
  assert.equal(portrait.parameters.noise_schedule,'exponential');
  assert.equal(portrait.parameters.negative_prompt,'');
  assert.equal(portrait.parameters.v4_negative_prompt.caption.base_caption,'');
  assert.equal(portrait.parameters.n_samples,1);
  assert.match(portrait.input,/artist:two.*watercolor \(medium\).*portrait.*short brown hair/);
  assert.deepEqual(portrait.parameters.director_reference_images,[b64]);
  assert.equal(portrait.parameters.director_reference_descriptions[0].caption.base_caption,'character');
  assert.equal(portrait.parameters.width,1024);
  const cpa=(await send('settings',{save:{...prefs,revision:second.api.revision,api:{format:'openai',base:config.api.base,models:config.models}}})).body;
  assert.equal(cpa.api.source,'host');
  assert.equal(cpa.styleId,undefined);
  assert.equal(stored.size,1);
  assert.doesNotMatch(JSON.stringify(cpa),/private-nai-key|secret-1|private-token/);
  await send('avatar',{...payload,participants:['甲']});
  assert.equal(upstream[0].headers.authorization,'Bearer private-token');
  const back={format:'novelai',base,revision:cpa.api.revision};
  assert.equal((await send('test',{...back,base:'https://another.example'})).code,400);
  assert.equal((await send('test',back)).code,200);
  assert.equal(network.at(-1).options.headers.Authorization,'Bearer private-nai-key');
  assert.equal((await send('settings',{save:{...prefs,revision:cpa.api.revision,restore:true}})).code,200);
  assert.equal(stored.size,0);
});

test('batch deletion validates first, removes sidecars and skips other accounts, changed and busy files',async t=>{
  const {send,api,dir,result}=await fixture(t);
  await send('settings',{save:prefs});
  const rows=[];
  for(const letter of ['a','b','c','d']){
    const id=letter.repeat(64);
    const state=await send('import',{...payload,id,data:b64});
    rows.push({id,version:state.body.version});
  }
  const batch=items=>send('delete-many',{items});
  assert.equal((await batch([])).code,400);
  assert.equal((await batch([rows[0],rows[0]])).code,400);
  assert.equal((await batch([rows[0],{id:'../',version:'1'}])).code,400);
  assert.equal((await batch([rows[0],{id:rows[1].id,version:'1.2'}])).code,400);
  assert.equal((await send('gallery')).body.total,4);
  assert.deepEqual((await api('two','delete-many',{items:rows})).body,{changed:4,busy:0,failed:0,deleted:0});
  assert.equal((await send('generate',{...payload,id:rows[1].id,replace:rows[1].version})).code,202);
  const submitted=[rows[0],rows[1],{...rows[2],version:'9999'},rows[3]];
  const response=await batch(submitted);
  assert.deepEqual(response.body,{changed:1,busy:1,failed:0,deleted:2});
  assert.equal((await result(rows[1].id)).state,'ready');
  assert.equal((await send('gallery')).body.total,2);
  for (const item of [rows[0],rows[3]]) {
    const file=join(dir,'one','huijing-images','pictures',item.id+'.webp');
    await assert.rejects(stat(file),{code:'ENOENT'});
    await assert.rejects(stat(file+'.'+item.version+'.json'),{code:'ENOENT'});
  }
  assert.equal((await batch(submitted)).body.changed,4);
  assert.equal((await send('gallery')).body.total,2);
});

test('NAI import distinguishes missing and partial metadata and accepts browser fallback thumbnails',async t=>{
  const {send}=await fixture(t);
  const plain=await inspectStyle(new Uint8Array(png),'image/png');
  assert.equal(plain.issue,'missing');
  const partial=await inspectStyle(new TextEncoder().encode('NovelAI Diffusion V5 0ADF9AB7'),'image/webp');
  assert.equal(partial.issue,'tags');
  assert.equal(partial.model,naiV5);
  const uploaded=(await send('nai-save',{model:naiV5,name:'风景',artists:'artist:one',preview:b64})).body;
  assert.equal((await send('nai-preview/:id',uploaded)).mime,'image/webp');
  assert.deepEqual((await send('nai-preview/:id',uploaded)).body,await toWebP(png,'image/png',87));
});

test('disabled NAI styles keep previews, revisions and gallery history but cannot be used until restored',async t=>{
  const {send,network,result,mount}=await fixture(t);
  const cfg=(await send('settings')).body;
  const template=async name=>(await send('nai-save',{name,model:naiV5,artists:'artist:'+name,preview:webp.toString('base64')})).body;
  const a=await template('清晨'),b=await template('黄昏');
  const routes={sfw:{format:'novelai',randomVersion:'v5'},nsfw:{format:'novelai',followStyle:true}};
  const base={...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:cfg.api.revision,styleId:a.id,routes};
  const settings=(await send('settings',{save:base})).body;
  const job={...payload,format:'novelai',rating:'sfw',revision:settings.api.revision};
  const preview=(await send('nai-preview/:id',b)).body;
  assert.equal((await send('generate',{...job,styleId:b.id})).code,202);
  assert.equal((await result()).state,'ready');
  assert.equal((await send('nai-delete',b)).code,409);
  assert.equal((await send('nai-status',{...a,disabled:true})).code,409);
  assert.equal((await send('nai-status',{...b,disabled:'false'})).code,400);
  const paused=(await send('nai-status',{...b,disabled:true})).body;
  assert.equal(paused.disabled,true);
  assert.notEqual(paused.revision,b.revision);
  assert.equal((await send('nai-status',{...b,disabled:false})).code,409);
  assert.equal((await send('nai-delete',b)).code,409);
  assert.deepEqual((await send('nai-preview/:id',b)).body,preview);
  const restart=mount();
  const all=(await restart('one','nai-templates',{includeDisabled:true})).body;
  assert.equal(all.canDisable,true);
  assert.deepEqual(all.items.map(r=>[r.id,r.imageCount,r.disabled]),[[b.id,1,true],[a.id,0,false]]);
  assert.deepEqual((await restart('one','nai-templates')).body.items.map(r=>r.id),[a.id]);
  assert.deepEqual((await restart('two','nai-templates',{includeDisabled:true})).body.items,[]);
  const album=(await restart('one','gallery',{styleId:b.id})).body;
  assert.equal(album.total,1);
  assert.equal(album.styles[0].name,b.name);
  assert.ok(!album.styles[0].deleted);
  assert.equal((await send('settings',{save:{...base,revision:job.revision,styleId:b.id}})).code,409);
  assert.equal((await send('avatar',{...payload,participants:['甲'],revision:job.revision,avatarRoute:{format:'novelai',styleId:b.id}})).code,409);
  const next={...job,id:'f'.repeat(64)};
  assert.equal((await send('generate',{...next,styleId:b.id})).code,409);
  assert.equal(network.length,1);
  assert.equal((await send('generate',next)).code,202);
  assert.equal((await result(next.id)).state,'ready');
  assert.match(JSON.parse(network.at(-1).options.body).input,/artist:清晨/);
  const edited=(await send('nai-save',{...paused,name:'晚霞',disabled:false})).body;
  assert.equal(edited.disabled,true);
  const restored=(await send('nai-status',{...edited,disabled:false})).body;
  assert.equal(restored.disabled,false);
  const saved=(await send('nai-templates')).body.items.find(r=>r.id===b.id);
  assert.equal(saved.imageCount,1);
  assert.equal(saved.name,'晚霞');
  assert.equal((await send('generate',{...job,id:'e'.repeat(64),styleId:b.id})).code,202);
  assert.equal((await result('e'.repeat(64))).state,'ready');
  assert.match(JSON.parse(network.at(-1).options.body).input,/artist:黄昏/);
});

test('random NAI routes use complete templates and store only the chosen style in the gallery',async t=>{
  const {send,network,result,mount}=await fixture(t);
  const cfg=(await send('settings')).body;
  assert.equal(cfg.api.randomNaiStyle,true);
  const template=async (name,model,steps)=>(await send('nai-save',{name,model,artists:'artist:'+name,
    negative:'avoid '+name,sampling:{steps},preview:webp.toString('base64')})).body;
  const old=await template('older',naiV45,19);
  const routes={sfw:{format:'novelai',randomVersion:'v5'},nsfw:{format:'novelai',randomVersion:'v4.5'}};
  const base={...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:cfg.api.revision,styleId:old.id,routes};
  assert.equal((await send('settings',{save:base})).code,409);
  for (const patch of [{randomVersion:'v6'},{styleId:old.id},{followStyle:true},{format:'openai',model:prefs.model},
    {format:'gemini',model:'gemini-nano-banana-3'}]) {
    const invalid={...routes,sfw:{...routes.sfw,...patch}};
    assert.equal((await send('settings',{save:{...base,routes:invalid}})).code,400);
  }
  const first=await template('first',naiV5,20);
  const second=await template('second','nai-diffusion-5-curated',23);
  const settings=(await send('settings',{save:base})).body;
  assert.equal(settings.styleName,old.name);
  assert.deepEqual(settings.routes,routes);
  assert.equal(settings.styleId,base.styleId);
  assert.deepEqual((await mount()('one','settings')).body,settings);
  assert.equal(network.length,0);
  const scene=['1girl, street. She smiles.','girl, dark hair'];
  const job={...payload,participants:['甲'],naiTags:scene,format:'novelai',rating:'sfw',revision:settings.api.revision};
  const verify=async(imageId,candidates)=>{
    const item=(await send('gallery')).body.items.find(i=>i.id===imageId);
    const chosen=candidates.find(t=>t.id===item.styleId);
    assert.ok(chosen);
    const body=JSON.parse(network.at(-1).options.body);
    assert.equal(item.styleName,chosen.name);
    assert.equal(item.model,chosen.model);
    assert.equal(body.model,chosen.model);
    assert.ok(body.input.includes(chosen.artists));
    assert.equal(body.parameters.negative_prompt,chosen.negative);
    assert.equal(body.parameters.steps,chosen.sampling.steps);
  };
  assert.equal((await send('generate',job)).code,202);
  const initial=await result();
  await verify(id,[first,second]);
  assert.equal((await send('generate',{...job,replace:initial.version,keepOriginal:true,edited:true,styleId:old.id})).code,202);
  const edit=await result();
  await verify(id,[old]);
  assert.equal((await send('generate',{...job,replace:edit.version,keepOriginal:true})).code,202);
  await result();await verify(id,[first,second]);
  const avatar=await send('avatar',{...payload,participants:['甲']});
  await verify(avatar.headers['X-Huijing-Image-Id'],[old]);
  const override=await send('avatar',{...payload,participants:['甲'],revision:settings.api.revision,
    avatarRoute:{format:'novelai',randomVersion:'v5'}});
  assert.equal(override.code,400);
  const list=(await send('nai-templates')).body.items;
  assert.equal(list.length,3);
  assert.equal(list.reduce((sum,row)=>sum+row.imageCount,0),4);
  assert.ok((await send('gallery')).body.styles.every(t=>list.some(row=>row.id===t.id)));
  assert.equal(network.length,4);
  assert.equal((await disableAndDelete(send,first)).code,200);
  assert.equal((await send('nai-status',{...second,disabled:true})).code,409);
  assert.equal((await send('nai-save',{...second,model:naiV45})).code,409);
  assert.equal((await send('settings')).body.styleId,old.id);
  assert.equal((await send('generate',{...job,id:'f'.repeat(64)})).code,202);
  await result('f'.repeat(64));await verify('f'.repeat(64),[second]);
});

test('random routes use only the NAI profile and follow the saved version even with GPT as default',async t=>{
  const {send,network,upstream,result}=await fixture(t);
  const cfg=(await send('settings')).body;
  const template=async (name,model)=>(await send('nai-save',{name,model,artists:'artist:'+name,
    preview:webp.toString('base64')})).body;
  const a=await template('A',naiV45),b=await template('B',naiV5);
  const routes={sfw:{format:'novelai',randomVersion:'v4.5'},nsfw:{format:'novelai',randomVersion:'v5'}};
  const saved=(await send('settings',{save:{...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:cfg.api.revision,styleId:a.id,routes}})).body;
  const gpt=(await send('settings',{save:{...prefs,api:{format:'openai',base:cfg.api.base,models:cfg.models},
    revision:saved.api.revision}})).body;
  assert.deepEqual(gpt.routes,routes);
  const request={...payload,format:'novelai',revision:gpt.api.revision};
  for (const [rating,item] of [['sfw',a],['nsfw',b]]) {
    const id=(rating==='sfw'?'a':'b').repeat(64);
    assert.equal((await send('generate',{...request,id,rating})).code,202);
    assert.equal((await result(id)).state,'ready');
    assert.equal(JSON.parse(network.at(-1).options.body).model,item.model);
    assert.equal((await send('nai-status',{...item,disabled:true})).code,409);
  }
  assert.equal(upstream.length,0);
  const normal=(await send('settings',{save:{...prefs,revision:gpt.api.revision,routes:null}})).body;
  assert.equal(normal.api.format,'openai');
  assert.equal((await send('generate',{...payload,id:'c'.repeat(64),styleId:'random-v5'})).code,409);
  assert.equal((await send('generate',{...payload,id:'d'.repeat(64)})).code,202);
  assert.equal((await result('d'.repeat(64))).state,'ready');
  assert.equal(JSON.parse(upstream.at(-1).data).model,prefs.model);
  assert.equal(network.length,2);
});

test('card overrides constrain only that card and preserve manual access outside the random pool',async t=>{
  const {send,network,result,mount,upstream}=await fixture(t);
  const preset=(await send('settings')).body;
  const create=async name=>(await send('nai-save',{name,model:naiV5,artists:'artist:'+name,preview:webp.toString('base64')})).body;
  const a=await create('a'),b=await create('b');
  const route={format:'novelai',styleId:a.id},card='card:A.png';
  const selection={sfw:{format:'novelai',randomVersion:'v5'},nsfw:{format:'novelai',followStyle:true}};
  const enabled=(await send('settings',{save:{...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:preset.api.revision,styleId:b.id,cardRouting:{card,selection}}})).body;
  assert.equal(enabled.api.cardRoutes[card].nsfw.styleId,b.id);
  const change={...prefs,revision:enabled.api.revision,api:{format:'openai',base:preset.api.base,models:preset.models},
    cardRouting:{card:'group:B',selection:{default:route}}};
  const cfg=(await send('settings',{save:change})).body;
  assert.deepEqual(cfg.api.cardRoutes['group:B'],{default:route});
  assert.equal(cfg.routes,null);
  assert.deepEqual((await mount()('one','settings')).body.api.cardRoutes,cfg.api.cardRoutes);
  assert.deepEqual((await mount()('two','settings')).body.api.cardRoutes,{});
  assert.equal((await send('nai-status',{...a,disabled:true})).code,409);
  assert.equal((await send('nai-status',{...b,disabled:true})).code,409);
  const paused=(await send('nai-status',{id:a.id,revision:a.revision,inPool:false})).body;
  assert.equal(paused.randomEligible,false);
  assert.equal((await send('nai-status',{id:b.id,revision:b.revision,inPool:false})).code,409);
  const edited=(await send('nai-save',{...paused,name:'Manual'})).body;
  assert.equal(edited.randomEligible,false);
  const request={...payload,format:'novelai',revision:cfg.api.revision};
  assert.equal((await send('generate',{...request,card})).code,409);
  assert.equal((await send('generate',{...request,card,rating:'sfw',revision:'stale'})).code,409);
  for (const [key,scope,rating,styleId] of [['1',card,'sfw',b.id],['2',card,'nsfw',b.id],['3','group:B',undefined,a.id]]) {
    const id=key.repeat(64);
    assert.equal((await send('generate',{...request,id,card:scope,rating,sourceTags:['landscape']})).code,202);
    await result(id);
    const item=(await send('status',{id,details:true})).body.item;
    assert.equal(item.styleId,styleId);
    assert.equal(item.format,'novelai');
    assert.deepEqual(item.sourceTags,['landscape']);
    assert.equal(item.naiSettings.seed,JSON.parse(network.at(-1).options.body).parameters.seed);
    assert.equal(item.naiSettings.steps,28);
    assert.deepEqual(item.references,[]);
    assert.doesNotMatch(JSON.stringify(item),/test-nai|https:|base64/);
  }
  assert.equal((await send('generate',{...payload,card:'card:C.png'})).code,202);
  await result();
  assert.equal(upstream.length,1);
  const reset=(await send('settings',{save:{...prefs,revision:cfg.api.revision,cardRouting:{card,selection:null}}})).body;
  assert.equal(reset.api.cardRoutes[card],undefined);
  assert.deepEqual(reset.api.cardRoutes['group:B'],{default:route});
});

test('task center keeps queues private, cancels only waiters and never calls their provider',async t=>{
  let release;
  const pause=new Promise(resolve=>{release=resolve;});
  t.after(()=>release());
  const {send,api,result,upstream}=await fixture(t,async res=>{await pause;res.end(JSON.stringify({data:[{b64_json:b64}]}));});
  await send('settings',{save:prefs});
  await send('generate',{...payload,description:'private words'});
  const next='b'.repeat(64);
  await send('generate',{...payload,id:next});
  const jobs=(await send('tasks')).body.items;
  assert.deepEqual(jobs.map(j=>j.state),['running','queued']);
  assert.doesNotMatch(JSON.stringify(jobs),/private words|private-token|127\.0\.0\.1/);
  assert.deepEqual((await api('two','tasks')).body.items,[]);
  assert.equal((await api('two','cancel-task',{id:jobs[1].id})).code,409);
  assert.equal((await send('cancel-task',{id:jobs[0].id})).code,409);
  assert.equal((await send('cancel-task',{id:jobs[1].id})).code,200);
  assert.match((await result(next)).error,/取消排队/);
  release();
  assert.equal((await result()).state,'ready');
  assert.equal(upstream.length,1);
  assert.deepEqual((await send('tasks')).body.items.map(j=>j.state),['done','cancelled']);
});

test('gallery generates a private, versioned WebP thumbnail on demand and cleans it up',async t=>{
  const large=new PNG({width:832,height:1216});
  large.data.fill(255,large.data.length/2);
  const bytes=PNG.sync.write(large);
  const {send,api,dir,mount}=await fixture(t);
  const imported=await send('import',{id,data:bytes.toString('base64')});
  assert.equal(imported.code,200);
  const original=(await send('file/:id',{id})).body;
  const item=(await send('gallery')).body.items[0];
  const file=join(dir,'one','huijing-images','thumbnails',id+'.webp.'+item.version+'.webp');
  assert.deepEqual([item.width,item.height],[832,1216]);
  await assert.rejects(readFile(file),{code:'ENOENT'});
  assert.equal((await api('two','thumbnail/:id',item)).code,409);
  assert.equal((await send('thumbnail/:id',{id,version:'../invalid'})).code,400);
  const [a,b]=await Promise.all([send('thumbnail/:id',item),send('thumbnail/:id',item)]);
  assert.equal(a.mime,'image/webp');
  assert.deepEqual(a.body,b.body);
  assert.deepEqual(await readFile(file),a.body);
  await init(await WebAssembly.compile(await readFile(new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm')))));
  const decoded=await decodeWebP(new Uint8Array(a.body).buffer);
  assert.deepEqual([decoded.width,decoded.height],[285,416]);
  assert.equal(decoded.data[3],0);
  assert.equal(decoded.data.at(-1),255);
  assert.deepEqual((await mount()('one','thumbnail/:id',item)).body,a.body);
  assert.deepEqual((await send('file/:id',{id})).body,original);
  assert.equal((await send('delete',item)).code,200);
  await assert.rejects(readFile(file),{code:'ENOENT'});
  assert.equal((await send('thumbnail/:id',item)).code,409);
});

test('style vocabulary handles medium, British spelling and linework without sending known tags to review',()=>{
  const read=prompt=>styleFromMetadata({Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:{prompt}},{suggest:true});
  const base='artist collaboration, {photo(medium), soft_shadows}, official art, 1.4::fine lineart, smooth shading::, watercolour (medium), colour grading, natural_lighting';
  const parsed=read('artist:sample, city, brown hair, white shirt, sitting, '+base);
  assert.equal(parsed.artists,'artist:sample');
  assert.equal(parsed.style,base);
  assert.equal(parsed.suggestions,undefined);
  assert.equal(parsed.styleSource,undefined);
  assert.equal(read('1girl, sunset, warm coat, close-up, private details, Text: fuzzy shading').suggestions,undefined);
  assert.equal(read('<artist>studio style</artist>, best quality').suggestions,undefined);
  assert.equal(styleFromMetadata({Description:'fuzzy shading'},{suggest:true}).suggestions,undefined);
});

test('selected suggestions preserve original weighted groups, order, brackets and manual changes',()=>{
  const sample={Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:{
    v4_prompt:{caption:{base_caption:'artist:example, 1.3::{anime coloring, cloud shading, forest, dusk lighting}, year 2025 ::, sketch, [silk brushwork], Text: private style',
      char_captions:[{char_caption:'private coloring'}]}},
    uc:'private rendering',
  }};
  const row=styleFromMetadata(sample,{suggest:true});
  assert.deepEqual(row.suggestions,['1.3::{cloud shading}::','1.3::{dusk lighting}::','[silk brushwork]']);
  assert.doesNotMatch(row.styleSource,/forest|artist|private/);
  const merged=mergeStyleChoices(row.style,row.styleSource,[row.suggestions[2],row.suggestions[0]]);
  assert.equal(merged,'1.3::{anime coloring, cloud shading}, year 2025 ::, sketch, [silk brushwork]');
  assert.equal(mergeStyleChoices(merged,row.styleSource,[row.suggestions[1]]),row.styleSource);
  assert.equal(mergeStyleChoices('my own tag, CLOUD_SHADING',row.styleSource,[row.suggestions[0],row.suggestions[2]]),'my own tag, CLOUD_SHADING, [silk brushwork]');
  assert.equal(mergeStyleChoices(row.style,row.styleSource,[]),row.style);
  assert.equal(styleFromMetadata(sample).styleSource,undefined);
});

test('unselected style candidates stay in the private library, never in the render or unrelated account',async t=>{
  const {send,api,mount,network,result}=await fixture(t);
  const old=(await send('settings')).body;
  const source='1.25::{anime coloring, silk shading}, year 2025 ::, night lighting';
  const options={source,words:['1.25::{silk shading}::','night lighting']};
  const item={model:naiV5,artists:'artist:sample',name:'青空',style:'1.25::{anime coloring}, year 2025 ::',preview:webp.toString('base64')};
  const invalid=[
    {source:source+', 1girl',words:options.words},
    {source,words:['1.4::{silk shading}::']},
    {source:'private subject',words:['private subject']},
    {source,words:['night lighting','night lighting']},
    {source,words:['night lighting, silk shading']},
    {source:'a'.repeat(8193),words:['night lighting']},
  ];
  for (const styleOptions of invalid) assert.equal((await send('nai-save',{...item,styleOptions})).code,400);
  const saved=(await send('nai-save',{...item,styleOptions:options})).body;
  assert.deepEqual(saved.styleOptions,options);
  const library=async()=> (await mount()('one','nai-templates',{includeDisabled:true})).body;
  assert.equal((await library()).canKeepOptions,true);
  assert.deepEqual((await library()).items[0].styleOptions,options);
  assert.equal((await send('nai-templates')).body.items[0].styleOptions,undefined);
  assert.deepEqual((await api('two','nai-templates',{includeDisabled:true})).body.items,[]);
  const paused=(await send('nai-status',{id:saved.id,revision:saved.revision,disabled:true})).body;
  const restored=(await send('nai-status',{...paused,disabled:false})).body;
  const change={id:saved.id,revision:restored.revision,model:item.model,artists:item.artists,name:'新名字',style:item.style};
  const updated=(await send('nai-save',change)).body;
  assert.deepEqual(updated.styleOptions,options);
  assert.equal((await send('nai-save',change)).code,409);
  await send('settings',{save:{...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:old.api.revision,styleId:saved.id}});
  assert.equal((await send('generate',payload)).code,202);
  await result();
  assert.doesNotMatch(network.at(-1).options.body,/night lighting|silk shading|styleOptions/);
  const chosen=(await send('nai-save',{...change,revision:updated.revision,style:source})).body;
  assert.deepEqual(chosen.styleOptions,options);
  const nextId='e'.repeat(64);
  assert.equal((await send('generate',{...payload,id:nextId})).code,202);
  await result(nextId);
  assert.ok(JSON.parse(network.at(-1).options.body).input.includes(source));
});

test('template origins persist privately and never become URL fields or generation parameters',async t=>{
  const {send,api,mount,result,network}=await fixture(t);
  const draft={name:'初雪',model:naiV5,artists:'artist:sample',preview:webp.toString('base64')};
  const source={kind:'explore',id:'ab123456-1234-4321-8000-0123456789ab'};
  for (const bad of [null,{},'https://example.org/',{kind:'file',name:'../private.png'},
    {kind:'file',name:'C:\\folder\\file.png'}, {kind:'file',name:'secret\n.png'},
    {kind:'url',id:source.id},{...source,id:source.id+'?token=private'}]) {
    assert.equal((await send('nai-save',{...draft,importSource:bad})).code,400);
  }
  const created=(await send('nai-save',{...draft,importSource:{...source,id:source.id.toUpperCase(),url:'https://example.org/?secret'}})).body;
  assert.deepEqual(created.importSource,source);
  const file={kind:'file',name:'雨后.png'};
  const fromFile=(await send('nai-save',{...draft,importSource:{...file,path:'/private'}})).body;
  assert.deepEqual(fromFile.importSource,file);
  assert.equal((await send('nai-save',{...created,importSource:file})).code,409);
  const changed=(await send('nai-save',{...draft,id:created.id,revision:created.revision,name:'改名'})).body;
  assert.deepEqual(changed.importSource,source);
  const paused=(await send('nai-status',{id:changed.id,revision:changed.revision,disabled:true})).body;
  assert.deepEqual(paused.importSource,source);
  const lib=(await mount()('one','nai-templates',{includeDisabled:true})).body;
  assert.equal(lib.canKeepSource,true);
  assert.deepEqual(lib.items.find(r=>r.id===created.id).importSource,source);
  assert.deepEqual((await api('two','nai-templates',{includeDisabled:true})).body.items,[]);
  assert.equal((await send('nai-templates')).body.items[0].importSource,undefined);
  await send('nai-status',{id:changed.id,revision:paused.revision,disabled:false});
  const settings=(await send('settings')).body;
  await send('settings',{save:{...prefs,api:{format:'novelai',base:'https://image.novelai.net',key:'test-nai'},
    revision:settings.api.revision,styleId:created.id}});
  assert.equal((await send('generate',payload)).code,202);
  await result();
  assert.doesNotMatch(network.at(-1).options.body,/ab123456|importSource|example.org/);
});
