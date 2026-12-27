import { icon, multilineBody, node } from "./story-cards.js?v=2.40.13";
import { nameKey, speakerName } from "./role-rules.js?v=2.40.13";

// Controls, time and captions are part of the story. No media devices or running clock.
function controls(doc,state,video) {
  const actions = state === '来电' ? [['call','拒接'],[video ? 'video' : 'call','接听']]
    : state === '拨出' ? [['call','取消']]
    : state === '通话中' ? [['mic','静音'],['call','挂断'],video ? ['video','摄像头'] : ['speaker','免提']] : [];
  const bar = node(doc,'div','bd-rtc-actions');
  bar.setAttribute('aria-hidden','true');
  for (const [symbol,label] of actions) {
    const item = node(doc,'div','bd-rtc-action',icon(doc,symbol));
    item.dataset.label = label;
    item.append(label);
    bar.append(item);
  }
  return bar;
}

function waveform(doc) {
  const wave = node(doc,'div','bd-rtc-wave');
  wave.setAttribute('aria-hidden','true');
  for (const [i,height] of [4,9,15,7,20,25,12,6,10,17,27,13,9,15,21,8,5].entries()) {
    const bar = node(doc,'span','');
    bar.style.height = height + 'px';
    bar.style.animationDelay = -(i * .17) + 's';
    wave.append(bar);
  }
  return wave;
}

export function callScreen(doc, entry, content, userName, portrait, bindImage) {
  const {medium,state,time,participants,visual} = entry;
  const self = userName || '我';
  const others = new Map();
  for (const value of participants) {
    const name = speakerName(value,self);
    if (nameKey(name) !== nameKey(self)) others.set(nameKey(name), name);
  }
  const names = [...others.values()];
  const video = medium === '视频';
  const active = state === '通话中';
  const liveVideo = active && video;
  const group = names.length > 1;
  const label = (group ? '多人' : '') + medium + '通话';
  const card = node(doc,'section','bd-rtc');
  card.setAttribute('aria-label',label+' · '+state);
  card.dataset.state = state;
  card.dataset.mode = liveVideo ? (group ? 'grid' : 'video') : 'audio';
  const top = node(doc,'div','bd-rtc-top',icon(doc,video ? 'video' : 'call'));
  top.append(node(doc,'span','bd-rtc-type',label),node(doc,'span','bd-rtc-state',state));
  if (time !== '-') top.append(node(doc,'span','bd-rtc-time',time));
  card.append(top);
  const stage = node(doc,'div','bd-rtc-stage');
  if (liveVideo) {
    for (const name of [...names,self]) {
      const tile = node(doc,'div','bd-rtc-tile');
      const surface = node(doc,'div','bd-rtc-surface',portrait(name));
      tile.append(surface,node(doc,'span','bd-rtc-label',name === self ? '我' : name));
      if (name === self) tile.dataset.self = 'true';
      if (bindImage) bindImage(surface,name);
      stage.append(tile);
    }
  } else {
    if (names.length) card.prepend(node(doc,'div','bd-rtc-blur',portrait(names[0])));
    const faces = node(doc,'div','bd-rtc-faces');
    for (const name of names) faces.append(portrait(name));
    stage.append(faces,node(doc,'div','bd-rtc-names',names.join('、') || self));
    if (active) stage.append(waveform(doc));
  }
  card.append(stage);
  const copy = node(doc,'div','bd-rtc-copy');
  if (visual !== '-') copy.append(node(doc,'div','bd-rtc-visual',visual));
  if (entry.text !== '-') copy.append(multilineBody(doc,content,'bd-rtc-subtitle'));
  if (copy.childElementCount) card.append(copy);
  const bar = controls(doc,state,video);
  if (bar.childElementCount) card.append(bar);
  return card;
}
