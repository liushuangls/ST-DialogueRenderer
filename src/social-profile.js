import { parseDialogueLine } from "./protocol.js?v=2.43.1";
import { nameKey, socialLines, speakerName } from "./role-rules.js?v=2.43.1";
import { button, icon, multilineBody, node } from "./story-cards.js?v=2.43.1";

const handleOf = value => value === '-' ? '' : nameKey(value).replace(/^@/,'');
const categories = ['帖子','回复','媒体','喜欢'];

export function profileKey(scope, entry) {
  const handle = handleOf(entry.handle);
  return JSON.stringify([scope,nameKey(entry.platform),handle ? '@' : 'name',handle || nameKey(entry.name)]);
}

// Read the current swipe only, on demand. A missing handle may fall back to a unique
// display name, but must never connect two distinct accounts with the same name.
export function findProfile(context, author) {
  const wanted = handleOf(author.handle);
  const platform = nameKey(author.platform);
  const name = nameKey(speakerName(author.name,context.name1));
  const matches = new Map();
  const sameNameHandles = new Set();
  const posts = [];
  const chat = context.chat || [];
  for (let i=chat.length-1; i>=0; i--) {
    if (!/@(?:profile|post):/.test(chat[i]?.mes || '')) continue;
    let current;
    const records = [];
    const recent = [];
    for (const line of socialLines(chat[i])) {
      if (!line.trim()) continue;
      const item = parseDialogueLine(line);
      if (current && (item.type === 'account' || item.type === 'profileitem')) {
        current.lines.push(line);
        continue;
      }
      current = null;
      if (item.type !== 'profile' && item.type !== 'post') continue;
      const handle = handleOf(item.handle);
      if (platform !== nameKey(item.platform)) continue;
      const sameName = nameKey(speakerName(item.name,context.name1)) === name;
      if (sameName && handle) sameNameHandles.add(handle);
      if (wanted && handle ? wanted !== handle : !sameName) continue;
      if (item.type === 'post') {
        if (posts.length < 10 && handle === wanted) recent.push(item);
      } else {
        current = { handle, lines:[line] };
        records.push(current);
      }
    }
    posts.push(...recent.reverse().slice(0,10-posts.length));
    for (const record of records.reverse()) {
      if (!matches.has(record.handle)) matches.set(record.handle,record.lines);
    }
  }
  const uniqueName = sameNameHandles.size <= 1 && (!wanted || !sameNameHandles.size || sameNameHandles.has(wanted));
  let lines = wanted && matches.has(wanted) ? matches.get(wanted)
    : uniqueName && matches.size === 1 ? matches.values().next().value : null;
  if (!wanted && !uniqueName) posts.length = 0;
  if (!lines) {
    // A clicked post can stand on its own when the story has no profile record.
    if (!author.text && !posts.length) return null;
    const nickname = author.name === '-' ? (wanted || '未署名') : author.name;
    lines = ['@profile:'+author.platform+'|'+nickname+'|'+author.handle+'|-|-|-|-|-'];
    if (author.type === 'postreply') lines.push('@profileitem:回复|-|'+author.text);
    else if (author.type === 'quote' || !posts.length) posts.unshift(author);
  }
  const seen = new Set(lines.map(line=>parseDialogueLine(line)).filter(item=>['置顶','帖子'].includes(item.category)).map(item=>item.text));
  for (const post of posts.slice(0,10)) {
    if (seen.has(post.text)) continue;
    lines.push('@profileitem:帖子|' + (post.time || '-') + '|' + post.text);
    seen.add(post.text);
  }
  return lines.join('\n');
}

export function profileCard(doc, entry, name, content, avatar) {
  const card = node(doc,'article','bd-profile');
  card.setAttribute('aria-label',name + '的个人主页');
  const banner = node(doc,'div','bd-profile-banner');
  if (entry.platform !== '-') banner.append(node(doc,'span','bd-profile-platform',entry.platform));
  const body = node(doc,'div','bd-profile-body');
  const top = node(doc,'div','bd-profile-top',avatar);
  const title = node(doc,'div','bd-profile-title',node(doc,'span','bd-profile-name',name));
  body.append(top,title);
  if (entry.handle !== '-') body.append(node(doc,'div','bd-profile-handle','@' + entry.handle.replace(/^[@＠]/,'')));
  if (entry.text !== '-') body.append(multilineBody(doc,content,'bd-profile-bio'));
  const stats = node(doc,'div','bd-profile-stats');
  for (const [key,label] of [['following','关注'],['followers','粉丝'],['works','作品'],['likes','获赞']]) {
    if (entry[key] === '-') continue;
    const statistic = node(doc,'span','bd-profile-stat',node(doc,'b','',entry[key]));
    statistic.append(' '+label);
    stats.append(statistic);
  }
  body.append(node(doc,'div','bd-profile-meta'),stats);
  const tabs = node(doc,'div','bd-profile-tabs');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label','主页栏目');
  card.append(banner,body,tabs,node(doc,'div','bd-profile-items'));
  return card;
}

function accountInfo(card, entry) {
  const doc = card.ownerDocument;
  const title = card.querySelector('.bd-profile-title');
  const meta = card.querySelector('.bd-profile-meta');
  const top = card.querySelector('.bd-profile-top');
  for (const [visible,id,label] of [
    [['认证','已认证'].includes(entry.verified),'verified','已认证'],
    [entry.privacy === '私密','lock','私密账号'],
  ]) {
    if (!visible) continue;
    const mark = node(doc,'span','bd-profile-' + id,icon(doc,id));
    mark.setAttribute('role','img');
    mark.setAttribute('aria-label',label);
    mark.title = label;
    title.append(mark);
  }
  if (entry.relation !== '-') top.append(node(doc,'span','bd-profile-relation',entry.relation));
  if (entry.identity) meta.append(node(doc,'span','bd-profile-identity',entry.identity));
  const suffix = entry.joined.includes('加入') ? '' : ' 加入';
  for (const [type,value,ending] of [['pin',entry.location,''],['calendar',entry.joined,suffix]]) {
    if (value === '-') continue;
    const line = node(doc,'span','',icon(doc,type));
    line.append(value + ending);
    meta.append(line);
  }
}

export function appendProfileDetail(card, entry, content) {
  if (entry.type === 'account') return accountInfo(card,entry);
  const doc = card.ownerDocument;
  const tabs = card.querySelector('.bd-profile-tabs');
  const list = card.querySelector('.bd-profile-items');
  const pinned = entry.category === '置顶';
  const category = pinned ? '帖子' : entry.category;
  const item = node(doc,'div','bd-profile-item');
  item.dataset.category = category;
  const head = node(doc,'div','bd-profile-item-head');
  if (pinned) head.append(icon(doc,'thumbtack'),'置顶帖子');
  if (entry.time !== '-') head.append(node(doc,'span','bd-profile-time',entry.time));
  item.append(head,multilineBody(doc,content,'bd-profile-text'));
  if (pinned) list.prepend(item); else list.append(item);
  function select(active) {
    for (const other of tabs.children) other.setAttribute('aria-pressed',String(other === active));
    for (const row of list.children) row.hidden = row.dataset.category !== active.dataset.category;
  }
  if (![...tabs.children].some(tab=>tab.dataset.category === category)) {
    const tab = button(doc,'bd-profile-tab',category,category);
    tab.dataset.category = category;
    const next = [...tabs.children].find(t=>categories.indexOf(t.dataset.category)>categories.indexOf(category));
    tabs.insertBefore(tab,next || null);
    tab.addEventListener('click',event => {
      event.stopPropagation();
      select(tab);
    });
    select(tabs.firstElementChild);
  } else {
    item.hidden = category !== tabs.firstElementChild.dataset.category;
  }
}
