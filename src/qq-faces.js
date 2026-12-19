// QQNT asset ID, display name, then accepted aliases. Keep the most common
// reactions first so the default prompt can use just the first three rows.
const faces = [
  [14,'微笑'], [13,'呲牙','龇牙'], [20,'偷笑','捂嘴笑'], [182,'笑哭','哭笑不得'], [264,'捂脸'], [12,'调皮','吐舌'],
  [6,'害羞','脸红'], [319,'比心','喜欢'], [106,'委屈'], [9,'大哭'], [32,'疑问','问号'], [271,'吃瓜'],
  [22,'白眼','翻白眼'], [0,'惊讶','震惊','吃惊'], [111,'可怜'], [109,'亲亲','左亲亲','么么哒'], [101,'坏笑'], [178,'斜眼笑'],
  [28,'憨笑','大笑','哈哈','开心'], [4,'得意'], [16,'酷'], [21,'可爱'], [355,'耶','好耶'], [282,'敬礼','收到'],
  [2,'色','花痴'], [294,'期待'], [353,'拜托'], [99,'鼓掌'], [172,'眨眼','眨眼睛'], [33,'嘘'],
  [3,'发呆'], [212,'托腮','思考'], [462,'无语'], [27,'流汗','汗'], [100,'尴尬','糗大了'], [25,'困','困了'],
  [1,'撇嘴'], [5,'流泪','哭'], [15,'难过','伤心'], [18,'抓狂'], [105,'鄙视'], [34,'晕'],
  [102,'哼','左哼哼','生气'], [323,'嫌弃'], [269,'暗中观察','偷看'], [30,'奋斗','加油'], [39,'再见','拜拜'], [8,'睡','睡觉','晚安'],
];

export const QQ_FACES = faces.map(([id,name]) => ({id,name}));
const byName = new Map();
faces.forEach(([, ...names], i) => {
  for (const name of names) byName.set(name, QQ_FACES[i]);
});

export function qqFace(name) {
  return byName.get(name);
}

export function faceImage(doc, face, size, alt = '[' + face.name + ']') {
  const image = doc.createElement('img');
  const url = new URL('../assets/qq/' + face.id + '.png', import.meta.url);
  url.search = new URL(import.meta.url).search;
  image.className = 'bd-qq-' + size;
  image.alt = alt;
  image.title = face.name;
  image.addEventListener('error', () => image.replaceWith(doc.createTextNode(alt)), {once:true});
  image.src = url.href;
  return image;
}

// Only decorate the rendered copy. Code and links keep their original text.
export function inlineFaces(container) {
  const doc = container.ownerDocument;
  const walker = doc.createTreeWalker(container,doc.defaultView.NodeFilter.SHOW_TEXT);
  const replacements = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.data.includes('[') || node.parentElement.closest('a,code,pre,kbd,samp,textarea,svg,script,style')) continue;
    let start = 0;
    const parts = [];
    for (const match of node.data.matchAll(/\[([^\[\]\r\n]{1,12})\]/g)) {
      const face = qqFace(match[1]);
      if (!face) continue;
      if (match.index > start) parts.push(node.data.slice(start, match.index));
      parts.push(faceImage(doc,face,'inline',match[0]));
      start = match.index + match[0].length;
    }
    if (start) {
      if (start < node.length) parts.push(node.data.slice(start));
      replacements.push([node, parts]);
    }
  }
  for (const [node,parts] of replacements) node.replaceWith(...parts);
}
