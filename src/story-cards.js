import { puppyImage, findPuppy } from "./puppy-stickers.js?v=2.40.12";
import { STICKER_SCOPE } from "./context.js?v=2.40.12";

const drawings = {
  bank:'M2 8l10-5 10 5H2ZM3 20h18M5 17h14M6 11v6m6-6v6m6-6v6',
  hidden:'M3 3l18 18M9 5Q16 3 22 12l-3 4M6 6Q4 8 2 12q8 11 16 6M9 9a4 4 0 0 0 6 6',
  incoming:'M18 6 6 18M6 7v11h11',
  outgoing:'M6 18 18 6M7 6h11v11',
  video:'M3 5h12v14H3zM15 10l6-4v12l-6-4z',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 1 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6',
  speaker:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
  photo:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M16 8a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 1 1 2.6 0',
  chevron:'M7 10l5 5 5-5',
  person:'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 20q1-6 8-6t8 6M18 10h5m-2.5-2.5v5',
  map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16',
  verified:'M12 2l3 1.5 3.4.4 1.3 3.2L22 10l-.8 3.4.1 3.2-2.9 2-2.1 2.8-3.5-.3L9.5 22l-2.7-2.4-3.1-1.4-.4-3.5L2 11.6l1.8-2.9.8-3.4L8 4.2Z',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
  thumbtack:'M14 3l7 7-3 1-4 4v4l-9-9h4l4-4zM9.5 14.5L3 21',
  camera:'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  close:'M6 6l12 12M18 6L6 18',
  eye:'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  news:'M5 20h14q2 0 2-2V7h-4M5 20q-2 0-2-2V4h14v14q0 2 2 2M6.5 8h7m-7 4h7m-7 4h4',
  upvote:'M3 10h4v11H3zM7 11c4-2 5-6 5-9 4 0 4 4 3 7h4q3 0 2 4l-2 7H7',
  more:'M5 12h.1m6.9 0h.1m6.9 0h.1',
  poll:'M4 4h16v16H4zM8 16v-4m4 4V8m4 8v-6',
  announce:'M3 9h5l11-5v16L8 15H3zM8 9v6m-3 0 2 6h3l-2-6m14-5v4',
  memo:'M5 3h14v18H5zM5 8h14m-11 4h8m-8 4h5',
  diary:'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 19q0-2 2-2h13M9 3v14',
  bell:'M5 10a7 7 0 0 1 14 0v3l2 4H3l2-4zM10 20q2 3 4 0',
  mail:'M3 5h18v14H3zM3 6l9 7 9-7',
  calendar:'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 15h2m4 0h2',
  messages:'M5 16a7 7 0 0 1-2-5c0-4 4-7 9-7s9 3 9 7-4 7-9 7q-2 0-3-.5L4 20z',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  pin:'M12 22Q4 14 4 10a8 8 0 0 1 16 0q0 4-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  cloud:'M7 19a5 5 0 1 1 .1-10 6.5 6.5 0 0 1 12.5 2A4 4 0 0 1 19 19Z',
  heart:'M12 21C-7 8 6-2 12 7c6-9 19 1 0 14Z',
  star:'m12 2 3.06 6.2 6.84 1-4.95 4.82 1.17 6.81L12 17.61l-6.12 3.22 1.17-6.81L2.1 9.2l6.84-1Z',
  comment:'M20 11a8 8 0 0 1-8 8H8l-5 3 1.5-6A8.5 8.5 0 1 1 20 11Z',
  repost:'M2 9l4-4 4 4M6 5v10q0 3 3 3h4m9-3-4 4-4-4m4 4V9q0-3-3-3h-4',
  views:'M4 19v-7m5 7V4m5 15V9m5 10V6',
  call:'M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-3 1A19 19 0 0 1 3 6Q3 3 4 3Z',
  gift:'M3 7h18v5H3zM5 12v9h14v-9m-7-5v14M12 7C5 8 4 2 8 2q3 0 4 5c7 1 8-5 4-5q-3 0-4 5',
  pay:'M3 8h17l-4-4M21 16H4l4 4',
  voice:'M4 11v2m4-6v10m4-14v18m4-14v10m4-6v2',
};

export function node(doc, tag, cls, content) {
  const el = doc.createElement(tag);
  el.className = cls;
  if (content !== undefined) el.append(content);
  return el;
}

export function button(doc, cls, label, content) {
  const el = node(doc,'button',cls,content);
  el.type = 'button';
  el.setAttribute('aria-label',label);
  return el;
}

export function icon(doc, id) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','bd-symbol');
  const path = doc.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',drawings[id]);
  svg.append(path);
  return svg;
}

const appIcons = new Map([
  ['微信','messages'], ['wechat','messages'], ['信息','messages'], ['短信','messages'],
  ['邮件','mail'], ['邮箱','mail'], ['mail','mail'], ['gmail','mail'],
  ['日历','calendar'], ['日程','calendar'], ['天气','cloud'], ['闹钟','clock'],
]);

// These are in-story cards. Phone symbols are decorative, not device actions.
export function lockCard(doc, entry, content, name, avatar) {
  const phone = entry.type === 'phone';
  const card = node(doc,'div','bd-lock-card');
  card.setAttribute('role','group');
  card.setAttribute('aria-label',phone ? '电话' : '手机通知');
  const head = node(doc,'div','bd-lock-head');
  const source = node(doc,'span','bd-lock-source');
  if (phone) {
    card.dataset.state = entry.state;
    card.append(avatar);
    source.append(icon(doc,'call'), entry.state);
  } else {
    const symbol = appIcons.get(entry.app.toLowerCase()) || 'bell';
    const badge = node(doc,'div','bd-lock-badge',icon(doc,symbol));
    badge.dataset.symbol = symbol;
    card.append(badge);
    source.append(entry.app);
  }
  head.append(source);
  if (entry.time !== '-') head.append(node(doc,'span','bd-lock-time',entry.time));
  const copy = node(doc,'div','bd-lock-copy');
  copy.append(head,node(doc,'div','bd-lock-title',phone ? name : entry.title));
  if (!phone || entry.text !== '-') copy.append(node(doc,'div','bd-lock-body',content));
  card.append(copy);
  if (phone && entry.state === '来电') {
    const signals = node(doc,'div','bd-lock-signals');
    signals.setAttribute('aria-hidden','true');
    signals.append(icon(doc,'call'),icon(doc,'call'));
    card.append(signals);
  }
  return card;
}

export function sceneCard(doc, entry) {
  const scene = node(doc,'div','bd-scene');
  scene.setAttribute('aria-label','场景信息');
  const when = [entry.date,entry.time].filter(s => s && s !== '-').join('  ');
  for (const [id,text] of [['clock',when],['pin',entry.location],['cloud',entry.weather]]) {
    if (!text || text === '-') continue;
    const item = node(doc,'span','bd-scene-item');
    item.append(icon(doc,id),node(doc,'span','',text));
    scene.append(item);
  }
  return scene;
}

export function chatNotice(doc, entry, name) {
  const value = entry.type === 'recall' ? name + ' 撤回了一条消息' : entry.text;
  return node(doc,'div','bd-chat-notice bd-' + entry.type,value);
}

function groupCard(doc, bubble, entry, content) {
  const poll = entry.type === 'poll';
  const label = poll ? '群投票' : '群公告';
  bubble.setAttribute('role','group');
  bubble.setAttribute('aria-label',label);
  const head = node(doc,'div','bd-group-head',icon(doc,entry.type));
  head.append(label);
  bubble.append(head);
  if (!poll) {
    bubble.append(content);
    return;
  }
  if (entry.total !== null) head.append(node(doc,'span','bd-poll-total',entry.total + ' 票'));
  bubble.append(node(doc,'div','bd-poll-question',entry.question));
  for (const {label, count} of entry.choices) {
    const option = node(doc,'div','bd-poll-option');
    const line = node(doc,'div','bd-poll-line',node(doc,'span','',label));
    option.append(line);
    const percent = entry.total > 0 ? count / entry.total * 100 : null;
    if (count !== null) {
      const share = percent === null ? '' : ' · ' + Math.round(percent) + '%';
      line.append(node(doc,'span','bd-poll-count',count + ' 票' + share));
    }
    if (percent !== null) {
      const bar = node(doc,'div','bd-poll-bar');
      bar.style.setProperty('--bd-share',percent + '%');
      option.append(bar);
    }
    bubble.append(option);
  }
}

// Match a complete emoji sequence, including flags and joined characters.
// Older WebViews lack Unicode string properties and cannot parse a /v literal.
const singleEmoji = 'unicodeSets' in RegExp.prototype
  ? new RegExp('^\\p{RGI_Emoji}$', 'v')
  : /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u;

export function chatContent(doc, entry, content, row, assets, alive, settings) {
  const bubble = row.node.querySelector('.bd-chat-text');
  const type = entry.type;
  row.node.dataset.kind = type;
  if (type === 'chat' || type === 'reply') {
    bubble.append(content);
    if (!bubble.childElementCount && singleEmoji.test(entry.text)) bubble.classList.add('bd-emoji');
    if (type === 'reply') bubble.after(node(doc,'div','bd-citation',entry.quote));
  } else if (type === 'poll' || type === 'announce') {
    groupCard(doc,bubble,entry,content);
  } else if (type === 'voice') {
    const details = node(doc,'details','bd-voice');
    const button = node(doc,'summary','');
    button.setAttribute('aria-label',entry.seconds + ' 秒语音，展开或收起文字');
    button.append(icon(doc,'voice'), entry.seconds + '″', node(doc,'span','bd-voice-hint','转文字'));
    details.append(button,node(doc,'div','bd-transcript',content));
    bubble.append(details);
  } else if (type === 'pay' || type === 'gift') {
    const transfer = type === 'pay';
    const body = node(doc,'div','bd-envelope');
    const copy = node(doc,'div','');
    if (transfer) copy.append(node(doc,'strong','',/^\d/.test(entry.amount) ? '¥' + entry.amount : entry.amount));
    copy.append(node(doc,'div','',content));
    body.append(icon(doc,type),copy);
    bubble.append(body,node(doc,'div','bd-envelope-label',transfer ? '转账' : '红包'));
  } else if (type === 'call') {
    bubble.append(icon(doc,'call'), content);
  } else if (type === 'sticker') {
    const label = entry.text;
    // Uploaded names cannot contain a colon, so they never collide with this pack.
    const puppy = /^线条小狗[:：]\s*(.+)$/.exec(label);
    if (puppy) {
      const item = findPuppy(settings,puppy[1]);
      bubble.append(item ? puppyImage(doc,item) : '[线条小狗·' + puppy[1] + ']');
      return;
    }
    const fallback = '[表情] ' + label;
    bubble.append(fallback);
    let revision = 0;
    const update = () => {
      const current = ++revision;
      assets.db.getBlobUrl(STICKER_SCOPE, label).then(url => {
        if (!alive() || current !== revision) return;
        const previous = bubble.querySelector('.bd-sticker-image');
        if (!url) {
          if (previous) bubble.replaceChildren(fallback);
          return;
        }
        if (previous?.getAttribute('src') === url) return;
        const img = node(doc,'img','bd-sticker-image');
        img.alt = label;
        img.src = url;
        bubble.replaceChildren(img);
      }).catch(error => { if (alive() && current === revision) assets.onError(error); });
    };
    update();
    return update;
  } else bubble.append(content);
}

export function trendBoard(doc, platform) {
  const board = node(doc,'section','bd-trends');
  board.dataset.trendPlatform = platform;
  board.setAttribute('aria-label',platform === '-' ? '热搜榜' : platform + '热搜榜');
  board.append(node(doc,'div','bd-trend-head','热门趋势'));
  return board;
}

const trendLabels = { '爆':'热度飙升', '热':'热门', '新':'新上榜', '↑':'上升中', '↓':'下降中' };

export function trendItem(doc, entry, content) {
  const item = node(doc,'div','bd-trend-item');
  const meta = node(doc,'div','bd-trend-meta');
  if (entry.rank !== '-') meta.append(node(doc,'span','bd-trend-rank',entry.rank));
  if (entry.platform !== '-') meta.append(node(doc,'span','bd-trend-platform',entry.platform));
  if (entry.badge !== '-') meta.append(node(doc,'span','bd-trend-badge',trendLabels[entry.badge]));
  if (meta.childElementCount) item.append(meta);
  item.append(icon(doc,'more'),node(doc,'div','bd-trend-topic',content));
  if (entry.heat !== '-') {
    const stats = node(doc,'div','bd-trend-data','热度 ');
    stats.append(node(doc,'span','bd-trend-heat',entry.heat));
    item.append(stats);
  }
  return item;
}

// Only expand line breaks in cloned text. Preserve the host's links, emphasis and code.
export function multilineBody(doc, content, className, memo = false) {
  const body = node(doc,'div',className,content);
  const walker = doc.createTreeWalker(body,doc.defaultView.NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest('code')) texts.push(walker.currentNode);
  }
  for (const text of texts) {
    const lines = text.data.split(/\\r\\n|\\n/);
    if (lines.length === 1 && !(memo && /^[☑☐]/.test(text.data))) continue;
    const fragment = doc.createDocumentFragment();
    for (const [index,line] of lines.entries()) {
      if (index) fragment.append(doc.createElement('br'));
      if (memo && /^[☑☐]/.test(line)) {
        const done = line[0] === '☑';
        const mark = node(doc,'span','bd-memo-mark',done ? '✓' : '');
        mark.dataset.done = String(done);
        mark.setAttribute('role','img');
        mark.setAttribute('aria-label',done ? '已完成' : '待办');
        fragment.append(mark,line.slice(1).trimStart());
      } else fragment.append(line);
    }
    text.replaceWith(fragment);
  }
  return body;
}

const paperNames = { letter:'信件', note:'纸条', memo:'备忘录', diary:'日记' };

export function paperCard(doc, entry, content, sender, recipient) {
  const { type } = entry;
  const card = node(doc,'article','bd-paper-card bd-' + type);
  card.setAttribute('aria-label',paperNames[type]);
  if (type === 'letter') {
    const top = node(doc,'div','bd-letter-head',recipient === '-' ? '信件' : '致 ' + recipient);
    top.append(icon(doc,'mail'));
    card.append(top);
  } else if (type === 'memo' || type === 'diary') {
    const head = node(doc,'div','bd-paper-meta',icon(doc,type));
    head.append(paperNames[type]);
    const when = entry.time ?? entry.date;
    if (when !== '-') head.append(node(doc,'span','bd-paper-date',when));
    card.append(head);
    if (entry.title !== '-') card.append(node(doc,'div','bd-paper-title',entry.title));
  }
  card.append(multilineBody(doc,content,'bd-paper-body',type === 'memo'));
  if (sender && sender !== '-') card.append(node(doc,'div','bd-signature',sender));
  if (type === 'letter' && entry.date !== '-') card.append(node(doc,'div','bd-paper-date',entry.date));
  return card;
}

export function mailCard(doc, entry, content, sender, recipient, outgoing) {
  const sms = entry.type === 'sms';
  const label = sms ? '短信' : '电子邮件';
  const card = node(doc,'article','bd-mail-card bd-' + entry.type);
  card.setAttribute('aria-label',label);
  const head = node(doc,'div','bd-mail-head',icon(doc,sms ? 'messages' : 'mail'));
  head.append(label);
  if (entry.time !== '-') head.append(node(doc,'span','bd-mail-time',entry.time));
  card.append(head);
  if (!sms && entry.title !== '-') card.append(node(doc,'div','bd-mail-subject',entry.title));
  const routing = node(doc,'div','bd-mail-routing');
  if (sender !== '-') routing.append(node(doc,'span','bd-mail-sender',sender));
  if (recipient !== '-') routing.append(node(doc,'span','bd-mail-recipient','收件人 ' + recipient));
  if (routing.childElementCount) card.append(routing);
  if (sms) card.dataset.outgoing = String(outgoing);
  card.append(multilineBody(doc,content,'bd-mail-body'));
  return card;
}

export function newsCard(doc, entry, content) {
  const card = node(doc,'article','bd-news');
  card.setAttribute('aria-label','新闻资讯');
  const head = node(doc,'div','bd-news-head',icon(doc,'news'));
  head.append(entry.source === '-' ? '新闻资讯' : entry.source);
  if (entry.time !== '-') head.append(node(doc,'span','bd-news-time',entry.time));
  const replies = node(doc,'div','bd-reactions bd-news-replies');
  replies.setAttribute('role','group');
  replies.setAttribute('aria-label','热门评论');
  card.append(head,node(doc,'div','bd-news-title',entry.title),multilineBody(doc,content,'bd-news-body'),replies);
  return card;
}

export function newsComment(doc, entry, content, name) {
  const reply = node(doc,'div','bd-news-comment');
  const line = node(doc,'div','bd-news-byline',name === '-' ? '匿名' : name);
  if (entry.likes !== '-') {
    const likes = node(doc,'span','bd-news-likes',icon(doc,'upvote'));
    likes.setAttribute('aria-label','点赞 ' + entry.likes);
    likes.append(entry.likes);
    line.append(likes);
  }
  reply.append(line,multilineBody(doc,content,'bd-news-body'));
  return reply;
}

function postByline(doc, name, entry) {
  const line = node(doc,'div','bd-byline');
  line.append(node(doc,'strong','bd-author',name));
  if (entry.handle && entry.handle !== '-') line.append(node(doc,'span','bd-handle','@' + entry.handle.replace(/^@/,'')));
  if (entry.type === 'post') {
    if (entry.time !== '-') line.append(node(doc,'span','bd-post-time','· ' + entry.time));
    if (entry.platform !== '-') line.append(node(doc,'span','bd-platform','· ' + entry.platform));
  }
  return line;
}

export function socialCard(doc, entry, name, content, avatar) {
  const moment = entry.type === 'moment';
  const article = node(doc,'article','bd-feed bd-' + entry.type);
  article.setAttribute('aria-label',moment ? '朋友圈动态' : '社交媒体帖子');
  const main = node(doc,'div','bd-feed-main');
  main.append(postByline(doc,name,entry),multilineBody(doc,content,'bd-feed-text'));
  if (moment && entry.time !== '-') main.append(node(doc,'div','bd-post-time',entry.time));
  main.append(node(doc,'div','bd-reactions'));
  article.append(avatar,main);
  return article;
}

export function socialDetail(doc, entry, name, content, avatar) {
  if (entry.type === 'like') {
    const likes = node(doc,'div','bd-likes');
    likes.append(icon(doc,'heart'),content);
    return likes;
  }
  if (entry.type === 'comment') {
    const line = multilineBody(doc,content,'bd-comment');
    const prefix = [node(doc,'strong','bd-author',name)];
    if (entry.target !== '-') prefix.push(' 回复 ',node(doc,'strong','bd-author',entry.target));
    line.prepend(...prefix,'：');
    return line;
  }
  if (entry.type === 'stats') {
    const stats = node(doc,'div','bd-post-stats');
    for (const [id,value,label] of [['comment',entry.replies,'回复'],['repost',entry.reposts,'转发'],['heart',entry.likes,'点赞'],['views',entry.views,'浏览']]) {
      if (value === '-') continue;
      const count = node(doc,'span','');
      count.setAttribute('aria-label',label + ' ' + value);
      count.append(icon(doc,id),value);
      stats.append(count);
    }
    return stats.childElementCount ? stats : doc.createDocumentFragment();
  }
  const item = node(doc,'div','bd-' + entry.type);
  const copy = node(doc,'div','bd-feed-main');
  copy.append(postByline(doc,name,entry),multilineBody(doc,content,'bd-feed-text'));
  item.append(avatar, copy);
  return item;
}
