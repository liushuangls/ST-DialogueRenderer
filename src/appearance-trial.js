import { imageErrorMessage, imageReference } from "./image-service.js?v=2.44.1";

export function bindAppearanceTrial(panel,view,{existing,name,card,portrait,perform,message}) {
  const {root,signal}=view;
  const service=panel.imageService;
  const doc=panel.document;
  const section=root.querySelector('.bam-trial');
  section.innerHTML=`
    <div class="bam-list-head"><strong>NAI 标签试画</strong><small class="bam-trial-seed"></small></div>
    <div class="bam-trial-options">
      <label>画风模板<select></select></label>
      <label class="bam-toggle bam-trial-reference">
        <img hidden alt="">
        <span class="bam-grow"><strong>参考原头像</strong><small></small></span>
        <input type="checkbox" role="switch" aria-label="试画使用人物参考图">
      </label>
      <small class="bam-trial-summary"></small>
      <small class="bam-trial-cost"></small>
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
  const ref=section.querySelector('.bam-trial-reference');
  const toggle=ref.querySelector('input'),thumb=ref.querySelector('img');
  const summary=section.querySelector('.bam-trial-summary'),cost=section.querySelector('.bam-trial-cost');
  let styles,seed,design,revision,reference,adopted;
  let preferReference=true;
  const slots=[...(existing?[{title:'原档案',trial:'original',tags:existing}]:[]),{title:'新方案',trial:'proposal'}];
  for (const slot of slots) {
    const tile=doc.createElement('div');
    tile.hidden=true;
    const button=doc.createElement('button');
    button.type='button';
    button.className='bam-trial-image';
    const image=doc.createElement('img');
    image.alt='';
    button.append(image,slot.title);
    button.onclick=()=>panel._openImagePreview(slot.url,slot.title);
    const use=doc.createElement('button');
    use.type='button';
    use.className='bam-trial-use';
    use.setAttribute('aria-label','将'+slot.title+'试画用作头像');
    use.onclick=()=>perform(async()=>{
      if (!slot.blob) return;
      await portrait.adoptTrial(slot.blob);
      adopted=slot.blob;
      update();
      message('已将「'+slot.title+'」试画用作头像，外貌档案未更改。');
    },true);
    tile.append(button,use);
    results.append(tile);
    Object.assign(slot,{tile,image,use});
  }
  function clear(slot) {
    if (slot.url) URL.revokeObjectURL(slot.url);
    if (adopted===slot.blob) adopted=null;
    slot.blob=null;
    slot.url=null;
    slot.image.removeAttribute('src');
    slot.tile.hidden=true;
  }
  function dispose() {
    slots.forEach(clear);
    reference=null;
    signal.removeEventListener('abort',dispose);
  }
  signal.addEventListener('abort',dispose,{once:true});
  const activeSlots=()=>existing && design?.tags===existing ? slots.slice(0,1) : slots;
  const currentReference=()=>preferReference && service.config.references && portrait.savedReference?.url
    ? portrait.savedReference : null;
  function update() {
    if (controls.hidden) return;
    const cfg=service.config,source=portrait.savedReference;
    const template=styles.find(t=>t.id===select.value);
    const v5=template?.model.startsWith('nai-diffusion-5-');
    const selected=currentReference();
    const enabled=!!selected;
    toggle.checked=enabled;
    toggle.disabled=!cfg.references || !source?.url;
    thumb.hidden=!source?.url;
    if (source?.url) thumb.src=source.url;
    else thumb.removeAttribute('src');
    ref.querySelector('strong').textContent=source?.custom?'参考专属图':'参考原头像';
    const strength={free:'自由',balanced:'均衡',strict:'严格'}[cfg.naiStrength] || '均衡';
    ref.querySelector('small').textContent=!cfg.references?'全局人物参考已关闭 · 仅用标签':
      !source?.url?'没有可用头像 · 仅用标签':!enabled?'仅用标签，不发送图片':
      '强度 · '+strength+(v5 && cfg.naiSameOutfit?' · 优先沿用服装':'');
    label.textContent='Seed '+seed;
    const active=activeSlots();
    // Keep completed results available for selection. Never reuse their baseline
    // for a different source after the user replaces a saved portrait.
    if (active.some(s=>!s.url) && reference?.url!==selected?.url) {
      slots.forEach(clear);
      reference=null;
    }
    const count=active.filter(s=>!s.url).length;
    summary.textContent=(active.length>1?'同一种子与构图，只对比外貌标签。':'')+
      (v5?'V5 · 正方形头像，要求透明背景。':'V4.5 · 正方形头像，使用简洁白底。');
    cost.textContent=count?(enabled?'本次参考图额外消耗 '+(5*count)+' Anlas。':'')+'试画将保存到头像图库。':'试画已入库，点图可放大。';
    start.textContent=count?'试画 '+count+' 张':'试画完成';
    start.disabled=!count || !template || cfg.mode==='off' || cfg.api?.revision!==revision;
    if (cfg.api?.revision!==revision) status.textContent='生图设置已变化，请重新确认方案。';
    results.hidden=count===active.length;
    for (const slot of slots) {
      slot.use.disabled=!!slot.blob && slot.blob===adopted;
      slot.use.textContent=slot.use.disabled?'当前头像':'用作头像';
    }
  }
  function reset() {
    slots.forEach(clear);
    reference=null;
    status.textContent='';
    update();
  }
  toggle.onchange=()=>{
    preferReference=toggle.checked;
    reset();
    message('');
  };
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
    results.hidden=true;
    if (cfg.mode==='off' || !(cfg.api?.format==='novelai' || nai?.hasKey || nai?.host)) {
      status.textContent='试画需在图库中配置 NovelAI 并开启生图。仍可直接采用方案。';
      return;
    }
    if (!cfg.api.trialPortrait) {
      status.textContent='请更新绘境服务端后再试画，以便使用头像参考和新构图。';
      return;
    }
    const subjectChanged=design && design.subject!==next.subject;
    design=next;
    slots.at(-1).tags=next.tags;
    clear(slots.at(-1));
    if (subjectChanged || reference?.url!==currentReference()?.url) reset();
    status.textContent='';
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
    const source=currentReference();
    const verify=()=>{
      check();
      if (revision!==service.config.api?.revision || service.config.mode==='off' ||
          source?.url!==currentReference()?.url) throw new Error('生图设置或参考图已变化，请重新确认。');
    };
    verify();
    if (source && !reference) {
      status.textContent='正在读取人物参考图…';
      const data=await imageReference(source.url,name,AbortSignal.any([signal,AbortSignal.timeout(15000)]),source.custom?'custom':'avatar');
      verify();
      reference={url:source.url,data};
    }
    const references=source?[reference.data]:[];
    // Keep a successful baseline available for retries and further refinements.
    for (const slot of activeSlots()) {
      if (slot.url) continue;
      verify();
      const active='正在试画'+slot.title+'…';
      status.textContent=active;
      const {blob,id,version}=await service.previewImage('appearance-preview',{revision,styleId:template.id,styleRevision:template.revision,
        card,name,trial:slot.trial,seed,subject:design.subject,tags:slot.tags,references},signal,text=>{status.textContent=text;},active);
      signal.throwIfAborted();
      if (!id || !version) throw new Error('未确认试画入库，请先检查图库。');
      slot.blob=blob;
      slot.url=URL.createObjectURL(blob);
      slot.image.src=slot.url;
      slot.tile.hidden=false;
      update();
      results.scrollIntoView?.({block:'center'});
    }
  }
  return {start,dispose,update,hide(){reset();controls.hidden=true;},draw:async check=>{
    try {await draw(check);}
    finally {if (!signal.aborted) {status.textContent='';update();}}
  },show:next=>show(next).catch(e=>{
    if (!signal.aborted) status.textContent='试画暂不可用。'+imageErrorMessage(e);
  })};
}
