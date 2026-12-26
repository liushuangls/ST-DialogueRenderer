import { AVATAR_POOL_SCOPE, GLOBAL_CHAR_ID, getCurrentContext, storyCardScope } from "./context.js?v=2.40.6";
import { assignedReference, IMAGE_REFERENCE } from "./portrait-reference.js?v=2.40.6";
import { icon } from "./panel-view.js?v=2.40.6";
import { getCompressOptions, compressImage, portraitCopy } from "./image-utils.js?v=2.40.6";
import { chosenProfile, portraitPrompt } from "./appearance-ai.js?v=2.40.6";
import { pickPortrait } from "./pool-picker.js?v=2.40.6";
import { imageProfiles, modelLabel } from "./image-routes.js?v=2.40.6";
import { naiModelLabel } from "./nai-templates.js?v=2.40.6";
import { favoriteButton, showFavorite } from "./image-favorite.js?v=2.40.6";

// Model choices belong to this designer only. Keep the saved default available while templates load.
function bindPortraitModels(pane,service,signal,refresh) {
  const model=pane.querySelector('.bam-avatar-model'),style=pane.querySelector('.bam-avatar-style');
  const note=pane.querySelector('.bam-avatar-model-note');
  const Option=pane.ownerDocument.defaultView.Option;
  let snapshot,templates=[],preferred;
  const selected=()=>model.value && model.value!=='stale' ? JSON.parse(model.value) : null;
  const add=(format,id,title)=>model.add(new Option(title,JSON.stringify({format,model:id})));
  async function loadStyles(config,profile) {
    note.hidden=false;
    note.textContent='正在读取 NAI 画风…';
    try {
      const {items}=await service.post('nai-templates',{},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
      if (signal.aborted || snapshot!==config) return;
      templates=items.filter(t=>profile.models.includes(t.model));
      preferred=profile.styleId;
      for (const id of profile.models) {
        if (templates.some(t=>t.model===id)) add('novelai',id,'NAI · '+naiModelLabel(id));
      }
      note.hidden=!!templates.length;
      note.textContent=templates.length?'':'请先在图库保存 NAI 画风模板。';
    } catch (error) {
      if (signal.aborted || snapshot!==config) return;
      note.textContent='NAI 画风读取失败，请重新打开形象设计。'+error.message;
    }
  }
  function update(config) {
    const {api}=config;
    if (snapshot && snapshot.api?.revision===api?.revision) return;
    const reselect=!!model.value;
    snapshot=config;
    model.replaceChildren();
    style.replaceChildren();
    style.parentElement.hidden=note.hidden=true;
    model.parentElement.hidden=!api?.avatarModel;
    if (!api?.avatarModel) return;
    // Never silently send a draft to the default provider after another device changes settings.
    if (reselect) {
      const notice=new Option('设置已更新，请重新选择模型','stale',false,true);
      notice.disabled=true;
      model.add(notice);
    }
    const name=api.format==='novelai' ? 'NAI '+naiModelLabel(config.model) : config.model;
    model.add(new Option('跟随默认 · '+name,''));
    for (const profile of imageProfiles(config)) {
      if (profile.id==='novelai') void loadStyles(config,profile);
      else for (const id of profile.models) add(profile.id,id,modelLabel(profile.id,id));
    }
  }
  model.onchange=()=>{
    const choice=selected();
    style.parentElement.hidden=choice?.format!=='novelai';
    style.replaceChildren();
    if (!style.parentElement.hidden) {
      for (const t of templates.filter(t=>t.model===choice.model)) {
        style.add(new Option(t.name,t.id,false,t.id===preferred));
      }
    }
    refresh();
  };
  style.onchange=refresh;
  return {update,get needsSelection(){return model.value==='stale';},route(){
    const choice=selected();
    if (choice?.format!=='novelai') return choice ?? undefined;
    const item=templates.find(t=>t.id===style.value);
    if (!item) throw new Error('请选择可用的 NAI 画风模板');
    return {format:'novelai',styleId:item.id,styleRevision:item.revision};
  }};
}

export function bindPortraitTool(panel,{root,signal},{name,scope,check,perform,message,tags,showCurrent}) {
  const {db,document:doc,imageService:service}=panel;
  const pane=root.querySelector('.bam-design-portrait');
  pane.innerHTML=`
    <div class="bam-portrait-form">
      <div class="bam-design-sources">
        <button type="button" class="bam-tool-pool">${icon('grid')}头像池</button>
        <button type="button" class="bam-tool-upload">${icon('upload')}上传参考图</button>
        <button type="button" class="bam-tool-gallery">${icon('image')}图库</button>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      </div>
      <small>可直接用作头像，也可参考选图继续调整。支持拖入，最大 12 MB，超过 2 MB 会缩小副本。</small>
      <div class="bam-portrait-draft" hidden>
        <button type="button" class="bam-tool-preview" aria-label="放大头像预览"><img alt="新头像预览"></button>
        <div class="bam-line"><strong class="bam-grow"></strong><button type="button" class="bam-discard">放弃预览</button></div>
      </div>
      <div class="bam-portrait-ai">
        <label hidden>生图模型<select class="bam-avatar-model"></select></label>
        <label hidden>NAI 画风模板<select class="bam-avatar-style"></select></label>
        <small class="bam-avatar-model-note" role="status" hidden></small>
        <label>想要什么样的头像？
          <textarea rows="3" maxlength="4000" placeholder="例如，保留原来的五官和发色，换成米白针织衫，微微侧头，表情自然一点。"></textarea>
        </label>
        <div class="bam-current-image bam-line" hidden>
          <button type="button" class="bam-avatar-thumb" aria-label="放大本次参考图"><img alt=""></button>
          <div class="bam-grow"><strong></strong><small>仅用于本次生成</small></div>
          <input role="switch" type="checkbox" aria-label="生成时使用参考图">
        </div>
        <small class="bam-tool-model"></small>
      </div>
      <small class="bam-portrait-off">开启「图库 → 剧情图片设置 → AI 生图」后，可用中文生成或调整头像。</small>
      <details class="bam-options bam-reference">
        <summary>专属生图参考图 <small></small></summary>
        <small>用于剧情配图，换头像时保留。先从上方选图或生成预览，再单独设置。</small>
        <div class="bam-line">
          <button type="button" class="bam-ref-show">查看</button>
          <button type="button" class="bam-ref-save">将预览设为参考图</button>
          <button type="button" class="bam-ref-clear">恢复使用头像</button>
        </div>
      </details>
    </div>`;
  const find=s=>pane.querySelector(s);
  const input=find('input[type=file]'),goal=find('textarea'),draftBox=find('.bam-portrait-draft');
  const current=find('.bam-current-image'),toggle=current.querySelector('input');
  const generate=root.querySelector('.bam-tool-start'),save=root.querySelector('.bam-tool-save');
  const ref=find('.bam-reference'),saveRef=find('.bam-ref-save');
  const models=bindPortraitModels(pane,service,signal,refresh);
  let avatar,avatarUrl,source,draft,shared=false;
  const star=favoriteButton(doc);
  draftBox.append(star);
  star.onclick=()=>perform(async()=>{
    const item=draft.generated;
    await service.toggleFavorite(item);
    showFavorite(star,item.favorite);
  });
  const currentSource=()=>draft ? (draft.blob.type==='image/gif'||draft.pool?.group==='simple'?null:draft.url) : source?.url;
  const available=()=>panel.getSettings().masterEnabled && panel.getSettings().imagesEnabled && service.avatarEnabled;
  function refresh() {
    const enabled=available();
    find('.bam-portrait-ai').hidden=!enabled;
    find('.bam-portrait-off').hidden=enabled;
    generate.hidden=!enabled;
    if (enabled) models.update(service.config);
    generate.disabled=!goal.value.trim() || models.needsSelection;
    save.disabled=!draft;
    generate.textContent=draft || (toggle.checked && currentSource())?'调整头像':'生成预览';
    save.hidden=!draft;
    draftBox.hidden=!draft;
    star.hidden=!draft?.generated?.version || !draft.generated.id;
    if (!star.hidden) showFavorite(star,draft.generated.favorite);
    const url=currentSource();
    current.hidden=!enabled || !service.config.references || !url;
    if (url) current.querySelector('img').src=url;
    else current.querySelector('img').removeAttribute('src');
    current.querySelector('strong').textContent=draft?'参考上方预览':source?.custom?'参考专属图':'参考当前头像';
    const route=models.route();
    const nai=(route?.format ?? service.config.api?.format)==='novelai';
    const translator=nai && /\p{Script=Han}/u.test(goal.value);
    const profile=translator && chosenProfile(getCurrentContext(),panel.getSettings());
    let hint='';
    if (route) hint='仅本次形象设计使用所选模型。';
    else if (service.config.styleName) hint='当前画风「'+service.config.styleName+'」。';
    else if (!service.config.api?.avatarModel) hint=service.config.model+' · ';
    if (translator) hint+=profile?'中文要求与已保存标签由「'+profile.name+'」转为英文。':'中文转换需先设置全局 AI 连接。';
    if (!service.config.references) hint+='人物参考图已关闭，仅按文字生成。';
    find('.bam-tool-model').textContent=hint+'生成会消耗额度，每张生成图均存入图库。';
    ref.querySelector('summary small').textContent=source?.custom?'已设置':'未设置';
    find('.bam-ref-show').hidden=!source?.custom;
    find('.bam-ref-clear').hidden=!source?.custom || !avatar;
    saveRef.disabled=!draft || !avatar || draft.blob.type==='image/gif';
    saveRef.textContent=!avatar?'先设置头像':'将预览设为参考图';
  }
  async function load() {
    avatar=await db.get(scope,name);
    shared=!avatar && scope!==GLOBAL_CHAR_ID && doc.getElementById('bam-chk-global-avatar-fallback').checked;
    const effective=shared ? GLOBAL_CHAR_ID : scope;
    avatarUrl=await db.getBlobUrl(effective,name);
    source=await assignedReference(db,effective,name);
    check();
    showCurrent(avatarUrl);
    toggle.checked=!!source?.url;
    refresh();
  }
  function discard(){
    if (draft) URL.revokeObjectURL(draft.url);
    draft=null;
    draftBox.querySelector('img').removeAttribute('src');
    toggle.checked=!!source?.url;
  }
  signal.addEventListener('abort',discard,{once:true});
  async function preview(blob,title,{pool,generated}={}) {
    if (!blob?.size || blob.size>2097152) throw new Error(generated?'已存入图库。请从图库选择压缩副本。':'图片大小需在 2 MB 以内。');
    if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type)) throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片。');
    const meta=await panel._getImageMeta(blob);
    check();
    if (!meta.width) throw new Error('无法解码这张图片。');
    const keepOff=generated && !!currentSource() && !toggle.checked;
    discard();
    draft={blob,meta,pool,generated,url:URL.createObjectURL(blob)};
    draftBox.querySelector('strong').textContent=title;
    draftBox.querySelector('img').src=draft.url;
    toggle.checked=!keepOff && !!currentSource();
    refresh();
    draftBox.scrollIntoView?.({block:'nearest'});
  }
  const useFile=file=>perform(async()=>{
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size>12*1024*1024) throw new Error('请选择 12 MB 以内的 JPG、PNG、WebP 图片或 2 MB 以内的 GIF。');
    await preview(await portraitCopy(file),'上传预览');
  });
  find('.bam-tool-pool').onclick=()=>pickPortrait(panel,name,(file,pool)=>perform(()=>preview(file,pool.label,{pool})));
  find('.bam-tool-gallery').onclick=()=>panel.gallery.pick('为「'+name+'」选择图片',{selected:blob=>perform(()=>preview(blob,'图库预览'))});
  find('.bam-tool-upload').onclick=()=>input.click();
  input.onchange=()=>{
    const file=input.files?.[0];
    input.value='';
    if (file) void useFile(file);
  };
  pane.ondragover=e=>e.preventDefault();
  pane.ondrop=e=>{e.preventDefault();if (e.dataTransfer.files[0]) void useFile(e.dataTransfer.files[0]);};
  find('.bam-discard').onclick=()=>{discard();message('');refresh();};
  find('.bam-tool-preview').onclick=()=>panel._openImagePreview(draft.url,name);
  current.querySelector('button').onclick=()=>panel._openImagePreview(currentSource(),name);
  goal.oninput=toggle.onchange=refresh;
  generate.onclick=()=>perform(async()=>{
    let prompt=goal.value.trim();
    if (!prompt || !available() || models.needsSelection) return;
    const revision=service.config.api?.revision;
    const route=models.route();
    const refUrl=service.config.references && toggle.checked ? currentSource() : null;
    if ((route?.format ?? service.config.api?.format)==='novelai' && /\p{Script=Han}/u.test(prompt)) {
      const ctx=getCurrentContext();
      message('正在整理头像要求…');
      prompt=await portraitPrompt(ctx,chosenProfile(ctx,panel.getSettings())?.id,name,tags(),prompt,
        AbortSignal.any([signal,AbortSignal.timeout(120000)]));
      check();
    }
    if (service.config.api?.revision!==revision) throw new Error('生图设置已变化，请重新确认。');
    message('正在生成头像…');
    const card=scope===GLOBAL_CHAR_ID ? 'global' : storyCardScope();
    const {blob,id,version}=await service.generateAvatar(name,prompt,refUrl,AbortSignal.any([signal,AbortSignal.timeout(270000)]),card,route);
    check();
    await preview(blob,'生成预览',{generated:{id,version}});
    message(id?'已保存到图库，点「用作头像」后生效。':'未确认图库保存结果，请刷新图库。');
  });
  async function guardAvatar() {
    const latest=await db.get(scope,name);
    check();
    if (latest?.sourceId!==avatar?.sourceId || latest?.updatedAt!==avatar?.updatedAt) throw new Error('头像已变化，请重新打开形象设计。');
  }
  save.onclick=()=>perform(async()=>{
    if (!draft) return;
    const {blob,meta,pool,generated}=draft;
    const data={...meta,fileName:blob.name || name+'.'+blob.type.split('/')[1],mimeType:blob.type,fileSize:blob.size};
    let bytes=null;
    if (pool?.uploadKey) {
      const shared=await db.get(AVATAR_POOL_SCOPE,pool.uploadKey);
      if (!shared) throw new Error('这张池内头像已删除，请重新选择。');
      Object.assign(data,{sourceId:shared.sourceId,syncedUrl:shared.syncedUrl,requirePoolKey:pool.uploadKey});
    } else if (pool) data.builtinFile=pool.file;
    else bytes=generated ? blob : await compressImage(blob,await getCompressOptions(db));
    await guardAvatar();
    if (avatar) await db.update(scope,name,bytes,data);
    else await db.add(scope,name,bytes,data);
    discard();
    goal.value='';
    panel._requestAvatarAssetPreviewRefresh();
    await panel._refreshList();
    await load();
    message('已更新头像。可切到「NAI 英文标签」从头像提取外貌。');
  },true);
  find('.bam-ref-show').onclick=()=>panel._openImagePreview(source.url,'专属参考图');
  saveRef.onclick=()=>perform(async()=>{
    if (!avatar || !draft) return;
    if (source?.custom && !doc.defaultView.confirm('替换已有的专属生图参考图？')) return;
    await guardAvatar();
    await db.addMoodAvatar(scope,name,IMAGE_REFERENCE,draft.blob,draft.meta);
    draft.savedReference=true;
    await load();
    message('已保存专属参考图，当前头像未变。');
  },true);
  find('.bam-ref-clear').onclick=()=>perform(async()=>{
    if (!doc.defaultView.confirm('移除专属参考图并恢复使用头像？')) return;
    await guardAvatar();
    await db.deleteMoodAvatar(scope,name,IMAGE_REFERENCE);
    await load();
    message('已恢复使用头像。');
  },true);
  return {load,refresh,get url(){return avatarUrl;},get shared(){return shared;},get draftUrl(){return draft?.url;},
    get unsaved(){return !!draft && !draft.generated && !draft.savedReference;}};
}
