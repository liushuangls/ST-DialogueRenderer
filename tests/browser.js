import { imageHost } from "./image-host.js?v=2.40.4";
import { createExtension } from "../src/extension.js?v=2.40.4";
import { MODULES } from "../src/modules.js?v=2.40.4";
import { AvatarDB } from "../src/storage.js?v=2.40.4";
import { buildColorConfigKey } from "../src/context.js?v=2.40.4";

const output = document.getElementById('result');
const passes = [];
const check = (condition, message) => { if (!condition) throw new Error(message); };
const events = new Map(); const prompts = new Map();
const context = {
  chat: [], characters: [{ avatar: 'demo.png' }], characterId: 0, name1: '测试用户', name2: '测试卡', chatId: 'preview', extensionSettings: {},
  eventTypes: { APP_READY: 'ready', CHAT_CHANGED: 'chat', CHARACTER_MESSAGE_RENDERED: 'rendered', MESSAGE_RECEIVED:'received' },
  eventSource: {
    on(name, callback) { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(callback); },
    removeListener(name, callback) { events.get(name)?.delete(callback); },
  },
  saveSettingsDebounced() {},
  setExtensionPrompt(key, text) { prompts.set(key, text); },
};
window.SillyTavern = { getContext: () => context };
const db = new AvatarDB({ dbName: 'DialogueRenderer-browser-' + crypto.randomUUID() });
const images=imageHost(context);
const app = createExtension({ getContext: () => context, document, db, syncEnabled: false });
const converter = new window.showdown.Converter({ tables: true, simpleLineBreaks: true });
const raw = '# 第一章\n\n普通正文\n@say:测试用户|平静|**这里显示的是替换前内容**\n@think:测试用户|欲言又止|我还没想好[怎么说](#thought)\n\n> 场景引用\n\n@say:测试用户|强作镇定|_我没事。_ 请选择 [Enter] 或 A | B。';
const tick = () => new Promise(resolve => setTimeout(resolve, 70));
function addMessage(text, isUser = false) {
  const id = context.chat.length;
  context.chat.push({ mes: text, is_user: isUser });
  const row = document.createElement('div'); row.className = 'mes'; row.setAttribute('mesid', id);
  const content = document.createElement('div'); content.className = 'mes_text';
  content.innerHTML = converter.makeHtml(text.replaceAll('替换前内容', '显示正则已生效'));
  row.append(content); document.getElementById('chat').append(row);
  return content;
}
try {
  const old = addMessage(raw); const oldHtml = old.innerHTML;
  addMessage('用户消息', true); addMessage(raw); addMessage(raw); addMessage(raw);
  await app.ready;
  const picture = color => new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/><circle cx="32" cy="26" r="12" fill="white"/><path d="M12 62Q32 30 52 62" fill="white"/></svg>`], { type: 'image/svg+xml' });
  await db.add('_global_', '测试用户', picture('#526bab'));
  await db.addMoodAvatar('_global_', '测试用户', 'mood-calm', picture('#409867'));
  await db.setConfig('style_globalTextColor', '#292724');
  await db.setConfig(buildColorConfigKey('_global_', '测试用户'), '#bc3344');
  await db.setConfig('style_narrationFontSize', 17);
  await db.setConfig('style_dialogueFontSize', 17); // Legacy equal-size slider.
  await db.setConfig('style_narrationBgColor', '#fffdf5');
  await db.setConfig('style_narrationBgOpacity', 1);
  await app.assets.refresh();
  app.start();
  for (const callback of events.get('ready')) await callback();
  await tick();
  check(app.controller.active.size === 3, 'default must select exactly 3 AI replies');
  check(old.innerHTML === oldHtml, 'old history changed');
  check(document.querySelectorAll('.dc-msg').length === 9, 'bubble count');
  check(document.querySelectorAll('iframe').length === 0, 'bubble renderer should not create iframes');
  check(document.querySelector('.dc-msg-text-content strong').textContent.includes('显示正则已生效'), 'renderer ignored the display regex result');
  const thought = document.querySelector('[data-thought="1"]');
  const cover=thought.querySelector('.bd-thought-toggle');
  const thoughtText=thought.querySelector('.dc-msg-text-content');
  const thoughtHeight=thought.getBoundingClientRect().height;
  check(getComputedStyle(thoughtText).visibility==='hidden' && thoughtText.inert, 'hidden thought leaked');
  const thoughtLink=thoughtText.querySelector('a');
  thoughtLink.focus({preventScroll:true});
  check(document.activeElement!==thoughtLink,'masked link can take focus');
  check(cover.offsetHeight>=40 && cover.offsetWidth>=90, 'thought cover touch area');
  cover.click();
  check(!thoughtText.inert && getComputedStyle(thoughtText).visibility==='visible' && getComputedStyle(cover).pointerEvents==='none','thought reveal');
  thoughtLink.focus({preventScroll:true});
  check(document.activeElement===thoughtLink,'revealed link cannot take focus');
  thoughtLink.blur();
  check(thought.getBoundingClientRect().height===thoughtHeight,'revealing a thought shifted the layout');
  thoughtText.click();
  check(getComputedStyle(thoughtText).visibility==='hidden','thought did not close');
  passes.push('PASS 心声默认遮罩、点按展开收起并保持原高度');
  check(!thought.textContent.includes('欲言又止') && !thought.querySelector('.dc-msg-mood'), 'mood appeared in the conversation');
  check(thought.querySelector('img'), 'base avatar missing');
  check(thought.querySelector('img').src !== document.querySelector('[data-mood-group="mood-calm"] img').src, 'mood avatar not distinguished');
  for (const node of document.querySelectorAll('h1.bd-narration,blockquote.bd-narration,.dc-msg-text')) {
    const expected = node.matches('.dc-msg-text') ? 'rgb(45, 43, 39)' : 'rgb(83, 80, 75)';
    check(getComputedStyle(node).color === expected, 'legacy palette mismatch: ' + node.tagName);
  }
  check(document.querySelectorAll('[data-thought="1"]').length === 3, 'italic speech misclassified');
  check(document.querySelector('[data-thought="0"] em')?.textContent === '我没事。', 'italic speech lost');
  passes.push('PASS 最近 3 条 AI；保留历史与显示正则；显式类型、Markdown、自由情绪与基础头像');
  await app.setSettings({ enabled: false });
  check(document.querySelectorAll('.dc-msg').length === 0, 'disable did not restore host messages');
  check(!prompts.get('dialogue-renderer/protocol'), 'disable did not clear prompt');
  await app.setSettings({ enabled: true, recentAiCount: 1 }); await tick();
  check(app.controller.active.size === 1, 'count change');
  check(document.querySelectorAll('.dc-msg').length === 3, 'count limits rendering');
  passes.push('PASS 一键开关同步撤销提示词；改为最近 1 条立即生效');
  const newest = addMessage(raw); await tick();
  check(app.controller.active.size === 1, 'new message window');
  newest.innerHTML = converter.makeHtml('@say:测试用户|强作镇定|修改回复后重新渲染'); await tick();
  check(newest.querySelector('.dc-msg-text-content').textContent === '修改回复后重新渲染', 'edited message not rendered');
  passes.push('PASS 新回复移出旧窗口；修改消息不残留旧渲染');
  newest.innerHTML = newest.innerHTML + '<div class="external-view"><iframe title="独立前端"></iframe></div>';
  const externalFrame = newest.querySelector('iframe');
  await tick();
  const avatar = newest.querySelector('.dc-msg-avatar');
  check(newest.classList.contains('bd-content'), 'HTML rewrite lost the style owner');
  const narrow = matchMedia('(max-width:480px)').matches;
  check(avatar.getBoundingClientRect().width === (narrow ? 40 : 48), 'copied avatar lost its default size');
  check(getComputedStyle(newest.querySelector('.dc-msg-speaker')).display === 'flex', 'copied dialogue header lost its layout');
  check(newest.querySelector('iframe') === externalFrame, 'foreign iframe was replaced');
  await app.setSettings({ enabled: false });
  check(newest.querySelectorAll('.dc-msg,.bd-narration,[data-bd-owned],[data-bd-narration]').length === 0, 'copied projection survived disabling');
  check(newest.querySelector('iframe') === externalFrame, 'disabling replaced a foreign iframe');
  passes.push('PASS HTML 整段重写后头像尺寸、姓名布局正常；关闭时恢复原文并保留 iframe');
  const chatElement = document.getElementById('chat');
  const chatStyle = chatElement.getAttribute('style');
  const avatarSize = app.assets.settings.style_avatarSize;
  chatElement.replaceChildren(); context.chat.length = 0;
  chatElement.style.cssText = 'height:320px;overflow-y:auto;scroll-behavior:auto';
  await db.setConfig('style_avatarSize', 100); await app.assets.refresh();
  const longReply = addMessage(Array.from({ length: 20 }, (_, i) => '@say:测试用户|平静|长回复中的第 ' + (i + 1) + ' 段对话。').join('\n'));
  await app.setSettings({ enabled: true }); await tick();
  chatElement.scrollTop = (chatElement.scrollHeight - chatElement.clientHeight) * 0.6;
  await tick();
  const readingTop = chatElement.scrollTop;
  const readingHeight = chatElement.scrollHeight;
  const readingBubble = longReply.querySelectorAll('.dc-msg')[12];
  const readingOffset = readingBubble.getBoundingClientRect().top;
  check(readingTop > 300, 'long reply must provide a real reading position');
  for (let i = 0; i < 3; i++) {
    // Foreground/online handlers call this after synchronizing resources.
    const heights = [];
    const geometryObserver = new MutationObserver(() => heights.push(chatElement.scrollHeight));
    geometryObserver.observe(longReply, { childList: true, attributes: true, subtree: true });
    await app.refresh();
    check(chatElement.scrollHeight === readingHeight, 'resource refresh transiently collapsed the chat');
    await tick();
    geometryObserver.disconnect();
    check(heights.every(height => height === readingHeight), 'a DOM observer saw the chat collapse during refresh');
    check(Math.abs(chatElement.scrollTop - readingTop) <= 1, 'resource refresh moved the reading position');
    check(longReply.querySelectorAll('.dc-msg')[12] === readingBubble, 'resource refresh replaced the reading anchor');
    check(Math.abs(readingBubble.getBoundingClientRect().top - readingOffset) <= 1, 'resource refresh shifted the reading anchor');
  }
  passes.push('PASS 返回前台的资源刷新保持长消息滚动高度、正文节点和阅读位置');
  await app.setSettings({ enabled: false });
  if (chatStyle === null) chatElement.removeAttribute('style'); else chatElement.setAttribute('style', chatStyle);
  await db.setConfig('style_avatarSize', avatarSize); await app.assets.refresh();
  document.getElementById('chat').replaceChildren(); context.chat.length = 0;
  const story = addMessage('首段测试。\n\n***\n\n' + raw + '\n\n@say:茶馆老板娘|温和|「' + '天色已经放晴了。'.repeat(18) + '」');
  story.insertAdjacentHTML('afterbegin',
    '<div class="TH-render"><details open><summary>吾乃小猫之神…</summary><p>@think:示例|平静|思考过程</p></details><iframe title="思考栏"></iframe></div>');
  const reasoning = story.querySelector('.TH-render');
  const reasoningFrame = reasoning.querySelector('iframe');
  const opening = reasoning.nextElementSibling;
  opening.prepend(document.createElement('br'), document.createElement('br'));
  const hostColor = getComputedStyle(reasoning).color;
  const hostBackground = getComputedStyle(story).backgroundColor;
  await app.setSettings({ enabled: true, recentAiCount: 3 }); await tick();
  check(!app.panel, 'manager loaded before opening');
  const manager = await app.openManager();
  check(document.getElementById('bam-panel'), 'avatar settings panel did not open');
  const panel = document.getElementById('bam-panel');
  const fits = el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1;
  check(panel.closest('dialog').open && fits(panel) && fits(document.getElementById('bam-tab-avatar')), 'settings viewport');
  check(!document.querySelector('.bam-add-actions') && document.getElementById('bam-add-person').offsetHeight>=40,'choose role before designing');
  const searchFor = (root, query) => {
    const input = root.querySelector('input[type=search]');
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles:true }));
  };
  await manager._switchTab('style');
  const text = story.querySelector('.dc-msg-text');
  const bubbleNode = story.querySelector('.dc-msg');
  const readingRoot = text.closest('.bd-content');
  const paragraph = readingRoot.querySelector('.dc-narration-block p');
  const name = bubbleNode.querySelector('.dc-msg-name');
  for (const [node, fontSize, lineHeight] of [[paragraph,17,31.45],[text,15,27.75]]) {
    const style = getComputedStyle(node);
    check(style.fontFamily.includes('WenQuanYi Zen Hei') && style.fontWeight === '400', 'default reading font');
    check(parseFloat(style.fontSize) === fontSize && Math.abs(parseFloat(style.lineHeight) - lineHeight) < 0.01, 'default reading metrics');
  }
  const firstGlyph = document.createRange();
  firstGlyph.setStart(opening.lastChild, 0); firstGlyph.setEnd(opening.lastChild, 1);
  const inset = firstGlyph.getBoundingClientRect().left - opening.getBoundingClientRect().left - parseFloat(getComputedStyle(opening).paddingLeft);
  check(Math.abs(inset - 34) < 1, 'first visible character must have the two-em indentation');
  const divider = story.querySelector('hr.bd-narration');
  check(getComputedStyle(paragraph).textIndent === '34px' && getComputedStyle(paragraph).textAlign === 'justify', 'narration alignment');
  check(getComputedStyle(paragraph.parentElement).paddingLeft === (matchMedia('(max-width:480px)').matches ? '12px' : '20px'), 'page inset');
  check(getComputedStyle(name).fontSize === '11px' && getComputedStyle(name).fontWeight === '400' && getComputedStyle(name).lineHeight === '13.75px', 'speaker name metrics');
  check(getComputedStyle(bubbleNode).marginTop === '14px' && getComputedStyle(bubbleNode).marginBottom === '16px', 'dialogue spacing');
  for (const row of story.querySelectorAll('.dc-msg')) {
    const bounds = selector => row.querySelector(selector).getBoundingClientRect();
    const nameRect = bounds('.dc-msg-name');
    const avatarRect = bounds('.dc-msg-avatar');
    const speakerRect = bounds('.dc-msg-speaker');
    const bubbleRect = bounds('.dc-msg-text');
    check(Math.abs(avatarRect.top - nameRect.bottom - 3) < 1, 'name must sit above the avatar');
    check(Math.abs(avatarRect.bottom - bubbleRect.bottom) < 1, 'avatar must align with the bottom of short and wrapped bubbles');
    check(Math.abs(bubbleRect.left - speakerRect.right - (narrow ? 7 : 9)) < 1, 'speaker-to-bubble gap');
    check(bubbleRect.right <= row.getBoundingClientRect().right, 'bubble overflowed the row');
  }
  const longSpeech = story.querySelector('[data-name="茶馆老板娘"] .dc-msg-text');
  check(longSpeech.offsetHeight > (narrow ? 40 : 48) && longSpeech.textContent === '「' + '天色已经放晴了。'.repeat(18) + '」', 'long quoted dialogue');
  const originalAvatarSize = getComputedStyle(bubbleNode.querySelector('.dc-msg-avatar')).width;
  const palettes = [...document.querySelectorAll('input[name="bam-palette"]')];
  check(palettes.map(input=>input.value).join(',') === 'light,dark', 'day and night palettes only');
  check(palettes.every(input=>fits(input.closest('label'))), 'palette controls overflow');
  for (const [mode, paper, speech, narration, border] of [
    ['light','rgba(0, 0, 0, 0)','rgb(45, 43, 39)','rgb(83, 80, 75)','rgba(83, 80, 75, 0.26)'],
    ['dark','rgb(44, 44, 44)','rgb(239, 237, 232)','rgb(207, 203, 196)','rgba(207, 203, 196, 0.26)'],
  ]) {
    const choice = document.querySelector(`input[name="bam-palette"][value="${mode}"]`);
    choice.click(); await tick();
    const previewPaper = mode === 'light' ? 'rgb(255, 255, 255)' : paper;
    for (const sample of [choice.closest('label'), document.getElementById('bam-reading-sample')]) {
      check(getComputedStyle(sample).backgroundColor === previewPaper, 'settings preview background: ' + mode);
    }
    check(getComputedStyle(choice.closest('label')).color === speech, 'palette label contrast: ' + mode);
    check(getComputedStyle(readingRoot).backgroundColor === hostBackground, 'paper leaked onto the host: ' + mode);
    check(reasoning.querySelector('iframe') === reasoningFrame && reasoning.querySelector('p').textContent.startsWith('@think:'), 'reasoning content changed');
    check(getComputedStyle(reasoning).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(reasoning).color === hostColor, 'reasoning palette: ' + mode);
    for (const surface of readingRoot.querySelectorAll('[data-bd-owned],[data-bd-narration]')) {
      check(getComputedStyle(surface).backgroundColor === paper, 'story paper color: ' + mode);
    }
    for (const item of [...readingRoot.querySelectorAll('.dc-msg-text'), document.querySelector('#bam-reading-sample .dc-msg-text')]) {
      const style = getComputedStyle(item);
      check(style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.border === '1px solid ' + border && style.borderRadius === '10px' && style.padding === '6px 11px' && style.boxShadow === 'none', 'dialogue frame: ' + mode);
    }
    for (const body of story.querySelectorAll('.dc-msg-text-content')) {
      const ink = getComputedStyle(body);
      check(ink.color === speech && ink.fontSize === '15px' && ink.lineHeight === '27.75px', 'speech typography: ' + mode);
    }
    const portrait = story.querySelector('[data-name="茶馆老板娘"] .dc-msg-avatar img');
    check(portrait?.naturalWidth > 0 && /\/assets\/portraits\/s\d{2}\.png$/.test(new URL(portrait.src).pathname) && getComputedStyle(portrait).width === originalAvatarSize, 'automatic pool portrait: ' + mode);
    const rule = getComputedStyle(divider);
    check(rule.paddingBottom === '0px' && rule.backgroundSize.includes('1px') && rule.backgroundColor === paper, 'scene break: ' + mode);
    const diamond = getComputedStyle(divider, '::after');
    check(rule.backgroundImage.includes('linear-gradient') && diamond.borderTopWidth === '1px'
      && diamond.backgroundColor === 'rgba(0, 0, 0, 0)' && diamond.boxShadow === 'none', 'hollow scene break: ' + mode);
    const nameColor = mode === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)';
    check(getComputedStyle(name).color === nameColor, 'name color: ' + mode);
    check(text.textContent === '这里显示的是显示正则已生效', 'speech punctuation');
    check(getComputedStyle(readingRoot.querySelector('.dc-narration-block')).color === narration, 'narration color: ' + mode);
    check(story.querySelector('.dc-msg') === bubbleNode, 'palette change rebuilt bubbles');
    check(getComputedStyle(bubbleNode.querySelector('.dc-msg-avatar')).width === originalAvatarSize, 'palette resized the avatar');
  }
  document.querySelector('input[name="bam-reading-font"][value="system-ui"]').click(); await tick();
  check(getComputedStyle(text).fontFamily.includes('system-ui'), 'reading font preview');
  const size = document.getElementById('bam-range-dialogue-font');
  document.querySelector('[data-step="1"]').click();
  check(size.value === '17.5' && panel.querySelector('#bam-nav-style.bam-dirty'), 'font nudge did not mark draft');
  const styleScroll = document.querySelector('#bam-tab-style .bam-scroll');
  styleScroll.scrollTop = styleScroll.scrollHeight;
  const saveRect = document.getElementById('bam-btn-save-style').getBoundingClientRect();
  check(saveRect.bottom <= innerHeight && saveRect.top >= styleScroll.getBoundingClientRect().bottom - 1, 'style save must stay visible');
  size.value = '20'; size.dispatchEvent(new Event('input', { bubbles:true })); await tick();
  check(getComputedStyle(paragraph).fontSize === '20px' && getComputedStyle(text).fontSize === '18px', 'font size preview');
  manager.close(); await tick();
  check(getComputedStyle(text).fontSize === '15px', 'closing did not roll back unsaved size');
  check(getComputedStyle(opening).backgroundColor === 'rgba(0, 0, 0, 0)', 'closing did not restore the transparent day preset');
  passes.push('PASS 白天与黑夜使用透明轻气泡和淡描边，左侧署名与头像底部对齐，思考栏沿用原色');
  await app.openManager(); await manager._switchTab('modules');
  document.getElementById('bam-dialogue-template').open=true;
  const promptEditor = document.getElementById('bam-prompt-template');
  const expandPrompt = document.getElementById('bam-expand-prompt');
  const before = promptEditor.offsetHeight;
  expandPrompt.click();
  check(promptEditor.offsetHeight > before && !document.querySelector('.bam-groups').offsetHeight, 'expand prompt');
  expandPrompt.click();
  check(promptEditor.offsetHeight===before,'collapse prompt');
  check(!document.getElementById('bam-nav-mood') && document.querySelectorAll('#bam-tab-bar .bam-tab-btn').length===5,'prompt tab should be integrated');
  check(!promptEditor.readOnly && promptEditor.value.includes('@say:'), 'editable prompt unavailable');
  check(promptEditor.value.length < 600, 'default prompt is too long');
  check(document.getElementById('bam-btn-export').style.display !== 'none', 'template export inaccessible');
  const customPrompt = promptEditor.value + '\n对话保持简短自然。';
  promptEditor.value = customPrompt; promptEditor.dispatchEvent(new Event('input', { bubbles: true }));
  await manager._savePrompt();
  check(prompts.get('dialogue-renderer/protocol') === customPrompt, 'edited prompt was not injected verbatim');
  await manager._switchTab('avatar');
  document.getElementById('bam-avatar-moods').open=true;
  check(document.querySelector('#bam-avatar-moods .bam-groups').offsetHeight>0,'moods not integrated with avatars');
  manager.close();
  passes.push('PASS 管理面板按需打开；单一提示词编辑保存；原样注入和模板导出入口');
  await app.openManager();
  const until = async predicate => {
    for (let i=0;i<60;i++) {if (predicate()) return;await tick();}
    throw new Error('Expected state missing: '+String(predicate)+' '+(document.querySelector('.bam-design .bam-tool-status')?.textContent || ''));
  };
  const designView=()=>document.querySelector('.bam-design');
  const enterPerson=async name=>{
    const input=document.querySelector('#bam-filter-avatars input');
    input.value=name;
    input.dispatchEvent(new Event('input'));
    document.getElementById('bam-add-person').click();
    await until(()=>designView()?.querySelector('.bam-design-name').textContent===name && !designView().querySelector('.bam-design-open').disabled);
  };
  const closeDesign=async()=>{
    designView().querySelector('.bam-back').click();
    await until(()=>!designView());
  };
  let poolPicker;
  const openPool=async()=>{
    designView().querySelector('.bam-tool-pool').click();
    await until(()=>document.getElementById('bam-pool')?.querySelector('[data-group]'));
    poolPicker=document.getElementById('bam-pool');
  };
  await enterPerson('茶馆老板娘');
  await openPool();
  const pickerSection = id => poolPicker.querySelector('[data-group="' + id + '"]');
  await until(() => poolPicker.querySelectorAll('button[data-id]').length === 90);
  check(fits(poolPicker) && fits(document.getElementById('bam-tab-avatar')), 'avatar picker overflow');
  searchFor(poolPicker, '更衣人偶');
  check(pickerSection('anime').open && pickerSection('simple').hidden &&
    poolPicker.querySelectorAll('[data-id]:not([hidden])').length === 10, 'picker series filter');
  searchFor(poolPicker, '不存在的头像');
  check(!poolPicker.querySelector('.bam-no-results').hidden, 'empty search feedback');
  searchFor(poolPicker, '');
  check(pickerSection('simple').open && !pickerSection('anime').open, 'clearing search did not restore groups');
  check([...poolPicker.querySelectorAll('[data-group]')].map(el=>el.dataset.group).join() === 'simple,anime,ghibli,jrpg,real', 'group order');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  for (const groupId of ['anime','ghibli','jrpg']) {
    const images = pickerSection(groupId).querySelectorAll('img');
    check(images.length === {anime:50, ghibli:20, jrpg:10}[groupId], 'portrait count for '+groupId);
    for (const img of images) {
      img.loading = 'eager'; await img.decode(); ctx.clearRect(0,0,160,160); ctx.drawImage(img,0,0,160,160);
      check(ctx.getImageData(0,0,1,1).data[3] === 0 && ctx.getImageData(80,80,1,1).data[3] > 200, 'transparent portrait: '+img.src);
    }
  }
  pickerSection('anime').open = true;
  const firstPortrait = pickerSection('anime').querySelector('[data-id="anime01.webp"]');
  const originalPortrait = await (await fetch(firstPortrait.querySelector('img').src)).blob();
  firstPortrait.click();
  await until(()=>!poolPicker.isConnected && !designView().querySelector('.bam-tool-save').disabled);
  check(designView().querySelector('.bam-design-name').textContent==='茶馆老板娘','picked image must preserve selected role');
  designView().querySelector('.bam-tool-save').click();
  await until(()=>document.querySelector('.bam-avatar-item[data-name="茶馆老板娘"][data-assigned=true]') && !designView().querySelector('.bam-design-open').disabled);
  await closeDesign();
  const rowPicker=document.querySelector('.bam-avatar-item[data-name="茶馆老板娘"] .bam-person-design');
  check(rowPicker.getAttribute('aria-label').includes('茶馆老板娘'),'named design button');
  const roleRow=rowPicker.closest('.bam-avatar-item');
  const toggle=roleRow.querySelector('.bam-btn-actions');
  const actions=roleRow.querySelector('.bam-row-edit');
  check(getComputedStyle(toggle).cursor==='pointer' && fits(roleRow.querySelector('.bam-line')),'role controls must fit and indicate clickability');
  toggle.querySelector('strong').click();
  check(!actions.hidden && !designView() && toggle.getAttribute('aria-expanded')==='true','click name to expand management actions');
  toggle.click();
  check(actions.hidden && !designView() && toggle.getAttribute('aria-expanded')==='false','click again to collapse actions');
  rowPicker.click();await until(()=>designView()&&!designView().querySelector('.bam-design-open').disabled);
  for (const container of [roleRow,designView()]) {
    const frame=container.querySelector('.bam-role-photo');
    const img=frame.querySelector('img');
    await img.decode();
    check(img.clientWidth===frame.clientWidth && img.clientHeight===frame.clientHeight &&
      frame.clientWidth>0 && getComputedStyle(img).objectFit==='cover','role thumbnail must scale to its frame in the list and designer');
  }
  passes.push('PASS 角色列表和形象设计页的头像按各自容器等比缩放');
  await openPool();
  check(!poolPicker.querySelector('.bam-pool-upload,.bam-group-editor,.bam-upload-tile'),'management controls leaked into picker');
  poolPicker.closest('.bam-gallery-overlay').querySelector('.bam-back').click();
  await closeDesign();
  const library = document.getElementById('bam-tab-pool');
  const section = id => library.querySelector('[data-group="' + id + '"]');
  document.querySelector('.bam-tab-btn[data-tab="pool"]').click();
  await until(() => section('anime') && !poolPicker.isConnected);
  check(document.getElementById('bam-backup').hidden && fits(library), 'library must not expose the avatar export menu');
  searchFor(library, '五条新菜');
  check(section('anime').open && section('anime').querySelectorAll('[data-id]:not([hidden])').length === 1, 'pool name filter');
  searchFor(library, '');
  section('anime').open = true;
  section('anime').querySelector('[data-id="anime01.webp"]').click();
  const preview = document.getElementById('bam-image-preview');
  check(preview?.querySelector('img').alt === '五条新菜' && !designView(), 'preview must not assign an avatar');
  preview.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
  check(!preview.isConnected, 'preview did not close');
  library.querySelector('.bam-manage-toggle').click(); await tick();
  const editor = library.querySelector('.bam-group-editor');
  editor.querySelector('input').value = '我的画集';
  editor.querySelector('[data-edit=create]').click();
  await until(() => editor.querySelector('select').value.startsWith('custom-'));
  const groupId = editor.querySelector('select').value;
  editor.querySelector('input').value = '水彩';
  editor.querySelector('[data-edit=rename]').click();
  await until(() => section(groupId).querySelector('summary').textContent.includes('水彩'));
  editor.querySelector('[data-edit=up]').click();
  await until(()=>section(groupId).nextElementSibling?.dataset.group === 'real');
  section('ghibli').querySelector('[data-id="ghibli01.webp"]').click();
  editor.querySelector('[data-edit=move]').click();
  await until(()=>section(groupId).querySelector('[data-id="ghibli01.webp"]'));
  library.querySelector('.bam-manage-toggle').click(); await tick();
  const input = library.querySelector('input[type=file]');
  input.click = () => {};
  section(groupId).querySelector('.bam-pool-upload').click();
  const transfer = new DataTransfer();
  transfer.items.add(new File([originalPortrait], '池内上传.v2.WEBP', {type:'image/webp'}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', {bubbles:true}));
  await until(() => section(groupId).querySelector('[data-id^="upload:"]'));
  const uploadId = section(groupId).querySelector('[data-id^="upload:"]').dataset.id;
  const uploadedTile = () => section(groupId).querySelector('[data-id="' + uploadId + '"]');
  const editUploaded = () => uploadedTile().parentElement.querySelector('button[aria-label]').click();
  const uploadForm = () => section(groupId).querySelector('.bam-upload-editor');
  check(uploadedTile().title === '池内上传.v2', 'upload should strip only the image suffix');
  editUploaded();
  uploadForm().querySelector('input').value = '池内新名.v2';
  uploadForm().requestSubmit();
  await until(() => uploadedTile()?.title === '池内新名.v2');
  uploadedTile().click();
  check(document.querySelector('#bam-image-preview img')?.alt === '池内新名.v2', 'uploaded image preview');
  document.getElementById('bam-image-preview').click();
  await manager._switchTab('avatar');
  await enterPerson('池内选用');
  await openPool();
  await until(() => pickerSection(groupId)?.querySelector('[data-id="' + uploadId + '"]'));
  pickerSection(groupId).querySelector('[data-id="' + uploadId + '"]').click();
  await until(()=>!poolPicker.isConnected && !designView().querySelector('.bam-tool-save').disabled);
  check(designView().querySelector('.bam-portrait-draft strong').textContent==='池内新名.v2','dotted source name lost');
  designView().querySelector('.bam-tool-save').click();
  await until(()=>document.querySelector('.bam-avatar-item[data-name="池内选用"][data-assigned=true]')&&!designView().querySelector('.bam-design-open').disabled);
  await closeDesign();
  const savedPoolAvatar = await db.get(manager._getActiveCharId(), '池内选用');
  check(savedPoolAvatar.sourceId === (await db.get('avatar-pool', uploadId.slice(7))).sourceId, 'pool assignment must share its upload source');
  await manager._switchTab('pool');
  editUploaded();
  const confirmDelete = window.confirm;
  try {
    window.confirm = () => false;
    uploadForm().querySelector('.bam-upload-delete').click();
    check(uploadedTile(), 'cancelled delete removed a pool upload');
    window.confirm = () => true;
    uploadForm().querySelector('.bam-upload-delete').click();
    await until(() => !uploadedTile());
  } finally { window.confirm = confirmDelete; }
  check(await db.get(manager._getActiveCharId(), '池内选用') === null, 'deleting the source left a role assignment');
  library.querySelector('.bam-manage-toggle').click(); await tick();
  editor.querySelector('select').value = groupId;
  editor.querySelector('select').dispatchEvent(new Event('change'));
  const originalConfirm = window.confirm;
  try {
    window.confirm = () => true;
    editor.querySelector('[data-edit=delete]').click();
    await until(() => !section(groupId) && section('ungrouped')?.querySelectorAll('button[data-id]').length === 1);
  } finally { window.confirm = originalConfirm; }
  manager.close(); await app.refresh(); await tick();
  check(story.querySelector('[data-name="茶馆老板娘"] .dc-msg-avatar img')?.src.includes('/anime01.webp'), 'manual built-in assignment did not override automatic selection');
  passes.push('PASS 八批共 80 张透明头像；分组新建、改名、排序、移动头像、定向上传、选用、头像改名及删除生效');
  const online = addMessage('手机响了。\n\n@chat:摄影社|小林|到了吗？😊\n\n@chat:摄影社|我|在门口了。\n@chat:摄影社|小雪|**等我** ' + 'A'.repeat(120));
  const original = online.innerHTML;
  await app.openManager({tab:'modules'});
  const onlineSwitch = document.getElementById('bd-online');
  const enabledModules = document.querySelectorAll('#bam-panel .bam-module > .bam-line > [role=switch]:checked');
  check(enabledModules.length === MODULES.length, 'all rendering modules should start enabled');
  check(onlineSwitch.checked && prompts.get('dialogue-renderer/online-chat')?.includes('@chat:'), 'online chat should start enabled');
  await until(() => online.querySelectorAll('.bd-chat-row .dc-msg-avatar img').length === 3);
  check(online.querySelectorAll('.bd-chat').length === 1, 'consecutive messages share a single chat');
  const [incoming, own, other] = online.querySelectorAll('.bd-chat-row');
  for (const row of [incoming,own,other]) {
    const avatar = row.querySelector('.dc-msg-avatar').getBoundingClientRect();
    const bubble = row.querySelector('.bd-chat-text');
    const box = bubble.getBoundingClientRect();
    check(row === own ? box.right < avatar.left : box.left > avatar.right, 'chat message alignment');
    check(getComputedStyle(bubble).backgroundColor === (row === own ? 'rgb(149, 236, 105)' : 'rgb(255, 255, 255)'), 'chat message colors');
    // The outgoing tail deliberately extends 5px past the bubble. Measure text itself.
    const textRange = document.createRange();
    textRange.selectNodeContents(bubble);
    const textBounds = textRange.getBoundingClientRect();
    check(textBounds.left >= box.left && textBounds.right <= box.right && fits(row), 'long chat text must wrap');
  }
  check(incoming.querySelector('.bd-chat-text').textContent === '到了吗？😊', 'missing inline emoji');
  check(other.querySelector('strong').textContent === '等我', 'chat message rich text');
  await app.setSettings({enabled:false});
  check(online.querySelector('.bd-chat') && !online.querySelector('.bd-narration'), 'online chat can render on its own');
  onlineSwitch.click(); await tick();
  check(online.innerHTML === original && !prompts.get('dialogue-renderer/online-chat'), 'disabling chat restores markup and injection');
  passes.push('PASS 私聊与群聊独立开关、左右气泡、头像、长消息换行与原文恢复');
  manager.close();
  check(!document.querySelector('.bd-settings #bd-online'), 'chat switch leaked into drawer');
  const manifest = await (await fetch('/manifest.json')).json();
  check(manifest.display_name === '绘境' && document.querySelector('.bd-settings .inline-drawer-header b').textContent === manifest.display_name, 'extension name in manifest and drawer');
  const settingsButton = document.querySelector('.bd-manager');
  check(settingsButton.textContent === '渲染设置', 'rendering settings label');
  settingsButton.click();
  await until(() => document.querySelector('#bam-tab-modules:not([hidden])'));
  await tick();
  const modules = document.getElementById('bam-tab-modules');
  check(fits(modules) && modules.querySelectorAll('.bam-module > .bam-line > [role=switch]').length === MODULES.length-1, 'module selection and width');
  for (const trigger of modules.querySelectorAll('.bam-module-open')) trigger.click();
  await tick();
  const samples = modules.querySelectorAll('.bam-module-preview');
  check(samples.length === MODULES.length-1 && [...samples].every(el=>fits(el) && el.querySelector('[data-bd-owned]')), 'module preview overflow');
  const bank=modules.querySelector('[data-module=bank]');
  const sampleAccount=bank.querySelector('.bd-bank');
  check(fits(sampleAccount) && fits(sampleAccount.querySelector('.bd-bank-amount')) && sampleAccount.innerText.includes('15,530.00'),'bank preview');
  sampleAccount.querySelector('.bd-bank-eye').click();
  sampleAccount.querySelector('.bd-bank-toggle').click();
  check(!sampleAccount.innerText.includes('15,530') && sampleAccount.querySelectorAll('.bd-bank-row').length===4
    && !sampleAccount.innerText.includes('12,500'),'masked amounts and expanded history');
  sampleAccount.querySelector('.bd-bank-eye').click();
  check(sampleAccount.innerText.includes('12,500.00') && fits(sampleAccount.querySelector('.bd-bank-rows')),'income and expense layout');
  check(sampleAccount.querySelector('.bd-bank-time').innerText==='12月20日','wrong transaction order');
  bank.querySelector('.bam-examples button:last-child').click();
  check(!bank.querySelector('.bd-bank-ledger') && bank.querySelector('.bd-bank-amount').innerText.includes('28,650.00'),'balance only preview');
  bank.querySelector('.bam-examples button:first-child').click();
  check(bank.querySelectorAll('.bd-bank-row').length===3 && !prompts.get('dialogue-renderer/bank').includes('15530'),'bank preview isolation');
  passes.push('PASS 账户快照、仅余额预览、金额隐藏、展开流水与窄屏排版');
  for (const selector of ['.bd-trends','.bd-letter','.bd-note','.bd-memo','.bd-diary','[data-kind=poll]','[data-kind=announce]','.bd-sms','.bd-email','.bd-news']) {
    const card = modules.querySelector(selector);
    check(card && fits(card) && card.getBoundingClientRect().width > 100, 'missing or overflowing card '+selector);
  }
  const bar = modules.querySelector('.bd-poll-bar');
  check(Math.abs(parseFloat(getComputedStyle(bar,'::before').width) / bar.offsetWidth - .6) < .01,'vote share');
  check(modules.querySelectorAll('.bd-trend-item').length === 4 && modules.querySelectorAll('.bd-memo-mark').length === 3,'list layout');
  const trend = modules.querySelector('.bd-trend-topic').getBoundingClientRect();
  check(modules.querySelector('.bd-trend-meta').getBoundingClientRect().bottom <= trend.top
    && modules.querySelector('.bd-trend-data').getBoundingClientRect().top >= trend.bottom,'trend lines out of order');
  check(modules.querySelectorAll('.bd-news-comment').length === 2 && modules.querySelector('.bd-email br'),'news and mail previews');
  passes.push('PASS 短信、邮件、新闻热评、趋势列表分行');
  passes.push('PASS 热搜榜、信件、纸条、备忘录、日记、群公告与群投票预览');
  const alerts = modules.querySelectorAll('[data-module=notify] .bd-lock-card');
  check(alerts.length === 3 && [...alerts].every(fits), 'lock screen card layout');
  check(alerts[1].querySelector('.bd-lock-signals') && !alerts[2].querySelector('.bd-lock-signals'), 'call states');
  check(alerts[1].querySelector('.bd-lock-signals svg').getBoundingClientRect().width >= 32, 'incoming call icons too small');
  check(getComputedStyle(alerts[1].querySelector('.bd-lock-source')).color !== getComputedStyle(alerts[2].querySelector('.bd-lock-source')).color, 'missed call color');
  passes.push('PASS 手机通知、来电和未接来电预览');
  modules.querySelector('.bd-voice summary').click();
  check(modules.querySelector('.bd-voice').open, 'transcript did not expand');
  const stickers = document.getElementById('bam-stickers');
  stickers.open = true;
  const puppySwitches = stickers.querySelectorAll('[data-pack]');
  check(puppySwitches.length === 4 && [...puppySwitches].every(sw=>sw.checked), 'puppy pack defaults');
  const puppyCount=()=>stickers.querySelector('.bam-puppy-count').textContent;
  check(puppyCount()==='已启用 96 / 96 张','enabled puppy count');
  check(!stickers.querySelector('img'), 'gallery should wait for explicit preview');
  for (const trigger of stickers.querySelectorAll('.bam-puppy-pack button')) {
    trigger.click();
    const gallery = document.getElementById(trigger.getAttribute('aria-controls'));
    check(gallery.querySelectorAll('div').length === 24 && fits(gallery),'puppy gallery size and width');
    trigger.click();
    check(!gallery.childElementCount,'collapsed gallery should release its animations');
  }
  const chatPreview = modules.querySelector('[data-module=chat] .bam-module-preview');
  const inline = chatPreview.querySelector('.bd-chat-text');
  const large = chatPreview.querySelector('.bd-emoji');
  check(inline.textContent.endsWith('😋') && large.textContent === '🤭', 'native emoji preview');
  check(parseFloat(getComputedStyle(large).fontSize) > 2 * parseFloat(getComputedStyle(inline).fontSize)
    && getComputedStyle(large).backgroundColor === 'rgba(0, 0, 0, 0)'
    && getComputedStyle(large,'::before').display === 'none', 'standalone emoji layout');
  const uploadSticker = stickers.querySelector('input[type=file]');
  const example = (id,label) => {
    const module = document.querySelector('[data-module="'+id+'"]');
    const trigger = [...module.querySelectorAll('.bam-examples button')].find(b=>b.textContent===label);
    trigger.click();
    check(trigger.getAttribute('aria-pressed')==='true','example tab '+label);
    const preview = module.querySelector('.bam-module-preview');
    check(fits(preview),'example overflow '+label);
    return preview;
  };
  const chatCards=example('chat','消息卡片');
  const forwarded = chatCards.querySelector('.bd-forward');
  forwarded.querySelector('summary').click();
  check(forwarded.open && fits(forwarded),'expanded forward');
  await manager._switchTab('gallery');
  const gallery=document.getElementById('bam-tab-gallery');
  check(!modules.querySelector('[data-module=image]') && fits(gallery),'gallery settings in wrong tab');
  gallery.querySelector('.bam-module-open').click();
  const chatImage = example('image','聊天').querySelector('.bd-story-image');
  check(fits(chatImage) && chatImage.querySelector('.bd-photo-text').textContent.includes('陈砚')
    && !chatImage.querySelector('button'), 'chat image description');
  example('image','插图');
  const imageSettings = gallery.querySelector('.bam-image-settings');
  imageSettings.querySelector('[value=manual]').click();
  check(fits(imageSettings) && imageSettings.querySelector('#bam-image-model').offsetWidth > 100,'image settings overflow');
  imageSettings.querySelector('[value=off]').click();
  const imageApi=imageSettings.querySelector('.bam-image-api');
  imageApi.open=true;
  check(fits(imageApi) && imageApi.querySelector('#bam-image-base').offsetWidth > 100,'API fields overflow');
  check(imageApi.querySelector('input[type=password]').value==='' && !imageApi.querySelector('.bam-test-images').disabled,'write-only secret');
  check(imageApi.querySelector('#bam-image-models').value.includes('sunburst'),'models not initialized');
  const format=imageApi.querySelector('#bam-image-format');
  format.value='gemini';
  format.dispatchEvent(new Event('change',{bubbles:true}));
  check(format.offsetWidth>100 && fits(imageApi) && imageApi.querySelector('#bam-image-base').value.endsWith('/v1beta'),'Gemini selector overflow or base');
  check(imageSettings.querySelector('#bam-image-model').value==='gemini-nano-banana-3','Banana model missing');
  format.value='novelai';
  format.dispatchEvent(new Event('change',{bubbles:true}));
  await until(()=>imageSettings.querySelectorAll('.bam-nai-grid button').length===6);
  const nai=imageSettings.querySelector('.bam-nai');
  check(fits(nai) && !nai.hidden && imageSettings.querySelector('#bam-image-model').parentElement.hidden,'NAI template selection');
  nai.querySelector('button[aria-pressed=false]:last-child').click();
  check(imageSettings.querySelector('#bam-image-model').value==='nai-diffusion-4-5-full','NAI 4.5 selection');
  nai.querySelector('.bam-nai-edit').click();
  check(fits(nai.querySelector('.bam-nai-editor')) && format.disabled,'NAI template editing');
  const advanced=nai.querySelector('.bam-nai-advanced');
  check(!advanced.open && nai.querySelector('.bam-nai-negative').value.includes('lowres'),'NAI UC default and collapsed settings');
  advanced.open=true;
  check(fits(advanced) && fits(nai.querySelector('.bam-nai-values')) && fits(nai.querySelector('.bam-nai-methods'))
    && advanced.querySelector('[name=noise_schedule]').options.length===3,'NAI advanced fields overflow');
  const steps=advanced.querySelector('[name=steps]');
  steps.value='33';
  steps.dispatchEvent(new Event('input',{bubbles:true}));
  check(!nai.querySelector('.bam-nai-cost').hidden && advanced.querySelector('summary').textContent.includes('33 步'),'NAI step preview');
  nai.querySelector('.bam-nai-cancel').click();
  const testFile=new DataTransfer();
  testFile.items.add(new File([originalPortrait],'无元数据.webp',{type:'image/webp'}));
  const localFile=nai.querySelector('input[type=file]');
  localFile.files=testFile.files;
  localFile.dispatchEvent(new Event('change',{bubbles:true}));
  await until(()=>!nai.querySelector('.bam-nai-editor').hidden);
  check(fits(nai) && nai.querySelector('.bam-nai-note').textContent.includes('未找到 NAI')
    && !images.templateRequests.length,'missing metadata hint or unrequested upload');
  nai.querySelector('.bam-nai-cancel').click();
  passes.push('PASS NAI 本机导入、缺失参数提示、版本联动和窄屏编辑');
  format.value='openai';
  format.dispatchEvent(new Event('change',{bubbles:true}));
  check(!imageSettings.classList.contains('bam-dirty'),'format switch failed to restore draft');
  imageApi.open=false;
  await manager._switchTab('modules');
  passes.push('PASS 图库独立设置、聊天发图与生图 API');
  check(chatCards.querySelector('.bd-map').offsetHeight>50 && chatCards.querySelector('.bd-typing-dots'),'map and typing');
  check(example('chat','好友').querySelector('.bd-receipt-failed'),'blocked message');
  example('chat','聊天');
  check(example('rtc','视频').querySelectorAll('.bd-rtc-tile').length===2,'video and self view');
  check(example('rtc','多人').querySelectorAll('.bd-rtc-tile').length===4,'group call grid');
  check(example('rtc','来电').querySelectorAll('.bd-rtc-action').length===2,'incoming controls');
  check(example('rtc','语音').querySelector('.bd-rtc-wave'),'voice waveform');
  passes.push('PASS 语音和视频界面、多人宫格、消息卡片与好友预览');
  const selectedSticker = new DataTransfer();
  selectedSticker.items.add(new File([originalPortrait], '春天.webp', {type:'image/webp'}));
  uploadSticker.files = selectedSticker.files;
  uploadSticker.dispatchEvent(new Event('change'));
  await until(()=>stickers.querySelector('img[alt="春天"]'));
  document.getElementById('bd-online').click();
  await until(()=>prompts.get('dialogue-renderer/online-chat')?.includes('春天'));
  const uploadedPrompt = prompts.get('dialogue-renderer/online-chat');
  check(uploadedPrompt.includes('原生 Emoji') && uploadedPrompt.includes('@sticker:') && !uploadedPrompt.includes('QQ'), 'native emoji and custom uploads');
  check(uploadedPrompt.includes('线条小狗') && uploadedPrompt.includes('贴贴'), 'pack missing from default prompt');
  puppySwitches[1].click();
  await until(()=>!prompts.get('dialogue-renderer/online-chat').includes('贴贴'));
  check(prompts.get('dialogue-renderer/online-chat').includes('开心'), 'sibling pack must stay enabled');
  puppySwitches[1].click();
  await until(()=>prompts.get('dialogue-renderer/online-chat').includes('贴贴'));
  for (const [index,action] of [[2,'心虚'],[3,'看烟花']]) {
    const chatPrompt=()=>prompts.get('dialogue-renderer/online-chat');
    check(chatPrompt().includes(action),'expanded puppy pack not injected');
    puppySwitches[index].click();
    await until(()=>!chatPrompt().includes(action) && puppyCount()==='已启用 72 / 96 张');
    check(chatPrompt().includes('贴贴') && chatPrompt().includes('春天'),'changing a pack affected custom or existing stickers');
    puppySwitches[index].click();
    await until(()=>chatPrompt().includes(action) && puppyCount()==='已启用 96 / 96 张');
  }
  passes.push('PASS 线条小狗四组 96 张、按需展开、收起释放和独立注入');
  manager.close();
  const sampleChat = addMessage('@sticker:小雪|小雪|春天\n@chat:小雪|我|收到');
  await until(()=>sampleChat.querySelector('.bd-sticker-image'));
  sampleChat.querySelector('.dc-msg-avatar').click();
  await until(()=>document.querySelector('.bd-contact-dialog[open] .bd-person-head'));
  check(document.querySelector('.bd-contact-dialog .bd-person-title').textContent.includes('小雪'),'contact identity');
  const historySummary = document.querySelector('.bd-contact-dialog .bd-person-section summary');
  check(historySummary.offsetHeight>=42,'contact section touch target');
  historySummary.click();
  check(historySummary.parentElement.open && fits(historySummary),'chat history expansion');
  document.querySelector('.bd-contact-dialog .dc-msg-avatar').click();
  await until(()=>designView()?.querySelector('.bam-design-name')?.textContent.includes('小雪')&&!designView().querySelector('.bam-design-open').disabled);
  await closeDesign();
  const people = document.querySelector('#bam-role-list details');
  people.open = true;
  const selectPerson = people.querySelector('input[aria-label="选择小雪"]');
  check(selectPerson && fits(people), 'detected people list');
  selectPerson.click();
  const confirmBatch = window.confirm;
  try {
    window.confirm = () => true;
    people.querySelector('.bam-assign').click();
    await until(()=>document.querySelector('.bam-avatar-item[data-name="小雪"][data-assigned=true]'));
  } finally { window.confirm = confirmBatch; }
  manager.close();
  passes.push('PASS 模块预览、语音文字、行内和单发原生 Emoji、线条小狗分组预览与开关、上传表情、点击正文头像和聊天人物批量分配');
  const profileMessage=addMessage(MODULES.find(m=>m.id==='post').sample);
  await until(()=>profileMessage.querySelector('.bd-profile .dc-msg-avatar img'));
  const profile=profileMessage.querySelector('.bd-profile');
  const postAvatar=profileMessage.querySelector('.bd-post > .dc-msg-avatar');
  check(fits(profile) && profile.querySelectorAll('.bd-profile-tab').length===4,'profile width and sections');
  const tabOf=(card,label)=>card.querySelector('.bd-profile-tab[data-category="'+label+'"]');
  tabOf(profile,'回复').click();
  check(profile.innerText.includes('底片') && !profile.innerText.includes('明信片'),'switch profile tab');
  const upload=profile.querySelector('.bd-profile-file');
  const bannerFiles=new DataTransfer();
  bannerFiles.items.add(new File([originalPortrait], '横幅.webp', {type:'image/webp'}));
  upload.files=bannerFiles.files;
  upload.dispatchEvent(new Event('change'));
  await until(()=>profile.querySelector('.bd-profile-cover')?.naturalWidth || profile.querySelector('.bd-profile-error')?.textContent);
  check(profile.querySelector('.bd-profile-cover')?.naturalWidth,'banner upload: '+profile.querySelector('.bd-profile-error').textContent);
  postAvatar.click();
  await until(()=>document.querySelector('.bd-profile-dialog[open] .bd-profile-cover')?.naturalWidth);
  const dialog=document.querySelector('.bd-profile-dialog');
  check(fits(dialog) && dialog.innerText.includes('12.6万') && dialog.innerText.includes('第一缕光'),'history profile');
  check(dialog.querySelector('.bd-profile-cover').src===profile.querySelector('.bd-profile-cover').src,'shared cover');
  const confirmRestore=window.confirm;
  try {
    window.confirm=()=>true;
    dialog.querySelector('.bd-profile-reset').click();
    await until(()=>!document.querySelector('.bd-profile-cover'));
  } finally { window.confirm=confirmRestore; }
  check(tabOf(profile,'回复').getAttribute('aria-pressed')==='true','cover updates reset the tab');
  dialog.querySelector('.bd-profile-close').click();
  check(!document.querySelector('.bd-profile-dialog'),'profile did not close');
  passes.push('PASS 个人主页分栏、上传和恢复横幅、帖子头像打开主页与关闭');
  const soloPost=addMessage('@post:Twitter|海梦 Marin|marin_kitagawa|刚刚|期末考全科安全着陆——！！🎉\\n用拉面和刨冰庆祝！\n@image:-|抹茶刨冰');
  await until(()=>soloPost.querySelector('.bd-post > .dc-msg-avatar img'));
  const postBody=soloPost.querySelector('.bd-feed-text');
  check(postBody.innerText.includes('🎉\n用拉面') && soloPost.querySelector('.bd-post .bd-story-image'),'post line break and attached picture');
  soloPost.querySelector('.bd-post > .dc-msg-avatar img').click();
  await until(()=>document.querySelector('.bd-profile-dialog[open]'));
  const basicProfile=document.querySelector('.bd-profile-dialog[open]');
  check(fits(basicProfile) && basicProfile.querySelector('.bd-profile-handle').innerText==='@marin_kitagawa','post-only profile identity');
  check(basicProfile.querySelector('.bd-profile-text').innerText.includes('🎉\n用拉面'),'profile post line break');
  check(!basicProfile.querySelector('.bd-profile-stat') && !manager.isOpen,'unexpected stats or avatar settings');
  basicProfile.querySelector('.bd-profile-close').click();
  passes.push('PASS 帖子和主页正文换行、没有主页资料时点击头像查看发帖记录');
  const callMessage = addMessage('@rtc:视频|通话中|夏树|02:45|-|你好\n@rtc:视频|通话中|林雪、夏树|-|-|-');
  await until(()=>callMessage.querySelectorAll('.bd-rtc-surface .dc-msg-avatar img').length===5);
  const participant=callMessage.querySelector('.bd-rtc-surface');
  const fileInput=participant.querySelector('input[type=file]');
  const videoFiles=new DataTransfer();
  videoFiles.items.add(new File([originalPortrait],'通话.webp',{type:'image/webp'}));
  fileInput.files=videoFiles.files;
  fileInput.dispatchEvent(new Event('change'));
  await until(()=>callMessage.querySelectorAll('.bd-profile-cover').length===2);
  check(!callMessage.querySelector('[data-self] .bd-profile-cover'),'participant image leaked to self view');
  check(!profile.querySelector('.bd-profile-cover'),'participant image leaked to banner');
  const failed=participant.querySelector('.bd-profile-cover');
  failed.dispatchEvent(new Event('error'));
  check(!participant.querySelector('.bd-profile-cover') && participant.nextElementSibling.textContent.includes('检查图片'),
    'broken picture must return to the avatar');
  try {
    window.confirm=()=>true;
    participant.querySelector('.bd-profile-reset').click();
    await until(()=>!callMessage.querySelector('.bd-profile-cover'));
  } finally { window.confirm=confirmRestore; }
  check(getComputedStyle(participant.querySelector('.dc-msg-avatar')).visibility==='visible','failed to restore video avatar');
  passes.push('PASS 联系人记录与头像入口、通话图片按人复用、恢复头像和异常回退');
  // Stand in for the paid service with a packaged PNG. No API key or network endpoint needed.
  const {requests} = images;
  try {
    const story = addMessage('@moment:小雪|今天|一起出发！\n@image:-|海边的日出\n@like:小陈');
    await until(()=>story.querySelector('.bd-photo-text'));
    check(!story.querySelector('.bd-image-action'),'generation unexpectedly enabled');
    await app.openManager({tab:'gallery'});
    const box = document.querySelector('.bam-image-settings');
    box.querySelector('[value=auto]').click();
    box.querySelector('.bam-primary').click();
    await until(()=>story.querySelector('.bd-image-action'));
    manager.close();
    check(requests.length===0,'historical image auto-generated');
    story.querySelector('.bd-image-action').click();
    await until(()=>story.querySelector('.bd-image-result')?.naturalWidth);
    check(fits(story.querySelector('.bd-story-image')) && requests.length===1,'manual image overflow');
    story.querySelector('.bd-image-preview').click();
    const zoom=document.querySelector('dialog.bd-image-zoom[open]');
    check(zoom && zoom.querySelector('img').src===story.querySelector('.bd-image-result').src,'image zoom');
    zoom.click();
    story.querySelector('.bd-image-action').click();
    await until(()=>requests.length===2 && !story.querySelector('[aria-busy=true]'));
    const photo=addMessage('@image:摄影社|小雪|-|车窗外的城市灯火');
    for (const fn of events.get('received')) fn(context.chat.length-1,'normal');
    await until(()=>photo.querySelector('.bd-image-result')?.naturalWidth);
    check(fits(photo.querySelector('.bd-chat')) && requests.length===3,'auto chat image');
    await app.setSettings({imagesEnabled:false});
    await app.setSettings({imagesEnabled:true});
    await until(()=>photo.querySelector('.bd-image-result')?.naturalWidth);
    check(requests.length===3 && !document.querySelector('.bd-image-zoom'),'cached image restore');
    passes.push('PASS 模拟生图、查看大图、重新生成、新消息自动生图和缓存恢复');
    await app.openManager({tab:'gallery'});
    const album=document.getElementById('bam-tab-gallery');
    check(fits(album) && album.querySelectorAll('.bam-gallery-tile').length===2,'gallery list');
    album.querySelector('.bam-gallery-tile').click();
    const viewer=()=>document.querySelector('.bam-gallery-overlay:last-child');
    await until(()=>viewer()?.querySelector('.bam-gallery-stage img')?.naturalWidth);
    const sizeLine=()=>viewer().querySelector('.bam-gallery-size').textContent;
    const dimensions=()=>{
      const image=viewer().querySelector('.bam-gallery-stage img');
      return image.naturalWidth+' × '+image.naturalHeight+' px';
    };
    await until(()=>sizeLine().endsWith(dimensions()));
    check(sizeLine().includes('1.50 MB') && fits(viewer().querySelector('.bam-gallery-size')),'gallery file size and dimensions');
    check(fits(viewer()) && fits(viewer().querySelector('.bam-gallery-actions')),'gallery detail overflow');
    viewer().querySelector('[aria-label=下一张]').click();
    check(viewer().querySelector('.bam-gallery-position').textContent==='2 / 2','next image');
    await until(()=>sizeLine().endsWith(dimensions()));
    check(sizeLine().includes('1.00 MB'),'previous file size retained after navigation');
    viewer().querySelector('[data-action=avatar]').click();
    const assign=viewer().querySelector('.bam-gallery-target');
    assign.querySelector('input').value='图库摄像师';
    assign.querySelector('button').click();
    await until(()=>viewer()?.querySelector('.bam-gallery-note')?.textContent.includes('已为'));
    viewer().querySelector('.bam-back').click();
    manager.close();
    passes.push('PASS 图库浏览、左右翻图和直接设为头像');
    await app.openManager({tab:'avatar'});
    await enterPerson('测试画师');
    check(fits(designView()) && fits(designView().querySelector('.bam-design-sources')),'new portrait designer size');
    const avatarPrompt=designView().querySelector('textarea');
    avatarPrompt.value='穿着棕色针织开衫，明亮的自然光。';
    avatarPrompt.dispatchEvent(new Event('input'));
    designView().querySelector('.bam-tool-start').click();
    await until(()=>designView().querySelector('.bam-tool-preview img')?.naturalWidth);
    check(requests.at(-1).url.endsWith('/avatar') && fits(designView()) && fits(designView().querySelector('.bam-tool-footer')),'avatar preview');
    const actorRow=()=>document.querySelector('.bam-avatar-item[data-name="测试画师"]');
    check(!actorRow() && images.pictures.size===3,'preview must only save to gallery');
    designView().querySelector('.bam-tool-save').click();
    await until(()=>actorRow()&&!designView().querySelector('.bam-design-open').disabled);
    check(actorRow().querySelector('small').textContent.includes('WEBP'),'avatar is not WebP');
    check(fits(actorRow().querySelector('.bam-person-design')),'avatar actions overflow');
    await until(()=>designView()?.querySelector('.bam-current-image img').naturalWidth);
    check(designView().querySelector('.bam-current-image strong').textContent==='参考当前头像','avatar fallback');
    const referenceInput=designView().querySelector('input[type=file]');
    const refUpload=new DataTransfer();
    refUpload.items.add(new File([originalPortrait],'参考.webp',{type:'image/webp'}));
    referenceInput.files=refUpload.files;
    referenceInput.dispatchEvent(new Event('change'));
    await until(()=>!designView().querySelector('.bam-tool-save').disabled);
    designView().querySelector('.bam-reference').open=true;
    designView().querySelector('.bam-ref-save').click();
    await until(()=>!designView().querySelector('.bam-ref-show').hidden&&!designView().querySelector('.bam-design-open').disabled);
    designView().querySelector('.bam-discard').click();
    await closeDesign();
    actorRow().querySelector('.bam-person-design').click();
    await until(()=>designView()?.querySelector('.bam-current-image strong').textContent==='参考专属图');
    check(designView().querySelector('[role=switch]').checked && fits(designView().querySelector('.bam-portrait-form')),'assigned reference');
    designView().querySelector('.bam-tool-gallery').click();
    await until(()=>viewer()?.querySelector('.bam-gallery-tile'));
    viewer().querySelector('.bam-gallery-types [value=avatar]').click();
    await until(()=>viewer()?.querySelector('.bam-gallery-reload:not(:disabled)'));
    check(viewer().querySelectorAll('.bam-gallery-tile').length===1 && fits(viewer()),'avatar picker filter');
    viewer().querySelector('.bam-gallery-tile').click();
    await until(()=>sizeLine().endsWith(dimensions()));
    check(sizeLine().startsWith('生成头像 · ') && sizeLine().includes(' KB'),'portrait picker size');
    viewer().querySelector('[data-action=pick]').click();
    await until(()=>!designView().querySelector('.bam-tool-save').disabled);
    check(!designView().querySelector('.bam-portrait-draft').hidden,'reference pick from gallery');
    designView().querySelector('.bam-discard').click();
    check(designView().querySelector('.bam-current-image strong').textContent==='参考专属图','temporary selection changed the reference');
    const abandoned=designView().querySelector('textarea');
    abandoned.value='戴眼镜，浅色风衣';
    abandoned.dispatchEvent(new Event('input'));
    designView().querySelector('.bam-tool-start').click();
    await until(()=>designView().querySelector('.bam-tool-preview img')?.naturalWidth);
    designView().querySelector('.bam-back').click();
    await manager._switchTab('gallery');
    const refreshed=document.getElementById('bam-tab-gallery');
    const filterType=async value=>{
      refreshed.querySelector('.bam-gallery-types [value='+value+']').click();
      await until(()=>!refreshed.querySelector('.bam-gallery-reload').disabled);
    };
    const count=()=>refreshed.querySelectorAll('.bam-gallery-tile').length;
    check(count()===4 && fits(refreshed.querySelector('.bam-gallery-types')),'gallery after leaving preview');
    await filterType('avatar');
    check(count()===2 && refreshed.querySelector('.bam-gallery-tile img').alt===abandoned.value,'unadopted portrait missing');
    await manager.gallery.refresh();
    check(count()===2 && fits(refreshed),'avatar filter lost after reload');
    await filterType('story');
    check(count()===2,'story type filter');
    await filterType('all');
    check(count()===4,'all types filter');
    passes.push('PASS 图库保留已采用和未采用的头像、类型筛选、刷新和参考图选取');
    for (let i=1;i<=47;i++) {
      const id=String(i).padStart(64,'f');
      images.pictures.set(id,{id,version:'1',time:i,type:'story',card:'group:8',participants:[i===1?'最后一页的角色':'夏树'],description:'风景'+i});
    }
    await manager.gallery.refresh();
    const more=refreshed.querySelector('.bam-gallery-more');
    check(count()===24 && !more.hidden && fits(more),'first page size or load-more layout');
    const originalTile=refreshed.querySelector('.bam-gallery-tile');
    refreshed.querySelectorAll('.bam-gallery-tile')[23].click();
    viewer().querySelector('[aria-label=下一张]').click();
    await until(()=>viewer()?.querySelector('.bam-gallery-position').textContent==='25 / 51');
    viewer().querySelector('.bam-back').click();
    check(count()===48 && originalTile.isConnected,'next page replaced existing tiles');
    more.click();
    await until(()=>count()===51);
    check(more.hidden && fits(refreshed),'end of gallery');
    refreshed.querySelector('.bam-gallery-select').click();
    originalTile.click();
    refreshed.querySelectorAll('.bam-gallery-tile')[4].click();
    const toolbar=refreshed.querySelector('.bam-gallery-batch');
    check(!toolbar.hidden && fits(toolbar) && toolbar.innerText.includes('已选 2 张')
      && originalTile.getAttribute('aria-pressed')==='true','multi-selection on small screens');
    toolbar.querySelector('.bam-batch-cancel').click();
    check(toolbar.hidden && !originalTile.hasAttribute('aria-pressed') && !images.batchRequests.length,'cancel batch');
    passes.push('PASS 图库多选工具栏、勾选与取消');
    const actors=refreshed.querySelector('[aria-label=按出镜人物筛选]');
    actors.value='最后一页的角色';
    actors.dispatchEvent(new Event('change'));
    await until(()=>count()===1);
    check(refreshed.querySelector('.bam-gallery-tile img').alt==='风景1','full album actor filter');
    passes.push('PASS 图库服务端分页、跨页查看、显示更多和跨页人物筛选');
    manager.close();
    passes.push('PASS 头像提示词、WebP 预览保存、头像回退和独立生图参考图');
    images.settings.api.format='novelai';
    images.settings.api.avatarModel=true;
    Object.assign(images.settings,{mode:'auto',model:'nai-diffusion-5-full',models:images.settings.api.formats.find(f=>f.id==='novelai').models,styleId:'1'});
    await app.controller.imageService.refresh();
    const newScene=addMessage('@image:林雪|林雪站在书店窗前，翻看一本书。 @frame:portrait @nai:1girl, solo, full body, bookstore;girl, adult, standing, reading, white sweater\n@appearance:林雪|short hair, auburn hair, green eyes');
    for (const fn of events.get('received')) fn(context.chat.length-1,'normal');
    await until(()=>newScene.querySelector('.bd-image-result')?.naturalWidth);
    check(!newScene.textContent.includes('@appearance') && requests.at(-1).body.naiTags[1].includes('green eyes'),'appearance in first frame');
    newScene.querySelector('.bd-image-edit').click();
    await until(()=>document.querySelector('.bd-redraw'));
    const modal=document.querySelector('.bd-redraw');
    const bounds=modal.getBoundingClientRect(), viewport=window.visualViewport;
    check(bounds.left>=viewport.offsetLeft-1 && bounds.top>=viewport.offsetTop-1 &&
      bounds.right<=viewport.offsetLeft+viewport.width+1 && bounds.bottom<=viewport.offsetTop+viewport.height+1,'redraw outside visible viewport');
    check(fits(modal) && fits(modal.querySelector('section')) && modal.querySelector('[aria-pressed=true]').value==='portrait','edit frame or width');
    modal.querySelector('[value=square]').click();
    modal.querySelector('.bd-redraw-seed button').click();
    modal.querySelector('.bd-redraw-submit').click();
    await until(()=>requests.at(-1).body.frame==='square' && !newScene.querySelector('[aria-busy=true]'));
    check(requests.at(-1).body.keepOriginal && requests.at(-1).body.seed===123,'edit dropped seed or backup');
    await app.openManager({speaker:'林雪'});
    await until(()=>designView()&&!designView().querySelector('.bam-design-open').disabled);
    const portraitModel=designView().querySelector('.bam-avatar-model');
    const portraitStyle=designView().querySelector('.bam-avatar-style');
    await until(()=>portraitModel.textContent.includes('V4.5 Full'));
    check(portraitModel.value==='' && portraitStyle.parentElement.hidden,'default avatar model');
    const switchPortrait=text=>{
      portraitModel.value=[...portraitModel.options].find(o=>o.textContent.includes(text)).value;
      portraitModel.dispatchEvent(new Event('change'));
    };
    switchPortrait('V4.5 Full');
    check(portraitStyle.value==='6' && portraitStyle.offsetWidth>100 && fits(portraitStyle) && fits(portraitModel)
      && fits(designView().querySelector('.bam-portrait-ai')),'NAI avatar selector or mobile layout');
    switchPortrait('sunburst');
    check(portraitStyle.parentElement.hidden && images.settings.styleId==='1','avatar model changed global style');
    passes.push('PASS 头像模型选择、NAI 画风按版本过滤及窄屏布局');
    designView().querySelector('.bam-design-open').click();
    check(fits(designView()) && designView().querySelector('.bam-tag-content').value.includes('green eyes'),'appearance editor');
    manager.close();
    passes.push('PASS 首次出镜建档、画幅切换、编辑重绘和原图保留');
    images.settings.api.followNaiStyle=true;
    images.settings.routes={sfw:{format:'openai',model:'gpt-image-2.6-sunburst'},nsfw:{format:'novelai',styleId:'1'}};
    await app.openManager({tab:'gallery'});
    document.querySelector('#bam-tab-gallery .bam-module-open').click();
    const routes=document.querySelector('.bam-route-choices');
    await until(()=>document.querySelectorAll('.bam-nai-grid button').length===6);
    for (const choice of routes.querySelectorAll('select')) {
      const option=[...choice.options].find(o=>o.textContent==='跟随当前 NAI 画风');
      check(option && choice.offsetWidth>0,'follow option missing');
      choice.value=option.value;
      choice.dispatchEvent(new Event('change',{bubbles:true}));
    }
    document.querySelector('.bam-nai-grid button:last-child').click();
    check(routes.textContent.includes('SFW、NSFW 跟随「暖光人物」') && fits(routes),'follow style preview or layout');
    manager.close();
    passes.push('PASS 两个剧情分流可分别跟随当前画风，切换模板即时预览');
  } finally { images.restore(); }
  output.textContent = passes.join('\n'); output.dataset.status = 'passed';
} catch (error) {
  output.textContent = passes.join('\n') + '\nFAIL ' + (error.stack || error.message);
  output.dataset.status = 'failed';
}
