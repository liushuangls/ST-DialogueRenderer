import { imageProviders } from "./image-service.js?v=2.21.0";

export function bindImagePanel(root,panel,onDirty) {
  const service = panel.imageService;
  root.innerHTML = `
    <div class="bam-list-head"><strong>AI 生图</strong><small>仅此设备</small></div>
    <div class="bam-scope" role="radiogroup" aria-label="AI 生图模式">
      <label><input type="radio" name="bam-image-mode" value="off">关闭</label>
      <label><input type="radio" name="bam-image-mode" value="manual">手动</label>
      <label><input type="radio" name="bam-image-mode" value="auto">自动</label>
    </div>
    <small class="bam-image-hint"></small>
    <div class="bam-image-connection">
      <label>生图服务<select id="bam-image-provider"></select></label>
      <label>接口地址<input type="text" id="bam-image-base" autocomplete="off" inputmode="url" spellcheck="false" autocapitalize="none"></label>
      <label>API 密钥<input type="password" id="bam-image-key" autocomplete="new-password" spellcheck="false" autocapitalize="none"></label>
      <label>模型<input type="text" id="bam-image-model" spellcheck="false" autocapitalize="none"></label>
      <label class="bam-toggle"><span class="bam-grow">用指定头像作参考<small>只发送出镜角色已指定的头像。没有参考图时按描述绘制。</small></span>
        <input id="bam-image-references" type="checkbox" role="switch" aria-label="用指定头像作参考"></label>
      <small>描述和参考图会发往所填接口，可能消耗额度。密钥在当前浏览器明文保存。建议使用受限的代理密钥，勿填管理密钥或 OpenAI 主密钥。生成结果仅保存在本机。</small>
    </div>
    <div class="bam-line">
      <button type="button" class="bam-danger">清除连接</button>
      <small class="bam-grow" role="status"></small>
      <button type="button" class="bam-primary">保存设置</button>
    </div>`;
  const field = id=>root.querySelector('#bam-image-'+id);
  const provider = field('provider');
  const base = field('base');
  const key = field('key');
  const model = field('model');
  const references = field('references');
  const status = root.querySelector('[role=status]');
  const save = root.querySelector('.bam-primary');
  const reset = root.querySelector('.bam-danger');
  const mode = ()=>root.querySelector('input[type=radio]:checked').value;
  for (const item of imageProviders) {
    const option = panel.document.createElement('option');
    option.value = item.id;
    option.textContent = item.label;
    provider.append(option);
  }
  const hints = {off:'只显示图片描述，不请求生图服务。',manual:'在图片描述下点「生成图片」时才发送请求。',
    auto:'仅自动生成新收到的 AI 回复配图。历史图片仍可手动生成。'};
  function update() {
    root.querySelector('.bam-image-hint').textContent = hints[mode()];
    root.querySelector('.bam-image-connection').hidden = mode() === 'off';
    const item = imageProviders.find(item=>item.id === provider.value);
    base.placeholder = item.baseHint;
    const config = service.config;
    key.placeholder = config.key && provider.value === config.provider && base.value === config.base
      ? '已保存，留空不修改' : '填写接口密钥';
    const changed = mode() !== config.mode || (mode() !== 'off' && (provider.value !== config.provider
      || base.value !== config.base || model.value !== config.model || key.value || references.checked !== config.references));
    root.classList.toggle('bam-dirty',!!changed);
    save.disabled = !changed;
    reset.hidden = !config.key && !config.base;
    status.textContent = changed ? '未保存' : '';
    onDirty();
  }
  function populate() {
    const config = service.config;
    root.querySelector('input[value="'+config.mode+'"]').checked = true;
    provider.value = config.provider;
    base.value = config.base;
    key.value = '';
    model.value = config.model;
    references.checked = config.references;
    update();
  }
  provider.addEventListener('change',()=>{
    base.value = key.value = '';
    model.value = imageProviders.find(item=>item.id === provider.value).defaultModel;
    update();
  });
  root.addEventListener('input',update);
  root.addEventListener('change',update);
  async function commit(clear) {
    save.disabled = reset.disabled = true;
    try {
      if (clear) await service.reset();
      else if (mode() === 'off') await service.save({...service.config,mode:'off'});
      else await service.save({mode:mode(),provider:provider.value,base:base.value,key:key.value,
        model:model.value,references:references.checked});
      populate();
      panel.onImagesChanged();
      status.textContent = clear ? '已清除' : '已保存';
    } catch (error) {
      status.textContent = error.message;
      save.disabled = false;
    } finally { reset.disabled = false; }
  }
  reset.addEventListener('click',()=>{
    if (panel.document.defaultView.confirm('关闭生图并清除本机的接口地址和密钥？已生成的图片会保留。')) void commit(true);
  });
  save.addEventListener('click',()=>void commit(false));
  populate();
}
