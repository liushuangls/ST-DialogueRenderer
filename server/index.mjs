import { registerTemplates } from './nai-templates.mjs';
import { defaultNegative, negativeLimit } from './nai-metadata.mjs';
import { validAvatarAppearance } from './nai-guidance.mjs';
import { cardScope, galleryItem, picturePath, registerGallery, result, savePicture } from './gallery.mjs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { portraitDownload, portraitReference, toWebP } from './webp.mjs';
import { imageConnections } from './connection.mjs';
import { publicError, RequestError } from './errors.mjs';
import { sheetDescription, sheetLayouts } from './image-request.mjs';
import { createImageQueue, registerImageTasks, registerImageResults } from './image-queue.mjs';

const WEBP_QUALITY = {story:95,avatar:98,sheet:98};

export const info = {id:'huijing-images',name:'绘境 · 剧情图片',description:'按酒馆账号转发生图请求、保存图片和共享生图设置'};
async function readJSON(path) {
  try { return JSON.parse(await readFile(path,'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function atomicWrite(path,bytes) {
  const tmp = path+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(tmp,bytes,{mode:0o600,flag:'wx'});
    await rename(tmp,path);
  } finally { await unlink(tmp).catch(error=>{ if (error.code !== 'ENOENT') throw error; }); }
}

function mime(bytes) {
  if (bytes.length >= 12) {
    if (bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
    if (bytes.subarray(0,3).toString('hex') === 'ffd8ff') return 'image/jpeg';
    if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') return 'image/webp';
  }
  throw new RequestError(422,'图片需为 PNG、JPG 或 WebP');
}

function parseInput(body,allowReferences) {
  const {description,participants,references} = body;
  if (typeof description !== 'string' || !description.trim() || description.length > 16000
    || !Array.isArray(participants) || participants.some(n=>typeof n !== 'string' || !n.trim() || n.length>128)
    || !Array.isArray(references) || references.length > 16 || (!allowReferences && references.length)) {
    throw new RequestError(400,'图片描述或出镜设置无效，请刷新');
  }
  const images = references.map(ref=>{
    if (!participants.includes(ref?.name) || typeof ref.data !== 'string' || ref.data.length > 3*1024*1024) {
      throw new RequestError(400,'参考图或出镜人无效');
    }
    const bytes = Buffer.from(ref.data,'base64');
    if (bytes.length > 2097152) throw new RequestError(413,'参考图请控制在 2 MB 以内');
    const source=['avatar','portrait','gallery','custom','sheet'].includes(ref.source)?ref.source:'image';
    const galleryId=source==='gallery' && typeof ref.galleryId==='string' && /^[a-f0-9]{64}$/.test(ref.galleryId) ? ref.galleryId : undefined;
    return {name:ref.name,bytes,mime:mime(bytes),source,galleryId};
  });
  const {naiTags}=body;
  if (naiTags!=null && (!Array.isArray(naiTags) || !naiTags.length || naiTags.length>participants.length+1
      || naiTags.some(s=>typeof s!=='string' || !s.trim()) || naiTags.join('').length>8000)) {
    throw new RequestError(400,'NAI 标签格式无效，请检查场景与角色标签');
  }
  const sourceTags=body.edited ? undefined : body.sourceTags;
  if (sourceTags!==undefined && (!Array.isArray(sourceTags) || sourceTags.length>participants.length+1 ||
      sourceTags.some(s=>typeof s!=='string' || !s.trim()) || sourceTags.join('').length>8000)) {
    throw new RequestError(400,'原始场景标签无效，请检查剧情图片');
  }
  return {description,participants,references:images,naiTags,sourceTags};
}

function storyOptions(body,input,connection) {
  const {frame,styleId,negative,seed}=body;
  if (frame!==undefined) {
    if (!['portrait','square','landscape'].includes(frame)) throw new RequestError(400,'画幅无效，请重新选择');
    input.frame=frame;
    input.size={portrait:'1024x1536',square:'1024x1024',landscape:'1536x1024'}[frame];
  }
  if (!connection.style) {
    if (styleId!==undefined || negative!==undefined || seed!==undefined) throw new RequestError(409,'生图接口已切换，请重新打开编辑器');
    return;
  }
  if (negative!==undefined && (typeof negative!=='string' || negative.length>negativeLimit)) throw new RequestError(400,'负面提示词无效');
  if (seed!==undefined && (!Number.isSafeInteger(seed) || seed<0 || seed>0xffffffff)) throw new RequestError(400,'Seed 必须为 0 至 4294967295 的整数');
  input.negative=negative ?? connection.style.negative ?? defaultNegative;
  input.seed=seed ?? randomInt(0x100000000);
}

// Authentication and CSRF checks are performed by Luker before mounting the router.
export function registerImages(router,readSecret,options={}) {
  const connections = imageConnections({readJSON,atomicWrite,readSecret,...options});
  const running = new Map();
  const failures = new Map();
  function route(method,path,handle) {
    router[method](path,async(req,res)=>{
      res.set('Cache-Control','private, no-store');
      try {
        const directories = req.user?.directories;
        if (!directories?.root) throw new RequestError(401,'请先登录酒馆');
        const scope = {directories,dir:join(directories.root,'huijing-images')};
        await handle(scope,req,res);
      } catch (error) {
        const failure = publicError(error);
        if (!res.headersSent) res.status(failure.status).json({error:failure.message});
      }
    });
  }
  const enqueue=createImageQueue();
  registerImageTasks(route,enqueue);
  const deliver=registerImageResults(route);
  const pendingState=path=>({state:'pending',ahead:running.get(path)?.ahead ?? 0});
  const galleryStyles=registerGallery(route,running,failures,atomicWrite);
  registerTemplates(route,{mime,atomicWrite,connections,galleryStyles});
  route('post','/settings',async(scope,req,res)=>{
    res.json(req.body?.save ? await connections.save(scope,req.body.save) : (await connections.load(scope)).public);
  });
  route('post','/test',async(scope,req,res)=>{
    res.json(await connections.test(scope,req.body));
  });
  route('get','/file/:id',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.params.id);
    const bytes = await readFile(path).catch(error=>{
      if (error.code === 'ENOENT') throw new RequestError(404,'找不到图片');
      throw error;
    });
    res.set('X-Content-Type-Options','nosniff');
    if (req.query?.parameters==='1') {
      const item=await galleryItem(scope.dir,req.params.id);
      if (!item || !req.query.v || item.version!==req.query.v) throw new RequestError(409,'图片已变化，请刷新图库');
      if (item.type!=='avatar') throw new RequestError(400,'仅生成头像支持带参数下载');
      res.set('Content-Disposition','attachment; filename="huijing-avatar-'+item.time+'.webp"');
      return res.type('image/webp').send(portraitDownload(bytes,item));
    }
    res.type(mime(bytes)).send(bytes);
  });
  route('post','/status',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.body?.id);
    if (running.has(path)) return res.json(pendingState(path));
    const state=await result(path);
    if (state.version && req.body.details) state.item=await galleryItem(scope.dir,req.body.id);
    res.json({...state,error:failures.get(path)});
  });

  // A v2.21 device may contain an existing result. Never overwrite a shared image.
  route('post','/import',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.body?.id);
    if (running.has(path)) return res.status(202).json(pendingState(path));
    if (typeof req.body.data !== 'string' || req.body.data.length > 48*1024*1024) {
      throw new RequestError(413,'旧图片过大，无法迁移');
    }
    const original = Buffer.from(req.body.data,'base64');
    const bytes = await toWebP(original,mime(original),WEBP_QUALITY.story);
    await mkdir(join(scope.dir,'pictures'),{recursive:true,mode:0o700});
    const details = req.body.description ? parseInput({...req.body,references:[]},false) : null;
    const imported = await savePicture(path,bytes,{type:'story',card:cardScope(req.body.card),
      description:details?.description,participants:details?.participants},{importing:true});
    res.json({...await result(path),imported});
  });

  async function render(provider,connection,input,type) {
    const bytes = await provider.generate(connection,input,AbortSignal.timeout(240000));
    try {
      return await toWebP(bytes,mime(bytes),WEBP_QUALITY[type],type==='avatar' ? input.naiSettings : undefined);
    } catch (error) {
      if (error instanceof RequestError) throw new RequestError(502,'生图服务返回的图片格式无效');
      throw new RequestError(500,'图片解码或 WebP 转换失败');
    }
  }

  // All preview paths publish a new, independent gallery item before returning
  // the image. Closing the browser only ends polling, not the gallery write.
  function queuePortrait(scope,req,res,provider,connection,input,details) {
    const id=randomBytes(32).toString('hex');
    const path=picturePath(scope.dir,id);
    const job=enqueue(scope.dir,connection,async()=>{
      const bytes=await renderAndSave(path,provider,connection,input,{type:'avatar',...details});
      return {bytes,id,version:(await result(path)).version};
    },{type:details.trial?'trial':details.type ?? 'avatar',card:details.card,participants:input.participants});
    return deliver(scope.dir,job,req.body.poll,res);
  }

  route('post','/character-sheet',async(scope,req,res)=>{
    const {name,card:rawCard,revision,sheetRoute,sheetLayout='seven',references,description}=req.body || {};
    const card=rawCard==='global' ? 'global' : cardScope(rawCard);
    if (!card || typeof name!=='string' || !name.trim() || name.length>128 || /[|<>\r\n]/.test(name)
      || !sheetRoute || !Array.isArray(references) || references.length!==1 || references[0]?.source!=='avatar') {
      throw new RequestError(400,'角色设定图需要一个角色和对应的头像');
    }
    if (!sheetLayouts.includes(sheetLayout)) throw new RequestError(400,'设定图版式不可用，请刷新酒馆后选择七格或四格');
    const {provider,connection,format,public:state}=await connections.avatar(scope,{revision,avatarRoute:sheetRoute});
    const input=parseInput({description,participants:[name.trim()],references},state.references);
    input.frame='landscape';
    input.sheetLayout=sheetLayout;
    // GPT Image 1 only supports a fixed 3:2 landscape canvas, even for seven views.
    const wide=sheetLayout==='seven' && !/^gpt-image-1(?:[.-]|$)/i.test(connection.model);
    input.size=wide?'1536x864':'1536x1024';
    input.description=sheetDescription(req.body,format,sheetLayout);
    if (format==='novelai') connection.naiSameOutfit=req.body.outfit==='original';
    return queuePortrait(scope,req,res,provider,connection,input,{type:'sheet',card,format,description,sheetLayout});
  });

  route('post','/appearance-preview',async(scope,req,res)=>{
    const {subject,tags,seed,name,trial}=req.body || {};
    if (!['girl','boy','other'].includes(subject) || typeof tags!=='string' || !tags.trim() || tags.length>600 ||
        /[|;；<>@\r\n]/.test(tags) || !Number.isInteger(seed) || seed<0 || seed>0xffffffff) {
      throw new RequestError(400,'试画人物、外貌标签或种子无效');
    }
    if (!['original','proposal'].includes(trial) || typeof name!=='string' || !name.trim() || name.length>128 || /[|<>\r\n]/.test(name)) {
      throw new RequestError(400,'试画缺少角色或方案信息，请刷新绘境后重试');
    }
    const card=req.body.card==='global' ? 'global' : cardScope(req.body.card);
    if (!card) throw new RequestError(400,'试画缺少所属角色卡或群聊');
    const {provider,connection,format,public:state}=await connections.appearancePreview(scope,req.body);
    const {references=[]}=req.body;
    if (!Array.isArray(references) || references.length>1) throw new RequestError(400,'试画最多使用一张人物参考图');
    const count={girl:'1girl',boy:'1boy',other:'solo'}[subject];
    // Both variants use the avatar composition. Never force a shirt over a reference outfit.
    const actor=tags.trim()+', neutral expression, looking at viewer'+(references.length?'':', plain crew neck shirt');
    const description=count+', '+actor;
    const input=parseInput({description,participants:[name.trim()],references,
      naiTags:[count+', front view, soft daylight',subject+', '+actor]},state.references);
    Object.assign(input,{seed,trial,frame:'square',transparent:true});
    return queuePortrait(scope,req,res,provider,connection,input,{
      card,format,trial,description,avatarAppearance:{tags:tags.trim()},
    });
  });

  async function renderAndSave(path,provider,connection,input,details,keepOriginal=false) {
    try { await mkdir(dirname(path),{recursive:true,mode:0o700}); }
    catch (error) { throw publicError(error,'无法创建酒馆图库目录'); }
    const output=await render(provider,connection,input,details.type);
    try {
      const refs=connection.style && !input.naiSettings?.strength ? [] : input.references;
      await savePicture(path,output,{...details,participants:input.participants,
        references:refs.map(({name,source,bytes,galleryId})=>({name,source,galleryId,
          digest:createHash('sha256').update(bytes).digest('hex')})),
        naiSettings:input.naiSettings,styleRevision:connection.style?.revision,
        model:connection.model,prompt:provider.prompt(input,connection.style),
        styleName:connection.style?.name,styleId:connection.style?.id,naiTags:input.naiTags,sourceTags:input.sourceTags,
        frame:input.frame,negative:input.naiSettings?.negative ?? input.negative,seed:input.naiSettings?.seed ?? input.seed},{keepOriginal});
    } catch (error) {
      throw publicError(error,'图片已生成，但写入酒馆图库失败');
    }
    return output;
  }

  // A preview is a complete gallery image even if the client never adopts it.
  route('post','/avatar',async(scope,req,res)=>{
    const {provider,connection,public:state,format} = await connections.avatar(scope,req.body || {});
    if (state.mode === 'off') throw new RequestError(409,'请先开启 AI 生图');
    const input = parseInput(req.body || {},state.references);
    if (input.participants.length !== 1 || input.references.length > 1) throw new RequestError(400,'头像只支持单人');
    // Null means the request did not supply a separate appearance suggestion.
    let avatarAppearance=format==='novelai' ? null : undefined;
    if (req.body.avatarAppearance!==undefined) {
      if (format!=='novelai' || !validAvatarAppearance(req.body.avatarAppearance)) throw new RequestError(400,'头像外貌标签无效');
      const {tags,summary}=req.body.avatarAppearance;
      avatarAppearance={tags,summary};
    }
    const card = req.body.card === 'global' ? 'global' : cardScope(req.body.card);
    const {description} = input;
    input.size = '1024x1024';
    input.transparent = true;
    if (!connection.style) {
      const framing='绘制一张正方形单人头像，镜头拉到胸口以上，完整露出发顶、双肩和自然衣领。最高发丝和发饰上方留出画面高度约 5% 的透明空间。';
      const restore=input.references.length ? '即使参考图贴顶也要补全发顶。' : '';
      input.description=framing+restore+'仅保留人物，背景完全透明，保留发丝边缘，不绘制底色、棋盘格、文字或边框。\n'+input.description;
    }
    return queuePortrait(scope,req,res,provider,connection,input,{card,format,description,avatarAppearance});
  });

  // A job belongs to a server-side account and image, not a particular phone or HTTP connection.
  async function work(path,job) {
    running.set(path,job);
    failures.delete(path);
    try { await job.done; }
    catch (error) {
      failures.set(path,publicError(error).message);
      if (failures.size > 256) failures.delete(failures.keys().next().value);
    } finally { running.delete(path); }
  }
  route('post','/generate',async(scope,req,res)=>{
    const body = req.body;
    const path = picturePath(scope.dir,body?.id);
    const pending=()=>{
      if (running.get(path)==='favorite') throw new RequestError(409,'正在保存收藏，请稍后再生成');
      if (body.edited) throw new RequestError(409,'图片正在生成，请完成后重新编辑');
      return res.status(202).json(pendingState(path));
    };
    if (running.has(path)) return pending();
    const card = cardScope(body.card);
    const {provider,connection,public:state,format} = await connections.generation(scope,{card,rating:body.rating,revision:body.revision,styleId:body.styleId});
    if (state.mode === 'off' || (body.automatic && state.mode !== 'auto')) throw new RequestError(409,'生图模式已变更，请刷新');
    const input = parseInput(body,state.references);
    if ((state.routes || state.api.cardRoutes[card] || body.format) && body.format!==format) throw new RequestError(409,'生图接口已切换，请刷新后再试');
    storyOptions(body,input,connection);
    if (body.replace && ['avatar','sheet'].includes((await galleryItem(scope.dir,body.id))?.type)) {
      throw new RequestError(409,'无法用剧情配图覆盖头像或设定图，请更新绘境后重新生成');
    }
    const current = await result(path);
    if (running.has(path)) return pending();
    // A late duplicate must not replace a newer result, even after the first job has finished.
    if (body.replace && current.state === 'empty') throw new RequestError(409,'图片已删除，请刷新');
    if (current.state === 'ready' && body.replace !== current.version) {
      if (body.edited) throw new RequestError(409,'图片已变化，请刷新后再编辑');
      return res.json(current);
    }
    const job=enqueue(scope.dir,connection,async()=>{
      await renderAndSave(path,provider,connection,input,{type:'story',card,format,description:input.description,
        rating:body.rating,edited:body.edited===true},body.keepOriginal===true);
    },{type:'story',card,participants:input.participants});
    void work(path,job);
    res.status(202).json(pendingState(path));
  });
}

export async function init(router) {
  const {readSecret,SecretManager} = await import(pathToFileURL(resolve('src/endpoints/secrets.js')).href);
  const {getUntrustedRequestAgent} = await import(pathToFileURL(resolve('src/private-request-filter.js')).href);
  const {default:nodeFetch} = await import('node-fetch');
  registerImages(router,readSecret,{
    prepareReference:async (bytes,portrait)=>{
      const {padImageForNovelDirectorRef}=await import(pathToFileURL(resolve('src/luker-dispatch/providers/sd/novel-image.js')).href);
      return padImageForNovelDirectorRef(portrait ? await portraitReference(bytes,mime(bytes)) : bytes);
    },
    vault:directories=>new SecretManager(directories),
    publicRequest:(url,options)=>nodeFetch(url,{...options,agent:getUntrustedRequestAgent()}),
  });
}
