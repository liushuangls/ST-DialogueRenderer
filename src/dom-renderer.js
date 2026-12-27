import { storyImage } from "./story-image.js?v=2.40.15";
import { bankCard } from "./bank-card.js?v=2.40.15";
import { READING_PALETTES, READING_FONTS, readingPaletteId } from "./config.js?v=2.40.15";
import { parseDialogueLine, isDialogueCandidate, receiptTypes, requiresWholeUnits } from "./protocol.js?v=2.40.15";
import { DEFAULT_SETTINGS } from "./settings.js?v=2.40.15";

import { PARENT, moduleEnabled, moduleFor } from "./modules.js?v=2.40.15";
import { speakerName, nameKey } from "./role-rules.js?v=2.40.15";
import { appendProfileDetail, profileCard, profileKey } from "./social-profile.js?v=2.40.15";
import { bindPicture } from "./personal-image.js?v=2.40.15";
import { callScreen } from "./call-screen.js?v=2.40.15";
import { attachment, receipt } from "./chat-extras.js?v=2.40.15";
import { contactCard, friendCard } from "./contacts.js?v=2.40.15";
import { chatContent, chatNotice, icon, lockCard, mailCard, newsCard, newsComment, paperCard, sceneCard,
  socialCard, socialDetail, trendBoard, trendItem } from "./story-cards.js?v=2.40.15";

const BLOCKS = new Set(['P', 'DIV', 'BLOCKQUOTE', 'LI']);
export const PROTECTED_VIEWS = 'pre,iframe,details,[data-bd-owned],.mes_reasoning,.TH-render,.xiaobaix-iframe-wrapper';
const STYLE_PROTECTED = PROTECTED_VIEWS + ',script,style,custom-style,textarea,button,audio,video';
const PROTECTED_BLOCKS = STYLE_PROTECTED + ',table';
const PROTECTED = PROTECTED_BLOCKS + ',code';
let nextViewId = 0;
const AVATAR_COLORS = ['#92718f', '#528884', '#ac735c', '#409867', '#7b709c', '#ac8055', '#977047', '#a76477', '#526bab', '#547f9c'];

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Record text-node positions so rich text survives splitting a paragraph at <br>.
function linesOf(node) {
  const lines = [{ text: '', spans: [] }];
  const newline = () => lines.push({ text: '', spans: [] });
  function visit(child) {
    if (child.nodeType === 3) {
      let offset = 0;
      const parts = child.data.split('\n');
      parts.forEach((part, index) => {
        const line = lines.at(-1);
        if (part.length) line.spans.push({ node: child, from: offset, start: line.text.length, end: line.text.length + part.length });
        line.text += part;
        offset += part.length + 1;
        if (index < parts.length - 1) newline();
      });
    } else if (child.nodeType === 1) {
      if (child.tagName === 'BR') newline();
      else for (const nested of child.childNodes) visit(nested);
    }
  }
  visit(node);
  return lines;
}

function rangeFor(doc, line, start = 0, end = line.text.length) {
  const first = line.spans.find(span => start < span.end);
  const last = line.spans.findLast(span => end > span.start);
  if (!first || !last || end <= start) return null;
  const range = doc.createRange();
  range.setStart(first.node, first.from + Math.max(0, start - first.start));
  range.setEnd(last.node, last.from + Math.min(last.end - last.start, end - last.start));
  return range;
}

function cloneInline(range) {
  let fragment = range.cloneContents();
  let parent = range.commonAncestorContainer;
  if (parent.nodeType === 3) parent = parent.parentElement;
  while (parent && !BLOCKS.has(parent.tagName) && !parent.classList.contains('mes_text')) {
    const wrapper = parent.cloneNode(false);
    wrapper.append(fragment);
    fragment = range.startContainer.ownerDocument.createDocumentFragment();
    fragment.append(wrapper);
    parent = parent.parentElement;
  }
  return fragment;
}

// Leading BRs left by host formatting would otherwise consume the first-line indent.
function markLeadingBreaks(paragraph, token) {
  if (paragraph.firstElementChild?.tagName !== 'BR' || !paragraph.textContent.trim()) return;
  for (const child of paragraph.childNodes) {
    if (child.nodeType === 8 || (child.nodeType === 3 && /^[\t\n\r\f ]*$/.test(child.data))) continue;
    if (child.nodeName !== 'BR') break;
    child.dataset.bdLeadingBreak = token;
  }
}

function candidates(root) {
  const result = [];
  function visit(node) {
    if (node.nodeType === 3) {
      if (node.textContent.includes('@')) result.push(node);
      return;
    }
    if (node.nodeType !== 1 || node.matches(PROTECTED)) return;
    if (node.querySelector(PROTECTED_BLOCKS)) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    const nestedBlocks = node.querySelector('p,div,blockquote,li');
    if (BLOCKS.has(node.tagName) && !nestedBlocks) result.push(node);
    else for (const child of node.childNodes) visit(child);
  }
  for (const node of root.childNodes) visit(node);
  return result;
}

function createAvatar(doc, name) {
  const avatar = element(doc, 'div', 'dc-msg-avatar');
  avatar.setAttribute('aria-hidden', 'true');
  const placeholder = element(doc, 'span', 'dc-msg-avatar-ph');
  let hash = 0;
  for (const letter of name.toLowerCase()) hash = (Math.imul(hash, 31) + letter.codePointAt(0)) >>> 0;
  placeholder.style.backgroundColor = AVATAR_COLORS[hash % AVATAR_COLORS.length];
  avatar.append(placeholder);
  return { avatar, placeholder };
}

// Keep the original line box under the cover so revealing a thought never moves the page.
function coverThought(doc, text, body, name) {
  const toggle = element(doc,'button','bd-thought-toggle');
  toggle.type = 'button';
  toggle.append(icon(doc,'eye'),'查看心声');
  text.classList.add('bd-masked-thought');
  text.prepend(toggle);
  function reveal(open) {
    toggle.setAttribute('aria-expanded',String(open));
    toggle.setAttribute('aria-label',(open ? '收起' : '查看') + name + '的心声');
    body.toggleAttribute('inert',!open);
    if (open) body.removeAttribute('aria-hidden');
    else body.setAttribute('aria-hidden','true');
  }
  reveal(false);
  text.addEventListener('click',event => {
    if (event.target.closest('a')) return;
    const selection = doc.getSelection();
    if (selection && !selection.isCollapsed && body.contains(selection.anchorNode)) return;
    event.stopPropagation();
    reveal(toggle.getAttribute('aria-expanded') !== 'true');
  });
}

export function createDialogueRow(doc, name, type, content, maskThoughts = true) {
  const thought = type === 'think';
  const msg = element(doc, 'div', 'dc-msg');
  msg.dataset.name = name.toLowerCase();
  msg.dataset.thought = thought ? '1' : '0';
  const speaker = element(doc, 'div', 'dc-msg-speaker');
  const { avatar, placeholder } = createAvatar(doc, name);
  speaker.append(element(doc, 'span', 'dc-msg-name', name), avatar);
  const text = element(doc, 'div', 'dc-msg-text');
  const body = element(doc, 'span', 'dc-msg-text-content' + (thought ? ' dc-msg-text-content-thought' : ''));
  body.append(content);
  text.append(body);
  if (thought && maskThoughts) coverThought(doc,text,body,name);
  msg.append(speaker, text);
  return { node: msg, avatar, placeholder };
}

function createChatRow(doc, name, own) {
  const node = element(doc, 'div', 'bd-chat-row');
  node.dataset.name = name.toLowerCase();
  node.dataset.own = String(own);
  const { avatar, placeholder } = createAvatar(doc, name);
  const column = element(doc, 'div', 'bd-chat-column');
  const text = element(doc, 'div', 'bd-chat-text');
  column.append(element(doc, 'span', 'bd-chat-name', name), text);
  node.append(avatar, column);
  return { node, avatar, placeholder };
}

export function setDialogueAvatar({ avatar, placeholder }, url) {
  if (!url) {
    if (avatar.firstElementChild !== placeholder) avatar.replaceChildren(placeholder);
    return;
  }
  let image = avatar.querySelector('img');
  if (!image) {
    image = avatar.ownerDocument.createElement('img');
    image.alt = '';
    image.addEventListener('error', () => {
      if (image.parentNode === avatar) avatar.replaceChildren(placeholder);
    }, { once: true });
    image.src = url;
    avatar.replaceChildren(image);
  } else if (image.getAttribute('src') !== url) image.src = url;
}

function inlineContent(doc, entry, line) {
  const range = entry.text && rangeFor(doc, line, entry.start, entry.end);
  return range ? cloneInline(range) : entry.text;
}

function trackAvatar(row, name, mood, assets, isAlive, updates) {
  let assetRevision = 0;
  function updateAssets() {
    const revision = ++assetRevision;
    if (mood) {
      const groupId = assets.getMood(mood)?.id || '';
      if (row.node.dataset.moodGroup !== groupId) row.node.dataset.moodGroup = groupId;
    }
    assets.resolve(name, mood ?? '').then(resolved => {
      if (isAlive() && revision === assetRevision) setDialogueAvatar(row, resolved.avatar);
    }).catch(error => { if (isAlive() && revision === assetRevision) assets.onError(error); });
  }
  updates.push(updateAssets);
  updateAssets();
}

function renderEntry(doc, entry, line, assets, isAlive, options, updates) {
  if (entry.type === 'bank') return bankCard(doc,entry);
  const content = inlineContent(doc,entry,line);
  const name = entry.name && speakerName(entry.name, options.userName);
  const type = entry.type;
  if (type === 'image' && !entry.room) return storyImage(doc,entry,content,options,isAlive);
  if (type === 'rtc') {
    const portrait = participant => {
      const tile = createAvatar(doc,participant);
      trackAvatar(tile,participant,null,assets,isAlive,updates);
      return tile.avatar;
    };
    const bindImage = options.bannerScope && options.onBannerChange && ((surface,participant)=>{
      const key = JSON.stringify(['rtc',options.bannerScope,nameKey(participant)]);
      bindPicture(surface,assets.db,key,isAlive,options.onBannerChange,updates,participant);
    });
    return callScreen(doc,entry,content,options.userName,portrait,bindImage);
  }
  if (type === 'sms' || type === 'email') {
    const sender = speakerName(entry.sender, options.userName);
    const recipient = speakerName(entry.recipient, options.userName);
    return mailCard(doc, entry, content, sender, recipient, sender === '我' || nameKey(sender) === nameKey(options.userName));
  }
  if (type === 'news') return newsCard(doc, entry, content);
  if (type === 'newscomment') return newsComment(doc, entry, content, name);
  if (type === 'trend') return trendItem(doc, entry, content);
  if (['letter','note','memo','diary'].includes(type)) {
    const recipient = entry.target && speakerName(entry.target, options.userName);
    return paperCard(doc, entry, content, name, recipient);
  }
  if (type === 'scene') return sceneCard(doc, entry);
  if (type === 'notify') return lockCard(doc, entry, content);
  if (['time','notice','recall'].includes(type)) return chatNotice(doc, entry, name);
  if (['comment','like','stats'].includes(type)) return socialDetail(doc, entry, name, content);
  let row;
  if (entry.room) {
    const own = nameKey(name) === nameKey(options.userName) || name === '我';
    row = createChatRow(doc, name, own);
    if (type === 'image') {
      row.node.dataset.kind = type;
      row.node.querySelector('.bd-chat-text').append(storyImage(doc,entry,content,options,isAlive));
    } else if (['location','forward','typing'].includes(type)) {
      attachment(doc,entry,content,row,options.userName);
    } else {
      const update = chatContent(doc, entry, content, row, assets, isAlive, options);
      if (update) updates.push(update);
    }
    if (entry.receipt) receipt(doc,row,entry.receipt);
  } else if (type === 'contact' || type === 'friend') {
    row = createAvatar(doc,name);
    row.node = type === 'contact' ? contactCard(doc,entry,name,row.avatar,options.contactHistory)
      : friendCard(doc,entry,name,row.avatar,content);
  } else if (type === 'profile') {
    row = createAvatar(doc,name);
    row.node = profileCard(doc,entry,name,content,row.avatar);
    if (options.bannerScope && options.onBannerChange) {
      bindPicture(row.node.querySelector('.bd-profile-banner'),assets.db,profileKey(options.bannerScope,{...entry,name}),isAlive,options.onBannerChange,updates);
    }
  } else if (type === 'phone') {
    row = createAvatar(doc, name);
    row.node = lockCard(doc, entry, content, name, row.avatar);
  } else if (entry.mood) {
    row = createDialogueRow(doc, name, type, content, options.thoughtMaskEnabled);
  } else {
    row = createAvatar(doc, name);
    row.node = (PARENT[type] ? socialDetail : socialCard)(doc, entry, name, content, row.avatar);
  }
  const profile = options.onProfile && (type === 'post' || type === 'quote' || type === 'postreply');
  const contact = options.onContact && !options.contactHistory && nameKey(name) !== nameKey(options.userName)
    && name !== '我' && (entry.room || type === 'contact' || type === 'friend');
  if (options.onAvatar || profile || contact) {
    const avatar = row.avatar;
    avatar.removeAttribute('aria-hidden');
    avatar.setAttribute('role','button');
    avatar.setAttribute('aria-label',profile ? '查看' + name + '的个人主页'
      : contact ? '查看' + name + '的联系人资料' : '设置' + name + '的头像');
    avatar.tabIndex = 0;
    const open = event => {
      if (!isAlive()) return;
      event.preventDefault(); event.stopPropagation();
      if (profile) options.onProfile(entry);
      else if (contact) options.onContact(name);
      else options.onAvatar(name);
    };
    avatar.addEventListener('click',open);
    avatar.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') open(event);
    });
  }
  trackAvatar(row,name,entry.mood,assets,isAlive,updates);
  return row.node;
}

export function applyStyles(root, settings) {
  const mode = readingPaletteId(settings);
  if (root.dataset.bdColorMode !== mode) root.dataset.bdColorMode = mode;
  const px = (key, fallback) => Number.isFinite(Number(settings[key])) ? Number(settings[key]) + 'px' : fallback;
  const palette = READING_PALETTES[mode];
  const fonts = key => READING_FONTS[settings[key]]?.stack ?? (JSON.stringify(settings[key]) + ',system-ui,sans-serif');
  const size = settings.style_avatarSize < 0 ? 'var(--bd-auto-avatar)' : Math.min(120, Math.max(36, Number(settings.style_avatarSize))) + 'px';
  const radius = settings.style_avatarShape === 'circle' ? '50%' : settings.style_avatarShape === 'square' ? '0px' : '8px';
  const css = {
    '--bd-color': palette.ink,
    '--bd-paper': palette.paper,
    '--bd-narration-color': palette.narration,
    '--bd-speech-color': palette.speech,
    '--bd-bubble-border': palette.bubbleBorder,
    '--bd-name-color': palette.name,
    '--bd-narration-size': px('style_narrationFontSize', '17px'),
    '--bd-dialogue-size': px('style_dialogueFontSize', '15px'),
    '--bd-narration-weight': settings.style_narrationFontWeight,
    '--bd-dialogue-weight': settings.style_dialogueFontWeight,
    '--bd-name-weight': settings.style_nameFontWeight,
    '--bd-narration-font': fonts('style_narrationFontFamily'),
    '--bd-dialogue-font': fonts('style_dialogueFontFamily'),
    '--bd-name-font': fonts('style_nameFontFamily'),
    '--bd-narration-line-height': settings.style_narrationLineHeight,
    '--bd-dialogue-line-height': settings.style_dialogueSpacing < 0 ? '1.85' : Math.max(Number(settings.style_dialogueFontSize) * 1.35,
      Number(settings.style_dialogueFontSize) + Number(settings.style_dialogueSpacing)) + 'px',
    '--bd-narration-left': settings.style_narrationIndent < 0 ? 'var(--bd-page-inset)' : px('style_narrationIndent', '0px'),
    '--bd-narration-right': settings.style_narrationPaddingRight < 0 ? 'var(--bd-page-inset)' : px('style_narrationPaddingRight', '0px'),
    '--bd-narration-radius': px('style_narrationBorderRadius', '0px'),
    '--bd-indent': Number(settings.style_narrationTextIndent) + 'em',

    '--bd-avatar-size': size, '--bd-avatar-radius': radius,
  };
  for (const [key, value] of Object.entries(css)) {
    const next = String(value);
    if (root.style.getPropertyValue(key) !== next) root.style.setProperty(key, next);
  }
}

/** Decorate host-formatted DOM; no raw-message regex pass and no code-block iframe. */
export function decorateMessage(root, assets, options = {}) {
  const { signal, streaming = false } = options;
  const settings = { ...DEFAULT_SETTINGS, ...options, autoImages:[], refreshImages:[], imageCleanups:[], userName:options.userName ?? '' };
  settings.thoughtEnabled = options.thoughtEnabled ?? settings.enabled;
  const enabled = moduleEnabled(settings, moduleFor('say')) || moduleEnabled(settings, moduleFor('think'));
  if (signal?.aborted) return { dispose() {}, updateStyles() {}, updateAssets() {}, diagnostics: [], count: 0 };
  if (root.classList.contains('bd-content') || root.hasAttribute('data-bd-view')) throw new Error('该消息已经由绘境接管');
  const doc = root.ownerDocument;
  const diagnostics = [];
  const resolveOwner = options.bankResolve || (value=>speakerName(value,settings.userName));
  let markerIndex = 0;
  let count = 0;
  let lastTextNode = null;
  if (streaming) {
    const walker = doc.createTreeWalker(root, doc.defaultView.NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (walker.currentNode.data.trim()) lastTextNode = walker.currentNode;
  }
  const isTail = line => {
    const end = line.text.trimEnd().length;
    const span = line.spans.findLast(item => end > item.start);
    return span?.node === lastTextNode && span.from + end - span.start === lastTextNode.data.trimEnd().length;
  };
  let previous = null;
  let parent = null;
  const blocks = candidates(root).map(original => {
    let before = original.previousSibling;
    while (before?.nodeType === 3 && !before.data.trim()) before = before.previousSibling;
    const adjacent = !!previous && before === previous;
    if (!adjacent) parent = null;
    previous = original;
    const lines = linesOf(original);
    const parsed = lines.map(line => {
      if (!isDialogueCandidate(line.text, settings)) {
        if (line.text.trim()) parent = null;
        return { kind: 'text' };
      }
      const start = line.text.indexOf('@');
      const span = line.spans.find(item => item.start <= start && start < item.end);
      if (span?.node.parentElement?.closest('code,pre')) { parent = null; return {kind:'text'}; }
      markerIndex++;
      const incomplete = streaming && isTail(line);
      let result = parseDialogueLine(line.text, { incomplete });
      if (result.type==='appearance') {
        count++;
        return result;
      }
      if (result.type === 'rtc' && result.participants.every(n=>nameKey(speakerName(n,settings.userName)) === nameKey(settings.userName))) {
        result = {kind:incomplete ? 'incomplete' : 'invalid',reason:'通话需填写对方姓名'};
      }
      if (result.type === 'image' && result.room && !settings.onlineEnabled) {
        parent = null;
        return {kind:'text'};
      }
      if (incomplete && (result.type === 'bank' || result.type === 'txn')) return {kind:'incomplete'};
      if (result.type === 'bank') {
        result.name = resolveOwner(result.name);
        result.transactions = [];
        parent = result;
      } else if (result.type === 'txn') {
        if (parent?.type !== 'bank') result = {kind:'invalid',reason:'流水需要紧跟银行账户'};
        else if (result.name && nameKey(resolveOwner(result.name))!==nameKey(parent.name)) {
          result = {kind:'invalid',reason:'流水与上方账户的户主不一致'};
        } else if (requiresWholeUnits(parent.currency) && result.cents%100) {
          result = {kind:'invalid',reason:parent.currency+' 金额需为整数'};
        } else {
          // Older three-field rows put the owner's name in the time slot.
          if (nameKey(resolveOwner(result.time))===nameKey(parent.name)) result.time = '';
          parent.transactions.push(result);
        }
      } else if (result.type === 'image' && !result.room && ['moment','post','news'].includes(parent?.type)) {
        result.attached = true;
      } else if (result.type === 'receipt') {
        if (receiptTypes.has(parent?.type) && parent.room === result.room) parent.receipt = result.state;
        else result = {kind:incomplete ? 'incomplete' : 'invalid',reason:'回执需要紧跟同一会话的消息'};
        parent = null;
      } else if (result.kind === 'dialogue' && PARENT[result.type]) {
        const owner = PARENT[result.type];
        if (owner !== parent?.type) result = {kind:incomplete ? 'incomplete' : 'invalid',
          reason:owner === 'news' ? '热门评论需要紧跟新闻报道' : owner === 'profile' ? '主页资料需要紧跟个人主页' : '互动行需要紧跟所属动态'};
        else if (owner === 'post') result.platform = parent.platform;
        else if (result.type === 'account') {
          if (parent.hasAccount) result = {kind:incomplete ? 'incomplete' : 'invalid',reason:'每张主页只能附加一条账号信息'};
          parent.hasAccount = true;
        }
      } else parent = result;
      if (result.kind !== 'dialogue') parent = null;
      if (result.kind === 'invalid') diagnostics.push({ marker: markerIndex, reason: result.reason });
      if (result.kind === 'dialogue') count++;
      return result;
    });
    if (!parsed.some(item => item.kind === 'dialogue')) parent = null;
    return { original, lines, parsed, adjacent };
  });
  if (!count) return { dispose() {}, updateStyles() {}, updateAssets() {}, diagnostics, count };
  const viewId = 'bd-' + (++nextViewId);
  const patches = [];
  const marked = [];
  const assetUpdates = [];
  let alive = !signal?.aborted;
  const hadStyle = root.hasAttribute('style');
  const oldColorMode = root.getAttribute('data-bd-color-mode');
  const oldProperties = new Map(Array.from(root.style).filter(key => key.startsWith('--bd-'))
    .map(key => [key, [root.style.getPropertyValue(key), root.style.getPropertyPriority(key)]]));
  let ownedProperties = [];
  try {
    root.classList.add('bd-content');
    root.dataset.bdView = viewId;
    applyStyles(root, assets.settings);
    ownedProperties = Array.from(root.style).filter(key => key.startsWith('--bd-'));

    let thread = null;
    for (const { original, lines, parsed, adjacent } of blocks) {
      if (!parsed.some(line => line.kind === 'dialogue')) { thread = null; continue; }
      // Adjacent Markdown paragraphs can share a thread but keep their own restore markers.
      if (!adjacent) thread = null;
      const segment = element(doc, 'div', 'bd-segment');
      if (!enabled) segment.classList.add('bd-chat-only');
      const token = viewId + ':' + patches.length;
      segment.dataset.bdOwned = token;
      let narration;
      lines.forEach((line, index) => {
        const entry = parsed[index];
        if (entry.kind === 'dialogue') {
          narration = null;
          if (entry.type === 'receipt' || entry.type === 'txn' || entry.type==='appearance') return;
          if (PARENT[entry.type] === 'profile') {
            appendProfileDetail(thread,entry,inlineContent(doc,entry,line));
            return;
          }
          const rendered = renderEntry(doc, entry, line, assets, () => alive, settings, assetUpdates);
          if (entry.attached) {
            // Keep the interaction container current for following likes, stats and replies.
            const time = thread.previousElementSibling;
            (time?.classList.contains('bd-post-time') ? time : thread).before(rendered);
          } else if (entry.room) {
            if (thread?.dataset.room !== entry.room) {
              thread = element(doc, 'section', 'bd-chat');
              thread.dataset.room = entry.room;
              thread.setAttribute('aria-label', '聊天记录 · ' + entry.room);
              thread.append(element(doc, 'div', 'bd-chat-title', entry.room));
              segment.append(thread);
            }
            thread.append(rendered);
          } else if (entry.type === 'trend') {
            if (thread?.dataset.trendPlatform !== entry.platform) {
              thread = trendBoard(doc, entry.platform);
              segment.append(thread);
            }
            thread.append(rendered);
          } else if (PARENT[entry.type]) {
            thread.append(rendered);
          } else {
            thread = entry.type === 'profile' ? rendered : rendered.querySelector('.bd-reactions');
            segment.append(rendered);
          }
        } else if (line.text.trim()) {
          thread = null;
          if (!narration) { narration = element(doc, 'div', enabled ? 'dc-narration-block' : ''); segment.append(narration); }
          const p = element(doc, 'p');
          const range = rangeFor(doc, line);
          if (range) p.append(cloneInline(range));
          narration.append(p);
        }
      });
      if (!segment.childNodes.length) segment.hidden=true;
      original.replaceWith(segment);
      patches.push({ original, segment, token });
    }
    // Decorate only plain narrative blocks. Dedicated HTML/code runtimes keep ownership.
    for (const node of enabled ? root.children : []) {
      if (!node.matches('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,hr,table') || node.matches(STYLE_PROTECTED) || node.querySelector(STYLE_PROTECTED)) continue;
      if (!node.classList.contains('bd-narration')) {
        const hadClass = node.hasAttribute('class');
        const token = viewId + ':' + marked.length;
        node.classList.add('bd-narration');
        node.dataset.bdNarration = token;
        marked.push({ node, hadClass, token });
        if (node.tagName === 'P') markLeadingBreaks(node, token);
      }
    }
  } catch (error) {
    ownedProperties = Array.from(root.style).filter(key => key.startsWith('--bd-'));
    dispose();
    throw error;
  }
  function dispose({ replacementRoot } = {}) {
    if (!alive) return;
    alive = false;
    for (const cleanup of settings.imageCleanups) cleanup();
    const roots = [root];
    // Other renderers may rewrite innerHTML or copy the message root. Tokens survive
    // those copies, so restore our projections while preserving their HTML/iframes.
    if (replacementRoot && replacementRoot !== root && (replacementRoot.dataset.bdView === viewId
      || replacementRoot.querySelector(`[data-bd-owned^="${viewId}:"]`))) roots.unshift(replacementRoot);
    for (const { original, segment, token } of patches) {
      const copies = roots.flatMap(target => [...target.querySelectorAll(`[data-bd-owned="${token}"]`)]);
      if (!copies.length && segment.parentNode) copies.push(segment);
      copies.forEach((copy, index) => copy.replaceWith(index === 0 ? original : original.cloneNode(true)));
    }
    for (const { node, hadClass, token } of marked) {
      const copies = new Set([node, ...roots.flatMap(target => [...target.querySelectorAll(`[data-bd-narration="${token}"]`)])]);
      for (const copy of copies) {
        for (const br of copy.querySelectorAll(`br[data-bd-leading-break="${token}"]`)) br.removeAttribute('data-bd-leading-break');
        copy.classList.remove('bd-narration');
        copy.removeAttribute('data-bd-narration');
        if (!hadClass && !copy.className) copy.removeAttribute('class');
      }
    }
    for (const target of roots) {
      target.classList.remove('bd-content');
      target.removeAttribute('data-bd-view');
      if (oldColorMode === null) target.removeAttribute('data-bd-color-mode');
      else target.setAttribute('data-bd-color-mode', oldColorMode);
      for (const key of ownedProperties) {
        const old = oldProperties.get(key);
        if (old) target.style.setProperty(key, ...old); else target.style.removeProperty(key);
      }
      if (!hadStyle && target.style.length === 0) target.removeAttribute('style');
    }
    signal?.removeEventListener('abort', dispose);
  }
  signal?.addEventListener('abort', dispose, { once: true });
  return {
    dispose,
    refreshImages() {
      for (const refresh of settings.refreshImages) refresh();
    },
    generateImages() {
      for (const generate of settings.autoImages) void generate();
    },
    updateStyles: settings => { if (alive) applyStyles(root, settings); },
    updateAssets() {
      if (!alive) return;
      applyStyles(root, assets.settings);
      for (const update of assetUpdates) update();
    },
    diagnostics, count,
  };
}
