import { buildAvatarKey } from "./context.js?v=2.46.0";
import { builtinPortraitByFile } from "./avatar-pool.js?v=2.46.0";

// A reserved portrait variant travels with the base avatar during sync, rename,
// export and deletion. Keep the existing storage ID for synced portraits.
export const IMAGE_REFERENCE = 'image-reference';
export const CHARACTER_SHEET = 'character-sheet';

export function sheetName(layout) {
  if (layout==='seven') return '七格设定图';
  if (layout==='four') return '四格设定图';
  if (layout==='six') return '六格设定图';
  return '角色设定图';
}

export function usableAvatar(avatar) {
  return !!avatar && avatar.mimeType !== 'image/gif' &&
    !(avatar.builtinFile && builtinPortraitByFile(avatar.builtinFile).group === 'simple');
}

export async function assignedReference(db,scope,name,preferSheet=false) {
  const avatar = await db.get(scope,name);
  if (!avatar) return null;
  if (preferSheet) {
    const sheet=await db.getMoodAvatarBlobUrl(scope,name,CHARACTER_SHEET);
    if (sheet) return {url:sheet,sheet:true};
  }
  const custom = await db.getMoodAvatarBlobUrl(scope,name,IMAGE_REFERENCE);
  if (custom) return {url:custom,custom:true};
  return {url:usableAvatar(avatar) ? db._recordUrl(buildAvatarKey(scope,name),avatar) : null,custom:false};
}
