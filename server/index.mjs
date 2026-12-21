import { link, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { toWebP } from './webp.mjs';
import { openaiImages } from './openai-images.mjs';

export const info = {id:'huijing-images',name:'绘境 · 剧情图片',description:'按酒馆账号转发生图请求、保存图片和共享生图设置'};
const providers = new Map([['openai',openaiImages]]);
const modes = ['off','manual','auto'];

class RequestError extends Error {
  constructor(status,message) { super(message); this.status = status; }
}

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

function picturePath(dir,id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new RequestError(400,'图片编号无效');
  return join(dir,'pictures',id+'.webp');
}

async function result(path) {
  try {
    const metadata = await stat(path,{bigint:true});
    return {state:'ready',version:metadata.mtimeNs.toString()};
  } catch (error) {
    if (error.code === 'ENOENT') return {state:'empty'};
    throw error;
  }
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
    return {name:ref.name,bytes,mime:mime(bytes)};
  });
  return {description,participants,references:images};
}

// Only these fields may be read or changed by a browser. Never merge req.body into a connection.
function preferences(input,models) {
  if (!modes.includes(input?.mode) || typeof input.references !== 'boolean' || !models.includes(input.model)) {
    throw new RequestError(400,'生图设置或模型无效，请重新加载');
  }
  return {mode:input.mode,references:input.references,model:input.model};
}

async function settings(scope,readSecret) {
  const config = await readJSON(join(scope.dir,'connection.json'));
  const provider = providers.get(config?.provider);
  const models = config?.models;
  if (!provider || !Array.isArray(models) || !models.length
    || models.some(m=>typeof m !== 'string' || !/^[\w.-]{1,128}$/.test(m))
    || typeof config.secretKey !== 'string' || !config.secretKey || typeof config.secretId !== 'string' || !config.secretId) {
    throw new RequestError(503,'请在服务端配置绘境生图连接');
  }
  const url = new URL(config.base);
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new RequestError(503,'请检查服务端接口地址');
  }
  const key = readSecret(scope.directories,config.secretKey,config.secretId);
  if (!key) throw new RequestError(503,'酒馆中找不到绑定的生图密钥，请检查服务端配置');
  const saved = await readJSON(join(scope.dir,'settings.json'));
  const prefs = preferences(saved ?? {mode:'off',references:true,model:models[0]},models);
  return {provider,connection:{base:url.href.replace(/\/+$/,''),key,model:prefs.model},
    public:{...prefs,provider:provider.label,models}};
}

function failure(error) {
  if (error instanceof RequestError) return error.message;
  if (error.name === 'TimeoutError') return '生图超时，请稍后重试';
  return ({401:'请检查服务端生图密钥',403:'上游拒绝访问',404:'请检查服务端地址和模型',429:'额度不足或请求过于频繁'})[error.cause]
    || '生图或保存失败，请检查服务端连接和磁盘空间';
}

// Authentication and CSRF checks are performed by Luker before mounting the router.
export function registerImages(router,readSecret) {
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
        if (!res.headersSent) res.status(error instanceof RequestError ? error.status : 500)
          .json({error:error instanceof RequestError ? error.message : '绘境服务端处理失败，请检查服务器配置'});
      }
    });
  }
  route('post','/settings',async(scope,req,res)=>{
    const {public:state} = await settings(scope,readSecret);
    if (req.body?.save) {
      const next = preferences(req.body.save,state.models);
      await atomicWrite(join(scope.dir,'settings.json'),JSON.stringify(next));
      Object.assign(state,next);
    }
    res.json(state);
  });
  route('get','/file/:id',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.params.id);
    const bytes = await readFile(path).catch(error=>{
      if (error.code === 'ENOENT') throw new RequestError(404,'找不到图片');
      throw error;
    });
    res.set('X-Content-Type-Options','nosniff');
    res.type(mime(bytes)).send(bytes);
  });
  route('post','/status',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.body?.id);
    if (running.has(path)) return res.json({state:'pending'});
    res.json({...await result(path),error:failures.get(path)});
  });

  // A v2.21 device may contain an existing result. Never overwrite a shared image.
  route('post','/import',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.body?.id);
    if (running.has(path)) return res.status(202).json({state:'pending'});
    if (typeof req.body.data !== 'string' || req.body.data.length > 48*1024*1024) {
      throw new RequestError(413,'旧图片过大，无法迁移');
    }
    const original = Buffer.from(req.body.data,'base64');
    const bytes = await toWebP(original,mime(original));
    await mkdir(join(scope.dir,'pictures'),{recursive:true,mode:0o700});
    const tmp = path+'.'+randomUUID()+'.tmp';
    let imported = true;
    try {
      await writeFile(tmp,bytes,{mode:0o600,flag:'wx'});
      await link(tmp,path);
    }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      imported = (await readFile(path)).equals(bytes);
    } finally { await unlink(tmp).catch(error=>{ if (error.code !== 'ENOENT') throw error; }); }
    res.json({...await result(path),imported});
  });

  // A job belongs to a server-side account and image, not a particular phone or HTTP connection.
  async function work(path,task) {
    failures.delete(path);
    try { await task(); }
    catch (error) {
      failures.set(path,failure(error));
      if (failures.size > 256) failures.delete(failures.keys().next().value);
    } finally { running.delete(path); }
  }
  route('post','/generate',async(scope,req,res)=>{
    const body = req.body;
    const path = picturePath(scope.dir,body?.id);
    if (running.has(path)) return res.status(202).json({state:'pending'});
    const {provider,connection,public:state} = await settings(scope,readSecret);
    if (state.mode === 'off' || (body.automatic && state.mode !== 'auto')) throw new RequestError(409,'生图模式已变更，请刷新');
    const input = parseInput(body,state.references);
    const current = await result(path);
    if (running.has(path)) return res.status(202).json({state:'pending'});
    // A late duplicate must not replace a newer result, even after the first job has finished.
    if (current.state === 'ready' && body.replace !== current.version) return res.json(current);
    running.set(path,work(path,async()=>{
      await mkdir(join(scope.dir,'pictures'),{recursive:true,mode:0o700});
      const bytes = await provider.generate(connection,input,AbortSignal.timeout(240000));
      const output = await toWebP(bytes,mime(bytes));
      await atomicWrite(path,output);
    }));
    res.status(202).json({state:'pending'});
  });
}

export async function init(router) {
  const {readSecret} = await import(pathToFileURL(resolve('src/endpoints/secrets.js')).href);
  registerImages(router,readSecret);
}
