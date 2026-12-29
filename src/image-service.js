import { storyCardScope } from "./context.js?v=2.46.0";
import { contentId } from "./portrait-sources.js?v=2.46.0";
import { speakerName } from "./role-rules.js?v=2.46.0";
import { frameFor } from "./appearance.js?v=2.46.0";
import { storyConfig, storyDraft } from "./story-generation.js?v=2.46.0";

const prefix = '/api/plugins/huijing-images';
export const pictureUrl = item=>prefix+'/file/'+encodeURIComponent(item.id)+'?v='+encodeURIComponent(item.version);

export const thumbnailUrl = item=>prefix+'/thumbnail/'+encodeURIComponent(item.id)+'?v='+encodeURIComponent(item.version);

const off = {mode:'off',references:true,model:'',models:[],provider:''};
const offline = '未连接绘境服务端，当前仅显示图片描述';

// A queue can outlast an individual render. Limit each network request separately.
function requestSignal(signal,ms=270000) {
  const timeout=AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal,timeout]) : timeout;
}

async function pollImage(state,signal,read,progress,active='生成中…') {
  let last;
  while (state.state==='pending') {
    signal?.throwIfAborted();
    const text=state.ahead>0 ? '排队中，前面还有 '+state.ahead+' 张' : active;
    if (text!==last) progress?.(text);
    last=text;
    await new Promise(resolve=>setTimeout(resolve,1500));
    signal?.throwIfAborted();
    state=await read(requestSignal(signal,30000));
  }
  return state;
}

export function imageErrorMessage(error) {
  if (error.name==='TimeoutError') return '等待酒馆响应超时，请刷新确认生图结果';
  if (error.name==='AbortError') return '已停止等待生图结果';
  if (error instanceof TypeError) return '无法连接酒馆服务端，请检查网络';
  return error.message;
}

async function encode(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts = [];
  for (let i=0;i<bytes.length;i+=32768) parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
  return btoa(parts.join(''));
}

export async function imageReference(url,name,signal,source) {
  if (!url) return null;
  const response = await fetch(url,{signal});
  if (!response.ok) throw new Error('读取「'+name+'」的参考图失败');
  const galleryId=source==='gallery' ? url.slice((prefix+'/file/').length).split('?')[0] : undefined;
  return {name,source,galleryId,data:await encode(await response.blob())};
}

export class ImageService {
  constructor(db,assets,getContext) {
    this.db = db;
    this.assets = assets;
    this.getContext = getContext;
    this.config = off;
    this.error = offline;
    this.pending = new Map();
    this.revision = 0;
  }

  async init() {
    // v2.21 stored a connection on the device. Remove its secret without transmitting it.
    const storage = this.getContext().accountStorage;
    this.legacyAccount = storage ? storage.getItem('dialogue_renderer_image_scope') : '';
    if (this.legacyAccount != null) await this.db.deleteLegacyImage(['settings',this.legacyAccount]);
  }

  async post(route,body,signal) {
    const context = this.getContext();
    if (!context.getRequestHeaders) throw new Error(offline);
    const response = await fetch(prefix+'/'+route,{
      method:'POST',headers:context.getRequestHeaders(),body:JSON.stringify(body),
      credentials:'same-origin',redirect:'error',cache:'no-store',signal,
    });
    if (response.status === 404) throw new Error(route==='appearance-preview'?'请更新绘境服务端，或重新选择试画模板':offline);
    if ((route==='avatar' || route==='character-sheet' || route==='appearance-preview' || route==='image-result') && response.ok && response.status!==202) {
      const blob = await response.blob();
      if (blob.type !== 'image/webp' || !blob.size) throw new Error('未收到 WebP 图片，请更新绘境服务端');
      return {blob,id:response.headers.get('X-Huijing-Image-Id'),version:response.headers.get('X-Huijing-Image-Version')};
    }
    const data = await response.json().catch(error=>{
      if (signal?.aborted) throw signal.reason || error;
      return null;
    });
    if (!response.ok || !data) {
      if (typeof data?.error==='string' && data.error) throw new Error(data.error);
      if (response.status===413) throw new Error('发往酒馆的请求过大，请检查参考图大小');
      if (response.status===504) throw new Error('等待酒馆响应超时，请刷新确认生图结果');
      if (response.ok) throw new Error('酒馆返回的数据格式异常，请刷新后重试');
      throw new Error('绘境服务端请求失败（'+response.status+'）');
    }
    return data;
  }

  storyConfig(card=storyCardScope(this.getContext())) {
    return storyConfig(this.config,card);
  }

  async refresh(save) {
    const revision = ++this.revision;
    let next;
    try {
      next = await this.post('settings',save ? {save} : {},AbortSignal.timeout(10000));
      if (!['off','manual','auto'].includes(next.mode) || !Array.isArray(next.models)
          || !next.models.includes(next.model)) throw new Error('绘境服务端配置无效');
    } catch (error) {
      if (save) throw error;
      if (revision !== this.revision) return false;
      this.error = error instanceof TypeError ? offline : error.message;
      // Do not clear already displayed images when a device loses its connection.
      return false;
    }
    if (revision !== this.revision) return false;
    this.error = '';
    const previous=this.storyConfig(),current=storyConfig(next,storyCardScope(this.getContext()));
    this.rebuildViews=(previous.mode==='off')!==(current.mode==='off') || !!previous.routes!==!!current.routes;
    const changed = previous.mode!==current.mode || previous.api?.format!==current.api?.format
      || JSON.stringify(previous.routes)!==JSON.stringify(current.routes);
    this.config = next;
    if (next.mode === 'off') this.cancel();
    return changed;
  }

  get supportsSheetLayouts() {
    const api=this.config.api;
    return api?.characterSheets && Array.isArray(api.sheetLayouts)
      && api.sheetLayouts.includes('seven') && api.sheetLayouts.includes('four');
  }

  get avatarEnabled() {
    return !this.error && this.config.mode !== 'off' && this.config.api?.hasKey !== false;
  }

  // The gallery records the reference identity, never an extra copy. Don't show
  // a replacement portrait under a historical picture's reference label.
  async readReference(ref,signal) {
    if (!/^[a-f0-9]{64}$/.test(ref.digest)) throw new Error('未记录参考图来源');
    let url;
    if (ref.galleryId) url=pictureUrl({id:ref.galleryId,version:ref.digest});
    else url=await this.db.portraitSourceUrl(ref.digest) || (await this.assets.resolveReference(ref.name,ref.source==='sheet'))?.url;
    const missing='找不到生成时使用的原始参考图，图片可能已替换或移除。';
    if (!url) throw new Error(missing);
    const res=await fetch(url,{signal:requestSignal(signal,15000)});
    if (!res.ok) throw new Error(missing);
    const blob=await res.blob();
    if (await contentId(blob)!==ref.digest) throw new Error(missing);
    return blob;
  }

  async toggleFavorite(item) {
    const {id,version}=item;
    const favorite=!item.favorite;
    const saved=await this.post('favorite',{id,version,favorite},AbortSignal.timeout(15000));
    if (saved.favorite!==favorite) throw new Error('未确认收藏状态，请刷新图库');
    item.favorite=favorite;
  }

  async previewImage(route,body,signal,progress,active) {
    const state=await this.post(route,{...body,poll:true},requestSignal(signal));
    if (state.state==='pending' && !state.ticket) throw new Error('生图任务编号缺失，请刷新后检查图库');
    const result=await pollImage(state,signal,s=>this.post('image-result',{ticket:state.ticket},s),progress,active);
    if (!result.blob) throw new Error('未收到生图结果，请刷新后检查图库');
    return result;
  }

  async generateSheet({name,description,url,card,sheetRoute,sheetLayout='seven',outfit,keepAccessories},signal,progress) {
    const {api,references}=this.config;
    if (!this.supportsSheetLayouts) throw new Error('请更新绘境服务端后再生成设定图');
    if (!this.avatarEnabled || !references) throw new Error('请在图库开启 AI 生图和人物参考图');
    const ref=await imageReference(url,name,requestSignal(signal),'avatar');
    if (!ref || !sheetRoute || api.revision!==this.config.api?.revision) throw new Error('请重新确认头像和生图设置');
    const result=await this.previewImage('character-sheet',{card,name,description,sheetRoute,sheetLayout,outfit,keepAccessories,references:[ref],
      revision:api.revision},signal,progress,'正在生成角色设定图…');
    if (!result.id || !result.version) throw new Error('未确认设定图已保存，请刷新图库检查');
    return result.blob;
  }

  async generateAvatar(name,prompt,url,signal,card,avatarRoute,progress,avatarAppearance) {
    if (!this.avatarEnabled) throw new Error('请先在「图库 → 剧情图片设置」开启 AI 生图');
    const api=this.config.api;
    if (avatarRoute && !api?.avatarModel) throw new Error('请更新绘境服务端后再选择头像模型');
    if (!prompt.trim()) throw new Error('请输入头像提示词');
    const ref = this.config.references && url ? await imageReference(url,name,requestSignal(signal),url.startsWith(prefix+'/file/')?'gallery':'portrait') : null;
    if (this.config.api?.revision!==api?.revision) throw new Error('生图设置已变化，请重新打开形象设计。');
    return this.previewImage('avatar',{card,description:prompt.trim(),participants:[name],references:ref?[ref]:[],
      revision:api?.avatarModel ? api.revision : undefined,avatarRoute,
      avatarAppearance:(avatarRoute?.format ?? api?.format)==='novelai' ? avatarAppearance ?? undefined : undefined},signal,progress,'正在生成头像…');
  }

  cancel() {
    for (const task of this.pending.values()) task.controller.abort();
    this.pending.clear();
  }

  async submit(input,isCurrent,signal,useReferences=true) {
    if (!isCurrent()) throw new Error('已切换会话，请重试');
    const {routes,api}=this.storyConfig(input.card);
    const rating=routes ? input.rating : undefined;
    if (routes && rating!=='sfw' && rating!=='nsfw') throw new Error('请先选择图片分类 SFW 或 NSFW');
    const format=routes ? routes[rating].format : api?.format;
    if (input.format && input.format!==format) throw new Error('接口已切换，请重新打开编辑器');
    const multiNAI = format==='novelai' && input.participants.length!==1;
    const references = !multiNAI && useReferences && this.config.references
      ? (await Promise.all(input.participants.map(async name=>{
          const source = await this.assets.resolveReference(name,format!=='novelai' || !!this.config.naiUseSheet);
          return imageReference(source?.url,name,signal,source?.sheet?'sheet':source?.custom?'custom':'avatar');
        }))).filter(Boolean) : [];
    if (!isCurrent() || this.config.mode === 'off') throw new Error('生图已停止');
    if (this.config.api?.revision!==api?.revision) throw new Error('生图设置已变化，请刷新后重试');
    return this.post('generate',{keepOriginal:!!input.replace,...input,references,format,rating,
      revision:routes || api?.cardRoutes ? api.revision : undefined,naiTags:format==='novelai'?input.naiTags:undefined},signal);
  }

  waitForImage(id,state,signal,progress) {
    return pollImage(state,signal,s=>this.post('status',{id,details:true},s),progress);
  }

  async redraw(item,signal,edits,progress) {
    const {id,version,card,description,participants} = item;
    if (item.type === 'sheet') throw new Error('请在形象设计中重新生成设定图');
    if (item.type === 'avatar') {
      const created = await this.generateAvatar(participants[0],description,pictureUrl(item),signal,card,edits?.avatarRoute,progress,item.avatarAppearance);
      if (!created.id) throw new Error('未确认新头像已入库，请刷新图库并检查绘境服务端版本');
      return created.id;
    }
    const active = storyCardScope(this.getContext());
    const sameCard = !!card && card === active;
    const job = await this.submit({id,replace:version,...storyDraft(this,item),automatic:false,...edits},
      ()=>storyCardScope(this.getContext()) === active,requestSignal(signal),sameCard);
    const state = await this.waitForImage(id,job,signal,progress);
    if (state.error || state.state !== 'ready') throw new Error(state.error || '图片未生成，请刷新图库');
    return id;
  }

  picture(scope,entry,userName,isCurrent = ()=>true) {
    const card = scope?.[0] || '';
    const participants = [...new Set(entry.participants.map(n=>speakerName(n,userName)))];
    // All devices hash the same message identity. The server selects the authenticated account.
    const identity = [scope,entry.room,entry.name,participants,entry.text];
    if (entry.naiTags) identity.push(entry.naiTags);
    if (entry.frame) identity.push(entry.frame);
    if (entry.rating) identity.push(entry.rating);
    const key = JSON.stringify(identity);
    const hash = contentId(new Blob([key]));
    const draft=()=>storyDraft(this,{description:entry.text,participants,naiTags:entry.naiTags,
      sourceTags:entry.naiTags || [],frame:frameFor(entry),card,rating:entry.rating});
    const read = async (id,signal) => {
      let state = await this.post('status',{id,details:true},signal);
      if (state.state === 'empty' && this.legacyAccount != null && !state.error) {
        const oldId = await contentId(new Blob([JSON.stringify([this.legacyAccount,...identity])]));
        const old = await this.db.readStoryImage(['result',oldId]);
        if (old) {
          state = await this.post('import',{id,card,participants,description:entry.text,data:await encode(old)},signal);
          if (state.imported) await this.db.deleteLegacyImage(['result',oldId]);
        }
      }
      return state;
    };
    const run = async (generate,replace,automatic,signal,edits,progress)=>{
      const id = await hash;
      const initial=requestSignal(signal);
      let state = await read(id,initial);
      if (edits && (state.state==='pending' || state.version!==replace)) throw new Error('图片已变化，请刷新后再编辑');
      if (generate && state.state !== 'pending' && (state.state === 'empty' || state.version === replace)) {
        const saved=state.item;
        const input=saved?.description ? storyDraft(this,{...saved,rating:saved.rating ?? entry.rating}) : draft();
        state = await this.submit({id,replace,automatic,...input,...edits},isCurrent,initial);
        // A concurrent device can finish first. Its saved rating takes precedence over our draft.
        if ((this.storyConfig(card).routes || this.config.api?.imageFavorites) && state.state==='ready' && !state.item) state=await read(id,initial);
      }
      state = await this.waitForImage(id,state,signal,progress);
      if (state.error && (generate || state.state !== 'ready')) throw new Error(state.error);
      if (state.state === 'empty' && !generate) return null;
      if (state.state !== 'ready' || !/^\d+$/.test(state.version)) throw new Error('未能读取服务器上的图片，请重试');
      return {id,url:pictureUrl({id,version:state.version}),version:state.version,favorite:state.item?.favorite===true,
        error:state.error,rating:state.item?.rating ?? edits?.rating ?? entry.rating,
        caption:state.item?.edited ? state.item.description : edits?.description};
    };
    function join(task,progress,signal) {
      if (progress && !signal?.aborted) {
        task.watchers.add(progress);
        if (task.status) progress(task.status);
        signal?.addEventListener('abort',()=>task.watchers.delete(progress),{once:true});
      }
      return task.promise;
    }
    return {
      details:async (version,signal)=>{
        const state=await read(await hash,signal);
        if (state.state==='pending' || state.version!==version) throw new Error('图片已变化，请刷新后再编辑');
        return state.item?.description ? {...state.item,rating:state.item.rating ?? entry.rating} : draft();
      },
      load: (signal,progress) => {
        const task=this.pending.get(key);
        return task ? join(task,progress,signal) : run(false,null,false,signal,undefined,progress);
      },
      generate: (replace,automatic,edits,progress) => {
        if (this.pending.has(key)) return join(this.pending.get(key),progress);
        if (this.config.mode === 'off') throw new Error('生图已关闭');
        const controller = new AbortController();
        const task={controller,watchers:new Set()};
        task.promise = run(true,replace,automatic,controller.signal,edits,text=>{
          task.status=text;
          for (const notify of task.watchers) notify(text);
        }).finally(()=>{
          task.watchers.clear();
          if (this.pending.get(key)===task) this.pending.delete(key);
        });
        this.pending.set(key,task);
        return join(task,progress);
      },
    };
  }
}
