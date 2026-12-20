import { icon, node } from "./story-cards.js?v=2.19.0";
import { speakerName } from "./role-rules.js?v=2.19.0";

export function receipt(doc,row,state) {
  const failure = ['发送失败','被拒收','需验证'].includes(state);
  const label = state === '被拒收' ? '消息已发出，但被对方拒收了' :
    state === '需验证' ? '对方开启了好友验证，需先添加好友' : state;
  const status = node(doc,'div','bd-receipt',label);
  status.dataset.state = state;
  if (failure) {
    status.classList.add('bd-receipt-failed');
    status.prepend(node(doc,'span','bd-receipt-alert','!'));
  }
  row.node.querySelector('.bd-chat-column').append(status);
}

function forwarding(doc,entry,userName) {
  const details = node(doc,'details','bd-expand bd-forward');
  const head = node(doc,'summary','');
  const title = node(doc,'span','bd-forward-title',entry.title);
  const foot = node(doc,'span','bd-forward-foot','聊天记录 · '+entry.messages.length+' 条');
  foot.append(icon(doc,'chevron'));
  const list = node(doc,'div','bd-forward-list');
  head.append(title);
  for (const [i,message] of entry.messages.entries()) {
    const name = speakerName(message.name,userName);
    if (i < 2) head.append(node(doc,'span','bd-forward-peek',name+'：'+message.text));
    const row = node(doc,'div','bd-forward-line',node(doc,'span','bd-forward-from',name));
    row.append(message.text);
    list.append(row);
  }
  head.append(foot);
  details.append(head,list);
  return details;
}

export function attachment(doc,entry,content,row,userName) {
  const bubble = row.node.querySelector('.bd-chat-text');
  row.node.dataset.kind = entry.type;
  if (entry.type === 'typing') {
    bubble.append(entry.state);
    if (entry.state !== '输入中断') {
      const dots = node(doc,'span','bd-typing-dots');
      dots.setAttribute('aria-hidden','true');
      for (let i=0;i<3;i++) dots.append(node(doc,'span',''));
      bubble.append(dots);
    }
  } else if (entry.type === 'forward') {
    bubble.append(forwarding(doc,entry,userName));
  } else if (entry.type === 'photo') {
    const details = node(doc,'details','bd-expand bd-photo');
    const head = node(doc,'summary','',icon(doc,'photo'));
    head.append(node(doc,'span','bd-photo-open','查看图片描述'),node(doc,'span','bd-photo-close','收起图片描述'));
    details.append(head,node(doc,'div','bd-photo-text',content));
    bubble.append(details);
  } else if (entry.type === 'location') {
    const title = node(doc,'div','bd-map-title',entry.place === '-' ? '位置' : entry.place);
    if (entry.distance !== '-') title.append(node(doc,'span','bd-map-distance',entry.distance));
    const map = node(doc,'div','bd-map',icon(doc,'pin'));
    map.setAttribute('role','img');
    map.setAttribute('aria-label','位置示意图');
    bubble.append(title);
    if (entry.text !== '-') bubble.append(node(doc,'div','bd-map-address',content));
    bubble.append(map);
  }
}
