import { defaultNegative, negativeLimit, naiStyleGroup } from "../server/nai-metadata.mjs?v=2.42.1";
import { storyDraft } from "./story-generation.js?v=2.42.1";
import { frameFor } from "./appearance.js?v=2.42.1";
import { storyCardScope } from "./context.js?v=2.42.1";
import { usesNai } from "./modules.js?v=2.42.1";

const frames=[
  ['portrait','竖图','832 × 1216','2:3'],
  ['square','方图','1024 × 1024','1:1'],
  ['landscape','横图','1216 × 832','3:2'],
];

// Work on a private draft. Returning null never posts a generation job or edits chat text.
export async function editImage(doc,service,item,signal) {
  const config=service.storyConfig(item.card);
  const {api,styleId,references,routes}=config;
  const hasNai=usesNai(config);
  const templates=hasNai ? (await service.post('nai-templates',{},AbortSignal.timeout(15000))).items : [];
  if (signal.aborted) return null;
  if (hasNai && !templates.length) throw new Error('请先在图库保存画风模板');
  const dialog=doc.createElement('dialog');
  dialog.className='bd-redraw';
  if (doc.querySelector('#bam-container[data-theme=dark]') || doc.querySelector('.bd-content[data-bd-color-mode=dark]')) dialog.classList.add('bd-redraw-dark');
  dialog.setAttribute('aria-label','编辑重绘');
  dialog.innerHTML=`
    <header><strong>编辑重绘</strong><button type="button" aria-label="关闭">×</button></header>
    <section>
      <label>图片分类<select class="bd-redraw-rating"><option value="">请选择 SFW 或 NSFW</option></select></label>
      <label>画面描述<textarea class="bd-redraw-description" rows="3" maxlength="16000"></textarea></label>
      <fieldset><legend>画幅</legend><div class="bd-frames"></div></fieldset>
      <div class="bd-redraw-nai">
        <label>画风模板<select></select></label>
        <label class="bd-redraw-appearance" hidden>人物外貌<select><option value="latest">最新外貌档案</option><option value="saved">沿用原图外貌</option></select></label>
        <div class="bd-redraw-tags"></div>
        <small>场景用构图标签和英文短句，人物用标签写外貌、衣着和关键动作。已填场景提示词时，只改中文图注不会改变画面。</small>
        <label>负面提示词（UC）<textarea class="bd-redraw-negative" rows="3"></textarea></label>
        <label>Seed（留空随机）<span class="bd-redraw-seed">
          <input type="text" inputmode="numeric" maxlength="10" placeholder="随机">
          <button type="button">沿用原图</button></span></label>
      </div>
      <small class="bd-redraw-ref"></small>
    </section>
    <footer><small role="status"></small><button type="button" class="bd-redraw-submit">确认生成</button></footer>`;
  const find=s=>dialog.querySelector(s);
  const rating=find('.bd-redraw-rating');
  const submit=find('.bd-redraw-submit');
  const target=()=>routes ? routes[rating.value] : {format:api?.format,styleId};
  if (routes) {
    for (const [value,route] of Object.entries(routes)) {
      const option=doc.createElement('option');
      option.value=value;
      const style=naiStyleGroup(route.randomVersion) || templates.find(t=>t.id===route.styleId);
      option.textContent=value.toUpperCase()+' · '+(style?'NAI / '+style.name+(route.followStyle?'（跟随）':''):route.model);
      rating.append(option);
    }
    rating.value=item.rating || '';
    submit.disabled=!rating.value;
  } else rating.parentElement.remove();
  let nai=target()?.format==='novelai';
  const description=find('textarea');
  description.value=item.description;
  let frame=frameFor({...item,text:item.description});
  const group=find('.bd-frames');
  for (const [id,label,dimensions,ratio] of frames) {
    const option=doc.createElement('button');
    option.type='button';
    option.value=id;
    option.innerHTML='<i></i><b>'+label+'</b><small>'+(nai?dimensions:ratio)+'</small>';
    option.setAttribute('aria-pressed',String(frame===id));
    option.onclick=()=>{
      frame=id;
      for (const b of group.children) b.setAttribute('aria-pressed',String(b===option));
    };
    group.append(option);
  }
  const select=find('.bd-redraw-nai select'),negative=find('.bd-redraw-negative'),seed=find('input');
  const tagInputs=[];
  const inherit=doc.createElement('option');
  inherit.value='';
  inherit.textContent='沿用分类分流设置';
  if (!hasNai) find('.bd-redraw-nai').remove();
  else {
    if (Object.values(routes || {}).some(r=>r.randomVersion)) select.append(inherit);
    for (const t of templates) {
      const option=doc.createElement('option');
      option.value=t.id;
      option.textContent=t.name+' · '+t.model.replace('nai-diffusion-','V').replace('4-5','4.5').replace('-',' ');
      select.append(option);
    }
    const original=templates.find(t=>t.id===item.styleId) ||
      templates.find(t=>!item.styleId && t.name===item.styleName && t.model===item.model);
    const route=target();
    const current=templates.find(t=>t.id===route?.styleId);
    const initial=route?.followStyle ? current : original || current ||
      templates.find(t=>routes && Object.values(routes).some(r=>r.styleId===t.id));
    if (nai && !initial && !route?.randomVersion) throw new Error('画风模板已变化，请刷新图库');
    inherit.hidden=!route?.randomVersion;
    select.value=route?.randomVersion ? '' : initial?.id ?? '';
    negative.maxLength=negativeLimit;
    const drafts=new Map();
    if (original && item.negative!=null) drafts.set(original.id,item.negative);
    else if (initial && !route?.followStyle && !route?.randomVersion && item.negative!=null) drafts.set(initial.id,item.negative);
    let active;
    select.onchange=()=>{
      if (active) drafts.set(active,negative.value);
      active=select.value || rating.value;
      negative.placeholder=select.value ? '' : '留空使用抽中模板的负面提示词，也可以为本图单独填写。';
      negative.value=drafts.get(active) ?? (select.value ? templates.find(t=>t.id===active)?.negative ?? defaultNegative : '');
    };
    select.onchange();
    const latest=storyDraft(service,item).naiTags;
    const appearance=find('.bd-redraw-appearance');
    if (item.version && !item.edited && JSON.stringify(latest)!==JSON.stringify(item.naiTags)) {
      appearance.hidden=false;
      const pick=appearance.querySelector('select');
      const versions={latest,saved:item.naiTags};
      let current='latest';
      pick.onchange=()=>{
        versions[current]=tagInputs.map(field=>field.value);
        current=pick.value;
        tagInputs.forEach((field,i)=>{if (i) field.value=versions[current]?.[i] || '';});
      };
    }
    for (const [i,name] of ['场景',...item.participants].entries()) {
      const label=doc.createElement('label');
      label.textContent=i===0?'场景提示词':name+'标签';
      const field=doc.createElement('textarea');
      field.rows=i===0?4:2;
      field.spellcheck=false;
      field.value=latest?.[i] || '';
      label.append(field);
      find('.bd-redraw-tags').append(label);
      tagInputs.push(field);
    }
    if (item.participants.length>1) {
      const tip=doc.createElement('small');
      tip.textContent='分开站位时可在每人的标签末尾加 , pos:30/50，表示距左 30%、距上 50%。不填则自由构图。绘境会自动排除其他角色冲突的外貌标签。';
      find('.bd-redraw-tags').append(tip);
    }
    const reuse=find('.bd-redraw-seed button');
    reuse.disabled=!Number.isInteger(item.seed);
    if (reuse.disabled) reuse.textContent='未记录';
    reuse.onclick=()=>{seed.value=String(item.seed);};
    find('.bd-redraw-nai').hidden=!nai;
  }
  rating.onchange=()=>{
    const route=target();
    submit.disabled=!route;
    nai=route?.format==='novelai';
    if (hasNai) find('.bd-redraw-nai').hidden=!nai;
    if (nai) {
      inherit.hidden=!route.randomVersion;
      select.value=route.randomVersion ? '' : route.styleId;
      if (!select.value && !route.randomVersion) {submit.disabled=true;return;}
      select.onchange();
    }
    for (const [i,button] of [...group.children].entries()) button.querySelector('small').textContent=frames[i][nai?2:3];
  };
  const ref=find('.bd-redraw-ref');
  ref.hidden=!references || !item.participants.length || !!item.card && item.card===storyCardScope(service.getContext());
  ref.textContent='当前角色卡与原图不同，本次不使用参考图。';
  const status=find('[role=status]');
  status.textContent=(item.version?'原图保留在图库。':'')+'仅本张生效，生成可能消耗额度。';
  const win=doc.defaultView,viewport=win.visualViewport;
  const layout=()=>{
    const w=viewport?.width || win.innerWidth,h=viewport?.height || win.innerHeight;
    dialog.style.width=Math.min(540,w-24)+'px';
    dialog.style.maxHeight=Math.max(160,h-24)+'px';
    dialog.style.left=((viewport?.offsetLeft || 0)+w/2)+'px';
    dialog.style.top=((viewport?.offsetTop || 0)+h/2)+'px';
    const focus=doc.activeElement;
    if (dialog.contains(focus) && focus.matches('textarea,input,select')) focus.scrollIntoView?.({block:'nearest'});
  };
  return new Promise(resolve=>{
    const exit=value=>{
      win.removeEventListener('resize',layout);
      viewport?.removeEventListener('resize',layout);
      viewport?.removeEventListener('scroll',layout);
      signal.removeEventListener('abort',cancel);
      dialog.remove();
      resolve(value);
    };
    const cancel=()=>exit(null);
    signal.addEventListener('abort',cancel,{once:true});
    dialog.oncancel=cancel;
    dialog.onclose=cancel;
    dialog.onkeydown=event=>event.stopPropagation();
    find('header button').onclick=cancel;
    submit.onclick=()=>{
      if (!target()) return;
      const result={description:description.value.trim(),frame,edited:true,format:target().format};
      if (routes) result.rating=rating.value;
      status.classList.add('bd-error');
      if (api?.revision!==service.config.api?.revision) {status.textContent='设置已变更，请重新打开编辑器';return;}
      if (!result.description) {status.textContent='请填写画面描述';return;}
      if (nai) {
        const tags=tagInputs.map(field=>field.value.trim());
        while (tags.length && !tags.at(-1)) tags.pop();
        if (tags.some(t=>!t) || tags.join('').length>8000) {
          status.textContent='请按顺序填写场景提示词和人物标签，合计不超过 8000 字';return;
        }
        const number=seed.value.trim();
        if (number && (!/^\d+$/.test(number) || Number(number)>0xffffffff)) {
          status.textContent='Seed 应为 0 至 4294967295 的整数';return;
        }
        result.naiTags=tags.length?tags:undefined;
        result.sourceTags=undefined;
        if (select.value) result.styleId=select.value;
        if (select.value || negative.value.trim()) result.negative=negative.value;
        if (number) result.seed=Number(number);
      }
      exit(result);
    };
    doc.body.append(dialog);
    layout();
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open','');
    win.addEventListener('resize',layout);
    viewport?.addEventListener('resize',layout);
    viewport?.addEventListener('scroll',layout);
  });
}
