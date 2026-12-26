// Each choice points to a saved API profile. URLs and credentials stay in the API editor.
export function bindImageRoutes(root,service,changed) {
  const doc=root.ownerDocument;
  root.innerHTML=`
    <label class="bam-toggle"><span class="bam-grow"><strong>按 SFW / NSFW 分流</strong>
      <small>剧情 AI 逐张分类，未标注的图片需手动选择。头像沿用默认接口。</small></span>
      <input id="bam-image-split" type="checkbox" role="switch" aria-label="按 SFW / NSFW 分流"></label>
    <div class="bam-route-choices" hidden>
      <label>SFW · 日常画面<select name="sfw"></select></label>
      <label>NSFW · 成人或敏感画面<select name="nsfw"></select></label>
      <small>这里单独选择已保存的模型或画风。下方默认接口继续用于头像。自动模式按 AI 标注发送描述和适用的参考图，分类可能有误，可在编辑重绘中修改。</small>
      <small role="status"></small>
    </div>`;
  const toggle=root.querySelector('input'),choices=root.querySelector('.bam-route-choices');
  const status=root.querySelector('[role=status]');
  const selectors=[...root.querySelectorAll('select')];
  const token=route=>route ? JSON.stringify(route) : '';
  let config,storedTemplates,loading=false,error='',lastOptions;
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
  function update(activeTemplates) {
    if (root.hidden) return;
    choices.hidden=!toggle.checked;
    if (!toggle.checked) return;
    const options=[];
    for (const f of config.api.formats) {
      const current=f.id===config.api.format;
      if (!(current ? config.api.hasKey : f.hasKey || f.host)) continue;
      if (f.id==='novelai') {
        if (activeTemplates) storedTemplates=activeTemplates;
        if (!storedTemplates && !loading && !error) void loadTemplates(config);
        for (const item of storedTemplates || []) {
          options.push([token({format:f.id,styleId:item.id}),'NAI · '+item.name]);
        }
      } else {
        for (const model of current ? config.models : f.models) {
          options.push([token({format:f.id,model}),(f.id==='gemini'?'Gemini':'OpenAI')+' · '+model]);
        }
      }
    }
    status.textContent=error || (loading?'正在读取画风模板…':'缺少选项时，请先在下方配置接口并保存。');
    const signature=JSON.stringify(options);
    if (signature===lastOptions) return;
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
  function read() {
    if (!toggle.checked) return null;
    if (selectors.some(s=>!s.value)) return undefined;
    return Object.fromEntries(selectors.map(s=>[s.name,JSON.parse(s.value)]));
  }
  return {show,update,read,
    get dirty(){return !root.hidden && JSON.stringify(config.routes)!==JSON.stringify(read());},
    get incomplete(){return !root.hidden && toggle.checked && !read();},
  };
}
