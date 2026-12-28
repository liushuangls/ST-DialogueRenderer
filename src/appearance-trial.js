import { imageErrorMessage } from "./image-service.js?v=2.42.2";

export function bindAppearanceTrial(panel,view,{existing,name,card}) {
  const {root,signal}=view;
  const service=panel.imageService;
  const doc=panel.document;
  const section=root.querySelector('.bam-trial');
  section.innerHTML=`
    <div class="bam-list-head"><strong>NAI 标签试画</strong><small class="bam-trial-seed"></small></div>
    <div class="bam-trial-options">
      <label>画风模板<select></select></label>
      <small>只测试外貌标签，不发送头像。对比时固定画风、种子和构图，统一穿圆领衫。想保留原图长相和装扮，请点「返回头像」→「参考图片」。</small>
      <small>试画会存入「图库 → 生成头像」，可能消耗 Anlas。</small>
      <div class="bam-line">
        <button type="button" class="bam-trial-seed-change">换种子</button>
        <button type="button" class="bam-trial-start bam-grow"></button>
      </div>
    </div>
    <small role="status"></small>
    <div class="bam-trial-results" hidden></div>`;
  const select=section.querySelector('select');
  const controls=section.querySelector('.bam-trial-options');
  const label=section.querySelector('.bam-trial-seed');
  const start=section.querySelector('.bam-trial-start');
  const change=section.querySelector('.bam-trial-seed-change');
  const status=section.querySelector('[role=status]');
  const results=section.querySelector('.bam-trial-results');
  let styles,seed,design,revision;
  const slots=[...(existing?[{title:'原档案',trial:'original',tags:existing}]:[]),{title:'新方案',trial:'proposal'}];
  for (const slot of slots) {
    const button=doc.createElement('button');
    button.type='button';
    button.hidden=true;
    const image=doc.createElement('img');
    image.alt=slot.title;
    button.append(image,slot.title);
    button.onclick=()=>panel._openImagePreview(slot.url,slot.title);
    results.append(button);
    Object.assign(slot,{button,image});
  }
  function clear(slot) {
    if (slot.url) URL.revokeObjectURL(slot.url);
    slot.url=null;
    slot.image.removeAttribute('src');
    slot.button.hidden=true;
  }
  function dispose() {
    slots.forEach(clear);
    signal.removeEventListener('abort',dispose);
  }
  signal.addEventListener('abort',dispose,{once:true});
  function update() {
    label.textContent='Seed '+seed;
    const count=slots.filter(s=>!s.url).length;
    start.textContent=count?'试画 '+count+' 张':'试画完成';
    start.disabled=!count || !select.value;
    results.hidden=count===slots.length;
  }
  function reset() {
    slots.forEach(clear);
    status.textContent='';
    update();
  }
  function newSeed() {
    seed=crypto.getRandomValues(new Uint32Array(1))[0];
    reset();
  }
  select.onchange=reset;
  change.onclick=newSeed;
  async function show(next) {
    const cfg=service.config;
    const nai=cfg.api?.formats?.find(f=>f.id==='novelai');
    controls.hidden=true;
    if (cfg.mode==='off' || !(cfg.api?.format==='novelai' || nai?.hasKey || nai?.host)) {
      status.textContent='试画需在图库中配置 NovelAI 并开启生图。仍可直接采用方案。';
      return;
    }
    if (!cfg.api.trialGallery) {
      status.textContent='请更新绘境服务端后再试画，以便自动保存到图库。';
      return;
    }
    const subjectChanged=design && design.subject!==next.subject;
    design=next;
    slots.at(-1).tags=next.tags;
    clear(slots.at(-1));
    if (subjectChanged) slots.forEach(clear);
    status.textContent='';
    if (existing===next.tags) {
      reset();
      status.textContent='外貌标签没有变化，无需重复试画。';
      return;
    }
    if (!styles || revision!==cfg.api.revision) {
      status.textContent='读取试画模板…';
      const data=await service.post('nai-templates',{},AbortSignal.any([signal,AbortSignal.timeout(15000)]));
      signal.throwIfAborted();
      styles=data.items;
      revision=cfg.api.revision;
      const pinned=panel.getSettings().portraitStyleId;
      const preferred=styles.some(t=>t.id===pinned) ? pinned :
        cfg.styleId || Object.values(cfg.routes || {}).find(r=>r.format==='novelai')?.styleId || nai?.styleId;
      select.replaceChildren();
      for (const t of styles) {
        const option=doc.createElement('option');
        option.textContent=t.name+' · '+t.model.replace('nai-diffusion-','V').replace('4-5','4.5').replace('-',' ');
        option.value=t.id;
        select.append(option);
      }
      if (styles.some(t=>t.id===preferred)) select.value=preferred;
      newSeed();
    }
    if (!styles.length) {status.textContent='请先在图库保存 NAI 画风模板。';return;}
    controls.hidden=false;
    update();
  }
  async function draw(check) {
    const template=styles.find(t=>t.id===select.value);
    if (!template) throw new Error('请选择画风模板');
    // Keep a successful baseline available for retries and further refinements.
    for (const slot of slots) {
      if (slot.url) continue;
      check();
      const active='正在试画'+slot.title+'…';
      status.textContent=active;
      const {blob,id,version}=await service.previewImage('appearance-preview',{revision,styleId:template.id,styleRevision:template.revision,
        card,name,trial:slot.trial,seed,subject:design.subject,tags:slot.tags},signal,text=>{status.textContent=text;},active);
      signal.throwIfAborted();
      if (!id || !version) throw new Error('未确认试画入库，请先检查图库。');
      slot.url=URL.createObjectURL(blob);
      slot.image.src=slot.url;
      slot.button.hidden=false;
      update();
      results.scrollIntoView?.({block:'nearest'});
    }
  }
  return {start,dispose,draw:async check=>{
    try {await draw(check);}
    finally {if (!signal.aborted) {status.textContent='';update();}}
  },show:next=>show(next).catch(e=>{
    if (!signal.aborted) status.textContent='试画暂不可用。'+imageErrorMessage(e);
  })};
}
