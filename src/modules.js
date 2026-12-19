export const MODULES = [
  { id:'say', key:'enabled', name:'普通对白', icon:'chat', hint:'说出口的台词与人物头像',
    sample:'@say:林雪|开心|你终于来了，快坐。', prompt:'[普通对白]\n当面说出的台词单独一行，写成 @say:姓名|情绪|正文。姓名用人物实际称呼，情绪按语境简写。叙述另起普通段落，不要替用户发言。' },
  { id:'think', key:'thoughtEnabled', name:'心理活动', icon:'thought', hint:'用斜体轻气泡显示心声',
    sample:'@think:林雪|担忧|他好像有心事。', prompt:'[心理活动]\n仅将人物未说出口的想法独占一行写成 @think:姓名|情绪|正文。姓名用人物实际称呼，不编造用户想法。' },
  { id:'chat', key:'onlineEnabled', name:'在线聊天', icon:'phone', hint:'私聊、群聊、语音条、红包与表情包',
    sample:`@time:摄影社|昨天 22:30
@chat:摄影社|林雪|明天还去拍日出吗？[调皮]
@reply:摄影社|我|林雪：明天还去拍日出吗？|去！六点见。
@voice:摄影社|陈砚|6|我开车去，你们在楼下等我就行。
@sticker:摄影社|我|偷笑
@pay:摄影社|我|32.00|早餐钱
@gift:摄影社|林雪|出发顺利！
@recall:摄影社|林雪
@notice:摄影社|林雪拍了拍陈砚
@call:摄影社|陈砚|通话时长 02:13`,
    prompt:`[在线聊天格式]
仅在剧情已有私聊、群聊或短信时使用。每条单独一行，会话名用对方姓名或群名，同一会话连续写。发送者用实际姓名，当前用户可写“我”，不要代替用户发言。消息不要重复写成台词。
@chat:会话名|发送者|消息正文
按需使用以下格式，不补造时间或互动。下文“会话”均指会话名，语音中的 6 代表秒数，用实际正整数替换。
@time:会话|时间
@reply:会话|发送者|引用原文|回复正文
@voice:会话|发送者|6|转写文字
@recall:会话|撤回者
@notice:会话|系统通知或拍一拍
@pay:会话|发送者|金额|转账备注
@gift:会话|发送者|红包祝福
@call:会话|发送者|通话状态或时长
@sticker:会话|发送者|表情名
按语气偶尔使用表情。聊天或回复正文中用 [微笑] 这样的 QQ 小表情，单独发大图用 @sticker。` },
  { id:'moment', key:'momentsEnabled', name:'朋友圈', icon:'friends', hint:'动态、点赞、评论与回复',
    sample:`@moment:林雪|12 分钟前|赶上了第一班船，也赶上了日出。☀️
@like:陈砚、夏树、我
@comment:夏树|-|这趟值得！
@comment:林雪|夏树|下次一起去呀。`,
    prompt:`[朋友圈]
仅在剧情出现朋友圈动态时逐行使用，下方点赞、评论紧跟所属动态，按需省略。不要代替用户互动。
@moment:发布者|发布时间|正文
@like:点赞人名，用顿号分隔
@comment:评论人|回复对象（直接评论写 -）|内容` },
  { id:'scene', key:'sceneEnabled', name:'场景信息', icon:'scene', hint:'日期、时间、地点和天气',
    sample:'@scene:4 月 27 日 · 周日|16:30|东京 · 涩谷|小雨',
    prompt:`[场景信息]
开场或时空变化时用一行 @scene:日期|时间|地点|天气 统一展示场景，不重复输出其他时间地点栏。只用剧情中已知的信息，未知字段写 -，都未知则省略。` },
  { id:'post', key:'socialEnabled', name:'社交动态', icon:'globe', hint:'X 风格帖子、引用、回复与互动数据',
    sample:`@post:夏树|natsu|刚刚|海上第一缕光。明天还想再去一次。 #周末摄影
@quote:林雪|linxue|凌晨五点的闹钟真的没白设。
@stats:8|12|246|3,120
@xreply:陈砚|chenyan|下次带上三脚架！`,
    prompt:`[社交动态]
仅在剧情出现类似 X 的公开帖子时使用。每条独占一行，引用、互动数据、回复紧跟所属帖子，按需省略。不要代替用户发帖或互动。
@post:发布者|账号|发布时间|正文
@quote:原作者|账号|引用内容
@stats:回复数|转发数|点赞数|浏览量
@xreply:回复人|账号|回复内容` },
];

// Each field list ends in a free-text field. Only the earlier separators are consumed.
export const FORMATS = {
  say: ['name','mood','text'], think:['name','mood','text'],
  chat:['room','name','text'], time:['room','text'], notice:['room','text'], recall:['room','name'],
  reply:['room','name','quote','text'], voice:['room','name','seconds','text'],
  pay:['room','name','amount','text'], gift:['room','name','text'], call:['room','name','text'], sticker:['room','name','text'],
  moment:['name','time','text'], like:['text'], comment:['name','target','text'],
  scene:['date','time','location','weather'],
  post:['name','handle','time','text'], quote:['name','handle','text'], stats:['replies','reposts','likes','views'], xreply:['name','handle','text'],
};
export const PARENT = { like:'moment', comment:'moment', quote:'post', stats:'post', xreply:'post' };

export function moduleFor(type) {
  if (!Object.hasOwn(FORMATS,type)) return null;
  const id = FORMATS[type][0] === 'room' ? 'chat' : PARENT[type] || type;
  return MODULES.find(module => module.id === id);
}

export function moduleEnabled(settings, module) {
  if (settings.masterEnabled === false) return false;
  if (module.id === 'think') return settings.thoughtEnabled ?? settings.enabled ?? true;
  return settings[module.key] ?? (module.id === 'say' || module.id === 'chat');
}

export const PROMPT_IDS = {
  say:'dialogue-renderer/protocol', think:'dialogue-renderer/thought', chat:'dialogue-renderer/online-chat',
  moment:'dialogue-renderer/moments', scene:'dialogue-renderer/scene', post:'dialogue-renderer/social',
};

export function combinedPrompt(settings) {
  return settings.enabled && settings.thoughtEnabled && !settings.modulePrompts?.say && !settings.modulePrompts?.think;
}
