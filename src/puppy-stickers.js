// Public SigStick preview URLs. Only fixed catalogue entries produce image URLs.
const life2 = 'https://cdn.cdnstep.com/fbgnIh4djIR6ept2tMeg/';
const life6 = 'https://cdn2.cdnstep.com/cHudZvL2eLgaDdcpMmu1/';
const life7 = 'https://cdn2.cdnstep.com/02mKliStfHk8ojVP6c13/';
const baby1 = 'https://cdn2.cdnstep.com/97FNllSuqHuzTlZzCRFE/';
const baby2 = 'https://cdn2.cdnstep.com/IokTFPN3LMgs8PaAUxhH/';
const pair5 = 'https://cdn2.cdnstep.com/5Hirxiqgm7fUhl6I5wJs/';
const winter = 'https://cdn2.cdnstep.com/tbcwrBx3ytbkcnjjKOjX/';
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
  group('puppyReactionEnabled','反应',[
    ['偷看',baby1,22], ['问号',baby1,14], ['思考',baby2,12], ['期待',baby1,12],
    ['认真',pair9,14], ['得意',life2,4], ['脸红',baby1,4], ['拒绝',baby1,6],
    ['气炸',baby1,9], ['捣蛋',pair5,5], ['敲打',baby2,13], ['燃起来',pair9,10],
    ['吓一跳',pair11,13], ['担心',baby1,10], ['心虚',baby1,11], ['发抖',winter,10],
    ['失落',baby2,7], ['泪崩',pair11,9], ['边哭边吃',baby2,18], ['笑倒',baby1,16],
    ['摆烂',pair5,20], ['飘了',baby1,23], ['忙疯了',baby2,8], ['加班',pair5,8],
  ]),
  group('puppyCompanyEnabled','陪伴',[
    ['早安',baby2,1], ['起床',pair5,12], ['过生日',pair9,12], ['保暖',winter,11],
    ['等饭',baby1,8], ['开饭',pair5,15], ['干杯',winter,8], ['唱歌',baby2,4],
    ['想你',baby2,5], ['心动',baby2,3], ['飞吻',winter,12], ['送你爱心',pair5,1],
    ['碰头',baby1,18], ['揉揉',baby2,15], ['安慰',baby2,16], ['举高高',pair9,3],
    ['背你',pair5,18], ['牵手',pair11,20], ['靠靠',pair5,23], ['一起看书',pair5,21],
    ['约会',winter,2], ['看烟花',winter,16], ['盖被子',winter,21], ['关灯',winter,23],
  ]),
];

export function stickerPrompt(settings, uploads) {
  const actions = PUPPY_GROUPS.filter(pack => settings[pack.key])
    .flatMap(pack => pack.items.map(item => item.action));
  const names = uploads.filter(s=>/^[\p{L}\p{N}_-]{1,20}$/u.test(s)).slice(0,40);
  const rules = [];
  if (actions.length) rules.push('@sticker:会话|姓名|线条小狗:动作\n动作选一项：' + actions.join(' '));
  if (names.length) rules.push('@sticker:会话|姓名|表情名\n表情名选一项：' + names.join(' '));
  return rules.length ? '\n按语境偶尔单发贴图：\n' + rules.join('\n') : '';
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
