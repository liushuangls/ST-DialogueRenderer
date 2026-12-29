import { storyCardScope } from "./context.js?v=2.45.0";
import { bindTemplates } from "./nai-templates.js?v=2.45.0";
import { bindImageRoutes } from "./image-routes.js?v=2.45.0";

export function bindImagePanel(root,panel,onDirty) {
  const service = panel.imageService;
  root.innerHTML = `
    <div class="bam-list-head"><strong>AI 生图</strong><small>同一酒馆账号共享</small></div>
    <div class="bam-scope" role="radiogroup" aria-label="AI 生图模式">
      <label><input type="radio" name="bam-image-mode" value="off">关闭</label>
      <label><input type="radio" name="bam-image-mode" value="manual">手动</label>
      <label><input type="radio" name="bam-image-mode" value="auto">自动</label>
    </div>
    <small class="bam-image-hint"></small>
    <div class="bam-image-routes" hidden></div>
    <details class="bam-image-api bam-options">
      <summary><span class="bam-api-title">生图 API 配置</span><small class="bam-image-source"></small></summary>
      <div class="bam-image-fields">
        <label>接口格式<select id="bam-image-format"></select></label>
        <small class="bam-format-note"></small>
        <label>接口地址（Base URL）<input type="text" id="bam-image-base" autocomplete="off" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://example.com/v1"></label>
        <label>API Key<input type="password" id="bam-image-key" autocomplete="new-password" autocapitalize="none" spellcheck="false"></label>
        <small class="bam-key-note"></small>
        <div class="bam-line">
          <button type="button" class="bam-test-images">测试连接</button>
          <button type="button" class="bam-restore-images">恢复酒馆连接</button>
        </div>
        <small class="bam-image-test-status" role="status"></small>
        <label>可用模型<textarea id="bam-image-models" rows="3" spellcheck="false" autocapitalize="none" placeholder="每行一个模型 ID"></textarea></label>
        <small class="bam-test-hint"></small>
      </div>
    </details>
    <div class="bam-nai" hidden></div>
    <div class="bam-image-connection">
      <label>模型<select id="bam-image-model"></select></label>
      <label class="bam-toggle"><span class="bam-grow">使用人物参考图<small></small></span>
        <input id="bam-image-references" type="checkbox" role="switch" aria-label="用指定头像作参考"></label>
      <div class="bam-nai-reference" hidden>
        <label class="bam-toggle"><span class="bam-grow">NAI 单人配图优先用设定图<small>关闭时优先用专属参考图，其次用头像。多人仍使用外貌标签。</small></span>
          <input id="bam-image-sheet" type="checkbox" role="switch"></label>
        <label>NAI 人物参考强度<select id="bam-image-strength">
          <option value="free">自由 · 更灵活的动作和表情</option>
          <option value="balanced">均衡 · 兼顾外貌与动作</option>
          <option value="strict">严格 · 优先贴近人物外貌</option>
        </select></label>
        <label class="bam-toggle"><span class="bam-grow">优先沿用参考图服装<small>仅 V5 生效。想给人物换装时建议关闭。</small></span>
          <input id="bam-image-outfit" type="checkbox" role="switch"></label>
        <small>参考强度适用于 NAI 单人配图、设定图、头像和标签试画。每张人物参考图额外消耗 5 Anlas。</small>
      </div>
      <small>同一接口和模型按顺序出图，不同接口或模型可同时生成。由酒馆服务器转发，可能消耗额度。图片以原尺寸高清 WebP 保存。</small>
    </div>
    <div class="bam-line">
      <button type="button" class="bam-reload-images">刷新</button>
      <small class="bam-grow bam-image-status" role="status"></small>
      <button type="button" class="bam-primary">保存设置</button>
    </div>`;
  const field = id=>root.querySelector('#bam-image-'+id);
  const format = field('format');
  const model = field('model');
  const models = field('models');
  const base = field('base');
  const key = field('key');
  const references = field('references');
  const strength=field('strength'),outfit=field('outfit'),sheet=field('sheet');
  const api = root.querySelector('.bam-image-api');
  const test = root.querySelector('.bam-test-images');
  const reset = root.querySelector('.bam-restore-images');
  const note = root.querySelector('.bam-image-test-status');
  const status = root.querySelector('.bam-image-status');
  const save = root.querySelector('.bam-primary');
  const reload = root.querySelector('.bam-reload-images');
  const mode = ()=>root.querySelector('input[type=radio]:checked').value;
  const hints = {off:'只显示图片描述，不请求生图服务。',manual:'在图片描述下点「生成图片」时才发送请求。',
    auto:'仅自动生成新收到的 AI 回复配图。历史图片仍可手动生成。'};
  let config;
  let activeFormat;
  const drafts = new Map();
  let busy = false;
  const list = ()=>[...new Set(models.value.split(/[\n,，]/).map(s=>s.trim()).filter(Boolean))];
  const address = ()=>base.value.trim().replace(/\/+$/,'');
  const baseChanged = ()=>address() !== config.api?.base || format.value !== (config.api?.format ?? 'openai');
  const selected = ()=>config.api?.formats?.find(item=>item.id===format.value);
  const templates=bindTemplates(root.querySelector('.bam-nai'),panel,update);
  const routes=bindImageRoutes(root.querySelector('.bam-image-routes'),service,update);
  const isNAI=()=>format.value==='novelai';
  const apiChanged = ()=>!!config.api && (baseChanged() || !!key.value.trim() || list().join('\n') !== config.models.join('\n'));
  function choices(names,selected) {
    model.replaceChildren();
    for (const name of names) {
      const option = panel.document.createElement('option');
      option.value = option.textContent = name;
      model.append(option);
    }
    if (names.includes(selected)) model.value = selected;
  }
  function update() {
    root.querySelector('.bam-image-hint').textContent = hints[mode()];
    root.querySelector('.bam-image-connection').hidden = mode() === 'off';
    const preset = selected();
    const nai=isNAI();
    const naiControls=config.naiStrength!==undefined && (nai || config.api?.formats?.some(f=>f.id==='novelai' && (f.hasKey || f.host)));
    root.querySelector('.bam-nai-reference').hidden=!references.checked || !naiControls;
    if (nai && templates.active()) model.value=templates.active().model;
    models.parentElement.hidden=nai;
    model.parentElement.hidden=nai;
    root.querySelector('.bam-test-hint').textContent=nai ? '测试只验证订阅，不出图。人物参考图按张额外消耗 Anlas。' :
      '测试只读取模型列表，不会出图。也可手动编辑，每行一个模型。点下方「保存设置」后生效。';
    root.querySelector('.bam-image-connection > .bam-toggle small').textContent=nai
      ? '单人按下方设置选择参考图，多人使用外貌标签。'
      : 'GPT 和 Banana 优先用角色设定图，其次用专属参考图或指定头像。';
    const known=preset && address()===preset.base;
    const host = known && preset.host && (config.api.source==='host' || format.value!==config.api.format);
    const needsKey = !(known && (host || preset.hasKey)) && (!config.api?.hasKey || baseChanged());
    key.placeholder = needsKey ? nai ? 'NovelAI API Token' : '请填写接口密钥' : host ? '留空沿用酒馆密钥' : '已保存，留空不修改';
    root.querySelector('.bam-key-note').textContent = config.api?.hasKey && needsKey
      ? '接口已更改，请重新填写对应的密钥。' : '密钥仅保存在酒馆服务器。各接口的密钥独立保存。';
    const google = format.value==='gemini';
    base.placeholder = nai?'https://image.novelai.net':google ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.openai.com/v1';
    root.querySelector('.bam-format-note').textContent = !preset ? '请更新绘境服务端后再切换接口。'
      : nai ? '从 NovelAI 账号设置获取 API Token。选中画风模板后自动切换对应模型。'
      : google ? '使用 Gemini 原生接口，支持 Google 官方和 CPA 的 /v1beta 地址。'
      : '支持 /v1 图片接口。CPA 可直接在模型中选择 GPT Image 或 Nano Banana。';
    routes.update(nai?templates.items:null,templates.active()?.id);
    root.querySelector('.bam-api-title').textContent=field('split').checked?'默认生图 API 与头像':'生图 API 配置';
    const changed = routes.dirty || apiChanged() || mode() !== config.mode || model.value !== config.model || references.checked !== config.references
      || (strength.value!==(config.naiStrength ?? 'balanced') || outfit.checked!==!!config.naiSameOutfit || sheet.checked!==!!config.naiUseSheet)
      || (nai && (templates.editing || templates.active()?.id!==config.styleId));
    root.classList.toggle('bam-dirty',changed);
    for (const input of root.querySelectorAll('input,textarea,select,button')) input.disabled = busy || templates.pending || !!service.error;
    format.disabled ||= !config.api?.formats;
    format.disabled ||= templates.editing;
    reload.disabled = busy || templates.pending;
    save.disabled ||= !changed || routes.incomplete || (nai && (templates.editing || !templates.active()));
    reset.disabled ||= templates.editing;
    root.querySelector('.bam-image-source').textContent = key.value.trim() ? '新密钥' : needsKey ? '待配置' : host ? '酒馆密钥' : '绘境专用密钥';
    status.textContent = service.error || (changed ? '未保存' : config.api?.hasKey === false ? '请先配置生图 API' : config.provider+' · 服务端已连接');
    onDirty();
  }
  function populate(background=false) {
    config = service.config;
    for (const radio of root.querySelectorAll('[type=radio]')) radio.checked = radio.value === config.mode;
    drafts.clear();
    format.replaceChildren();
    for (const item of config.api?.formats ?? [{id:'openai',label:'OpenAI 兼容'}]) {
      const option = panel.document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      format.append(option);
    }
    activeFormat = format.value = config.api?.format ?? 'openai';
    models.value = config.models.join('\n');
    choices(config.models,config.model);
    references.checked = config.references;
    strength.value=config.naiStrength ?? 'balanced';
    outfit.checked=!!config.naiSameOutfit;
    sheet.closest('label').hidden=!config.api?.characterSheets;
    sheet.checked=!!config.naiUseSheet;
    api.hidden = !config.api;
    base.value = config.api?.base || '';
    key.value = '';
    reset.hidden = !config.api?.canRestore;
    if (config.api && !config.api.hasKey) api.open = true;
    routes.show(config);
    templates.show(selected(),config.styleId,background);
    note.textContent = '';
    update();
  }
  function edited(event) {
    if (event.target === format && activeFormat!==format.value) {
      // Save only non-secret draft fields when exploring another API.
      drafts.set(activeFormat,{base:base.value,models:models.value,model:model.value,styleId:templates.active()?.id});
      activeFormat = format.value;
      const next = drafts.get(activeFormat);
      const preset = selected();
      key.value = '';
      base.value = next?.base ?? preset.base;
      models.value = next?.models ?? preset.models.join('\n');
      choices(list(),next?.model ?? preset.model ?? model.value);
      templates.show(preset,next?.styleId ?? preset.styleId);
    }
    if (event.target === models) choices(list(),model.value);
    if (api.contains(event.target)) note.textContent = '';
    update();
  }
  root.addEventListener('input',edited);
  root.addEventListener('change',edited);
  function draft() {
    const value = {base:base.value.trim()};
    if (config.api?.formats) value.format = format.value;
    if (key.value.trim()) value.key = key.value.trim();
    return value;
  }
  async function commit(prefs) {
    if (busy) return;
    busy = true;
    update();
    let message;
    try {
      const changed = await service.refresh(prefs);
      populate();
      panel.onImagesChanged(changed);
      if (prefs) message = prefs.restore ? '已恢复酒馆连接' : '已保存到服务器';
    } catch (error) {
      message = error.message;
    } finally {
      busy = false;
      update();
      if (message) status.textContent = message;
    }
  }
  test.addEventListener('click',async()=>{
    if (busy) return;
    busy = true;
    update();
    note.textContent = isNAI()?'正在验证 NAI 订阅…':'正在读取模型列表…';
    try {
      const result = await service.post('test',{...draft(),revision:config.api.revision},AbortSignal.timeout(15000));
      if (isNAI()) note.textContent='NAI 连接成功，已验证订阅接口。';
      else if (result.models.length) {
        const found = new Set(result.models);
        const current = list();
        const names = [...current.filter(id=>found.has(id)),...result.models.filter(id=>!current.includes(id))];
        models.value = names.join('\n');
        choices(names,model.value);
        note.textContent = '连接成功，已读取 '+names.length+' 个图片模型。';
      } else note.textContent = '连接成功，未识别出图片模型，请手动填写。';
    } catch (error) {
      note.textContent = error.message;
    } finally { busy = false; update(); }
  });
  reload.addEventListener('click',()=>{
    if (root.classList.contains('bam-dirty') && !panel.document.defaultView.confirm('放弃未保存的生图设置并刷新？')) return;
    void commit();
  });
  reset.addEventListener('click',()=>{
    if (panel.document.defaultView.confirm('恢复服务器原有连接和模型列表？所有接口的绘境专用密钥会被移除，画风模板会保留。')) {
      void commit({mode:config.mode,model:config.model,references:config.references,restore:true,revision:config.api.revision});
    }
  });
  save.addEventListener('click',()=>{
    const prefs = {mode:mode(),model:model.value,references:references.checked,revision:config.api?.revision};
    if (config.routes!==undefined) prefs.routes=routes.read();
    const cardRouting=routes.cardRouting();
    if (cardRouting) {
      if (cardRouting.card!==storyCardScope(service.getContext())) {status.textContent='角色卡已切换，请刷新后再修改。';return;}
      prefs.cardRouting=cardRouting;
    }
    if (config.api?.characterSheets) prefs.naiUseSheet=sheet.checked;
    if (config.naiStrength!==undefined) Object.assign(prefs,{naiStrength:strength.value,naiSameOutfit:outfit.checked});
    if (isNAI()) prefs.styleId=templates.active()?.id;
    if (apiChanged()) prefs.api = {...draft(),models:list()};
    void commit(prefs);
  });
  populate();
  function syncImages() {
    if (busy || !root.isConnected || service.error) return;
    if (root.classList.contains('bam-dirty') || templates.pending || templates.editing) {
      if (service.config.api?.revision!==config.api?.revision) {
        status.textContent='其他设备已更新生图设置，草稿已保留。请刷新后再修改。';
      }
      return;
    }
    populate(true);
  }
  return {updateTemplateCounts:templates.updateCounts,syncImages};
}
