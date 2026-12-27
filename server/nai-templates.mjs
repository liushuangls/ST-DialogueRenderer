import { randomInt, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { RequestError } from './errors.mjs';
import { artistTags, naiStyleGroup, naiStyleGroups, negativeLimit, samplingOf, styleTags } from './nai-metadata.mjs';
import { inspectTemplate, toWebP } from './webp.mjs';

export const naiModels=naiStyleGroups.flatMap(group=>group.models);
const directory=scope=>join(scope.dir,'novelai-templates');
function pathOf(scope,id) {
  if (typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id)) throw new RequestError(400,'请选择画风模板');
  return join(directory(scope),id+'.json');
}

export async function readTemplate(scope,id) {
  try {
    const row=JSON.parse(await readFile(pathOf(scope,id),'utf8'));
    // Older versions saved style-only imports in the single artist field.
    // Move the entire value without rewriting user edits or touching files on read.
    if (row.style===undefined && !artistTags(row.artists) && styleTags(row.artists)) {
      row.style=row.artists;
      row.artists='';
    }
    return row;
  }
  catch (error) {
    if (error.code==='ENOENT') throw new RequestError(404,'画风模板不存在，请刷新');
    throw error;
  }
}
const summary=({id,name,artists,style='',model,negative,sampling,revision,created})=>({id,name,artists,style,model,negative,sampling,revision,created});

async function templateIds(scope) {
  try {
    const files=await readdir(directory(scope));
    return files.filter(file=>/^[a-f0-9-]{36}\.json$/.test(file)).map(file=>file.slice(0,-5));
  } catch (error) {
    if (error.code==='ENOENT') return [];
    throw error;
  }
}

// Sampling without replacement until the first eligible match is uniform over
// eligible files. Most draws don't need to read every template's embedded cover.
export async function versionTemplate(scope,version,models,{draw=false,exclude}={}) {
  const group=naiStyleGroup(version);
  if (!group) throw new RequestError(400,'随机画风版本无效');
  const ids=await templateIds(scope);
  while (ids.length) {
    const index=draw ? randomInt(ids.length) : ids.length-1;
    const id=ids[index];
    ids[index]=ids.at(-1);
    ids.pop();
    if (id===exclude) continue;
    const item=await readTemplate(scope,id);
    if (group.models.includes(item.model) && models.includes(item.model)) return item;
  }
  throw new RequestError(409,exclude ? group.name+'正在使用，请保留至少一个可用模板或先切换画风'
    : group.name+'没有可用模板，请先导入对应版本的画风');
}

async function protectChoice(scope,config,item,nextModel) {
  const profile=config.api.format==='novelai' ? config : config.api.formats.find(p=>p.id==='novelai');
  const versions=new Set(Object.values(config.routes || {}).map(r=>r.randomVersion));
  for (const version of versions) {
    const group=naiStyleGroup(version);
    if (!group?.models.includes(item.model) || !profile.models.includes(item.model)) continue;
    if (group.models.includes(nextModel) && profile.models.includes(nextModel)) continue;
    await versionTemplate(scope,version,profile.models,{exclude:item.id});
  }
}

export function registerTemplates(route,{mime,atomicWrite,connections,galleryStyles}) {
  route('post','/nai-templates',async(scope,req,res)=>{
    const items=[];
    for (const id of await templateIds(scope)) items.push(summary(await readTemplate(scope,id)));
    if (items.length) {
      const styles=await galleryStyles(scope.dir);
      for (const item of items) item.imageCount=styles.get(item.id)?.count ?? 0;
      items.sort((a,b)=>b.imageCount-a.imageCount || a.created-b.created || a.id.localeCompare(b.id));
    }
    res.json({items,separateStyle:true,advancedSettings:true});
  });
  route('get','/nai-preview/:id',async(scope,req,res)=>{
    const {preview}=await readTemplate(scope,req.params.id);
    res.set('X-Content-Type-Options','nosniff');
    res.type('image/webp').send(Buffer.from(preview,'base64'));
  });
  route('post','/nai-inspect',async(scope,req,res)=>{
    const data=req.body?.data;
    if (typeof data!=='string' || data.length>16*1024*1024) throw new RequestError(413,'模板图片最大 12 MB');
    const bytes=Buffer.from(data,'base64');
    const type=mime(bytes);
    try { res.json(await inspectTemplate(bytes,type)); }
    catch { throw new RequestError(422,'模板图片解码失败，请使用有效的 PNG、JPEG 或 WebP 图片'); }
  });
  route('post','/nai-save',async(scope,req,res)=>connections.edit(scope,async()=>{
    const {id,name,model,artists='',style='',revision,preview}=req.body || {};
    const previous=id ? await readTemplate(scope,id) : null;
    if (previous && previous.revision!==revision) throw new RequestError(409,'模板已变更，请刷新');
    if (typeof name!=='string' || !name.trim() || name.length>64) throw new RequestError(400,'请填写模板名称，最多 64 字');
    if (!naiModels.includes(model)) throw new RequestError(400,'请确认模板使用的 NAI 版本');
    if (previous && previous.model!==model) await protectChoice(scope,(await connections.load(scope)).public,previous,model);
    if (previous?.style && req.body.style===undefined) throw new RequestError(409,'请刷新绘境后再编辑，避免丢失画风标签');
    if (typeof artists!=='string' || typeof style!=='string' || artists.length>4000 || style.length>4000) {
      throw new RequestError(400,'画师串和画风标签每栏最多 4000 字');
    }
    if (!artists.trim() && !style.trim()) throw new RequestError(400,'请至少填写画师串或画风标签中的一项');
    const {negative=previous?.negative,sampling:requested=previous?.sampling}=req.body;
    if (negative!==undefined && (typeof negative!=='string' || negative.length>negativeLimit)) {
      throw new RequestError(400,'负面提示词必须是文本，最多 '+negativeLimit+' 字');
    }
    const sampling=samplingOf(requested,model);
    if (requested!=null && !sampling) throw new RequestError(400,'模板采样参数无效，请重新导入');
    let cover=preview ?? previous?.preview;
    if (typeof cover!=='string' || cover.length>1400000) throw new RequestError(400,'请上传模板预览图');
    if (preview!=null) {
      const bytes=Buffer.from(cover,'base64');
      const format=mime(bytes);
      // Safari may not have a WebP encoder. Convert its small JPEG preview here.
      if (format!=='image/webp') {
        try { cover=(await toWebP(bytes,format,87)).toString('base64'); }
        catch { throw new RequestError(422,'无法转换模板预览图，请重新选图'); }
      }
    }
    const template={id:previous?.id ?? randomUUID(),model,name:name.trim(),artists:artists.trim(),style:style.trim(),
      preview:cover,negative,sampling,revision:randomUUID(),created:previous?.created ?? Date.now()};
    await mkdir(directory(scope),{recursive:true,mode:0o700});
    await atomicWrite(pathOf(scope,template.id),JSON.stringify(template));
    res.json(summary(template));
  }));
  route('post','/nai-delete',async(scope,req,res)=>connections.edit(scope,async()=>{
    const {id,revision}=req.body || {};
    const item=await readTemplate(scope,id);
    if (item.revision!==revision) throw new RequestError(409,'模板已变更，请刷新');
    const config=(await connections.load(scope)).public;
    if (config.styleId===id || Object.values(config.routes || {}).some(route=>route.styleId===id)) {
      throw new RequestError(409,'请先在生图设置或分类分流中切换模板并保存');
    }
    await protectChoice(scope,config,item);
    await unlink(pathOf(scope,id));
    res.json({deleted:true});
  }));
}
