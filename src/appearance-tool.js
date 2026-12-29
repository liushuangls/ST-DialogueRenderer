import { chosenProfile } from "./ai-connection.js?v=2.44.1";
import { getCurrentContext } from "./context.js?v=2.44.1";
import { designAppearance, designPhoto } from "./appearance-ai.js?v=2.44.1";
import { bindAppearanceTrial } from "./appearance-trial.js?v=2.44.1";
import { appearancePlan, reviewTraits } from "./appearance-review.js?v=2.44.1";
import { bindCharacterSheet } from "./character-sheet.js?v=2.44.1";
import { bindPortraitTool } from "./portrait-tool.js?v=2.44.1";
import { icon } from "./panel-view.js?v=2.44.1";

export function openAppearanceTool(panel,{name,scope,scopeLabel,card,initial,tagProfile,check:checkRole}) {
  let {tags:existing,locked,local}=tagProfile.current;
  const doc=panel.document;
  let busy=false,saving=false,proposal,trial;
  const view=panel.gallery.overlay('形象设计',()=>{
    if (saving) return false;
    if (busy) return doc.defaultView.confirm('请求还在处理，离开后可能仍会消耗额度。确定离开？');
    return !(tagsChanged() || portrait.unsaved || sheet.unsaved) || doc.defaultView.confirm('有未保存的形象调整，确定放弃？');
  });
  const {root,signal}=view;
  root.classList.add('bam-design');
  root.querySelector('.bam-gallery-position').textContent=scopeLabel;
  root.querySelector('.bam-back').setAttribute('aria-label','返回角色设置');
  root.insertAdjacentHTML('beforeend',`
    <div class="bam-design-heading">
      <div class="bam-line">
        <button type="button" class="bam-design-photo bam-role-photo" aria-label="查看当前头像">${icon('user')}<img hidden alt="当前头像"></button>
        <div class="bam-grow"><strong class="bam-design-name"></strong><small class="bam-design-state"></small></div>
      </div>
      <div class="bam-design-tabs" role="group" aria-label="形象设计内容">
        <button type="button" class="bam-design-portrait-tab" aria-controls="bam-design-portrait">头像</button>
        <button type="button" class="bam-design-sheet-tab" aria-controls="bam-design-sheet">角色设定图</button>
        <button type="button" class="bam-design-open" aria-controls="bam-design-labels">外貌档案</button>
      </div>
    </div>
    <div id="bam-design-portrait" class="bam-scroll bam-design-portrait"></div>
    <div id="bam-design-labels" class="bam-scroll bam-design-labels">
      <div class="bam-portrait-form">
        <small>英文标签仅供 NovelAI（NAI）生图使用，描述长期外貌。保存标签不会更换头像。</small>
        <label>想调整哪些特征？
          <textarea class="bam-tag-goal" rows="3" maxlength="1200" placeholder="例如，眼神柔和一点，保留原来的发色和脸型。已有标签时可留空，让 AI 诊断。"></textarea>
        </label>
        <div class="bam-tag-actions">
          <button type="button" class="bam-design-avatar">根据头像生成</button>
          <button type="button" class="bam-design-run bam-primary">AI 调整标签</button>
        </div>
        <button type="button" class="bam-use-preview" hidden>根据头像页的预览图生成</button>
        <small class="bam-design-hint"></small>
        <div class="bam-design-result" hidden>
          <div class="bam-design-readout">
            <small>调整前</small><p data-result="before"></p>
            <small>AI 诊断</small><p data-result="diagnosis"></p>
            <strong>建议形象</strong><p data-result="after"></p>
          </div>
          <div class="bam-traits" hidden></div>
          <div class="bam-trial"></div>
        </div>
        <label>NAI 英文标签<textarea class="bam-tag-content" rows="3" maxlength="600" spellcheck="false" placeholder="可根据中文要求或头像生成，也可以手动填写英文标签，用逗号分隔。"></textarea></label>
        <label class="bam-toggle"><span class="bam-grow">锁定档案，阻止剧情 AI 改写</span><input type="checkbox" role="switch"></label>
        <div class="bam-line">
          <button type="button" class="bam-design-reset">还原</button>
          <button type="button" class="bam-delete-tags bam-danger">删除档案</button>
        </div>
      </div>
    </div>
    <div id="bam-design-sheet" class="bam-scroll" hidden></div>
    <div class="bam-line bam-tool-footer">
      <small role="status" aria-live="polite" class="bam-tool-status"></small>
      <button type="button" class="bam-sheet-make bam-primary" hidden>生成设定图</button>
      <button type="button" class="bam-sheet-apply bam-primary" hidden>用作设定图</button>
      <button type="button" class="bam-stop-portraits" hidden>停止后续生成</button>
      <button type="button" class="bam-tool-start bam-primary">生成预览</button>
      <button type="button" class="bam-tool-save bam-primary" hidden>用作头像</button>
      <button type="button" class="bam-design-refine" hidden>继续调整</button>
      <button type="button" class="bam-design-apply bam-primary">保存标签</button>
    </div>`);
  const find=s=>root.querySelector(s);
  const tabs=[find('.bam-design-portrait-tab'),find('.bam-design-open'),find('.bam-design-sheet-tab')];
  const panes=tabs.map(t=>doc.getElementById(t.getAttribute('aria-controls')));
  const status=find('.bam-tool-status'),heading=find('.bam-design-heading');
  const goal=find('.bam-tag-goal'),box=find('.bam-tag-content'),run=find('.bam-design-run');
  const result=find('.bam-design-result'),accept=find('.bam-design-apply'),refine=find('.bam-design-refine');
  const choices=result.querySelector('.bam-traits');
  const lock=find('.bam-design-labels [role=switch]');
  const photo=find('.bam-design-photo'),current=photo.querySelector('img');
  const profile=chosenProfile(getCurrentContext(),panel.getSettings());
  find('.bam-design-name').textContent=name;
  find('.bam-design-hint').textContent=profile
    ? '由「'+profile.name+'」分析。根据图片生成标签时，会将所选图片发给该连接，需支持看图。'
    : '请在「渲染模块 → 全局 AI 连接」选择聊天模型，或手动编辑标签。';
  let page=initial==='tags'?1:0;
  box.value=existing;
  lock.checked=locked;
  const tagsChanged=()=>box.value.trim()!==existing || lock.checked!==locked;
  const portrait=bindPortraitTool(panel,view,{name,scope,check,perform,message,tagProfile,tagsChanged,applyTags,showCurrent(url){
    photo.disabled=!url;
    current.hidden=!url;
    photo.querySelector('svg').style.display=url?'none':'';
    if (url) current.src=url;
    else current.removeAttribute('src');
    photo.onclick=()=>url && panel._openImagePreview(url,name);
  }});
  const sheet=bindCharacterSheet(panel,view,{name,scope,card,portrait,tagProfile,check,perform,message,update});
  function message(text,error=false) {
    status.dataset.state=error?'error':'ok';
    status.textContent=text;
  }
  function update(){
    for (const [i,tab] of tabs.entries()) {
      tab.setAttribute('aria-pressed',String(i===page));
      tab.disabled=busy;
      panes[i].hidden=i!==page;
      panes[i].inert=busy;
    }
    const avatar=!!portrait.url;
    find('.bam-design-state').textContent=(avatar?(portrait.shared?'沿用全局头像':'已设置头像'):'未指定头像')+' · '+(existing?(local?'已有外貌档案':'沿用全局档案'):'尚未建档');
    run.disabled=busy || !profile;
    run.textContent=box.value.trim()?'AI 调整标签':'用描述生成';
    find('.bam-design-avatar').disabled=busy || !profile || !avatar;
    find('.bam-use-preview').hidden=!portrait.draftUrl;
    find('.bam-use-preview').disabled=!profile;
    find('.bam-delete-tags').hidden=!local;
    find('.bam-design-reset').disabled=!tagsChanged() && !proposal;
    accept.textContent=proposal?'采用并保存':'保存标签';
    accept.hidden=page!==1;
    accept.disabled=busy || !tagsChanged() || !box.value.trim() || box.value.length>600;
    refine.hidden=page!==1 || !proposal;
    refine.disabled=busy;
    portrait.refresh();
    trial?.update();
    sheet.refresh(page===2,busy);
    for (const button of root.querySelectorAll('.bam-tool-start,.bam-tool-save')) {
      if (page!==0) button.hidden=true;
      button.disabled ||= busy;
    }
    status.parentElement.hidden=!status.textContent && !status.parentElement.querySelector('button:not([hidden])');
  }
  for (const [i,tab] of tabs.entries()) tab.onclick=()=>{
    if (page===i) return;
    page=i;
    if (page===2) return perform(sheet.load);
    message('');
    update();
  };
  function check(){
    signal.throwIfAborted();
    checkRole();
  }
  async function perform(task,write=false) {
    if (busy || signal.aborted) return;
    busy=true;
    saving=write;
    message('');
    update();
    try {check();await task();}
    catch (e) {
      if (!signal.aborted) message(e.name==='TimeoutError'?'请求超时，请稍后再试。':e.message,true);
    } finally {
      busy=saving=false;
      if (!signal.aborted) update();
    }
  }
  function clearProposal(){
    proposal=null;
    result.hidden=true;
    choices.replaceChildren();
    trial?.dispose();
    trial=null;
  }
  function analyze(url) {
    return perform(async()=>{
      if (!profile || profile.id!==chosenProfile(getCurrentContext(),panel.getSettings())?.id) throw new Error('全局 AI 连接已变化，请重新打开形象设计。');
      message('正在分析形象…');
      let image;
      if (url) {
        const response=await fetch(url,{signal,credentials:'same-origin',redirect:'error'});
        if (!response.ok) throw new Error('图片读取失败，请重新选择。');
        image=await designPhoto(doc,await response.blob());
        check();
      }
      const request=goal.value.trim();
      const before=box.value.trim();
      const next=await designAppearance(getCurrentContext(),{
        profileId:profile.id,name,tags:before,image,
        goal:image?'根据提供的头像提取固定外貌。说明可见差异，保留角色身份，不建议删除看不到的特征。'+request:request,
      },AbortSignal.any([signal,AbortSignal.timeout(120000)]));
      check();
      proposal=next;
      for (const key of ['before','diagnosis','after']) find('[data-result='+key+']').textContent=next[key];
      const plan=image ? appearancePlan(before,next.tags) : null;
      box.value=plan?.merged() ?? next.tags;
      choices.hidden=!plan;
      result.hidden=false;
      goal.value='';
      goal.placeholder='继续描述想改的地方，AI 会在刚才的方案上调整。';
      if (!trial) {
        trial=bindAppearanceTrial(panel,view,{existing,name,card,portrait,perform,message});
        trial.start.onclick=()=>perform(async()=>{
          message('正在试画，请稍候…');
          await trial.draw(check);
          message('已存入头像图库。「用作头像」不会修改标签。');
        });
      }
      async function showSelection() {
        if (!box.value || box.value.length>600) {
          trial.hide();
          message(box.value?'合并后超过 600 字符，请减少勾选的特征。':'请选择需要保留的固定特征。',true);
          return;
        }
        await trial.show({...next,tags:box.value});
        message(tagsChanged()?'已整理标签，确认保存后生效。':'当前保留原档案。');
      }
      if (plan) reviewTraits(choices,plan,()=>perform(async()=>{
        box.value=plan.merged();
        await showSelection();
      }));
      await showSelection();
      if (!signal.aborted) {
        result.scrollIntoView?.({block:'start'});
      }
    });
  }
  run.onclick=()=>analyze();
  find('.bam-design-avatar').onclick=()=>analyze(portrait.url);
  find('.bam-use-preview').onclick=()=>analyze(portrait.draftUrl);
  refine.onclick=()=>{goal.focus();goal.scrollIntoView?.({block:'center'});};
  lock.onchange=update;
  box.oninput=()=>{clearProposal();message('');update();};
  function reset(){
    clearProposal();
    box.value=existing;
    lock.checked=locked;
    goal.value='';
    message('');
    update();
  }
  find('.bam-design-reset').onclick=reset;
  async function applyTags(tags,nextLock=false) {
    check();
    existing=await tagProfile.save(tags,nextLock);
    check();
    ({local,locked}=tagProfile.current);
    reset();
  }
  function save(remove) {
    return perform(async()=>{
      const tags=remove?'':box.value.trim().replace(/[\r\n，]+/g,', ');
      if (!remove && (!tags || tags.length>600 || /[|;；<>@]|\p{Script=Han}/u.test(tags))) throw new Error('请在上方用中文描述要求，让 AI 生成英文标签。');
      if (remove && !doc.defaultView.confirm('删除「'+name+'」的外貌档案？下次出镜时可以重新建立。')) return;
      await applyTags(tags,lock.checked);
      await panel._refreshList();
      message(remove?'已删除档案。':'已保存 NAI 英文标签。');
    },true);
  }
  accept.onclick=()=>save(false);
  find('.bam-delete-tags').onclick=()=>save(true);
  panel.design={refresh:update};
  signal.addEventListener('abort',()=>{panel.design=null;},{once:true});
  void perform(portrait.load);
}
