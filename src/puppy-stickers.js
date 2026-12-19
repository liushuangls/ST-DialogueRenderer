// Public SigStick preview URLs. Only fixed catalogue entries produce image URLs.
const life2 = 'https://cdn.cdnstep.com/fbgnIh4djIR6ept2tMeg/';
const life6 = 'https://cdn2.cdnstep.com/cHudZvL2eLgaDdcpMmu1/';
const life7 = 'https://cdn2.cdnstep.com/02mKliStfHk8ojVP6c13/';
const pair9 = 'https://cdn2.cdnstep.com/I67aPIPzH4myv1kLgP9U/';
const pair11 = 'https://cdn2.cdnstep.com/t6942cfnODrRel8smiqZ/';

function group(key, name, entries) {
  const items = entries.map(([action,base,index]) => ({action,url:base + index + '-1.thumb128.png'}));
  return { key, name, items };
}

export const PUPPY_GROUPS = [
  group('puppyDailyEnabled','日常',[
    ['开心',life2,1], ['欢呼',life2,2], ['庆祝',life2,6], ['跳舞',life6,5],
    ['疑惑',life7,10], ['震惊',pair9,5], ['尴尬',pair11,19], ['生气',life7,12],
    ['委屈',life2,13], ['大哭',life2,12], ['愣住',life7,14], ['自闭',life7,15],
    ['上班',life2,15], ['赶地铁',pair9,6], ['学习',pair11,4], ['干饭',life6,17],
    ['好热',pair11,11], ['好冷',pair9,18], ['溜了',life2,9], ['出发',pair11,2],
    ['累趴',life2,17], ['赖床',life6,22], ['困了',pair9,22], ['晚安',pair9,21],
  ]),
  group('puppySocialEnabled','互动',[
    ['冒泡',life7,22], ['我来了',life7,3], ['打招呼',life6,0], ['按铃',life2,0],
    ['收到',life2,11], ['点赞',pair9,16], ['击掌',pair11,5], ['加油',life6,14],
    ['拜托',life2,10], ['撒娇',life2,18], ['害羞',pair11,1], ['送花',life6,4],
    ['比心',life7,2], ['爱你',pair9,1], ['抱抱',pair11,3], ['贴贴',pair11,21],
    ['摸头',life6,21], ['亲亲',pair9,20], ['陪你',pair11,23], ['一起玩',life6,20],
    ['等等我',pair11,17], ['不想走',life2,20], ['差评',pair9,17], ['冒汗',pair9,11],
  ]),
];

export function stickerPrompt(settings, uploads) {
  const actions = PUPPY_GROUPS.filter(pack => settings[pack.key])
    .flatMap(pack => pack.items.map(item => item.action));
  const names = uploads.filter(s=>/^[\p{L}\p{N}_-]{1,20}$/u.test(s)).slice(0,40);
  const rules = [];
  if (actions.length) rules.push('线条小狗用 @sticker:会话|发送者|线条小狗:动作，动作选自' + actions.join('、'));
  if (names.length) rules.push('自定义图片用 @sticker:会话|发送者|表情名，仅限' + names.join('、'));
  return rules.length ? '\n按角色语气偶尔单发贴图。' + rules.join('。\n') + '。' : '';
}

export function findPuppy(settings, action) {
  for (const group of PUPPY_GROUPS) {
    if (!settings[group.key]) continue;
    const item = group.items.find(item => item.action === action);
    if (item) return item;
  }
}

export function puppyImage(doc, item) {
  const image = doc.createElement('img');
  image.className = 'bd-sticker-image bd-puppy';
  image.alt = '线条小狗·' + item.action;
  image.width = image.height = 128;
  image.referrerPolicy = 'no-referrer';
  image.crossOrigin = 'anonymous';
  image.loading = 'lazy';
  image.addEventListener('error', () => {
    image.replaceWith(doc.createTextNode('[' + image.alt + ']'));
  }, { once:true });
  image.src = item.url;
  return image;
}
