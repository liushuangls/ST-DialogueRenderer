import { link, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RequestError } from './connection.mjs';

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

// Publish a complete metadata record before its exact version of the image becomes visible.
export async function savePicture(path,bytes,details,{importing=false}={}) {
  const tmp = path+'.'+randomUUID()+'.tmp';
  const old = await result(path);
  if (importing && old.state === 'ready') return (await readFile(path)).equals(bytes);
  try {
    await writeFile(tmp,bytes,{mode:0o600,flag:'wx'});
    const {version} = await result(tmp);
    const record = sidecar(path,version);
    await writeFile(record,JSON.stringify(details),{mode:0o600,flag:'wx'});
    try {
      if (importing) await link(tmp,path);
      else await rename(tmp,path);
    } catch (error) {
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
  const {version,fileSize} = await result(path);
  if (!version) return null;
  let data = {};
  try { data = JSON.parse(await readFile(sidecar(path,version),'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  // Pictures created before types were recorded were all story illustrations.
  return {id,version,fileSize,type:data.type || 'story',time:Number(BigInt(version)/1000000n),card:data.card || '',
    participants:data.participants || [],description:data.description || '',prompt:data.prompt || '',model:data.model || ''};
}

export function registerGallery(route,running,failures) {
  route('post','/gallery',async(scope,req,res)=>{
    let files;
    try { files = await readdir(join(scope.dir,'pictures'),{withFileTypes:true}); }
    catch (error) {
      if (error.code === 'ENOENT') return res.json({items:[]});
      throw error;
    }
    const ids = files.filter(f=>f.isFile() && /^[a-f0-9]{64}\.webp$/.test(f.name)).map(f=>f.name.slice(0,-5));
    const items = [];
    for (let i=0;i<ids.length;i+=24) {
      const batch = await Promise.all(ids.slice(i,i+24).map(id=>galleryItem(scope.dir,id)));
      items.push(...batch.filter(Boolean));
    }
    res.json({items:items.sort((a,b)=>b.time-a.time || b.version.localeCompare(a.version))});
  });

  route('post','/delete',async(scope,req,res)=>{
    const path = picturePath(scope.dir,req.body?.id);
    if (running.has(path)) throw new RequestError(409,'图片正在处理，请稍后刷新');
    running.set(path,true);
    try {
      const current = await result(path);
      if (!current.version || current.version !== req.body.version) throw new RequestError(409,'图片已变化，请刷新图库');
      await unlink(path);
      await remove(sidecar(path,current.version));
      failures.delete(path);
      res.json({deleted:true});
    } finally { running.delete(path); }
  });
}
