import { contentId } from "./portrait-sources.js?v=2.24.1";
import { speakerName } from "./role-rules.js?v=2.24.1";

const prefix = '/api/plugins/huijing-images';
const off = {mode:'off',references:true,model:'',models:[],provider:''};
const offline = '未连接绘境服务端，当前仅显示图片描述';

async function encode(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts = [];
  for (let i=0;i<bytes.length;i+=32768) parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
  return btoa(parts.join(''));
}

async function reference(url,name,signal) {
  if (!url) return null;
  const response = await fetch(url,{signal});
  if (!response.ok) throw new Error('读取「'+name+'」的参考图失败');
  return {name,data:await encode(await response.blob())};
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
    if (response.status === 404) throw new Error(offline);
    if (route === 'avatar' && response.ok) {
      const blob = await response.blob();
      if (blob.type !== 'image/webp' || !blob.size) throw new Error('未收到 WebP 头像，请更新绘境服务端');
      return blob;
    }
    const data = await response.json().catch(()=>null);
    if (!response.ok || !data) throw new Error(data?.error || '绘境服务端请求失败（'+response.status+'）');
    return data;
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
    const changed = this.config.mode !== next.mode;
    this.config = next;
    if (next.mode === 'off') this.cancel();
    return changed;
  }

  get avatarEnabled() {
    return !this.error && this.config.mode !== 'off' && this.config.api?.hasKey !== false;
  }

  async generateAvatar(name,prompt,url,signal) {
    if (!this.avatarEnabled) throw new Error('请先在「剧情图片」开启 AI 生图');
    if (!prompt.trim()) throw new Error('请输入头像提示词');
    const ref = this.config.references && url ? await reference(url,name,signal) : null;
    return this.post('avatar',{description:prompt.trim(),participants:[name],references:ref?[ref]:[]},signal);
  }

  cancel() {
    for (const task of this.pending.values()) task.controller.abort();
    this.pending.clear();
  }

  picture(scope,entry,userName,isCurrent = ()=>true) {
    const participants = [...new Set(entry.participants.map(n=>speakerName(n,userName)))];
    // All devices hash the same message identity. The server selects the authenticated account.
    const identity = [scope,entry.room,entry.name,participants,entry.text];
    const key = JSON.stringify(identity);
    const hash = contentId(new Blob([key]));
    const read = async (id,signal) => {
      let state = await this.post('status',{id},signal);
      if (state.state === 'empty' && this.legacyAccount != null && !state.error) {
        const oldId = await contentId(new Blob([JSON.stringify([this.legacyAccount,...identity])]));
        const old = await this.db.readStoryImage(['result',oldId]);
        if (old) {
          state = await this.post('import',{id,data:await encode(old)},signal);
          if (state.imported) await this.db.deleteLegacyImage(['result',oldId]);
        }
      }
      return state;
    };
    const run = async (generate,replace,automatic,signal)=>{
      const id = await hash;
      let state = await read(id,signal);
      if (generate && state.state !== 'pending' && (state.state === 'empty' || state.version === replace)) {
        if (!isCurrent()) throw new Error('已切换会话，请重试');
        const references = this.config.references
          ? (await Promise.all(participants.map(async name=>{
              const source = await this.assets.resolveReference(name);
              return reference(source?.url,name,signal);
            }))).filter(Boolean) : [];
        if (!isCurrent() || this.config.mode === 'off') throw new Error('生图已停止');
        state = await this.post('generate',{id,replace,automatic,description:entry.text,participants,references},signal);
      }
      while (state.state === 'pending') {
        await new Promise(resolve=>setTimeout(resolve,1500));
        signal.throwIfAborted();
        state = await this.post('status',{id},signal);
      }
      if (state.error && (generate || state.state !== 'ready')) throw new Error(state.error);
      if (state.state === 'empty' && !generate) return null;
      if (state.state !== 'ready' || !/^\d+$/.test(state.version)) throw new Error('未能读取服务器上的图片，请重试');
      return {url:prefix+'/file/'+id+'?v='+state.version,version:state.version};
    };
    return {
      load: signal => this.pending.get(key)?.promise ?? run(false,null,false,signal),
      generate: (replace,automatic) => {
        if (this.pending.has(key)) return this.pending.get(key).promise;
        if (this.config.mode === 'off') throw new Error('生图已关闭');
        const controller = new AbortController();
        const timer = setTimeout(()=>controller.abort(),270000);
        const promise = run(true,replace,automatic,controller.signal).finally(()=>{
          clearTimeout(timer);
          if (this.pending.get(key)?.controller === controller) this.pending.delete(key);
        });
        this.pending.set(key,{controller,promise});
        return promise;
      },
    };
  }
}
