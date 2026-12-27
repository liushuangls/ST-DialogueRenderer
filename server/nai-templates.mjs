import { randomInt, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { RequestError } from './errors.mjs';
import { artistTags, naiStyleGroup, naiStyleGroups, negativeLimit, samplingOf, styleTags, templateSource, validateStyleOptions } from './nai-metadata.mjs';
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
export async function readActiveTemplate(scope,id) {
  const row=await readTemplate(scope,id);
  if (row.disabled) throw new RequestError(409,'该画风已停用，请刷新并选择其他画风');
  return row;
}

const summary=({id,name,artists,style='',model,negative,sampling,revision,created,disabled=false,randomEligible=true,styleOptions,importSource},library=true)=>
  ({id,name,artists,style,model,negative,sampling,revision,created,disabled,randomEligible,
    ...(library && styleOptions && {styleOptions}),...(library && importSource && {importSource})});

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
    if (!item.disabled && item.randomEligible!==false && group.models.includes(item.model) && models.includes(item.model)) return item;
  }
  throw new RequestError(409,exclude ? group.name+'正在使用，请保留至少一个可用模板或先切换画风'
    : group.name+'没有可用模板，请先启用或导入对应版本的画风');
}

async function protectChoice(scope,config,item,nextModel,poolOnly=false) {
  if (item.disabled) return;
  const routes=[...Object.values(config.routes || {}),...Object.values(config.api.cardRoutes || {}).flatMap(r=>Object.values(r))];
  if (!poolOnly && !nextModel && (config.styleId===item.id || routes.some(route=>route.styleId===item.id))) {
    throw new RequestError(409,'该画风正在使用，请先切换默认画风或固定分流并保存设置');
  }
  if (item.randomEligible===false) return;
  const profile=config.api.format==='novelai' ? config : config.api.formats.find(p=>p.id==='novelai');
  const versions=new Set(routes.map(r=>r.randomVersion));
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
    const library=req.body?.includeDisabled===true;
    for (const id of await templateIds(scope)) {
      const item=await readTemplate(scope,id);
      if (!item.disabled || library) items.push(summary(item,library));
    }
    if (items.length) {
      const styles=await galleryStyles(scope.dir);
      for (const item of items) item.imageCount=styles.get(item.id)?.count ?? 0;
      items.sort((a,b)=>b.imageCount-a.imageCount || a.created-b.created || a.id.localeCompare(b.id));
    }
    res.json({items,separateStyle:true,advancedSettings:true,canDisable:true,canPool:true,canKeepOptions:true,canKeepSource:true});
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
    const source=templateSource(req.body.importSource);
    if (req.body.importSource!==undefined && !source) throw new RequestError(400,'模板来源无效，请重新导入');
    if (previous?.importSource && source && (previous.importSource.kind!==source.kind ||
        previous.importSource.id!==source.id || previous.importSource.name!==source.name)) {
      throw new RequestError(409,'不能改写已有的模板来源，请另行导入');
    }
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
    if (previous?.importSource || source) template.importSource=previous?.importSource || source;
    if (req.body.styleOptions!==undefined) {
      template.styleOptions=validateStyleOptions(req.body.styleOptions,style);
      if (!template.styleOptions) throw new RequestError(400,'备选画风标签或权重分组无效，请检查原图后重新导入');
    } else if (previous?.styleOptions) template.styleOptions=previous.styleOptions;
    if (previous?.randomEligible===false) template.randomEligible=false;
    if (previous?.disabled) template.disabled=true;
    await mkdir(directory(scope),{recursive:true,mode:0o700});
    await atomicWrite(pathOf(scope,template.id),JSON.stringify(template));
    res.json(summary(template));
  }));
  route('post','/nai-status',async(scope,req,res)=>connections.edit(scope,async()=>{
    const {id,revision,disabled,inPool:randomEligible}=req.body || {};
    const pool=randomEligible!==undefined;
    if (pool ? typeof randomEligible!=='boolean' || disabled!==undefined : typeof disabled!=='boolean') {
      throw new RequestError(400,'画风状态无效');
    }
    const item=await readTemplate(scope,id);
    if (item.revision!==revision) throw new RequestError(409,'模板已变更，请刷新');
    if (pool ? (item.randomEligible!==false)!==randomEligible : !!item.disabled!==disabled) {
      if (disabled || randomEligible===false) await protectChoice(scope,(await connections.load(scope)).public,item,undefined,pool);
      if (pool) item.randomEligible=randomEligible;
      else item.disabled=disabled;
      item.revision=randomUUID();
      await atomicWrite(pathOf(scope,id),JSON.stringify(item));
    }
    res.json(summary(item));
  }));
  route('post','/nai-delete',async(scope,req,res)=>connections.edit(scope,async()=>{
    const {id,revision}=req.body || {};
    const item=await readTemplate(scope,id);
    if (item.revision!==revision) throw new RequestError(409,'模板已变更，请刷新');
    if (!item.disabled) throw new RequestError(409,'请先停用画风，再从已停用列表中永久删除');
    await unlink(pathOf(scope,id));
    res.json({deleted:true});
  }));
}
