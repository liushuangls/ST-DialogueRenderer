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
    <div class="bam-image-connection">
      <label>模型<select id="bam-image-model"></select></label>
      <label class="bam-toggle"><span class="bam-grow">用指定头像作参考<small>只发送出镜角色已指定的头像。没有参考图时按描述绘制。</small></span>
        <input id="bam-image-references" type="checkbox" role="switch" aria-label="用指定头像作参考"></label>
      <small>请求由酒馆服务器转发，可能消耗额度。密钥由酒馆保管，图片以原尺寸高清 WebP 保存。关闭生图不会删除图片。</small>
    </div>
    <div class="bam-line">
      <button type="button" class="bam-reload-images">刷新</button>
      <small class="bam-grow" role="status"></small>
      <button type="button" class="bam-primary">保存设置</button>
    </div>`;
  const model = root.querySelector('#bam-image-model');
  const references = root.querySelector('#bam-image-references');
  const status = root.querySelector('[role=status]');
  const save = root.querySelector('.bam-primary');
  const reload = root.querySelector('.bam-reload-images');
  const mode = ()=>root.querySelector('input[type=radio]:checked').value;
  const hints = {off:'只显示图片描述，不请求生图服务。',manual:'在图片描述下点「生成图片」时才发送请求。',
    auto:'仅自动生成新收到的 AI 回复配图。历史图片仍可手动生成。'};
  function update() {
    const config = service.config;
    root.querySelector('.bam-image-hint').textContent = hints[mode()];
    root.querySelector('.bam-image-connection').hidden = mode() === 'off';
    const changed = mode() !== config.mode || model.value !== config.model || references.checked !== config.references;
    root.classList.toggle('bam-dirty',changed);
    save.disabled = !changed || !!service.error;
    status.textContent = service.error || (changed ? '未保存' : config.provider+' · 服务端已连接');
    onDirty();
  }
  function populate() {
    const config = service.config;
    for (const radio of root.querySelectorAll('[type=radio]')) {
      radio.checked = radio.value === config.mode;
      radio.disabled = !!service.error;
    }
    model.replaceChildren();
    for (const name of config.models) {
      const option = panel.document.createElement('option');
      option.value = option.textContent = name;
      model.append(option);
    }
    model.value = config.model;
    references.checked = config.references;
    update();
  }
  root.addEventListener('change',update);
  async function commit(prefs) {
    save.disabled = reload.disabled = true;
    try {
      const changed = await service.refresh(prefs);
      populate();
      panel.onImagesChanged(changed);
      if (prefs) status.textContent = '已保存到服务器';
    } catch (error) {
      status.textContent = error.message;
      save.disabled = false;
    } finally { reload.disabled = false; }
  }
  reload.addEventListener('click',()=>void commit());
  save.addEventListener('click',()=>void commit({mode:mode(),model:model.value,references:references.checked}));
  populate();
}
