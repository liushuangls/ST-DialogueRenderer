import { READING_PALETTES, READING_FONTS } from "./config.js?v=2.40.4";

export function escapeText(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const paths = {
  bank:'M2 8l10-5 10 5H2ZM3 20h18M5 17h14M6 11v6m6-6v6m6-6v6',
  sparkle:'M10 3l2.1 6.9L19 12l-6.9 2.1L10 21l-2.1-6.9L1 12l6.9-2.1L10 3zM19 2v6m-3-3h6m-2 11v5m-2.5-2.5h5',
  video:'M3 5h12v14H3zM15 10l6-4v12l-6-4z',
  inbox:'M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5',
  news:'M5 20h14q2 0 2-2V7h-4M5 20q-2 0-2-2V4h14v14q0 2 2 2M6.5 8h7m-7 4h7m-7 4h4',
  trend:'M3 18l7-7 4 4 7-9M14 6h7v7',
  mail:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM3 6l9 7 9-7',
  thought:'M5 16a6 6 0 1 1 3-11 7 7 0 1 1 9 10H9M7 18h.5M4 21h.3',
  bell:'M5 10a7 7 0 0 1 14 0v3l2 4H3l2-4zM10 20q2 3 4 0',
  phone:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M10 5h4m-3 14h2',
  friends:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20a8 6 0 0 1 16 0m0-15a4 4 0 0 1 0 7m1 3q3 1 3 5',
  scene:'M3 5h18v14H3zM3 16l5-5 4 4 4-5 5 6M13 9h.3',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20Z',
  modules:'M3 6h6m4 0h8M3 18h10m4 0h4M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm4 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  chat: 'M6 17 3 20V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6ZM8 9h8m-8 4h5',
  more: 'M5 12h.2m6.7 0h.2m6.7 0h.2',
  x: 'm6 6 12 12M6 18 18 6',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
  grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14',
  prompt: 'M4 5h16M4 10h9M4 15h6M4 20h4m4 0 .8-3.8L19 10l3 3-6.3 6.2z',
  image: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm-2 13 5-5 4 4 4-5 5 6M9.5 8.5a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  download: 'M12 3v13m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-1.7 4.8 5.2 5.2',
  sync: 'M20 10a8 8 0 0 0-13-4L4 9m0-5v5h5m-5 5a8 8 0 0 0 13 4l3-3m0 5v-5h-5',
  back: 'M20 12H4m7-7-7 7 7 7',
  card: 'M3 6h18v13H3zM6 3h12M7 11h3m-3 4h2m5-4h3m-3 4h3',
  plus: 'M5 12h14m-7-7v14',
  minus: 'M5 12h14',
  expand: 'm6 9 6 6 6-6',
};

export function icon(id) {
  return `<svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${id === 'more' ? 3.5 : 1.8}"><path d="${paths[id]}"/></svg>`;
}

function search(hint) {
  return `<label class="bam-search">${icon('search')}<input type="search" autocomplete="off" aria-label="${hint}" placeholder="${hint}"></label>`;
}

function gallery() {
  return `<div role="status" aria-live="polite"></div><div class="bam-pool-sections"></div>
    <div class="bam-no-results" hidden>没有匹配的头像，试试其他关键词。</div>`;
}

function avatarView() {
  return `
    <div class="bam-scope" role="group" aria-label="头像使用范围">
      <label><input type="radio" name="bam-target-scope" value="character" checked>当前角色卡</label>
      <label><input type="radio" name="bam-target-scope" value="global">全局共享</label>
    </div>
    <div id="bam-char-info">
      <div class="bam-title">${icon('card')}<strong id="bam-char-name"></strong></div>
      <button type="button" id="bam-btn-sync-now" title="立即同步头像" aria-label="立即同步头像">
        ${icon('sync')}<span id="bam-avatar-sync-status" role="status"></span>
      </button>
    </div>
    <div id="bam-sync-error" role="alert" hidden></div>
    <div class="bam-list-head bam-role-heading"><strong>选择角色</strong><span id="bam-stats"></span></div>
    <form class="bam-line" id="bam-filter-avatars">
      ${search('搜索或输入角色名')}
      <button type="submit" class="bam-primary" id="bam-add-person">添加角色</button>
    </form>
    <div id="bam-role-editor" hidden></div>
    <div id="bam-avatar-list"></div>
    <div id="bam-no-avatar-match" class="bam-no-results" hidden>没有同名角色。点「添加角色」为此人设计形象。</div>
    <div id="bam-role-list"></div>
    <details id="bam-avatar-moods" class="bam-options">
      <summary>情绪与差分匹配</summary>
      <small>匹配词决定使用哪张情绪差分，未匹配时使用基础头像。</small>
      <div class="bam-groups"></div>${saveBar('mood','词表')}
    </details>
    <label class="bam-toggle" id="bam-fallback">
      <span>同名角色共用全局头像<small>仅在本卡没有指定头像时使用</small></span>
      <input id="bam-chk-global-avatar-fallback" type="checkbox" role="switch">
    </label>`;
}

export function poolSelectionHTML() {
  return `${search('搜索头像、作品或分组')}${gallery()}`;
}

export function emptyAvatars(global) {
  if (global) return '<div class="bam-empty"><strong>还没有全局角色</strong><small>输入姓名，添加跨角色卡共享的头像或标签。</small></div>';
  return '<div class="bam-empty"><strong>还没有角色</strong><small>输入姓名开始设计，聊天中出现的人物也会列在这里。</small></div>';
}

function poolView() {
  return `<div class="bam-pool-tools">
    ${search('搜索头像、作品或分组')}
    <button type="button" class="bam-manage-toggle" aria-expanded="false">管理分组</button>
  </div>
  <div class="bam-group-editor" hidden>
    <select aria-label="管理目标分组"></select>
    <div class="bam-group-input"><input type="text" placeholder="输入新组名" aria-label="组名"><button data-edit="create">新建</button><button data-edit="rename">改名</button></div>
    <div class="bam-group-actions"><button data-edit="up">上移</button><button data-edit="down">下移</button><button class="bam-danger" data-edit="delete">删除组</button></div>
    <button class="bam-primary" data-edit="move" disabled>勾选头像后可移动</button>
  </div>
  ${gallery()}<input type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden>`;
}

export function previewPaper(palette) {
  // The transparent daytime preset needs a sample surface in dark settings.
  return palette.paper === 'transparent' ? '#fff' : palette.paper;
}

export function saveBar(key, label) {
  return `<div class="bam-save-bar">
    <button id="bam-btn-reset-${key}">恢复默认</button>
    <span id="bam-${key}-save-tip" role="status"></span>
    <button class="bam-primary" id="bam-btn-save-${key}" disabled>保存${label}</button>
  </div>`;
}

function readingView() {
  return `<div class="bam-scroll">
    <div id="bam-reading-sample" class="bam-reading-sample bd-content" aria-label="阅读预览"><p>她把书合上，望向窗外。</p></div>
    <fieldset class="bam-reading-field">
      <legend>阅读配色</legend>
      <div class="bam-reading-choices">${Object.entries(READING_PALETTES).map(([value,palette]) =>
        `<label class="bam-reading-choice" style="--paper:${previewPaper(palette)};--choice-ink:${palette.speech}"><input type="radio" name="bam-palette" value="${value}">${palette.label}</label>`).join('')}</div>
      <small>白天沿用酒馆背景，预览以白底示意。</small>
    </fieldset>
    <fieldset class="bam-reading-field">
      <legend>字体</legend>
      <div class="bam-reading-choices bam-fonts">
        <label class="bam-reading-choice"><input type="radio" name="bam-reading-font" value="original">原搭配</label>
        ${Object.entries(READING_FONTS).map(([family,font]) =>
          `<label class="bam-reading-choice" style="--family:${escapeText(font.stack)}"><input type="radio" name="bam-reading-font" value="${family}">${font.label}</label>`).join('')}
      </div>
      <small>宋体和文楷优先使用本机字体，缺少时按需加载。</small>
    </fieldset>
    <div class="bam-reading-field">
      <div class="bam-line"><label for="bam-range-dialogue-font">正文字号</label><output id="bam-val-dialogue-font" for="bam-range-dialogue-font"></output></div>
      <div class="bam-line bam-size">
        <button type="button" aria-label="减小字号" data-step="-1">${icon('minus')}</button>
        <input id="bam-range-dialogue-font" type="range" min="12" max="26" step="0.5">
        <button type="button" aria-label="增大字号" data-step="1">${icon('plus')}</button>
      </div>
    </div>
    <details class="bam-options"><summary>头像与图片</summary>
      <div class="bam-line"><label for="bam-range-avatar-size">头像大小</label><output id="bam-val-avatar-size"></output></div>
      <input id="bam-range-avatar-size" type="range" min="35" max="120" step="1">
      <div class="bam-reading-choices">${[['square','方形'],['rounded','圆角'],['circle','圆形']].map(([value,label]) =>
        `<label class="bam-reading-choice"><input type="radio" name="bam-avatar-shape" value="${value}">${label}</label>`).join('')}</div>
      <label class="bam-toggle">自动压缩为 WebP<input id="bam-chk-compress-enabled" type="checkbox" role="switch"></label>
      <div class="bam-line"><label for="bam-range-compress-quality">压缩质量</label><output id="bam-val-compress-quality"></output></div>
      <input id="bam-range-compress-quality" type="range" min="0.5" max="1" step="0.01">
    </details>
    <details class="bam-options"><summary>多端同步</summary>
      <div class="bam-line"><span class="bam-grow" id="bam-style-sync-status" role="status"></span><button id="bam-btn-style-sync-now">立即同步</button></div>
    </details>
  </div>${saveBar('style','样式')}`;
}

export function panelHTML() {
  const views = [
    ['modules', 'modules', '渲染模块', '渲染模块', ''],
    ['avatar', 'user', '角色设置', '角色设置', avatarView()],
    ['pool', 'grid', '头像池', '头像池管理', poolView()],
    ['gallery','image','图库','图库','<div class="bam-gallery-options"></div><div class="bam-gallery-browser"></div>'],
    ['style', 'book', '正文美化', '正文美化', readingView()],
  ];
  return `<div id="bam-panel">
    <div id="bam-drag-handle">
      <span class="bam-logo">${icon('chat')}</span><strong id="bam-heading" tabindex="-1" autofocus>渲染设置</strong>
      <details id="bam-backup">
        <summary title="导入与导出" aria-label="导入与导出">${icon('more')}</summary>
        <div><button id="bam-btn-import">导入角色头像</button><button id="bam-btn-export">导出角色头像</button></div>
      </details>
      <button id="bam-btn-close" aria-label="关闭设置" title="关闭设置">${icon('x')}</button>
    </div>
    <div id="bam-tab-bar" role="tablist" aria-label="渲染设置">
      ${views.map(([key,symbol,title,label]) => `<button class="bam-tab-btn" id="bam-nav-${key}" role="tab" aria-label="${label}" aria-controls="bam-tab-${key}"
        aria-selected="${key === 'avatar'}" tabindex="${key === 'avatar' ? 0 : -1}" data-tab="${key}">${icon(symbol)}${title}</button>`).join('')}
    </div>
    ${views.map(([key,,,,content]) => `<div role="tabpanel" aria-labelledby="bam-nav-${key}" id="bam-tab-${key}" ${key === 'pool' ? 'class="bam-pool"' : ''} ${key === 'avatar' ? '' : 'hidden'}>${content}</div>`).join('')}
    <input id="bam-import-input" type="file" accept=".json,.zip" hidden>
  </div>`;
}

export function avatarItemHTML(avatar,blobUrl,color,source,{assigned=true,profile=false}={}) {
  const name=escapeText(avatar.displayName || avatar.alias);
  const dot=/^#[\da-f]{6}$/i.test(color)?`<i style="--dot:${color}"></i>`:'';
  const info=[source,profile && 'NAI 标签',assigned && avatar.fileSize && (avatar.fileSize/1024).toFixed(1)+' KB',
    assigned && avatar.mimeType?.split('/')[1]?.toUpperCase()].filter(Boolean);
  return `<div class="bam-avatar-item" data-name="${name}" data-assigned="${assigned}">
    <div class="bam-line">
      ${blobUrl?`<button type="button" class="bam-avatar-thumb bam-role-photo" aria-label="查看${name}的头像" data-preview-src="${escapeText(blobUrl)}" data-preview-title="${name}"><img alt="" src="${escapeText(blobUrl)}"></button>`
        :`<span class="bam-role-photo" aria-hidden="true">${icon('user')}</span>`}
      <button type="button" class="bam-action-btn bam-btn-actions bam-grow" aria-label="管理${name}" aria-expanded="false" data-name="${name}">
        <span class="bam-grow"><strong>${name}</strong><small>${dot}${escapeText(info.join(' · '))}</small></span>
        ${icon('expand')}
      </button>
      <button type="button" class="bam-action-btn bam-person-design" data-name="${name}" aria-label="${name}的形象设计">${icon('sparkle')}形象设计</button>
    </div>
    <div class="bam-row-edit" hidden>
      <div class="bam-row-actions">${(assigned?[['aliases','别名'],['rename','改名'],['mood-toggle','情绪差分'],['delete','删除头像']]:[['aliases','别名']]).map(([key,title]) =>
        `<button type="button" class="bam-action-btn bam-btn-${key}" data-name="${name}">${title}</button>`).join('')}</div>
      <form class="bam-rename" hidden><input type="text" aria-label="新角色名" required><button type="submit" class="bam-primary">保存</button><button type="button">取消</button></form>
      <div class="bam-mood-panel" data-name="${name}" hidden></div>
    </div>
  </div>`;
}

export function moodGroupHTML(group, index) {
  const label = escapeText(group.label);
  return `<details class="bam-mood-group" data-group-index="${index}">
    <summary><i class="bam-mood-color-dot" style="--dot:${group.color}"></i>${label}
      <small>${escapeText(group.words.join('、'))}</small></summary>
    <div class="bam-words">${group.words.map((word, i) =>
      `<button class="bam-mood-word-delete" data-group-index="${index}" data-word-index="${i}" aria-label="移除${escapeText(word)}">${escapeText(word)} ${icon('x')}</button>`).join('')}</div>
    <form class="bam-line"><input type="text" placeholder="添加匹配词" aria-label="为${label}添加匹配词" required>
      <button type="submit" class="bam-mood-word-add">添加</button>
      <input type="color" class="bam-mood-color-picker" data-group-index="${index}" value="${group.color}" aria-label="${label}分类颜色">
    </form>
  </details>`;
}
