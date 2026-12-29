import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { novelaiImages } from './novelai-images.mjs';
import { readActiveTemplate, versionTemplate } from './nai-templates.mjs';
import { naiStyleGroup } from './nai-metadata.mjs';
import { geminiImages } from './gemini-images.mjs';
import { openaiImages } from './openai-images.mjs';
import { RequestError } from './errors.mjs';
import { sheetLayouts } from './image-request.mjs';

const providers = new Map([['openai',openaiImages],['gemini',geminiImages],['novelai',novelaiImages]]);
const secretKey = 'api_key_huijing_images';
function providerOf(format) {
  const provider = providers.get(format);
  if (!provider) throw new RequestError(400,'不支持此生图接口格式，请重新选择');
  return provider;
}

const validModel = (provider,id)=>typeof id === 'string' && /^[\w.-][\w./:-]{0,127}$/.test(id) && (!provider.validModel || provider.validModel(id));

function modelsOf(provider,values) {
  if (!Array.isArray(values) || !values.length || values.length > 64 || !values.every(id=>validModel(provider,id))) {
    throw new RequestError(400,'请填写 1 到 64 个有效的模型名称');
  }
  return [...new Set(values)];
}

function baseOf(provider,value) {
  let url;
  try { url = new URL(value); }
  catch { throw new RequestError(400,'请填写完整的 API 地址'); }
  if (typeof value !== 'string' || value.length > 1024 || !['https:','http:'].includes(url.protocol)
    || url.username || url.password || url.search || url.hash) {
    throw new RequestError(400,'API 地址不能包含密钥、查询参数或片段');
  }
  let path = url.pathname.replace(/\/+$/,'').replace(/\/models$/,'');
  if (provider===novelaiImages) {
    path=path.replace(/\/(ai\/generate-image|user\/subscription)$/,'');
    return url.origin+path;
  }
  path = provider===geminiImages ? path.replace(/\/models\/[\w.-]+:generateContent$/,'') : path.replace(/\/images\/(?:generations|edits)$/,'');
  return url.origin+(path || new URL(provider.base).pathname);
}

function preferences(input,models,style,previous={}) {
  if (!['off','manual','auto'].includes(input?.mode) || typeof input.references !== 'boolean' || !models.includes(input.model)) {
    throw new RequestError(400,'生图设置或模型无效，请重新加载');
  }
  const {naiStrength=previous.naiStrength ?? 'balanced',naiSameOutfit=previous.naiSameOutfit ?? false,
    naiUseSheet=previous.naiUseSheet ?? true}=input;
  if (!['free','balanced','strict'].includes(naiStrength) || typeof naiSameOutfit!=='boolean' || typeof naiUseSheet!=='boolean') {
    throw new RequestError(400,'NAI 人物参考设置无效，请刷新后重试');
  }
  return {mode:input.mode,references:input.references,naiStrength,naiSameOutfit,naiUseSheet,model:input.model,...(style && {styleId:style.id,styleName:style.name})};
}

// A route references a saved connection. Never accept a URL or secret from an image request.
function imageRoute({format,styleId,model}) {
  const provider=providerOf(format);
  if (provider===novelaiImages) {
    if (typeof styleId!=='string' || !/^[a-f0-9-]{36}$/.test(styleId)) throw new RequestError(400,'请选择 NAI 画风模板');
    return {format,styleId};
  }
  if (!validModel(provider,model)) throw new RequestError(400,'请选择可用的生图模型');
  return {format,model};
}

function storyRoutes(value) {
  if (value==null) return null;
  return Object.fromEntries(['sfw','nsfw'].map(rating=>{
    const route=value[rating] ?? {};
    const {format,followStyle,randomVersion}=route;
    if (randomVersion!==undefined) {
      if (format!=='novelai' || !naiStyleGroup(randomVersion) || followStyle!==undefined || route.styleId!==undefined || route.model!==undefined) {
        throw new RequestError(400,'随机画风只支持 NAI 分流，请选择一个有效版本');
      }
      return [rating,{format,randomVersion}];
    }
    if (followStyle!==undefined) {
      if (format!=='novelai' || followStyle!==true) throw new RequestError(400,'只有 NAI 分流能跟随当前画风');
      // Discard any previously resolved ID when saving the follow choice.
      return [rating,{format,followStyle:true}];
    }
    return [rating,imageRoute(route)];
  }));
}

function cardRule(card,routes) {
  if (!/^(card|group):[^\r\n]{1,512}$/.test(card)) throw new RequestError(400,'请先选择角色卡或群聊');
  if (routes==null) return null;
  if (!routes.default) return storyRoutes(routes);
  if (routes.sfw || routes.nsfw || routes.default.randomVersion!==undefined) throw new RequestError(400,'请在分类分流中选择随机画风');
  return {default:imageRoute(routes.default)};
}

function cardRules(value={}) {
  return Object.fromEntries(Object.entries(value).map(([card,rules])=>[card,cardRule(card,rules)]));
}

function allRoutes(routes,cards) {
  return [...Object.values(routes || {}),...Object.values(cards).flatMap(group=>Object.values(group))];
}

function routeStyleId(route, currentStyleId) {
  if (!route.followStyle) return route.styleId;
  if (!currentStyleId) throw new RequestError(400,'请先为 NovelAI 选择并保存画风模板');
  return currentStyleId;
}

// Only the administrator may opt a second protocol on the same proxy into the host key.
function presetsOf(original) {
  const presets = new Map();
  if (!original) return presets;
  for (const entry of [original,original.alternate].filter(Boolean)) {
    const format = entry.provider ?? 'openai';
    const provider = providerOf(format);
    const base = baseOf(provider,entry.base);
    if (presets.has(format) || new URL(base).origin!==new URL(original.base).origin) {
      throw new RequestError(503,'酒馆备用接口需使用同源地址和不同的接口格式');
    }
    presets.set(format,{base,models:modelsOf(provider,entry.models ?? provider.defaults)});
  }
  return presets;
}

export function imageConnections({readJSON,atomicWrite,readSecret,vault,publicRequest,prepareReference}) {
  const editing = new Set();
  async function edit(scope,callback) {
    if (editing.has(scope.dir)) throw new RequestError(409,'配置正在保存，请稍后刷新');
    editing.add(scope.dir);
    try { return await callback(); } finally { editing.delete(scope.dir); }
  }

  async function load(scope) {
    const original = await readJSON(join(scope.dir,'connection.json'));
    const saved = await readJSON(join(scope.dir,'settings.json'));
    const presets = presetsOf(original);
    const format = saved?.api?.format ?? original?.provider ?? 'openai';
    const provider = providerOf(format);
    const preset = presets.get(format);
    const base = saved?.api ? baseOf(provider,saved.api.base) : preset?.base || provider.base;
    const models = modelsOf(provider,saved?.api?.models ?? preset?.models ?? provider.defaults);
    const own = saved?.api?.binding;
    const key = own ? readSecret(scope.directories,secretKey,own)
      : original?.secretId && original.secretKey && base === preset?.base
        ? readSecret(scope.directories,original.secretKey,original.secretId) : '';
    const style = provider===novelaiImages && saved?.styleId ? await readActiveTemplate(scope,saved.styleId) : null;
    const current=saved ?? {mode:'off',references:true,model:models[0]};
    const prefs=preferences(style ? {...current,model:style.model} : current,models,style);
    const revision = createHash('sha256').update(JSON.stringify([original,saved])).digest('hex');
    const formats = Array.from(providers,([id,item])=>{
      const host = presets.get(id);
      const stored=saved?.profiles?.[id];
      const chosen=stored || host;
      return {id,label:item.label,base:chosen?.base ?? item.base,models:chosen?.models ?? item.defaults,
        host:!!host && !stored?.binding,hasKey:!!stored?.binding,model:stored?.model,styleId:stored?.styleId};
    });
    const cards=cardRules(saved?.cardRoutes);
    const api = {format,formats,base,cardRoutes:cards,imageTasks:true,thumbnails:true,hasKey:!!key,source:own?'custom':original?'host':'none',canRestore:!!original && !!saved?.api,
      revision,followNaiStyle:true,randomNaiStyle:true,avatarModel:true,imageFavorites:true,trialGallery:true,trialPortrait:true,characterSheets:true,sheetLayouts};
    const routes=storyRoutes(saved?.routes);
    // Expose the effective template for redraw, previews and deletion checks. Only the choice is stored.
    const currentStyleId=format==='novelai' ? prefs.styleId : saved?.profiles?.novelai?.styleId;
    for (const route of allRoutes(routes,cards)) {
      if (route.followStyle) route.styleId=routeStyleId(route,currentStyleId);
    }
    return {provider,original,presets,saved,key,style,scope,public:{...prefs,provider:provider.label,models,api,routes}};
  }

  function requestFor(state,format,base) {
    if (base === state.presets.get(format)?.base) return fetch;
    if (!base.startsWith('https://')) throw new RequestError(400,'新地址请使用 HTTPS。内网 HTTP 地址需由服务器预先配置');
    if (!publicRequest) throw new RequestError(503,'酒馆不支持自定义公网接口');
    return publicRequest;
  }

  function draft(state,input) {
    const {api} = state.public;
    const format = input?.format ?? api.format;
    const provider = providerOf(format);
    const base = baseOf(provider,input?.base);
    const request = requestFor(state,format,base);
    const fresh = typeof input.key === 'string' ? input.key.trim() : '';
    if (fresh && !/^[!-~]{1,4096}$/.test(fresh)) throw new RequestError(400,'密钥格式无效，请检查是否含空格或换行');
    const stored=format===api.format ? state.saved?.api : state.saved?.profiles?.[format];
    const binding=stored?.base===base ? stored.binding : undefined;
    let key=fresh;
    if (!key && binding) key=readSecret(state.scope.directories,secretKey,binding);
    const original=state.original;
    if (!key && !binding && state.presets.get(format)?.base===base && original?.secretKey && original.secretId) {
      key=readSecret(state.scope.directories,original.secretKey,original.secretId);
    }
    if (!key && (base!==api.base || format!==api.format)) throw new RequestError(400,'更换地址或接口格式后请重新填写 API Key');
    if (!key) throw new RequestError(400,'请填写生图 API Key');
    return {format,provider,base,request,fresh,key,binding};
  }

  function checkRevision(state,revision) {
    if (state.public.api.revision !== revision) throw new RequestError(409,'其他设备已修改配置，请刷新后重试');
  }

  function save(scope,input) {
    return edit(scope,async()=>{
      const state = await load(scope);
      if (input.api || input.restore || input.revision || input.styleId || input.routes!==undefined || input.cardRouting!==undefined || state.public.routes) checkRevision(state,input.revision);
      let api = state.saved?.api;
      const profiles={...state.saved?.profiles};
      const previous=state.public.api.format;
      let fresh = '';
      let models = state.public.models;
      const discard = new Set();
      if (input.restore) {
        if (!state.original) throw new RequestError(400,'没有可恢复的酒馆连接');
        models=state.presets.get(state.original.provider ?? 'openai').models;
        for (const item of [api,...Object.values(profiles)]) if (item?.binding) discard.add(item.binding);
        for (const id of Object.keys(profiles)) delete profiles[id];
        api=undefined;
        input={...input,model:models.includes(input.model) ? input.model : models[0]};
      } else if (input.api) {
        const next=draft(state,input.api);
        fresh=next.fresh;
        if (previous!==next.format && (api || state.public.styleId)) {
          const previousApi=api ?? state.presets.get(previous);
          profiles[previous]={...previousApi,model:state.public.model,styleId:state.public.styleId};
        }
        const old=next.format===previous ? api : profiles[next.format];
        if (old?.binding && fresh) discard.add(old.binding);
        delete profiles[next.format];
        const normalize=next.provider.modelId;
        const ids=input.api.models;
        models=next.provider===novelaiImages ? next.provider.defaults
          : modelsOf(next.provider,normalize && Array.isArray(ids) ? ids.map(normalize) : ids);
        if (normalize) input={...input,model:normalize(input.model)};
        api={format:next.format,base:next.base,models,binding:next.binding};
      } else if (!state.key && input.mode !== 'off') {
        throw new RequestError(400,'请先配置生图 API Key');
      }
      const format=api?.format ?? state.original?.provider ?? 'openai';
      const styleId=input.styleId ?? state.public.styleId;
      const style=format==='novelai' && (styleId || input.mode!=='off') ? await readActiveTemplate(scope,styleId) : null;
      if (style) input={...input,model:style.model};
      const prefs=preferences(input,models,style,state.public);
      const routes=input.restore ? null : storyRoutes(input.routes===undefined ? state.public.routes : input.routes);
      const cards=input.restore ? {} : cardRules(state.saved?.cardRoutes);
      if (!input.restore && input.cardRouting!==undefined) {
        const {card,selection}=input.cardRouting || {};
        if (typeof card!=='string' || selection===undefined) throw new RequestError(400,'本卡生图配置无效');
        const rule=cardRule(card,selection);
        if (rule) cards[card]=rule;
        else delete cards[card];
      }
      for (const route of allRoutes(routes,cards)) {
        const active=route.format===format;
        const profile=profiles[route.format] ?? state.presets.get(route.format);
        if (!active) {
          if (!profile) throw new RequestError(400,'请先配置并保存分流所需的生图接口');
          draft(state,{format:route.format,base:profile.base});
        }
        if (route.randomVersion) await versionTemplate(scope,route.randomVersion,active ? models : profile.models);
        else if (route.format==='novelai') await readActiveTemplate(scope,routeStyleId(route,active ? prefs.styleId : profile.styleId));
        else if (!(active ? models : profile.models).includes(route.model)) throw new RequestError(400,'分流模型不在可用列表中，请重新选择');
      }
      await mkdir(scope.dir,{mode:0o700,recursive:true});
      const secrets=(fresh || discard.size) && vault(scope.directories);
      if (fresh) api.binding=secrets.writeSecret(secretKey,fresh,'绘境生图 · '+providerOf(format).label);
      try {
        await atomicWrite(join(scope.dir,'settings.json'),JSON.stringify({...prefs,api,routes:routes ?? undefined,cardRoutes:Object.keys(cards).length?cards:undefined,profiles:Object.keys(profiles).length?profiles:undefined}));
      } catch (error) {
        if (fresh) secrets.deleteSecret(secretKey,api.binding);
        throw error;
      }
      for (const binding of discard) if (binding!==api?.binding) secrets.deleteSecret(secretKey,binding);
      return (await load(scope)).public;
    });
  }

  async function test(scope,input) {
    const state = await load(scope);
    checkRevision(state,input?.revision);
    const connection = draft(state,input);
    try {
      const {provider} = connection;
      const list = await provider.models(connection,AbortSignal.timeout(12000));
      const models = [...new Set(list.filter(id=>validModel(provider,id) && !id.includes(connection.key) && provider.isImageModel(id)))];
      return {models:models.slice(0,64)};
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? '测试超时' : ({
        401:'请检查 API Key',403:'访问被拒绝',404:connection.format==='novelai'?'找不到 NAI 订阅接口，请检查地址':'找不到模型列表，请检查地址',429:'请求过于频繁',
      })[error.cause] || (connection.format==='novelai'?'请检查地址、网络或 NAI 订阅信息':'请检查地址、网络或模型列表格式');
      throw new RequestError(502,'连接测试失败，'+reason);
    }
  }

  async function routedConnection(state,route) {
    const {api,models}=state.public;
    const profile=route.format===api.format ? {...api,models} : api.formats.find(item=>item.id===route.format);
    const {provider,base,key,request}=draft(state,{format:route.format,base:profile.base});
    const style=route.randomVersion ? await versionTemplate(state.scope,route.randomVersion,profile.models,{draw:true})
      : route.styleId ? await readActiveTemplate(state.scope,route.styleId) : null;
    const model=style?.model ?? route.model;
    if (!profile.models.includes(model)) throw new RequestError(409,'模型已变更，请刷新生图设置');
    const {naiStrength,naiSameOutfit}=state.public;
    return {provider,format:route.format,public:state.public,connection:{base,key,model,style,prepareReference,request,naiStrength,naiSameOutfit}};
  }

  async function portraitConnection(scope,revision,route) {
    const state=await load(scope);
    if (state.public.mode==='off') throw new RequestError(409,'请先开启 AI 生图');
    checkRevision(state,revision);
    const result=await routedConnection(state,imageRoute(route));
    if (result.connection.style && (!route.styleRevision || result.connection.style.revision!==route.styleRevision)) {
      throw new RequestError(409,'画风模板已变更，请重新打开形象设计');
    }
    return result;
  }

  function appearancePreview(scope,{revision,styleId,styleRevision}) {
    return portraitConnection(scope,revision,{format:'novelai',styleId,styleRevision});
  }

  async function avatar(scope,{revision,avatarRoute}) {
    if (avatarRoute!==undefined) return portraitConnection(scope,revision,avatarRoute ?? {});
    const result=await generation(scope);
    if (revision!==undefined) checkRevision(result,revision);
    return result;
  }

  async function generation(scope,story) {
    const state = await load(scope);
    const local=story?.card && Object.hasOwn(state.public.api.cardRoutes,story.card) ? state.public.api.cardRoutes[story.card] : null;
    const routes=local || state.public.routes;
    if (story && (local || story.revision!=null)) checkRevision(state,story.revision);
    if (story && routes) {
      const {rating,revision}=story;
      if (routes.default && rating!=null) throw new RequestError(409,'本卡分流已关闭，请刷新');
      if (!routes.default && rating!=='sfw' && rating!=='nsfw') throw new RequestError(409,'请先选择图片分类 SFW 或 NSFW');
      checkRevision(state,revision);
      const route=routes.default ?? routes[rating];
      // Resolve an explicit one-off redraw before drawing a random template.
      if (route.format==='novelai' && story.styleId!==undefined) {
        return routedConnection(state,imageRoute({format:route.format,styleId:story.styleId}));
      }
      return routedConnection(state,route);
    }
    if (story?.rating!=null) throw new RequestError(409,'图片分流已关闭，请刷新生图设置');
    if (!state.key) throw new RequestError(409,'请在生图 API 配置中填写密钥');
    const {model,models,api:{format,base}} = state.public;
    if (format==='novelai' && !state.style) throw new RequestError(409,'请先选择并保存 NAI 画风模板');
    const {naiStrength,naiSameOutfit}=state.public;
    const style=state.style && story?.styleId!==undefined ? await readActiveTemplate(scope,story.styleId) : state.style;
    if (style && !models.includes(style.model)) throw new RequestError(409,'模型已变更，请刷新生图设置');
    return {provider:state.provider,format,public:state.public,connection:{base,key:state.key,model:style?.model ?? model,style,prepareReference,naiStrength,naiSameOutfit,request:requestFor(state,format,base)}};
  }

  return {load,save,test,generation,avatar,appearancePreview,edit};
}
