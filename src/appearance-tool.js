import { getCurrentContext } from "./context.js?v=2.39.0";
import { chosenProfile, designAppearance, designPhoto } from "./appearance-ai.js?v=2.39.0";
import { bindAppearanceTrial } from "./appearance-trial.js?v=2.39.0";
import { icon } from "./panel-view.js?v=2.39.0";

export function openAppearanceTool(panel,{name,scope,scopeLabel,existing,locked,check,apply}) {
  const doc=panel.document;
  const context=getCurrentContext();
  let busy=false,saving=false,proposal,photo;
  const view=panel.gallery.overlay('AI 形象设计',()=>{
    if (saving) return false;
    if (busy) return doc.defaultView.confirm('请求还在处理，离开后可能仍会消耗额度。确定离开？');
    return !proposal || doc.defaultView.confirm('还没采用这份方案，确定放弃？');
  });
  const {root,signal}=view;
  root.classList.add('bam-design');
  root.querySelector('.bam-gallery-position').textContent=scopeLabel;
  root.querySelector('.bam-back').setAttribute('aria-label','返回角色设置');
  const body=doc.createElement('div');
  body.className='bam-scroll';
  body.innerHTML=`
    <div class="bam-portrait-form">
      <div class="bam-line"><strong class="bam-grow bam-design-name"></strong><small class="bam-design-state"></small></div>
      <label>想调整什么？
        <textarea rows="3" maxlength="1200" placeholder="例如，眼神柔和一点，保留原来的发色和脸型。也可以留空，让 AI 先诊断。"></textarea>
      </label>
      <div class="bam-design-sources">
        <button type="button" class="bam-design-upload">${icon('upload')}上传图片</button>
        <button type="button" class="bam-design-avatar">用头像</button>
        <button type="button" class="bam-design-gallery">从图库选</button>
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
      </div>
      <div class="bam-current-image bam-line" hidden>
        <button type="button" class="bam-avatar-thumb" aria-label="放大参考图"><img alt="本次参考"></button>
        <span class="bam-grow">仅用于这次分析</span><button type="button" class="bam-design-clear">移除</button>
      </div>
      <small class="bam-design-hint"></small>
      <button type="button" class="bam-design-run bam-primary"></button>
      <div class="bam-design-result" hidden>
        <div class="bam-design-readout">
          <small>调整前</small><p data-result="before"></p>
          <small>AI 诊断</small><p data-result="diagnosis"></p>
          <strong>建议形象</strong><p data-result="after"></p>
        </div>
        <details class="bam-options bam-design-tags">
          <summary>查看英文标签</summary>
          <small>原档案</small><p data-result="original"></p>
          <small>新方案</small><p data-result="tags"></p>
        </details>
        <div class="bam-trial"></div>
        <label class="bam-toggle"><span class="bam-grow">锁定档案，阻止剧情 AI 改写</span><input type="checkbox" role="switch"></label>
      </div>
    </div>`;
  const footer=doc.createElement('div');
  footer.className='bam-line bam-tool-footer';
  footer.innerHTML=`<small role="status" aria-live="polite" class="bam-tool-status"></small>
    <button type="button" class="bam-design-refine" hidden>继续调整</button>
    <button type="button" class="bam-design-apply bam-primary" hidden>采用并保存</button>`;
  root.append(body,footer);
  const find=s=>root.querySelector(s);
  const goal=find('textarea'),upload=find('input[type=file]');
  const source=find('.bam-current-image'),run=find('.bam-design-run'),status=find('[role=status]');
  const result=find('.bam-design-result'),accept=find('.bam-design-apply'),refine=find('.bam-design-refine');
  const trial=bindAppearanceTrial(panel,view,existing);
  const lock=find('[role=switch]');
  lock.checked=locked;
  find('.bam-design-name').textContent=name;
  find('.bam-design-state').textContent=existing?'已有外貌档案':'新建外貌档案';
  const profile=chosenProfile(context,panel.getSettings());
  find('.bam-design-hint').textContent=profile
    ? '点击下方按钮才会将角色名、标签、要求和所选图片发给「'+profile.name+'」，可能消耗模型额度。看图需支持视觉的模型。'
    : '请在「渲染模块 → 全局 AI 连接」选择可用的插头连接。';
  function message(text,error=false) {
    status.dataset.state=error?'error':'ok';
    status.textContent=text;
    footer.hidden=!proposal && !text;
  }
  function update() {
    body.inert=busy;
    body.setAttribute('aria-busy',String(busy));
    run.disabled=busy || !profile;
    run.textContent=photo?'分析图片并优化':proposal?'按新要求优化':existing?'诊断并优化':'生成形象方案';
    refine.hidden=accept.hidden=!proposal;
    refine.disabled=accept.disabled=busy;
    footer.hidden=!proposal && !status.textContent;
  }
  async function perform(task) {
    if (busy || signal.aborted) return;
    busy=true;
    message('');
    update();
    try {
      check();
      await task();
    } catch (e) {
      if (!signal.aborted) message(e.name==='TimeoutError'?'请求超时，请稍后再试。':e.message,true);
    } finally {
      busy=false;
      if (!signal.aborted) update();
    }
  }
  function setPhoto(data) {
    photo=data;
    source.hidden=!data;
    if (data) source.querySelector('img').src=data;
    else source.querySelector('img').removeAttribute('src');
    update();
  }
  async function readPhoto(blob) {
    const data=await designPhoto(doc,blob);
    if (!signal.aborted) setPhoto(data);
  }
  find('.bam-design-upload').onclick=()=>upload.click();
  upload.onchange=()=>{
    const file=upload.files?.[0];
    upload.value='';
    if (file) void perform(()=>readPhoto(file));
  };
  find('.bam-design-gallery').onclick=()=>panel.gallery.pick('选择形象参考图',{selected:blob=>perform(()=>readPhoto(blob))});
  find('.bam-design-avatar').onclick=()=>perform(async()=>{
    const url=await panel.db.getBlobUrl(scope,name);
    if (!url) throw new Error('当前分区没有为此角色指定头像。请上传图片或从图库选择。');
    const response=await fetch(url,{signal,credentials:'same-origin',redirect:'error'});
    if (!response.ok) throw new Error('头像读取失败，请重新选择。');
    await readPhoto(await response.blob());
  });
  find('.bam-design-clear').onclick=()=>setPhoto(null);
  find('.bam-avatar-thumb').onclick=()=>panel._openImagePreview(photo,name);
  run.onclick=()=>perform(async()=>{
    const tags=proposal?.tags ?? existing;
    if (profile.id!==chosenProfile(getCurrentContext(),panel.getSettings())?.id) throw new Error('全局 AI 连接已变化，请重新打开形象设计。');
    message('正在分析形象…');
    const next=await designAppearance(getCurrentContext(),{
      profileId:profile.id,name,tags,goal:goal.value.trim(),image:photo,
    },AbortSignal.any([signal,AbortSignal.timeout(120000)]));
    signal.throwIfAborted();
    check();
    proposal=next;
    for (const key of ['before','diagnosis','after','tags']) find('[data-result='+key+']').textContent=next[key];
    find('[data-result=original]').textContent=existing || '未设置';
    result.hidden=false;
    message('');
    goal.value='';
    goal.placeholder='继续描述想改的地方，AI 会在刚才的方案上调整。';
    update();
    await trial.show(next);
    if (!signal.aborted) result.scrollIntoView?.({block:'start'});
  });
  refine.onclick=()=>{goal.focus();goal.scrollIntoView?.({block:'center'});};
  trial.start.onclick=()=>perform(async()=>{
    message('正在试画，请稍候…');
    await trial.draw(check);
    message('点图片可放大查看。');
  });
  accept.onclick=()=>perform(async()=>{
    if (!proposal) return;
    saving=true;
    try {
      await apply(proposal.tags,lock.checked);
      view.close();
    } finally {saving=false;}
  });
  update();
}
