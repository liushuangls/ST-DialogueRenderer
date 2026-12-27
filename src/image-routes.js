import { storyCardScope } from "./context.js?v=2.41.9";
import { naiStyleGroups } from "../server/nai-metadata.mjs?v=2.41.9";

// Each choice points to a saved API profile. URLs and credentials stay in the API editor.
export function imageProfiles(config) {
  const {api,models,styleId}=config;
  return api.formats.filter(f=>f.id===api.format ? api.hasKey : f.hasKey || f.host)
    .map(f=>f.id===api.format ? {...f,models,styleId} : f);
}

export const modelLabel=(format,model)=>(format==='gemini'?'Gemini':'OpenAI')+' · '+model;

export function bindImageRoutes(root,service,changed) {
  const doc=root.ownerDocument;
  root.innerHTML=`
    <label class="bam-toggle"><span class="bam-grow"><strong>全局 · 按 SFW / NSFW 分流</strong>
      <small>剧情 AI 逐张分类，未标注的图片需手动选择。头像可在形象设计中单独选模型。</small></span>
      <input id="bam-image-split" type="checkbox" role="switch" aria-label="按 SFW / NSFW 分流"></label>
    <div class="bam-route-choices" hidden>
      <label>SFW · 日常画面<select name="sfw"></select></label>
      <label>NSFW · 成人或敏感画面<select name="nsfw"></select></label>
      <small>自动模式按 AI 标注发送描述和适用的参考图。分类可能有误，可在编辑重绘中修改。</small>
      <small role="status"></small>
    </div>
    <details class="bam-options bam-card-routes" hidden>
      <summary><span class="bam-grow">本卡剧情配图</span><small></small></summary>
      <div class="bam-route-fields">
        <small class="bam-route-card"></small>
        <select aria-label="本卡配图方式" class="bam-route-mode">
          <option value="inherit">跟随全局</option><option value="single">固定模型或画风</option><option value="split">按 SFW / NSFW 分流</option>
        </select>
        <label>本卡模型或画风<select name="card-default"></select></label>
        <label>本卡 SFW<select name="card-sfw"></select></label>
        <label>本卡 NSFW<select name="card-nsfw"></select></label>
        <small class="bam-card-hint"></small>
      </div>
    </details>`;
  const toggle=root.querySelector('input'),choices=root.querySelector('.bam-route-choices');
  const status=root.querySelector('[role=status]');
  const selectors=[...choices.querySelectorAll('select')];
  const local=root.querySelector('.bam-card-routes'),mode=local.querySelector('.bam-route-mode');
  const fields=[...local.querySelectorAll('select[name]')];
  let card,savedMode;
  const localFields=()=>mode.value==='split' ? fields.slice(1) : mode.value==='single' ? fields.slice(0,1) : [];
  const localChanged=()=>!local.hidden && (mode.value!==savedMode || localFields().some(s=>
    s.value!==token(config.api.cardRoutes[card]?.[s.name.slice(5)])));
  // The host also supplies the resolved ID. Keep the menu selection stable across template changes.
  const follow=JSON.stringify({format:'novelai',followStyle:true});
  const token=route=>route?.followStyle ? follow : route ? JSON.stringify(route) : '';
  let config,storedTemplates,loading=false,error='',lastOptions,currentStyle;
  let draft={};
  for (const select of [...selectors,...fields]) select.onchange=()=>{draft[select.name]=select.value;};

  function show(next) {
    config=next;
    root.hidden=next.routes===undefined;
    toggle.checked=!!next.routes;
    storedTemplates=undefined;
    loading=false;
    error='';
    lastOptions=null;
    draft={sfw:token(next.routes?.sfw),nsfw:token(next.routes?.nsfw)};
    card=storyCardScope(service.getContext());
    const rule=next.api?.cardRoutes?.[card];
    local.hidden=!card || !next.api?.cardRoutes;
    mode.value=savedMode=rule?.default?'single':rule?'split':'inherit';
    local.querySelector('.bam-route-card').textContent=card.replace(/^(card|group):/,'').replace(/\.png$/i,'')+' · 仅影响剧情配图，头像仍用全局设置';
    for (const field of fields) draft[field.name]=token(rule?.[field.name.slice(5)]);
  }
  async function loadTemplates(snapshot) {
    loading=true;
    try {
      const {items}=await service.post('nai-templates',{},AbortSignal.timeout(15000));
      if (config===snapshot) storedTemplates=items;
    } catch (e) {
      if (config===snapshot) error=e.message;
    } finally {
      if (config===snapshot) {loading=false;changed();}
    }
  }
  function update(activeTemplates,activeStyleId) {
    if (root.hidden) return;
    choices.hidden=!toggle.checked;
    const visible=localFields();
    for (const field of fields) field.parentElement.hidden=!visible.includes(field);
    local.querySelector('summary small').textContent=mode.selectedOptions[0].textContent;
    local.querySelector('.bam-card-hint').textContent=visible.length?'使用已保存的接口，点「保存设置」生效。':'使用上方的全局分流设置。';
    if (!toggle.checked && !visible.length) return;
    const options=[];
    const pools=new Map();
    currentStyle=undefined;
    for (const f of imageProfiles(config)) {
      if (f.id==='novelai') {
        if (activeTemplates) storedTemplates=activeTemplates;
        if (!storedTemplates && !loading && !error) void loadTemplates(config);
        const styleId=activeTemplates ? activeStyleId : f.styleId;
        currentStyle=storedTemplates?.find(item=>item.id===styleId);
        if (config.api.followNaiStyle) options.push([follow,'跟随当前 NAI 画风']);
        if (config.api.randomNaiStyle && storedTemplates) {
          for (const group of naiStyleGroups) {
            const count=storedTemplates.filter(t=>t.randomEligible!==false && group.models.includes(t.model) && f.models.includes(t.model)).length;
            const value=token({format:f.id,randomVersion:group.version});
            pools.set(value,count);
            options.push([value,'NAI · '+group.name+(count?'':'（暂无模板）'),!count]);
          }
        }
        for (const item of storedTemplates || []) {
          options.push([token({format:f.id,styleId:item.id}),'NAI · '+item.name]);
        }
      } else {
        for (const model of f.models) {
          options.push([token({format:f.id,model}),modelLabel(f.id,model)]);
        }
      }
    }
    const signature=JSON.stringify(options);
    if (signature!==lastOptions) {
      lastOptions=signature;
      for (const select of [...selectors,...fields]) {
        select.replaceChildren();
        for (const [value,title,disabled] of [['','请选择模型或画风模板'],...options]) {
          if (select.name==='card-default' && (value===follow || pools.has(value))) continue;
          const option=doc.createElement('option');
          option.value=value;
          option.textContent=title;
          option.disabled=!!disabled;
          select.append(option);
        }
        select.value=draft[select.name];
        if (!select.value) select.value='';
      }
    }
    if (visible.length) {
      const hints=visible.map(s=>s.value===follow && currentStyle ? '跟随「'+currentStyle.name+'」' :
        pools.has(s.value) ? s.name.slice(5).toUpperCase()+' 随机池 '+pools.get(s.value)+' 个模板' : '').filter(Boolean);
      if (error || loading || hints.length) local.querySelector('.bam-card-hint').textContent=error || (loading?'正在读取画风…':hints.join(' · '));
    }
    const following=selectors.filter(s=>s.value===follow).map(s=>s.name.toUpperCase());
    const random=selectors.filter(s=>pools.has(s.value)).map(s=>s.name.toUpperCase()+'（'+pools.get(s.value)+' 个模板）');
    if (error || loading) status.textContent=error || '正在读取画风模板…';
    else if (following.length && !currentStyle) status.textContent='请先在 NovelAI 接口中选择并保存画风模板。';
    else {
      const hints=[];
      if (following.length) hints.push(following.join('、')+' 跟随「'+currentStyle.name+'」。切换画风后点「保存设置」生效。');
      if (random.length) hints.push(random.join('、')+' 按版本随机选用模板，含 Full 和 Curated。重新生成会再抽。');
      status.textContent=hints.join(' ') || '缺少选项时，请先在下方配置接口并保存。';
    }
  }
  const incomplete=s=>!s.value || s.selectedOptions[0]?.disabled || (s.value===follow && !currentStyle);
  function cardRouting() {
    if (!localChanged()) return undefined;
    const selection=mode.value==='inherit' ? null : Object.fromEntries(localFields().map(s=>[s.name.slice(5),JSON.parse(s.value)]));
    return {card,selection};
  }
  function read() {
    if (!toggle.checked) return null;
    if (selectors.some(incomplete)) return undefined;
    return Object.fromEntries(selectors.map(s=>[s.name,JSON.parse(s.value)]));
  }
  return {show,update,read,cardRouting,
    get dirty(){return !root.hidden && (localChanged() || toggle.checked!==!!config.routes ||
      toggle.checked && selectors.some(s=>s.value!==token(config.routes?.[s.name])));},
    get incomplete(){return !root.hidden && ((toggle.checked && !read()) || localFields().some(incomplete));},
  };
}
