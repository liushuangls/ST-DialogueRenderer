import { GLOBAL_CHAR_ID, getCurrentCharId, storyCardScope } from "./context.js?v=2.32.0";
import { assignedReference, IMAGE_REFERENCE } from "./portrait-reference.js?v=2.32.0";
import { icon } from "./panel-view.js?v=2.32.0";
import { imageErrorMessage } from "./image-service.js?v=2.32.0";

export function openPortraitTool(panel,trigger,mode,name) {
  if (panel.portraitTool) return;
  const generating = mode === 'generate';
  const service = panel.imageService;
  const doc = panel.document;
  const db = panel.db;
  const scope = panel._getActiveCharId();
  const global = scope === GLOBAL_CHAR_ID;
  const card = global ? 'global' : storyCardScope();
  const host = doc.getElementById('bam-panel');
  const siblings = [...host.children].filter(child=>!child.inert);
  const tool = doc.createElement('section');
  tool.id = 'bam-portrait-tool';
  tool.setAttribute('role','dialog');
  tool.setAttribute('aria-labelledby','bam-portrait-title');
  tool.innerHTML = `
    <div class="bam-line bam-tool-head">
      <button type="button" class="bam-back" aria-label="返回角色头像">${icon('back')}</button>
      <strong class="bam-grow" id="bam-portrait-title">${generating?'生成头像':'生图参考图'}</strong>
      <small>${global?'全局共享':'当前角色卡'}</small>
    </div>
    <div class="bam-scroll">
      <div class="bam-portrait-form">
        <label class="bam-tool-name">角色名<input type="text" maxlength="128" placeholder="填写角色姓名" autocomplete="off"></label>
        <div class="bam-current-image bam-line" hidden>
          <button type="button" class="bam-avatar-thumb" aria-label="查看参考图"><img alt=""></button>
          <div class="bam-grow"><strong></strong><small></small></div>
          <input role="switch" type="checkbox" aria-label="使用参考图" hidden>
        </div>
        ${generating ? `
          <label>头像提示词<textarea rows="4" maxlength="4000" placeholder="例如，黑色长发，浅棕眼睛，穿米白色针织衫，微笑看向镜头，柔和的窗边光线，写实摄影"></textarea></label>
          <small class="bam-tool-model"></small>` : `
          <small>上传清晰的单人照作为生图参考，不会更换聊天头像。支持 2 MB 以内的 JPG、PNG 和 WebP。</small>
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden>`}
        <button type="button" class="bam-tool-gallery">${icon('image')}从图库选择参考图</button>
        <button type="button" class="bam-tool-preview" hidden aria-label="查看大图"><img alt="预览"></button>
        <small class="bam-tool-status" role="status" aria-live="polite"></small>
      </div>
    </div>
    <div class="bam-line bam-tool-footer">
      <button type="button" class="bam-tool-reset" hidden>恢复使用头像</button>
      <button type="button" class="bam-tool-start bam-primary">${generating?'生成预览':'上传参考图'}</button>
      <button type="button" class="bam-tool-save bam-primary" hidden>${generating?'用作头像':'保存参考图'}</button>
    </div>`;
  const find = selector=>tool.querySelector(selector);
  const back = find('.bam-back');
  const input = find('input[type=text]');
  const current = find('.bam-current-image');
  const toggle = find('[role=switch]');
  const prompt = find('textarea');
  const upload = find('input[type=file]');
  const preview = find('.bam-tool-preview');
  const start = find('.bam-tool-start');
  const reset = find('.bam-tool-reset');
  const save = find('.bam-tool-save');
  const status = find('.bam-tool-status');
  input.value = name || panel.roles.current() || '';
  input.readOnly = !!name;
  if (generating) {
    const nai=service.config.api?.format==='novelai';
    if (nai) prompt.placeholder='建议用英文标签，例如 long black hair, brown eyes, white sweater, smile';
    const size = nai ? '正方形头像，透明背景取决于模型' : service.config.api?.format==='gemini' ? '正方形头像，透明效果取决于模型支持' : '1024 × 1024 透明背景';
    find('.bam-tool-model').textContent = service.config.model+' · '+size+'，生成可能消耗额度。每张都存入图库，点「用作头像」才会更换头像。';
  }
  const gallery = find('.bam-tool-gallery');
  gallery.hidden = generating && !service.config.references;
  let galleryUrl;
  let source;
  let draft;
  let request;
  let busy = false;
  const alive = ()=>tool.isConnected && panel.isOpen;
  function checkScope() {
    if (!alive() || scope !== panel._getActiveCharId() || (!global && scope !== getCurrentCharId())) {
      throw new Error('角色卡已切换，请重新打开设置');
    }
  }
  function dispose() {
    request?.abort();
    if (draft) URL.revokeObjectURL(draft.url);
    if (galleryUrl) URL.revokeObjectURL(galleryUrl);
    tool.remove();
    for (const child of siblings) child.inert = false;
    panel.portraitTool = null;
  }
  function close() {
    if (busy && !request) return;
    if (request && !doc.defaultView.confirm('正在生成，确定离开？已发出的请求可能消耗额度，生成成功后可在图库查看。')) return;
    dispose();
    if (trigger.isConnected) trigger.focus({preventScroll:true});
  }
  panel.portraitTool = {dispose,close};
  host.append(tool);
  for (const child of siblings) child.inert = true;
  back.onclick = close;
  back.focus({preventScroll:true});

  function message(text,error=false) {
    status.dataset.state = error ? 'error' : 'ok';
    status.textContent = text;
  }
  function update() {
    start.disabled = busy || (generating && (!prompt.value.trim() || !input.value.trim()));
    save.disabled = reset.disabled = toggle.disabled = gallery.disabled = busy;
    input.disabled = busy;
    if (prompt) prompt.disabled = busy;
    save.hidden = !draft;
    start.classList.toggle('bam-primary',!draft);
    reset.hidden = generating || !source?.custom || !!draft;
    start.textContent = request ? '生成中…' : generating ? (draft?'重新生成':'生成预览') : (draft?'重新选择':source?.custom?'替换参考图':'上传参考图');
  }
  async function perform(action) {
    if (busy) return;
    busy = true;
    message('');
    update();
    try {
      checkScope();
      await action();
    } catch (error) {
      if (alive()) message(generating ? imageErrorMessage(error) : error.message,true);
    } finally {
      busy = false;
      if (alive()) update();
    }
  }

  async function showDraft(blob,target,id) {
    if (blob.size > 2097152) throw new Error(id ? '已保存到图库。图片超过 2 MB，请从图库选用压缩副本。' : '图片不能超过 2 MB');
    const meta = await panel._getImageMeta(blob);
    if (!meta.width) throw new Error('图片无法解码');
    checkScope();
    if (draft) URL.revokeObjectURL(draft.url);
    draft = {blob,target,meta,url:URL.createObjectURL(blob)};
    preview.querySelector('img').src = draft.url;
    preview.hidden = false;
    input.readOnly = true;
    if (generating && !id) message('未确认保存到图库，请更新绘境服务端。仍可用作头像。',true);
    else message(generating ? '已保存到图库 · '+meta.width+' × '+meta.height+' · WebP' : '点「保存参考图」后生效。');
    preview.scrollIntoView?.({block:'nearest'});
  }
  gallery.onclick = ()=>panel.gallery.pick('选择参考图',{selected:blob=>perform(async()=>{
    if (!generating) return showDraft(blob,name);
    if (galleryUrl) URL.revokeObjectURL(galleryUrl);
    galleryUrl = URL.createObjectURL(blob);
    source = {url:galleryUrl};
    showSource('图库参考图','仅用于这次头像创作，不更换专属参考图。');
  })});
  preview.onclick = ()=>panel._openImagePreview(draft.url,draft.target);
  if (prompt) prompt.oninput = input.oninput = update;
  start.onclick = ()=>{
    if (!generating) { upload.click(); return; }
    void perform(async()=>{
      const target = name || panel.roles.canonical(input.value.trim());
      if (!target || !prompt.value.trim()) throw new Error('请填写角色名和提示词');
      request = new AbortController();
      const timer = setTimeout(()=>request.abort(new DOMException('生图等待超时','TimeoutError')),270000);
      update();
      message('正在生成，完成后自动保存到图库。');
      try {
        const {blob,id} = await service.generateAvatar(target,prompt.value,toggle.checked ? source?.url : null,request.signal,card);
        if (alive()) await showDraft(blob,target,id);
      } finally {
        clearTimeout(timer);
        request = null;
      }
    });
  };
  if (upload) upload.onchange = ()=>{
    const file = upload.files[0];
    upload.value = '';
    if (file) void perform(async()=>{
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片');
      await showDraft(file,name);
    });
  };
  async function finish(target) {
    panel._requestAvatarAssetPreviewRefresh();
    dispose();
    if (generating) panel.roles.close();
    await panel._refreshList();
    const row = panel._row(target);
    if (!row) return;
    row.querySelector('.bam-row-edit').hidden = false;
    row.querySelector('.bam-btn-actions').setAttribute('aria-expanded','true');
    row.scrollIntoView?.({block:'nearest'});
  }
  save.onclick = ()=>void perform(async()=>{
    if (!draft) return;
    const {target,blob,meta} = draft;
    const existing = await db.get(scope,target);
    checkScope();
    if (name && !existing) throw new Error('该角色已被改名或删除，请重新打开');
    if (generating) {
      if (!name && existing && !doc.defaultView.confirm('替换「'+target+'」已有的头像？')) return;
      const metadata = {...meta,fileName:target+'.webp'};
      if (existing) await db.update(scope,target,blob,metadata);
      else await db.add(scope,target,blob,metadata);
    } else await db.addMoodAvatar(scope,target,IMAGE_REFERENCE,blob,meta);
    await finish(target);
  });
  reset.onclick = ()=>void perform(async()=>{
    if (!doc.defaultView.confirm('移除「'+name+'」的专属参考图？之后将使用指定头像。')) return;
    await db.deleteMoodAvatar(scope,name,IMAGE_REFERENCE);
    await finish(name);
  });

  function showSource(label,hint) {
    current.hidden = false;
    const thumb = current.querySelector('button');
    thumb.dataset.previewSrc = source.url;
    thumb.dataset.previewTitle = name || '参考图';
    thumb.querySelector('img').src = source.url;
    current.querySelector('strong').textContent = label;
    current.querySelector('small').textContent = hint;
    toggle.hidden = !generating;
    toggle.checked = generating;
  }
  void perform(async()=>{
    if (!name) return;
    source = await assignedReference(db,scope,name);
    checkScope();
    if (!source?.url) {
      if (!generating) message('没有可用头像，暂时仅根据描述绘制。');
      return;
    }
    if (generating && !service.config.references) return;
    showSource(source.custom?'专属参考图':'当前头像',generating?'关闭后仅使用提示词。'
      : source.custom?'更换头像时仍会使用这张参考图。':'未单独设置，生图时使用此头像。');
  });
}
