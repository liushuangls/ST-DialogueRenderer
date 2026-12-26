import { link, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { RequestError } from './errors.mjs';

export function picturePath(dir,id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new RequestError(400,'图片编号无效');
  return join(dir,'pictures',id+'.webp');
}

export async function result(path) {
  try {
    const file = await stat(path,{bigint:true});
    return {state:'ready',version:file.mtimeNs.toString(),fileSize:Number(file.size)};
  } catch (error) {
    if (error.code === 'ENOENT') return {state:'empty'};
    throw error;
  }
}

export function cardScope(card) {
  if (card == null || card === '') return '';
  if (typeof card !== 'string' || !/^(card|group):[^\r\n]{1,512}$/.test(card)) throw new RequestError(400,'无效的角色卡标识');
  return card;
}

const sidecar = (path,version)=>path+'.'+version+'.json';
async function remove(path) {
  try { await unlink(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// Preserve the original inode and its matching sidecar under an independent gallery ID.
// The message's stable ID continues to point to the newest successful render.
async function archivePicture(path,version) {
  const target=join(dirname(path),randomBytes(32).toString('hex')+'.webp');
  const record=sidecar(target,version);
  try { await link(sidecar(path,version),record); }
  catch (error) { if (error.code!=='ENOENT') throw error; }
  try { await link(path,target); }
  catch (error) { await remove(record); throw error; }
  return async()=>{await remove(target);await remove(record);};
}

// Publish a complete metadata record before its exact version of the image becomes visible.
export async function savePicture(path,bytes,details,{importing=false,keepOriginal=false}={}) {
  const tmp = path+'.'+randomUUID()+'.tmp';
  const old = await result(path);
  if (importing && old.state === 'ready') return (await readFile(path)).equals(bytes);
  try {
    await writeFile(tmp,bytes,{mode:0o600,flag:'wx'});
    const {version} = await result(tmp);
    const record = sidecar(path,version);
    await writeFile(record,JSON.stringify(details),{mode:0o600,flag:'wx'});
    let undo;
    try {
      if (keepOriginal && old.version) undo=await archivePicture(path,old.version);
      if (importing) await link(tmp,path);
      else await rename(tmp,path);
    } catch (error) {
      await undo?.();
      await remove(record);
      if (importing && error.code === 'EEXIST') return (await readFile(path)).equals(bytes);
      throw error;
    }
    if (old.version) await remove(sidecar(path,old.version));
    return true;
  } finally { await remove(tmp); }
}

export async function galleryItem(dir,id) {
  const path = picturePath(dir,id);
  return readItem(path,id,await result(path));
}

async function readItem(path,id,{version,fileSize}) {
  if (!version) return null;
  let data = {};
  try { data = JSON.parse(await readFile(sidecar(path,version),'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  // Pictures created before types were recorded were all story illustrations.
  return {id,version,fileSize,type:data.type || 'story',time:Number(BigInt(version)/1000000n),card:data.card || '',
    participants:data.participants || [],description:data.description || '',prompt:data.prompt || '',model:data.model || '',styleName:data.styleName,naiTags:data.naiTags,
    frame:data.frame,styleId:data.styleId,negative:data.negative,seed:data.seed,edited:data.edited,rating:data.rating};
}

const pageSize = 24;

function galleryQuery(body) {
  if (body != null && (typeof body !== 'object' || Array.isArray(body))) throw new RequestError(400,'图库查询格式无效');
  const {type='all',card='',actor='',cursor=null,limit=pageSize} = body || {};
  if (!['all','story','avatar'].includes(type) || typeof card !== 'string'
      || typeof actor !== 'string' || actor.length > 128 || /[\r\n]/.test(actor)
      || !Number.isInteger(limit) || limit < 1 || limit > pageSize
      || (cursor !== null && (typeof cursor !== 'string' || !/^\d{20}:[a-f0-9]{64}$/.test(cursor)))) {
    throw new RequestError(400,'图库筛选条件或分页参数无效');
  }
  if (card !== '-' && card !== 'global') cardScope(card);
  return {type,card,actor,cursor,limit};
}

// Keep only fields needed to sort and filter. Full prompts are read for the requested page.
async function scanIndex(dir,previous) {
  const files = await readdir(join(dir,'pictures'),{withFileTypes:true});
  const ids = files.filter(f=>f.isFile() && /^[a-f0-9]{64}\.webp$/.test(f.name)).map(f=>f.name.slice(0,-5));
  const old = new Map(previous?.map(row=>[row.id,row]));
  const rows = [];
  for (let i=0;i<ids.length;i+=pageSize) {
    const batch = await Promise.all(ids.slice(i,i+pageSize).map(async id=>{
      const path = picturePath(dir,id);
      const state = await result(path);
      if (!state.version) return null;
      if (old.get(id)?.version === state.version) return old.get(id);
      const {version,type,card,participants} = await readItem(path,id,state);
      // The ID breaks ties even on volumes where many files share an mtime.
      return {id,version,type,card:card || '-',participants,key:version.padStart(20,'0')+':'+id};
    }));
    rows.push(...batch.filter(Boolean));
  }
  return rows.sort((a,b)=>a.key===b.key ? 0 : a.key>b.key ? -1 : 1);
}

function selectPage(rows,{type,card,actor,cursor,limit}) {
  const cards = new Set();
  const actors = new Set();
  const page = [];
  let total = 0;
  for (const row of rows) {
    if (!cursor) cards.add(row.card);
    if (card && card !== row.card) continue;
    if (!cursor) for (const name of row.participants) actors.add(name);
    if ((type !== 'all' && row.type !== type) || (actor && !row.participants.includes(actor))) continue;
    total++;
    if (page.length <= limit && (!cursor || row.key < cursor)) page.push(row);
  }
  const nextCursor = page.length > limit ? page[limit-1].key : null;
  const options = cursor ? {} : {cards:[...cards],actors:[...actors]};
  return {page:page.slice(0,limit),total,nextCursor,...options};
}

export function registerGallery(route,running,failures) {
  const indexes = new Map();
  async function indexFor(dir) {
    // Atomic publishes and deletes change the directory timestamp. Share concurrent scans.
    let stamp;
    try { stamp = (await stat(join(dir,'pictures'),{bigint:true})).mtimeNs; }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      indexes.delete(dir);
      return [];
    }
    const cached = indexes.get(dir);
    if (cached?.stamp === stamp) return cached.promise;
    const entry = {stamp,promise:scanIndex(dir,cached?.rows)};
    indexes.set(dir,entry);
    if (indexes.size > 8) indexes.delete(indexes.keys().next().value);
    try {
      entry.rows = await entry.promise;
      return entry.rows;
    } catch (error) {
      if (indexes.get(dir)===entry) indexes.delete(dir);
      throw error;
    }
  }

  route('post','/gallery',async(scope,req,res)=>{
    const query = galleryQuery(req.body);
    const {page,...info} = selectPage(await indexFor(scope.dir),query);
    const items = await Promise.all(page.map(row=>galleryItem(scope.dir,row.id)));
    if (items.some((item,i)=>item?.version !== page[i].version)) {
      indexes.delete(scope.dir);
      throw new RequestError(409,'图库已变化，请刷新后重试');
    }
    res.json({items,...info});
  });

  // Reserve the same path as generation and verify the exact revision the user selected.
  async function deleteOne(dir,{id,version}) {
    const path=picturePath(dir,id);
    if (running.has(path)) return 'busy';
    running.set(path,true);
    try {
      const current=await result(path);
      if (!current.version || current.version!==version) return 'changed';
      await unlink(path);
      failures.delete(path);
      indexes.delete(dir);
      await remove(sidecar(path,current.version));
      return 'deleted';
    } finally { running.delete(path); }
  }

  route('post','/delete',async(scope,req,res)=>{
    const state=await deleteOne(scope.dir,req.body || {});
    if (state==='busy') throw new RequestError(409,'图片正在处理，请稍后刷新');
    if (state==='changed') throw new RequestError(409,'图片已变化，请刷新图库');
    res.json({deleted:true});
  });

  route('post','/delete-many',async(scope,req,res)=>{
    const items=req.body?.items;
    if (!Array.isArray(items) || !items.length || items.length>100) throw new RequestError(400,'请每次提交 1 到 100 张图片');
    const ids=new Set();
    for (const item of items) {
      picturePath(scope.dir,item?.id);
      if (ids.has(item.id) || typeof item.version!=='string' || !/^\d{1,20}$/.test(item.version)) {
        throw new RequestError(400,'图片重复或版本无效，请刷新图库');
      }
      ids.add(item.id);
    }
    const counts={deleted:0,changed:0,busy:0,failed:0};
    for (const item of items) {
      try { counts[await deleteOne(scope.dir,item)]++; }
      catch { counts.failed++; }
    }
    res.json(counts);
  });
}
