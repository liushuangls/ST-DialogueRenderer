import { bindImagePanel } from "./image-panel.js?v=2.41.4";
import { connectionProfiles } from "./ai-connection.js?v=2.41.4";
import { PUPPY_GROUPS, puppyImage } from "./puppy-stickers.js?v=2.41.4";
import { MODULES, NAI_IMAGE_PROMPT, IMAGE_PACING, ROUTED_IMAGE_PROMPT, combinedPrompt, imagePrompt, imagePromptText } from "./modules.js?v=2.41.4";
import { STICKER_SCOPE, getCurrentContext, storyCardScope } from "./context.js?v=2.41.4";
import { MODULE_PRESETS, PRESET_MODULES, selectPreset } from "./module-presets.js?v=2.41.4";
import { escapeText, icon, saveBar } from "./panel-view.js?v=2.41.4";
import { decorateMessage } from "./dom-renderer.js?v=2.41.4";
import { portraitNameFromFile } from "./avatar-pool.js?v=2.41.4";

function templateHTML({id,name}) {
  return `<details class="bam-options bam-template" data-template="${id}"><summary>编辑提示词</summary>
    ${['say','think'].includes(id) ? '<small class="bam-prompt-mode"></small>' : ''}
    ${id==='imageRouted' ? '<small>选择 NAI 的分类会自动追加场景、人物标签和外貌档案规则。</small>' : ''}
    <textarea aria-label="${name}提示词" rows="6" spellcheck="false"></textarea>
    <div class="bam-line"><button type="button" class="bam-reset-module">恢复默认</button>
      <small role="status" class="bam-grow"></small>
      <button type="button" class="bam-save-module bam-primary" disabled>保存</button>
    </div>
  </details>`;
}

function moduleHTML(module) {
  const {id, name, hint} = module;
  return `<div class="bam-module" data-module="${id}">
    <div class="bam-line">
      <button class="bam-module-open" type="button" aria-expanded="false" aria-controls="bam-module-${id}">
        <span class="bam-badge">${icon(module.icon)}</span>
        <span class="bam-grow"><strong>${id === 'image' ? '剧情图片设置' : name}</strong><small>${id === 'image' ? '生图模式、API 和提示词' : hint}</small></span>${icon('expand')}
      </button>
      <input role="switch" type="checkbox" id="bd-${id === 'chat' ? 'online' : id}" aria-label="启用${name}">
    </div>
    <div class="bam-module-content" id="bam-module-${id}" hidden>
      <div class="bam-module-preview" aria-label="${name}预览"></div>
      ${id === 'image' ? `
        <div class="bam-image-pacing">
          <div class="bam-list-head"><strong>配图节奏</strong><small>自动保存</small></div>
          <div class="bam-scope" role="radiogroup" aria-label="配图节奏" aria-describedby="bam-pacing-hint">
            ${Object.entries(IMAGE_PACING).map(([level,choice])=>
              `<label><input type="radio" name="bam-image-pacing" value="${level}">${choice.label}</label>`).join('')}
          </div>
          <small id="bam-pacing-hint" role="status"></small>
        </div>
        <div class="bam-image-settings"></div>` : ''}
      ${id === 'bank' ? '<small class="bam-profile-tip">余额由 AI 按当时的剧情给出，流水仅供查看。点眼睛可隐藏金额。</small>' : ''}
      ${id === 'chat' ? '<small class="bam-profile-tip">点聊天头像看联系人资料，再点资料页头像可换图。点转发记录可展开。</small>' : ''}
      ${id === 'rtc' ? '<small class="bam-profile-tip">剧情通话仅供展示。在聊天正文中点画面上的相机可换图，不会启用设备摄像头。</small>' : ''}
      ${id === 'post' ? '<small class="bam-profile-tip">点帖子头像查看当前聊天里的人物主页。点主页头像换图，点横幅上的相机上传图片。</small>' : ''}
      ${id === 'think' ? `<label class="bam-toggle bam-mask-setting">
        <span class="bam-grow"><strong>心声遮罩</strong><small>点气泡查看，再点收起。关闭后直接显示。</small></span>
        <input id="bd-thought-mask" role="switch" type="checkbox" aria-label="心声遮罩">
      </label>` : ''}
      ${id === 'chat' ? `<details id="bam-stickers" class="bam-options"><summary>表情包管理</summary>
        <div class="bam-puppies">
          <div class="bam-line"><strong class="bam-grow">线条小狗</strong><small class="bam-puppy-count"></small></div>
          <small>动图按需联网加载。点分组查看，开关控制显示与默认提示词。</small>
          ${PUPPY_GROUPS.map(pack => `<div class="bam-puppy-pack">
            <div class="bam-line">
              <button type="button" aria-expanded="false" aria-controls="bam-${pack.key}">
                ${pack.name}<small>${pack.items.length} 张</small>${icon('expand')}
              </button>
              <input type="checkbox" role="switch" data-pack="${pack.key}" aria-label="启用线条小狗${pack.name}">
            </div>
            <div class="bam-puppy-gallery" id="bam-${pack.key}" hidden></div>
          </div>`).join('')}
        </div>
        <div class="bam-stickers"></div><input type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden multiple>
        <button type="button" class="bam-add-sticker">${icon('plus')}上传表情包</button>
        <small>用文件名作为表情名，支持中文、字母、数字、短横线和下划线，最多 20 字，每张不超过 2 MB。</small>
        <div role="status"></div></details>` : ''}
      ${templateHTML(module)}
      ${id === 'image' ? templateHTML(NAI_IMAGE_PROMPT)+templateHTML(ROUTED_IMAGE_PROMPT) : ''}
    </div>
  </div>`;
}

function bindStickers(root, panel) {
  const grid = root.querySelector('.bam-stickers');
  const files = root.querySelector('input[type=file]');
  const status = root.querySelector('[role=status]');
  const report = error => { status.textContent = error.message; };
  const total = PUPPY_GROUPS.reduce((sum,group)=>sum+group.items.length,0);
  function updateCount() {
    const settings = panel.getSettings();
    const count = PUPPY_GROUPS.reduce((sum,group)=>sum+(settings[group.key] ? group.items.length : 0),0);
    root.querySelector('.bam-puppy-count').textContent = '已启用 ' + count + ' / ' + total + ' 张';
  }
  updateCount();
  for (const group of PUPPY_GROUPS) {
    const toggle = root.querySelector('[data-pack="' + group.key + '"]');
    const button = toggle.parentElement.querySelector('button');
    const gallery = root.querySelector('#bam-' + group.key);
    toggle.checked = panel.getSettings()[group.key];
    toggle.addEventListener('change', async () => {
      toggle.disabled = true;
      status.textContent = '';
      try { await panel.updateSettings({[group.key]:toggle.checked}); }
      catch (error) { report(error); }
      finally {
        toggle.checked = panel.getSettings()[group.key];
        toggle.disabled = false;
        updateCount();
      }
    });
    button.addEventListener('click', () => {
      gallery.hidden = !gallery.hidden;
      button.setAttribute('aria-expanded', String(!gallery.hidden));
      if (gallery.hidden) {
        gallery.replaceChildren();
        return;
      }
      for (const item of group.items) {
        const tile = panel.document.createElement('div');
        const caption = panel.document.createElement('small');
        caption.textContent = item.action;
        tile.append(puppyImage(panel.document,item),caption);
        gallery.append(tile);
      }
    });
  }
  const upload = root.querySelector('.bam-add-sticker');
  async function render() {
    const rows = await panel.db.list(STICKER_SCOPE);
    const entries = await Promise.all(rows.map(async row => {
      const name = escapeText(row.displayName);
      const url = await panel.db.getBlobUrl(STICKER_SCOPE,row.displayName);
      return `<div><img src="${escapeText(url)}" alt="${name}"><small>${name}</small>
        <button class="bam-danger" type="button" data-remove="${name}" aria-label="删除表情${name}">删除</button></div>`;
    }));
    grid.innerHTML = entries.join('');
  }
  root.addEventListener('toggle', () => { if (root.open) render().catch(report); });
  upload.addEventListener('click', () => files.click());
  files.addEventListener('change', async () => {
    const batch = [...files.files];
    files.value = '';
    upload.disabled = true;
    let added = 0;
    try {
      for (const file of batch) {
        const name = portraitNameFromFile(file.name).normalize('NFKC').toLowerCase();
        if (!/^[\p{L}\p{N}_-]{1,20}$/u.test(name)) throw new Error('表情名无效：' + name);
        if (await panel.db.get(STICKER_SCOPE,name)) throw new Error('表情名已存在：' + name);
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 2097152) throw new Error('请使用 2 MB 以内的 JPG、PNG、GIF 或 WebP 图片');
        const meta = await panel._getImageMeta(file);
        if (!meta.width) throw new Error('图片无法解码');
        await panel.db.add(STICKER_SCOPE,name,file,meta);
        added++;
      }
      status.textContent = '已添加 ' + added + ' 个表情';
    } catch (error) { status.textContent = (added ? '已添加 ' + added + ' 个。' : '') + error.message; }
    finally {
      upload.disabled = false;
      if (added) await Promise.all([render(),panel.onRefresh()]).catch(report);
    }
  });
  grid.addEventListener('click', async e => {
    const name = e.target.closest('button')?.dataset.remove;
    if (!name || !panel.document.defaultView.confirm('删除自定义表情「' + name + '」？')) return;
    try {
      await panel.db.delete(STICKER_SCOPE,name);
      status.textContent = '已删除表情';
      await Promise.all([render(),panel.onRefresh()]);
    } catch (error) { report(error); }
  });
}

function bindPresets(root,panel) {
  const labels = {say:'对白',think:'心声',scene:'场景',letter:'书信',memo:'日记',moment:'朋友圈',post:'社交媒体',trend:'热搜',bank:'银行'};
  const list = ids => ids.map(key=>'<span>'+labels[key]+'</span>').join('、');
  const choices = Object.entries(MODULE_PRESETS).map(([id,{name,only,off}])=>`
    <button type="button" data-preset="${id}">
      <span class="bam-line"><strong>${name}</strong><small></small></span>
      <small>${only ? '只开'+list(only) : off.length ? '关闭'+list(off) : '都市、校园等，全部开启'}</small>
    </button>`);
  root.innerHTML = `<div class="bam-list-head"><strong>模块预设</strong>
      <span class="bam-preset-target">${icon('card')}<span></span></span>
    </div>
    <details class="bam-preset-picker bam-options">
      <summary><strong class="bam-grow"></strong><small></small></summary>
      <button type="button" data-preset="global">恢复跟随全局</button>
      <div class="bam-preset-grid" role="group" aria-label="题材预设">${choices.join('')}</div>
    </details>
    <div class="bam-line"><small class="bam-grow" id="bam-preset-hint" role="status"></small>
      <button type="button" class="bam-preset-reset" hidden>恢复预设</button>
    </div>
    <small role="alert" data-state="error"></small>`;
  const target = root.querySelector('.bam-preset-target span');
  const picker = root.querySelector('details');
  const summary = picker.querySelector('summary');
  const hint = root.querySelector('#bam-preset-hint');
  const reset = root.querySelector('.bam-preset-reset');
  const error = root.querySelector('[role=alert]');
  let scope, preset;
  function update(settings) {
    const ctx = getCurrentContext();
    const next = storyCardScope(ctx);
    if (next !== scope) { error.textContent = ''; picker.open = false; }
    scope = next;
    const entry = settings.cardModules[scope];
    preset = entry?.preset ?? 'global';
    const edits = entry?.edits[preset] || {};
    const count = Object.keys(edits).length;
    const isGroup = scope.startsWith('group:');
    const name = isGroup ? ctx.groups?.find(g=>String(g.id)===String(ctx.groupId))?.name || ctx.groupId
      : ctx.characters?.[ctx.characterId]?.name || ctx.name2 || scope.slice(5);
    target.title = target.textContent = !scope ? '全局设置' : isGroup ? '群聊 · '+name : name;
    picker.hidden = !scope;
    summary.querySelector('strong').textContent = MODULE_PRESETS[preset]?.name || '跟随全局';
    summary.querySelector('small').textContent = '已选 '+PRESET_MODULES.filter(m=>settings[m.key]).length+' 项';
    for (const button of picker.querySelectorAll('[data-preset]')) {
      const id = button.dataset.preset;
      button.setAttribute('aria-pressed',String(id===preset));
      if (id==='global') button.hidden = preset==='global';
      else button.querySelector('small').textContent = Object.keys(entry?.edits[id] || {}).length
        ? '已调整' : MODULE_PRESETS[id].count+' 项';
    }
    reset.hidden = !count;
    const local = isGroup ? '本群' : '本卡';
    hint.textContent = !scope ? '当前修改全局开关。打开角色卡或群聊后可单独选预设。'
      : preset==='global' ? '当前修改全局开关。选择预设后，调整只对'+local+'生效。'
      : count ? local+'已单独调整 '+count+' 项。'
      : '调整只对'+local+'生效，每套预设单独保存。';
    return edits;
  }
  async function apply(id, overrides) {
    error.textContent = '';
    try {
      if (scope !== storyCardScope()) throw new Error('聊天已切换，请重新选择预设。');
      await panel.updateSettings(selectPreset(panel.getSettings(),scope,id,overrides));
    } catch (e) {
      update(panel.getSettings());
      error.textContent = e.message;
    }
  }
  picker.onclick = event => {
    const option = event.target.closest('[data-preset]');
    if (!option) return;
    picker.open = false;
    summary.focus();
    if (option.dataset.preset !== preset) apply(option.dataset.preset);
  };
  reset.onclick = () => apply(preset,{});
  return update;
}

export function bindModules(panel) {
  const root = panel.document.getElementById('bam-tab-modules');
  const gallery = panel.document.querySelector('#bam-tab-gallery .bam-gallery-options');
  const modules = PRESET_MODULES;
  gallery.innerHTML = moduleHTML(MODULES.find(m=>m.id === 'image'));
  const cardFor = module=>(module.id === 'image' ? gallery : root).querySelector('[data-module="' + module.id + '"]');
  root.innerHTML = `<div class="bam-module-presets"></div>
    <div class="bam-ai-connection">
      <label for="bam-ai-profile">全局 AI 连接</label>
      <select id="bam-ai-profile"></select>
      <small role="status"></small>
    </div>
    <details id="bam-dialogue-template" class="bam-options">
      <summary>对白与心声提示词</summary>
      <div class="bam-list-head"><label for="bam-prompt-template">注入提示词</label>
        <span id="bam-prompt-length"></span><button type="button" id="bam-expand-prompt" aria-expanded="false">展开编辑</button>
      </div>
      <textarea id="bam-prompt-template" aria-label="注入提示词" spellcheck="false"></textarea>
      <small id="bam-prompt-mode"></small>${saveBar('prompt','提示词')}
    </details>
    <div class="bam-list-head"><strong>渲染模块</strong><span id="bam-module-count"></span></div>
    <small class="bam-master-info"></small>
    ${modules.map(moduleHTML).join('')}
    <div class="bam-module-error" role="alert"></div>`;
  const previews = new Map();
  const updatePresets = bindPresets(root.querySelector('.bam-module-presets'),panel);
  const mask = root.querySelector('#bd-thought-mask');
  const status = root.querySelector('.bam-module-error');
  const profile=root.querySelector('#bam-ai-profile');
  const profileHint=root.querySelector('.bam-ai-connection small');
  function updateProfiles() {
    const context=getCurrentContext();
    const entries=connectionProfiles(context);
    const active=entries.find(p=>p.id===context.extensionSettings?.connectionManager?.selectedProfile);
    const saved=panel.getSettings().aiProfileId;
    const Option=panel.document.defaultView.Option;
    profile.replaceChildren(new Option('跟随当前插头'+(active?' · '+active.name:'（未选择）'),''));
    for (const p of entries) profile.append(new Option(p.name+(p.model?' · '+p.model:''),p.id));
    const missing=saved && !entries.some(p=>p.id===saved);
    if (missing) profile.append(new Option('原连接已失效，请重新选择',saved));
    profile.value=saved || '';
    profileHint.textContent=!entries.length?'请先在插头面板保存聊天连接。':missing?'原连接已失效，不会自动改用其他连接。'
      :'用于形象设计和画风候选词筛选。选择后自动保存，不会切换主聊天或生图接口。';
  }
  profile.onchange=async()=>{
    profile.disabled=true;
    try {await panel.updateSettings({aiProfileId:profile.value});updateProfiles();}
    catch (error) {profileHint.textContent=error.message;}
    finally {profile.disabled=false;}
  };
  const pacing=gallery.querySelector('.bam-image-pacing');
  const paceHint=pacing.querySelector('[role=status]');
  pacing.addEventListener('change',async event=>{
    const imagePacing=event.target.value;
    if (imagePacing===panel.getSettings().imagePacing) return;
    try { await panel.updateSettings({imagePacing}); }
    catch (error) {
      updateImagePrompt();
      paceHint.textContent=error.message;
    }
  });
  function updateImagePrompt() {
    const config=panel.imageService.storyConfig();
    const settings=panel.getSettings();
    const {imagePacing,modulePrompts}=settings;
    const active=imagePrompt(config,imagePacing,settings);
    for (const radio of pacing.querySelectorAll('input')) radio.checked=radio.value===imagePacing;
    paceHint.textContent=modulePrompts[active.id]
      ? '当前使用自定义提示词，恢复默认并保存后采用所选节奏。'
      : IMAGE_PACING[imagePacing].hint;
    for (const template of gallery.querySelectorAll('.bam-template')) {
      const id = template.dataset.template;
      const label = id === NAI_IMAGE_PROMPT.id ? 'NAI' : id === ROUTED_IMAGE_PROMPT.id ? '分类配图' : '通用';
      // A settings refresh on another device must not discard a draft or switch its save target.
      template.hidden = id !== active.id && !template.classList.contains('bam-dirty');
      if (id===active.id && !template.classList.contains('bam-dirty')) {
        const editor=template.querySelector('textarea');
        const value=modulePrompts[id] ?? active.prompt;
        if (editor.value!==value) editor.value=value;
      }
      template.querySelector('summary').textContent = id === active.id
        ? '编辑提示词 · ' + label : label + '提示词 · 未保存，当前未使用';
    }
  }
  function update() {
    const settings = panel.getSettings();
    const edits = updatePresets(settings);
    updateProfiles();
    panel._updatePromptMode();
    mask.checked = settings.thoughtMaskEnabled;
    for (const view of previews.values()) view.updateStyles(panel.getReadingSettings());
    const count = modules.filter(module=>settings[module.key]).length;
    root.querySelector('#bam-module-count').textContent = '已选 ' + count + ' / ' + modules.length;
    root.querySelector('.bam-master-info').textContent = settings.masterEnabled
      ? '提示词全局共用，剧情图片在「图库」单独设置。'
      : '总开关已关闭。这里可以预览和设置，开启总开关后生效。';
    for (const module of MODULES) {
      const card = cardFor(module);
      card.classList.toggle('bam-module-edited',Object.hasOwn(edits,module.key));
      card.querySelector(':scope > .bam-line > [role=switch]').checked = settings[module.key];
      const note = card.querySelector('.bam-prompt-mode');
      if (note) note.textContent = combinedPrompt(settings)
        ? '当前使用「对白与心声提示词」合并模板。单独保存本模块或关闭其中一项后，台词和心声将分别使用各自的提示词。'
        : '当前使用独立提示词。两项都开启且都恢复默认后，重新使用「对白与心声提示词」合并模板。';
    }
  }
  const dirty = () => !!(root.querySelector('.bam-dirty') || gallery.querySelector('.bam-dirty'));
  const markDirty = () => {
    panel.document.getElementById('bam-nav-modules')?.classList.toggle('bam-dirty',!!root.querySelector('.bam-dirty'));
    panel.document.getElementById('bam-nav-gallery')?.classList.toggle('bam-dirty',!!gallery.querySelector('.bam-dirty'));
  };
  const {updateTemplateCounts,syncImages}=bindImagePanel(gallery.querySelector('.bam-image-settings'),panel,markDirty);
  for (const module of MODULES) {
    const card = cardFor(module);
    const toggle = card.querySelector(':scope > .bam-line > [role=switch]');
    const button = card.querySelector('.bam-module-open');
    const content = card.querySelector('.bam-module-content');
    bindTemplate(card,module);
    if (module.id === 'image') {
      bindTemplate(card,NAI_IMAGE_PROMPT);
      bindTemplate(card,ROUTED_IMAGE_PROMPT);
    }
    let example = module.sample;
    if (module.examples) {
      const bar = panel.document.createElement('div');
      bar.className = 'bam-examples';
      bar.setAttribute('role','group');
      bar.setAttribute('aria-label',module.name + '示例');
      const choices = [[module.previewLabel,module.sample],...module.examples];
      for (const [label,text] of choices) {
        const option = panel.document.createElement('button');
        option.type = 'button';
        option.textContent = label;
        option.setAttribute('aria-pressed',String(text === example));
        option.addEventListener('click',()=>{
          if (example === text) return;
          example = text;
          for (const other of bar.children) other.setAttribute('aria-pressed',String(other === option));
          preview();
        });
        bar.append(option);
      }
      content.prepend(bar);
    }
    function preview() {
      previews.get(module.id)?.dispose();
      const sample = content.querySelector('.bam-module-preview');
      const p = panel.document.createElement('p');
      p.textContent = example;
      sample.replaceChildren(p);
      const assets = {
        settings:panel.getReadingSettings(),
        db:panel.db, getMood:()=>null, resolve:panel.resolvePreviewAvatar, onError:panel.onError,
      };
      const view = decorateMessage(sample,assets,{[module.key]:true, userName:getCurrentContext().name1 || '我',
        thoughtMaskEnabled:panel.getSettings().thoughtMaskEnabled});
      previews.set(module.id,view);
    }
    button.addEventListener('click', () => {
      content.hidden = !content.hidden;
      button.setAttribute('aria-expanded', String(!content.hidden));
      if (!content.hidden && !previews.has(module.id)) preview();
    });
    if (module.id === 'think') mask.addEventListener('change', async () => {
      mask.disabled = true;
      status.textContent = '';
      try {
        await panel.updateSettings({thoughtMaskEnabled:mask.checked});
        preview();
      } catch (error) { status.textContent = error.message; }
      finally { update(); mask.disabled = false; }
    });
    toggle.addEventListener('change', async () => {
      toggle.disabled = true;
      status.textContent = '';
      try {
        const changes = { [module.key]:toggle.checked };
        if (module.id === 'say') changes.thoughtEnabled = panel.getSettings().thoughtEnabled;
        await panel.updateSettings(changes);
      } catch (error) { status.textContent = error.message; }
      finally { update(); toggle.disabled = false; }
    });
  }
  function bindTemplate(card,{id,prompt}) {
    const template = card.querySelector('[data-template="' + id + '"]');
    const note = template.querySelector('[role=status]');
    const editor = template.querySelector('textarea');
    const save = template.querySelector('.bam-save-module');
    const defaultPrompt = () => {
      const settings = panel.getSettings();
      return card.dataset.module==='image' ? imagePromptText(id,settings.imagePacing,settings) : prompt;
    };
    const value = () => panel.getSettings().modulePrompts[id] ?? defaultPrompt();
    editor.value = value();
    const edited = () => {
      const changed = editor.value !== value();
      save.disabled = !changed;
      template.classList.toggle('bam-dirty', changed);
      if (card.dataset.module === 'image' && !changed) updateImagePrompt();
      markDirty();
      note.textContent = changed ? '未保存' : '';
    };
    editor.addEventListener('input', edited);
    template.querySelector('.bam-reset-module').addEventListener('click', () => {
      editor.value = defaultPrompt();
      edited();
    });
    save.addEventListener('click', async () => {
      if (!editor.value.trim()) { note.textContent = '提示词不能为空'; return; }
      const modulePrompts = { ...panel.getSettings().modulePrompts };
      if (editor.value === defaultPrompt()) delete modulePrompts[id];
      else modulePrompts[id] = editor.value;
      save.disabled = true;
      try {
        await panel.updateSettings({modulePrompts});
        edited(); update();
        if (save.disabled) note.textContent = '已保存';
      } catch (error) { save.disabled = false; note.textContent = error.message; }
    });
  }
  bindStickers(root.querySelector('#bam-stickers'),panel);
  updateImagePrompt();
  update();
  return { dirty, update, updateImagePrompt, markDirty, updateTemplateCounts,syncImages,
    dispose() { for (const view of previews.values()) view.dispose(); } };
}
