import { chosenProfile } from "./ai-connection.js?v=2.43.1";
import { AVATAR_POOL_SCOPE, GLOBAL_CHAR_ID, getCurrentContext, storyCardScope } from "./context.js?v=2.43.1";
import { assignedReference, IMAGE_REFERENCE } from "./portrait-reference.js?v=2.43.1";
import { builtinPortraitByFile } from "./avatar-pool.js?v=2.43.1";
import { icon } from "./panel-view.js?v=2.43.1";
import { getCompressOptions, compressImage, portraitCopy } from "./image-utils.js?v=2.43.1";
import { bindPortraitTags, galleryAppearance } from "./portrait-tags.js?v=2.43.1";
import { portraitParameters } from "../server/nai-metadata.mjs?v=2.43.1";
import { pickPortrait } from "./pool-picker.js?v=2.43.1";
import { favoriteButton, showFavorite } from "./image-favorite.js?v=2.43.1";

import { bindPortraitModels } from "./portrait-models.js?v=2.43.1";
import { bindPortraitPrompt } from "./portrait-prompt.js?v=2.43.1";
import { bindChatSample, openPortraitCrop } from "./portrait-preview.js?v=2.43.1";
import { portraitTop } from "../server/portrait-frame.mjs?v=2.43.1";

// Check the actual WebP, not its file type. Near-opaque alpha values can carry metadata.
export function transparentEdges(pixels,size) {
  let clear=0;
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    if (x && y && x<size-1 && y<size-1) continue;
    if (pixels[4*(y*size+x)+3]<32) clear++;
  }
  return clear>=(size-1); // At least one quarter of the outer edge.
}

function transparencyHint(doc,img) {
  const canvas=doc.createElement('canvas');
  canvas.width=canvas.height=64;
  try {
    const ctx=canvas.getContext('2d');
    ctx.drawImage(img,0,0,64,64);
    const image=ctx.getImageData(0,0,64,64);
    if (!transparentEdges(image.data,64)) return '未检测到明显透明边缘，可预览后决定是否采用';
    const top=portraitTop(image);
    return top!==null && top<2 ? '发顶可能贴边，请放大检查' : '已检测到透明边缘';
  } catch { return '无法检测透明度，请查看原图'; }
}

export function bindPortraitTool(panel,{root,signal},{name,scope,check,perform,message,tagProfile,tagsChanged,applyTags,showCurrent}) {
  const {db,document:doc,imageService:service}=panel;
  const pane=root.querySelector('.bam-design-portrait');
  pane.innerHTML=`
    <div class="bam-portrait-form">
      <section class="bam-round" hidden>
        <div class="bam-line"><strong class="bam-grow">本轮选图</strong><small class="bam-round-count"></small></div>
        <div class="bam-round-list" role="group" aria-label="头像候选"></div>
        <div class="bam-portrait-draft" hidden>
          <div class="bam-line">
            <button type="button" class="bam-tool-preview" aria-label="放大头像预览"><img alt="新头像预览"></button>
            <div class="bam-grow"><strong></strong><small class="bam-alpha-note" hidden></small></div>
            <button type="button" class="bam-discard" aria-label="从本轮移除">移除</button>
          </div>
        </div>
        <div class="bam-line"><small class="bam-grow">聊天效果</small><button type="button" class="bam-chat-mode">切换夜间</button></div>
        <div class="bam-chat-sample"></div>
        <div class="bam-pick-actions">
          <button type="button" class="bam-retry-original">从原图再试</button>
          <button type="button" class="bam-refine-pick">微调这张</button>
          <button type="button" class="bam-crop-pick">裁剪</button>
        </div>
        <div class="bam-portrait-tags" hidden></div>
        <div class="bam-line bam-scan-line">
          <small class="bam-grow"></small>
          <button type="button" class="bam-scan-pick">识别外貌</button>
        </div>
      </section>
      <div class="bam-source-methods" role="group" aria-label="创作方式">
        <button type="button" data-method="image">参考图片</button>
        <button type="button" data-method="lore">按世界书</button>
        <button type="button" data-method="text">自由描述</button>
      </div>
      <div class="bam-current-image bam-line" hidden>
        <button type="button" class="bam-avatar-thumb" aria-label="放大本次参考图"><img alt=""></button>
        <div class="bam-grow"><strong></strong><small>用于本次生成</small></div>
        <button type="button" class="bam-crop-current" hidden>裁剪</button>
        <button type="button" class="bam-switch-reference" hidden>换回头像</button>
        <input role="switch" type="checkbox" aria-label="生成时使用参考图">
      </div>
      <small class="bam-source-tip" hidden></small>
      <div class="bam-design-sources">
        <button type="button" class="bam-tool-pool">${icon('grid')}头像池</button>
        <button type="button" class="bam-tool-upload">${icon('upload')}上传图片</button>
        <button type="button" class="bam-tool-gallery">${icon('image')}图库</button>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      </div>
      <div class="bam-portrait-ai">
        <div class="bam-avatar-prompt">
          <div class="bam-line">
            <label class="bam-grow bam-goal-label" for="bam-avatar-goal">描述头像</label>
            <button type="button" class="bam-from-lore" hidden>${icon('book')}先整理提示词</button>
          </div>
          <textarea id="bam-avatar-goal" rows="3" maxlength="4000"></textarea>
          <div class="bam-pose" role="group" aria-label="添加构图要求">
            <button type="button" data-pose="front view">正面</button>
            <button type="button" data-pose="slight three-quarter view">微侧脸</button>
            <button type="button" data-pose="candid portrait">自然抓拍</button>
          </div>
          <div class="bam-line bam-lore-info"><small class="bam-grow bam-lore-note"></small>
            <button type="button" class="bam-lore-undo" hidden>撤销</button>
          </div>
        </div>
        <label class="bam-toggle bam-vision" hidden><span class="bam-grow">AI 读图整理外貌<small></small></span><input type="checkbox" role="switch" checked></label>
        <label class="bam-toggle bam-organize" hidden><span class="bam-grow">AI 整理提示词和外貌<small></small></span><input type="checkbox" role="switch" checked></label>
        <label class="bam-toggle bam-inherit" hidden><span class="bam-grow">沿用已有外貌档案</span><input type="checkbox" role="switch"></label>
        <div class="bam-portrait-options">
          <label hidden>头像模型<select class="bam-avatar-model"></select></label>
          <label>数量<select class="bam-amount"><option value="1">1 张</option><option value="2">2 张</option><option value="4">4 张</option></select></label>
        </div>
        <label hidden>NAI 头像画风<select class="bam-avatar-style"></select></label>
        <div class="bam-fixed bam-line" hidden>
          <small class="bam-fixed-label bam-grow"></small>
          <button type="button" class="bam-unpin-style">取消固定</button>
          <button type="button" class="bam-pin-style">固定为头像画风</button>
        </div>
        <small class="bam-avatar-model-note" role="status" hidden></small>
        <small class="bam-tool-model"></small>
        <details class="bam-options bam-last-prompt" hidden>
          <summary>查看实际提示词</summary><p></p>
        </details>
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
  const input=find('input[type=file]'),round=find('.bam-round'),draftBox=find('.bam-portrait-draft');
  const current=find('.bam-current-image'),amount=find('.bam-amount'),strip=find('.bam-round-list');
  const generate=root.querySelector('.bam-tool-start'),save=root.querySelector('.bam-tool-save');
  const stop=root.querySelector('.bam-stop-portraits');
  const ref=find('.bam-reference'),saveRef=find('.bam-ref-save');
  const review=bindPortraitTags(find('.bam-portrait-tags'));
  const models=bindPortraitModels(pane,panel,signal,refresh,perform,message);
  const prompt=bindPortraitPrompt(panel,pane,{name,scope,tagProfile,models,signal,perform,message,refresh,check});
  const sample=bindChatSample(panel,round,name,signal);
  const candidates=[];
  let avatar,avatarUrl,effectiveAvatar,source,origin,draft,shared=false,serial=0,stopped=false;
  const star=favoriteButton(doc);
  draftBox.append(star);
  star.onclick=()=>perform(async()=>{
    const item=draft.generated;
    await service.toggleFavorite(item);
    showFavorite(star,item.favorite);
  });
  const available=()=>panel.getSettings().masterEnabled && panel.getSettings().imagesEnabled && service.avatarEnabled;
  const usable=item=>item && item.blob.type!=='image/gif' && item.pool?.group!=='simple';
  const asReference=item=>usable(item)?{url:item.url,label:'参考'+item.title,tags:item.appearance?.tags}:null;
  const initialReference=()=>source?.url ? {url:source.url,label:source.custom?'参考专属图':'参考当前头像'}:null;
  const activeProfile=()=>chosenProfile(getCurrentContext(),panel.getSettings());
  function refresh() {
    const enabled=available();
    find('.bam-portrait-ai').hidden=find('.bam-source-methods').hidden=!enabled;
    find('.bam-portrait-off').hidden=enabled;
    generate.hidden=!enabled || pane.hidden;
    if (enabled) {
      models.update(service.config);
      generate.disabled=!prompt.update() || pane.inert;
      generate.textContent=(draft?'再生成 ':'生成 ')+amount.value+' 张';
    } else {
      current.hidden=find('.bam-source-tip').hidden=true;
      current.querySelector('strong').textContent=prompt.reference?.label || '';
    }
    save.disabled=!draft || pane.inert;
    save.hidden=!draft || pane.hidden;
    generate.classList.toggle('bam-primary',!draft);
    const swap=find('.bam-switch-reference');
    const staticAvatar=avatarUrl && effectiveAvatar?.mimeType!=='image/gif' &&
      !(effectiveAvatar?.builtinFile && builtinPortraitByFile(effectiveAvatar.builtinFile).group==='simple');
    const original=draft ? draft.origin : origin;
    swap.hidden=!staticAvatar || !source?.url || (!source.custom && prompt.reference?.url===avatarUrl);
    find('.bam-crop-current').hidden=!staticAvatar || !swap.hidden || prompt.reference?.url!==avatarUrl;
    swap.textContent=prompt.reference?.url===avatarUrl?'用专属图':'用当前头像';
    round.hidden=!candidates.length;
    draftBox.hidden=!draft;
    review.update(draft?.appearance,tagProfile,tagsChanged());
    find('.bam-round-count').textContent=candidates.length+' 张候选 · 点选中图放大';
    const scan=find('.bam-scan-line');
    scan.hidden=!usable(draft);
    const profile=activeProfile();
    scan.querySelector('small').textContent=draft?.recognized?'已从这张图识别':
      profile?.mode==='cc'?'点击后发给「'+profile.name+'」识别，可能消耗额度。':'识别外貌需要支持看图的全局 AI 连接。';
    find('.bam-scan-pick').disabled=profile?.mode!=='cc' || !!draft?.recognized;
    find('.bam-scan-pick').textContent=draft?.appearance?'核对成图':'识别外貌';
    find('.bam-retry-original').hidden=!enabled;
    find('.bam-retry-original').textContent=original?'从原图再试':'修改要求';
    find('.bam-refine-pick').hidden=!enabled || !service.config.references || !usable(draft);
    find('.bam-crop-pick').hidden=draft ? !usable(draft) : !staticAvatar;
    star.hidden=!draft?.generated?.version || !draft.generated.id;
    if (!star.hidden) showFavorite(star,draft.generated.favorite);
    ref.querySelector('summary small').textContent=source?.custom?'已设置':'未设置';
    find('.bam-ref-show').hidden=!source?.custom;
    find('.bam-ref-clear').hidden=!source?.custom || !avatar;
    saveRef.disabled=!draft || !avatar || draft.blob.type==='image/gif';
    saveRef.textContent=!avatar?'先设置头像':'将预览设为参考图';
  }
  amount.onchange=refresh;
  find('.bam-switch-reference').onclick=()=>{
    origin=prompt.reference?.url===avatarUrl?initialReference():{url:avatarUrl,label:'参考当前头像'};
    prompt.setReference(origin);
  };
  async function load(keepDraft=false) {
    const previousUrl=source?.url;
    avatar=await db.get(scope,name);
    shared=!avatar && scope!==GLOBAL_CHAR_ID && doc.getElementById('bam-chk-global-avatar-fallback').checked;
    const effective=shared ? GLOBAL_CHAR_ID : scope;
    effectiveAvatar=shared ? await db.get(effective,name) : avatar;
    avatarUrl=await db.getBlobUrl(effective,name);
    source=await assignedReference(db,effective,name);
    check();
    showCurrent(avatarUrl);
    const saved=initialReference();
    if (!keepDraft || !origin || origin.url===previousUrl) origin=saved;
    if (candidates.length) populate();
    if (!keepDraft || (!candidates.length && !prompt.goal.value)) prompt.setReference(origin,true);
    else {
      prompt.refreshSavedReference(previousUrl,saved);
      for (const item of candidates) if (item.origin?.url===previousUrl) item.origin=null;
      select(draft);
    }
    refresh();
  }
  function select(item) {
    if (item!==draft) review.update(undefined,tagProfile);
    draft=item;
    const img=draftBox.querySelector('img'),alpha=find('.bam-alpha-note');
    alpha.hidden=true;
    img.onload=null;
    if (item) {
      draftBox.querySelector('strong').textContent=item.title;
      if (item.generated) img.onload=()=>{
        alpha.textContent=transparencyHint(doc,img);
        alpha.hidden=false;
      };
      img.src=item.url;
    } else img.removeAttribute('src');
    const details=find('.bam-last-prompt');
    details.hidden=!item?.prompt;
    details.querySelector('p').textContent=item?.prompt || '';
    const url=item?.url || avatarUrl;
    for (const b of strip.children) b.setAttribute('aria-pressed',String(b.dataset.url===url));
    sample(candidates.length ? url : null);
    refresh();
  }
  function populate(){
    strip.replaceChildren();
    function tile(item,title,url) {
      const button=doc.createElement('button'),img=doc.createElement('img');
      button.type='button';
      button.dataset.url=url;
      img.alt='';
      img.src=url;
      button.append(img,title);
      button.onclick=()=>{
        if (draft===item) panel._openImagePreview(url,title);
        else {select(item);message('');}
      };
      strip.append(button);
    }
    if (avatarUrl) tile(null,'原头像',avatarUrl);
    for (const item of candidates) tile(item,item.short,item.url);
  }
  function clear(){
    for (const item of candidates) URL.revokeObjectURL(item.url);
    candidates.length=0;
    draft=null;
    serial=0;
    strip.replaceChildren();
    draftBox.querySelector('img').removeAttribute('src');
    review.update(undefined,tagProfile);
  }
  signal.addEventListener('abort',clear,{once:true});
  async function preview(blob,title,{pool,generated,appearance,request,cut=false,cutSource}={}) {
    if (blob?.size>2097152 && generated) blob=await portraitCopy(blob);
    if (!blob?.size || blob.size>2097152) throw new Error('图片大小需在 2 MB 以内。');
    if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type)) throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片。');
    const meta=await panel._getImageMeta(blob);
    check();
    if (!meta.width) throw new Error('无法解码这张图片。');
    const short=generated?'候选 '+(++serial):cut?'裁剪':pool?'头像池':title.replace('预览','');
    const item={blob,meta,pool,generated,appearance,cut,url:URL.createObjectURL(blob),short,title:generated?short:title,prompt:request};
    item.origin=cut ? (cutSource ? cutSource.origin : initialReference()) : prompt.method==='image' ? origin : null;
    if (cutSource) item.original=cutSource.original;
    candidates.push(item);
    if (!generated && !cut) {
      origin=asReference(item);
      item.origin=origin;
      prompt.setReference(origin);
    }
    populate();
    select(item);
    strip.scrollLeft=strip.scrollWidth;
    round.scrollIntoView?.({block:'start'});
  }
  const useFile=file=>perform(async()=>{
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size>12*1024*1024) throw new Error('请选择 12 MB 以内的 JPG、PNG、WebP 图片或 2 MB 以内的 GIF。');
    const record=file.type==='image/webp' ? portraitParameters(new Uint8Array(await file.arrayBuffer()))?.huijing : null;
    const appearance=record ? galleryAppearance({...record,type:'avatar'}) : undefined;
    await preview(await portraitCopy(file),'上传预览',{appearance});
  });
  find('.bam-tool-pool').onclick=()=>pickPortrait(panel,name,(file,pool)=>perform(()=>preview(file,pool.label,{pool})));
  find('.bam-tool-gallery').onclick=()=>panel.gallery.pick('为「'+name+'」选择图片',{
    selected:(blob,item)=>perform(()=>preview(blob,'图库预览',{appearance:galleryAppearance(item)})),
  });
  find('.bam-tool-upload').onclick=()=>input.click();
  input.onchange=()=>{
    const file=input.files?.[0];
    input.value='';
    if (file) void useFile(file);
  };
  pane.ondragover=e=>e.preventDefault();
  pane.ondrop=e=>{e.preventDefault();if (e.dataTransfer.files[0]) void useFile(e.dataTransfer.files[0]);};
  find('.bam-discard').onclick=()=>{
    if (!draft) return;
    const url=draft.url;
    candidates.splice(candidates.indexOf(draft),1);
    URL.revokeObjectURL(url);
    if (origin?.url===url) origin=initialReference();
    for (const candidate of candidates) if (candidate.origin?.url===url) candidate.origin=null;
    if (prompt.reference?.url===url) prompt.setReference(origin);
    populate();
    select(candidates.at(-1) || null);
    message('');
  };
  find('.bam-tool-preview').onclick=()=>panel._openImagePreview(draft.url,name);
  function edit(reference,refine) {
    if (reference) prompt.setReference(reference);
    if (refine) prompt.goal.value='';
    amount.value='1';
    refresh();
    find('.bam-source-methods').scrollIntoView?.({block:'start'});
    prompt.goal.focus({preventScroll:true});
  }
  find('.bam-retry-original').onclick=()=>{
    if (draft?.origin) origin=draft.origin;
    if (draft?.original && !draft.origin) prompt.changeMethod(draft.original.method==='lore'?'lore':'text');
    edit(draft?draft.origin:origin,false);
    if (draft?.original) {prompt.goal.value=draft.original.goal;refresh();}
  };
  find('.bam-refine-pick').onclick=()=>{
    origin=draft.origin || asReference(draft);
    edit(asReference(draft),true);
  };
  find('.bam-crop-current').onclick=()=>crop(null);
  find('.bam-crop-pick').onclick=()=>crop(draft);
  function crop(item) {
    return perform(async()=>{
      let blob=item?.blob;
      if (!blob) {
        const response=await fetch(avatarUrl,{signal,credentials:'same-origin',redirect:'error'});
        if (!response.ok) throw new Error('无法读取当前头像');
        blob=await response.blob();
      }
      check();
      openPortraitCrop(panel,blob,result=>perform(()=>preview(result,'裁剪预览',{cut:true,cutSource:item,appearance:item?.appearance})));
    });
  }
  find('.bam-scan-pick').onclick=()=>perform(async()=>{
    const item=draft;
    if (!usable(item)) return;
    const {tags,summary,diagnosis}=await prompt.recognize(item.blob);
    check();
    item.appearance={tags,summary};
    item.recognized=true;
    message(diagnosis);
    refresh();
    find('.bam-portrait-tags').scrollIntoView?.({block:'nearest'});
  });
  stop.onclick=()=>{stopped=true;stop.disabled=true;message('完成当前请求后停止。');};
  generate.onclick=()=>perform(async()=>{
    if (!available() || models.needsSelection) return;
    const total=Number(amount.value);
    if (![1,2,4].includes(total)) throw new Error('请选择生成数量。');
    const card=scope===GLOBAL_CHAR_ID ? 'global' : storyCardScope();
    let done=0;
    stopped=false;
    stop.disabled=false;
    stop.hidden=total===1;
    try {
      // Snapshot the input once. A successful candidate never becomes the next request's reference by accident.
      const {prompt:text,appearance,route,url,verify,nai,method,goal}=await prompt.prepare();
      for (let i=0;i<total && !stopped;i++) {
        verify();
        const progress=value=>message((total>1?(i+1)+' / '+total+' · ':'')+value);
        progress('正在生成头像…');
        const {blob,id,version}=await service.generateAvatar(name,text,url,signal,card,route,progress,appearance);
        verify();
        await preview(blob,'生成预览',{generated:{id,version},appearance:appearance ?? (nai?null:undefined),request:text});
        draft.original={method,goal};
        done++;
        if (!id) {message('未确认图库保存结果，请刷新图库。');return;}
      }
      message((stopped?'已停止。':'')+(done?'已保存到图库 '+done+' 张，选中后点「用作头像」生效。':''));
    } catch (error) {
      if (done) throw new Error('已保留 '+done+' 张，后续生成已停止。'+error.message);
      throw error;
    } finally {stop.hidden=true; amount.value='1';}
  });
  async function guardAvatar() {
    const latest=await db.get(scope,name);
    check();
    if (latest?.sourceId!==avatar?.sourceId || latest?.updatedAt!==avatar?.updatedAt) throw new Error('头像已变化，请重新打开形象设计。');
  }
  async function writeAvatar(bytes,data,newTags='') {
    await guardAvatar();
    if (newTags) tagProfile.check();
    if (avatar) await db.update(scope,name,bytes,data);
    else await db.add(scope,name,bytes,data);
    panel._requestAvatarAssetPreviewRefresh();
  }
  async function adoptTrial(blob) {
    const bytes=await portraitCopy(blob);
    const meta=await panel._getImageMeta(bytes);
    if (!meta.width || !meta.height) throw new Error('试画解码失败，请检查图库中的原图。');
    await writeAvatar(bytes,{...meta,fileName:name+'.'+bytes.type.split('/')[1],mimeType:bytes.type,fileSize:bytes.size});
    await panel._refreshList();
    await load(true);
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
    else bytes=generated || draft.cut ? blob : await compressImage(blob,await getCompressOptions(db));
    const newTags=review.selected();
    await writeAvatar(bytes,data,newTags);
    clear();
    let tagError;
    if (newTags) {
      try { await applyTags(newTags); }
      catch (error) { tagError=error; }
    }
    await panel._refreshList();
    await load();
    if (tagError) throw new Error('头像已更新，标签保存未确认。'+tagError.message);
    message(newTags?'已更新头像和 NAI 外貌标签。':'已更新头像，外貌档案保持不变。');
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
  return {load,refresh,adoptTrial,get savedReference(){return source;},
    get url(){return avatarUrl;},get shared(){return shared;},get draftUrl(){return draft?.url;},
    get unsaved(){return candidates.some(item=>!item.generated && !item.savedReference);}};
}
