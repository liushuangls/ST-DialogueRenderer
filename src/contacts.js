import { GLOBAL_CHAR_ID, storageCharIdFromSyncScope } from "./context.js?v=2.26.0";
import { parseDialogueLine, receiptTypes } from "./protocol.js?v=2.26.0";
import { canonicalName, nameKey, socialLines, speakerName } from "./role-rules.js?v=2.26.0";
import { icon, node } from "./story-cards.js?v=2.26.0";

const labels = {image:'图片',location:'位置',forward:'聊天记录',voice:'语音',sticker:'表情',pay:'转账',gift:'红包',poll:'群投票',announce:'群公告'};

function summary(entry) {
  if (entry.type === 'location') return '[位置] '+(entry.place === '-' ? entry.text : entry.place);
  if (entry.type === 'forward') return '[聊天记录] '+entry.title;
  if (entry.type === 'poll') return '[群投票] '+entry.question;
  if (entry.type === 'image') return '[图片]';
  return (labels[entry.type] ? '[' + labels[entry.type] + '] ' : '') + entry.text;
}

// Look up only explicitly rendered records in the selected conversation. Do not
// infer friends or messages from narrative prose, private thinking or other swipes.
export function contactHistory(context, name, settings, globalFallback) {
  const user = context.name1?.trim() || '我';
  const card = context.characters?.[context.characterId]?.avatar;
  const rules = settings.portraitRules || {};
  const local = card && (context.groupId == null || context.groupId === '')
    ? rules[storageCharIdFromSyncScope('character-avatar:'+card)] : null;
  const key = value => {
    const primary = canonicalName(local,speakerName(value,user));
    return nameKey(globalFallback ? canonicalName(rules[GLOBAL_CHAR_ID],primary) : primary);
  };
  const person = key(name);
  const self = key(user);
  const groups = new Map();
  const joined = new Set();
  const data = { name, groups:[], messages:[], moments:[], calls:[] };
  const recent = (list,heading,body) => {
    list.push({heading,body});
    if (list.length > 20) list.shift();
  };
  for (const message of context.chat || []) {
    if (!String(message?.mes || '').includes('@')) continue;
    let roomTime;
    for (const line of socialLines(message)) {
      if (!line.trim()) continue;
      const item = parseDialogueLine(line);
      if (item.kind !== 'dialogue') { roomTime = null; continue; }
      if (item.type === 'time') { roomTime = item; continue; }
      if (!item.room || item.room !== roomTime?.room) roomTime = null;
      const when = roomTime?.text || '';
      const from = item.name && key(item.name);
      const them = from === person;
      if (item.type === 'contact' && them) {
        data.info = item;
        if (item.relation !== '-') data.relation = item.relation;
      } else if (item.type === 'friend' && them) {
        if (item.source !== '-') data.friendSource = item.source;
        data.relation = item.state === '已通过' ? '好友' : item.state;
      } else if (item.type === 'moment' && them && settings.momentsEnabled) {
        recent(data.moments,item.time,item.text);
      } else if (item.type === 'phone' && them && settings.notificationsEnabled) {
        recent(data.calls,item.time,'电话 · '+item.state+(item.text === '-' ? '' : ' · '+item.text));
      } else if (item.type === 'rtc' && settings.callsEnabled && item.participants.some(n=>key(n) === person)) {
        recent(data.calls,item.time,item.medium+'通话 · '+item.state);
      } else if (item.room && (receiptTypes.has(item.type) || item.type === 'call')) {
        const room = key(item.room);
        const direct = room === person && (them || from === self);
        if (item.type === 'call' && (them || direct)) recent(data.calls,when,item.text);
        if (direct) recent(data.messages,[them ? name : '我',when].filter(Boolean).join(' · '),summary(item));
        if (them && room !== person && room !== self) groups.set(room,item.room);
        if (from === self) joined.add(room);
      }
    }
  }
  data.groups = [...groups].filter(([room])=>joined.has(room)).map(([,label])=>label);
  data.moments.reverse();
  data.calls.reverse();
  return data;
}

function historySection(doc, title, symbol, rows) {
  const details = node(doc,'details','bd-person-section');
  const head = node(doc,'summary','',icon(doc,symbol));
  head.append(title,node(doc,'span','bd-person-total',String(rows.length)),icon(doc,'chevron'));
  details.append(head);
  for (const {heading,body} of rows) {
    const line = node(doc,'div','bd-person-line');
    if (heading && heading !== '-') line.append(node(doc,'div','bd-person-meta',heading));
    line.append(body);
    details.append(line);
  }
  return details;
}

export function contactCard(doc, entry, name, avatar, history) {
  const card = node(doc,'article','bd-person');
  card.setAttribute('aria-label',name+'的联系人资料');
  const info = history?.info || entry;
  const head = node(doc,'div','bd-person-head',avatar);
  const copy = node(doc,'div','bd-person-info');
  const title = node(doc,'div','bd-person-title',info.remark === '-' ? name : info.remark);
  const relation = history?.relation || info.relation;
  if (relation !== '-') title.append(node(doc,'span','bd-person-relation',relation));
  copy.append(title);
  for (const [label,value] of [['昵称',info.remark !== '-' && info.remark !== name ? name : '-'],['账号',info.handle],['地区',info.location]]) {
    if (value !== '-') copy.append(node(doc,'div','bd-person-meta',label+'  '+value));
  }
  head.append(copy);
  card.append(head);
  if (info.text !== '-') card.append(node(doc,'div','bd-person-signature',info.text));
  if (history) {
    if (history.friendSource) card.append(node(doc,'div','bd-person-source','好友来源 · '+history.friendSource));
    const sections = [
      ['共同群聊','messages',history.groups.map(body=>({body}))],['最近朋友圈','photo',history.moments],
      ['聊天记录','comment',history.messages],['通话记录','call',history.calls],
    ];
    for (const [label,symbol,rows] of sections) {
      if (rows.length) card.append(historySection(doc,label,symbol,rows));
    }
    card.append(node(doc,'div','bd-person-tip','点头像更换图片 · 各类记录最多显示最近 20 条'));
  }
  return card;
}

const explanations = {
  已拉黑:'你已将对方加入黑名单', 被拉黑:'消息已发出，但被对方拒收了',
  已删除:'你已删除该联系人', 被删除:'你已不是对方的好友，发送消息前需要好友验证',
  已通过:'你们已经是好友，可以开始聊天了', 已拒绝:'好友申请未通过',
};

export function friendCard(doc, entry, name, avatar, content) {
  const card = node(doc,'article','bd-person bd-friend');
  card.setAttribute('aria-label','好友动态 · '+entry.state);
  card.dataset.state = entry.state;
  const head = node(doc,'div','bd-person-head',avatar);
  const copy = node(doc,'div','bd-person-info');
  const title = node(doc,'div','bd-person-title',name);
  title.append(node(doc,'span','bd-person-relation',entry.state));
  copy.append(title);
  if (entry.source !== '-') copy.append(node(doc,'div','bd-person-meta','来自 '+entry.source));
  head.append(copy);
  card.append(head);
  if (entry.text !== '-') card.append(node(doc,'div','bd-friend-copy',content));
  if (explanations[entry.state]) card.append(node(doc,'div','bd-person-meta',explanations[entry.state]));
  return card;
}
