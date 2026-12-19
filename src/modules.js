export const MODULES = [
  { id:'say', key:'enabled', name:'普通对白', icon:'chat', hint:'说出口的台词与人物头像',
    sample:'@say:林雪|开心|你终于来了，快坐。', prompt:'[普通对白]\n说出口的台词独占一行，署实际称呼，情绪必填。叙述另起段落，不替用户发言。\n@say:姓名|情绪|台词' },
  { id:'think', key:'thoughtEnabled', name:'心理活动', icon:'thought', hint:'用斜体轻气泡显示心声',
    sample:'@think:林雪|担忧|他好像有心事。', prompt:'[心理活动]\n角色未说出口的想法独占一行，署实际称呼，情绪必填。不编造用户想法。\n@think:姓名|情绪|心声' },
  { id:'chat', key:'onlineEnabled', name:'在线聊天', icon:'phone', hint:'私聊、群聊、语音条、红包与表情包',
    sample:`@time:摄影社|昨天 22:30
@chat:摄影社|林雪|明天还去拍日出吗？😋
@reply:摄影社|我|林雪：明天还去拍日出吗？|去！六点见。
@voice:摄影社|陈砚|6|我开车去，你们在楼下等我就行。
@chat:摄影社|我|🤭
@pay:摄影社|我|32.00|早餐钱
@gift:摄影社|林雪|出发顺利！
@recall:摄影社|林雪
@notice:摄影社|林雪拍了拍陈砚
@call:摄影社|陈砚|通话时长 02:13`,
    prompt:`[在线聊天]
仅用于剧情中的私聊、群聊或短信，不重复写成台词。每条一行，同会话连写。会话填对方姓名或群名，姓名填发送者，用户可写“我”，不替用户发言。
按需选用，不编造时间或互动。原生 Emoji 可偶尔随文或单发，不写方括号表情名。语音中的 6 换成实际秒数（正整数）。
@chat:会话|姓名|消息
@reply:会话|姓名|引用原文|回复
@voice:会话|姓名|6|语音转写
@time:会话|时间
@recall:会话|撤回者
@notice:会话|群通知或拍一拍
@pay:会话|姓名|金额|转账备注
@gift:会话|姓名|红包祝福
@call:会话|姓名|通话状态或时长` },
  { id:'notify', key:'notificationsEnabled', name:'手机通知', icon:'bell', hint:'锁屏通知、来电显示与未接来电',
    sample:`@notify:微信|21:36|林雪|我到楼下了，带了你爱喝的热可可。
@phone:来电|林雪|21:37|-
@phone:未接来电|陈砚|21:39|2 次`,
    prompt:`[手机通知]
仅在剧情出现手机推送或电话时使用，每条一行，不与聊天记录重复。未知时间或备注填 -。
@notify:应用|时间|标题|内容
@phone:来电|联系人|时间|备注
来电可换成未接来电、拨出、通话中、已拒接、已取消、通话结束。备注可填时长。` },
  { id:'moment', key:'momentsEnabled', name:'朋友圈', icon:'friends', hint:'动态、点赞、评论与回复',
    sample:`@moment:林雪|12 分钟前|赶上了第一班船，也赶上了日出。☀️
@like:陈砚、夏树、我
@comment:夏树|-|这趟值得！
@comment:林雪|夏树|下次一起去呀。`,
    prompt:`[朋友圈]
有动态才逐行写，互动按需紧跟原动态。勿代用户发帖或互动。直接评论的回复对象填 -。
@moment:作者|时间|正文
@like:人名、人名
@comment:评论人|回复对象|内容` },
  { id:'scene', key:'sceneEnabled', name:'场景信息', icon:'scene', hint:'日期、时间、地点和天气',
    sample:'@scene:4 月 27 日 · 周日|16:30|东京 · 涩谷|小雨',
    prompt:`[场景信息]
仅开场或时间、地点变化时写一行，不重复。未知填 -，全未知则省略。
@scene:日期|时间|地点|天气` },
  { id:'post', key:'socialEnabled', name:'社交媒体', icon:'globe', hint:'公开帖子、引用、回复与统计',
    sample:`@post:光影社区|夏树|natsu|刚刚|海上第一缕光。明天还想再去一次。 #周末摄影
@quote:林雪|linxue|凌晨五点的闹钟真的没白设。
@stats:8|12|246|3,120
@postreply:陈砚|chenyan|下次带上三脚架！`,
    prompt:`[社交媒体]
仅用于剧情中的公开帖子，每条一行。平台沿用剧情设定，平台、账号、时间或数据未知填 -。引用、统计、回复按需紧跟原帖，勿代用户发帖或互动。
@post:平台|作者|账号|时间|正文
@quote:原作者|账号|引用内容
@stats:回复数|转发数|点赞数|浏览量
@postreply:姓名|账号|回复` },
];

// Each field list ends in a free-text field. Only the earlier separators are consumed.
export const FORMATS = {
  say: ['name','mood','text'], think:['name','mood','text'],
  chat:['room','name','text'], time:['room','text'], notice:['room','text'], recall:['room','name'],
  reply:['room','name','quote','text'], voice:['room','name','seconds','text'],
  pay:['room','name','amount','text'], gift:['room','name','text'], call:['room','name','text'], sticker:['room','name','text'],
  notify:['app','time','title','text'], phone:['state','name','time','text'],
  moment:['name','time','text'], like:['text'], comment:['name','target','text'],
  scene:['date','time','location','weather'],
  post:['platform','name','handle','time','text'], quote:['name','handle','text'], stats:['replies','reposts','likes','views'], postreply:['name','handle','text'],
};
export const PARENT = { like:'moment', comment:'moment', quote:'post', stats:'post', postreply:'post' };

export function moduleFor(type) {
  if (!Object.hasOwn(FORMATS,type)) return null;
  const id = FORMATS[type][0] === 'room' ? 'chat' : type === 'phone' ? 'notify' : PARENT[type] || type;
  return MODULES.find(module => module.id === id);
}

export function moduleEnabled(settings, module) {
  if (settings.masterEnabled === false) return false;
  if (module.id === 'think') return settings.thoughtEnabled ?? settings.enabled ?? true;
  return settings[module.key] ?? true;
}

export const PROMPT_IDS = {
  say:'dialogue-renderer/protocol', think:'dialogue-renderer/thought', chat:'dialogue-renderer/online-chat',
  notify:'dialogue-renderer/phone-notifications', moment:'dialogue-renderer/moments', scene:'dialogue-renderer/scene', post:'dialogue-renderer/social',
};

export function combinedPrompt(settings) {
  return settings.enabled && settings.thoughtEnabled && !settings.modulePrompts?.say && !settings.modulePrompts?.think;
}
