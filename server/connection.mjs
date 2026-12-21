import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { openaiImages } from './openai-images.mjs';

const providers = new Map([['openai',openaiImages]]);
const secretKey = 'api_key_huijing_images';
const defaults = ['gpt-image-2.6-sunburst','gpt-image-2.6','gpt-image-2.6-flare'];
const validModel = id=>typeof id === 'string' && /^[\w.-][\w./:-]{0,127}$/.test(id);

export class RequestError extends Error {
  constructor(status,message) { super(message); this.status = status; }
}

function modelsOf(values) {
  if (!Array.isArray(values) || !values.length || values.length > 64 || !values.every(validModel)) {
    throw new RequestError(400,'请填写 1 到 64 个有效的模型名称');
  }
  return [...new Set(values)];
}

function baseOf(value) {
  let url;
  try { url = new URL(value); }
  catch { throw new RequestError(400,'请填写完整的 API 地址'); }
  if (typeof value !== 'string' || value.length > 1024 || !['https:','http:'].includes(url.protocol)
    || url.username || url.password || url.search || url.hash) {
    throw new RequestError(400,'API 地址不能包含密钥、查询参数或片段');
  }
  const path = url.pathname.replace(/\/+$/,'').replace(/\/(?:images\/(?:generations|edits)|models)$/,'');
  return url.origin+(path || '/v1');
}

function preferences(input,models) {
  if (!['off','manual','auto'].includes(input?.mode) || typeof input.references !== 'boolean' || !models.includes(input.model)) {
    throw new RequestError(400,'生图设置或模型无效，请重新加载');
  }
  return {mode:input.mode,references:input.references,model:input.model};
}

// The original server-managed connection remains a trusted, restorable preset.
// All overrides are per account. Only a freshly supplied key can move to another URL.
export function imageConnections({readJSON,atomicWrite,readSecret,vault,publicRequest}) {
  const editing = new Set();
  async function load(scope) {
    const original = await readJSON(join(scope.dir,'connection.json'));
    const saved = await readJSON(join(scope.dir,'settings.json'));
    const provider = providers.get(original?.provider ?? 'openai');
    if (!provider) throw new RequestError(503,'暂不支持此生图服务');
    const trusted = original ? baseOf(original.base) : null;
    const base = saved?.api ? baseOf(saved.api.base) : trusted || 'https://api.openai.com/v1';
    const models = modelsOf(saved?.api?.models ?? original?.models ?? defaults);
    const own = saved?.api?.binding;
    const key = own ? readSecret(scope.directories,secretKey,own)
      : original?.secretId && original.secretKey && base === trusted
        ? readSecret(scope.directories,original.secretKey,original.secretId) : '';
    const prefs = preferences(saved ?? {mode:'off',references:true,model:models[0]},models);
    const revision = createHash('sha256').update(JSON.stringify([original,saved])).digest('hex');
    const api = {base,hasKey:!!key,source:own?'custom':original?'host':'none',canRestore:!!original && !!saved?.api,revision};
    return {provider,original,trusted,saved,key,public:{...prefs,provider:provider.label,models,api}};
  }

  function requestFor(state,base) {
    if (base === state.trusted) return fetch;
    if (!base.startsWith('https://')) throw new RequestError(400,'新地址请使用 HTTPS。内网 HTTP 地址需由服务器预先配置');
    if (!publicRequest) throw new RequestError(503,'酒馆不支持自定义公网接口');
    return publicRequest;
  }

  function draft(state,input) {
    const base = baseOf(input?.base);
    const request = requestFor(state,base);
    const fresh = typeof input.key === 'string' ? input.key.trim() : '';
    if (fresh && !/^[!-~]{1,4096}$/.test(fresh)) throw new RequestError(400,'密钥格式无效，请检查是否含空格或换行');
    if (base !== state.public.api.base && !fresh) throw new RequestError(400,'更换地址后请重新填写 API Key');
    if (!fresh && !state.key) throw new RequestError(400,'请填写生图 API Key');
    return {base,request,fresh,key:fresh || state.key};
  }

  function checkRevision(state,revision) {
    if (state.public.api.revision !== revision) throw new RequestError(409,'其他设备已修改配置，请刷新后重试');
  }

  async function save(scope,input) {
    if (editing.has(scope.dir)) throw new RequestError(409,'配置正在保存，请稍后刷新');
    editing.add(scope.dir);
    try {
      const state = await load(scope);
      if (input.api || input.restore || input.revision) checkRevision(state,input.revision);
      let api = state.saved?.api;
      let fresh = '';
      let models = state.public.models;
      if (input.restore) {
        if (!state.original) throw new RequestError(400,'没有可恢复的酒馆连接');
        models = modelsOf(state.original.models);
        api = undefined;
        input = {...input,model:models.includes(input.model) ? input.model : models[0]};
      } else if (input.api) {
        const next = draft(state,input.api);
        fresh = next.fresh;
        models = modelsOf(input.api.models);
        api = {base:next.base,models,binding:api?.binding};
      } else if (!state.key && input.mode !== 'off') {
        throw new RequestError(400,'请先配置生图 API Key');
      }
      const prefs = preferences(input,models);
      await mkdir(scope.dir,{mode:0o700,recursive:true});
      const previous = state.saved?.api?.binding;
      const secrets = (fresh || previous) && vault(scope.directories);
      if (fresh) api.binding = secrets.writeSecret(secretKey,fresh,'绘境生图');
      try {
        await atomicWrite(join(scope.dir,'settings.json'),JSON.stringify({...prefs,api}));
      } catch (error) {
        if (fresh) secrets.deleteSecret(secretKey,api.binding);
        throw error;
      }
      // Never replace or remove an API key belonging to the host's chat connection.
      if (previous && previous !== api?.binding) secrets.deleteSecret(secretKey,previous);
      return (await load(scope)).public;
    } finally { editing.delete(scope.dir); }
  }

  async function test(scope,input) {
    const state = await load(scope);
    checkRevision(state,input?.revision);
    const connection = draft(state,input);
    try {
      const list = await state.provider.models(connection,AbortSignal.timeout(12000));
      const models = [...new Set(list.filter(id=>validModel(id) && !id.includes(connection.key) && /image|dall-e|flux|sdxl|imagen/i.test(id)))];
      return {models:models.slice(0,64)};
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? '测试超时' : ({
        401:'请检查 API Key',403:'访问被拒绝',404:'找不到模型列表，请检查地址',429:'请求过于频繁',
      })[error.cause] || '请检查地址、网络或模型列表格式';
      throw new RequestError(502,'连接测试失败，'+reason);
    }
  }

  async function generation(scope) {
    const state = await load(scope);
    if (!state.key) throw new RequestError(409,'请在生图 API 配置中填写密钥');
    const {model,api:{base}} = state.public;
    return {provider:state.provider,public:state.public,connection:{base,key:state.key,model,request:requestFor(state,base)}};
  }

  return {load,save,test,generation};
}
