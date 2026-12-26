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
    <label class="bam-toggle"><span class="bam-grow"><strong>按 SFW / NSFW 分流</strong>
      <small>剧情 AI 逐张分类，未标注的图片需手动选择。头像可在形象设计中单独选模型。</small></span>
      <input id="bam-image-split" type="checkbox" role="switch" aria-label="按 SFW / NSFW 分流"></label>
    <div class="bam-route-choices" hidden>
      <label>SFW · 日常画面<select name="sfw"></select></label>
      <label>NSFW · 成人或敏感画面<select name="nsfw"></select></label>
      <small>自动模式按 AI 标注发送描述和适用的参考图。分类可能有误，可在编辑重绘中修改。</small>
      <small role="status"></small>
    </div>`;
  const toggle=root.querySelector('input'),choices=root.querySelector('.bam-route-choices');
  const status=root.querySelector('[role=status]');
  const selectors=[...root.querySelectorAll('select')];
  // The host also supplies the resolved ID. Keep the menu selection stable across template changes.
  const follow=JSON.stringify({format:'novelai',followStyle:true});
  const token=route=>route?.followStyle ? follow : route ? JSON.stringify(route) : '';
  let config,storedTemplates,loading=false,error='',lastOptions,currentStyle;
  let draft={};
  for (const select of selectors) select.onchange=()=>{draft[select.name]=select.value;};

  function show(next) {
    config=next;
    root.hidden=next.routes===undefined;
    toggle.checked=!!next.routes;
    storedTemplates=undefined;
    loading=false;
    error='';
    lastOptions=null;
    draft={sfw:token(next.routes?.sfw),nsfw:token(next.routes?.nsfw)};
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
    if (!toggle.checked) return;
    const options=[];
    currentStyle=undefined;
    for (const f of imageProfiles(config)) {
      if (f.id==='novelai') {
        if (activeTemplates) storedTemplates=activeTemplates;
        if (!storedTemplates && !loading && !error) void loadTemplates(config);
        const styleId=activeTemplates ? activeStyleId : f.styleId;
        currentStyle=storedTemplates?.find(item=>item.id===styleId);
        if (config.api.followNaiStyle) options.push([follow,'跟随当前 NAI 画风']);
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
      for (const select of selectors) {
        select.replaceChildren();
        for (const [value,title] of [['','请选择模型或画风模板'],...options]) {
          const option=doc.createElement('option');
          option.value=value;
          option.textContent=title;
          select.append(option);
        }
        select.value=draft[select.name];
        if (!select.value) select.value='';
      }
    }
    const following=selectors.filter(s=>s.value===follow).map(s=>s.name.toUpperCase());
    if (error || loading) status.textContent=error || '正在读取画风模板…';
    else if (!following.length) status.textContent='缺少选项时，请先在下方配置接口并保存。';
    else if (!currentStyle) status.textContent='请先在 NovelAI 接口中选择并保存画风模板。';
    else status.textContent=following.join('、')+' 跟随「'+currentStyle.name+'」。切换画风后点「保存设置」生效。';
  }
  function read() {
    if (!toggle.checked) return null;
    if (selectors.some(s=>!s.value || (s.value===follow && !currentStyle))) return undefined;
    return Object.fromEntries(selectors.map(s=>[s.name,JSON.parse(s.value)]));
  }
  return {show,update,read,
    get dirty(){return !root.hidden && (toggle.checked!==!!config.routes ||
      toggle.checked && selectors.some(s=>s.value!==token(config.routes?.[s.name])));},
    get incomplete(){return !root.hidden && toggle.checked && !read();},
  };
}
