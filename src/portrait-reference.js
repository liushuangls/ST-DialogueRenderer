import { buildAvatarKey } from "./context.js?v=2.40.14";
import { builtinPortraitByFile } from "./avatar-pool.js?v=2.40.14";

// A reserved portrait variant travels with the base avatar during sync, rename,
// export and deletion. This ID is outside the set of selectable mood groups.
export const IMAGE_REFERENCE = 'image-reference';

export async function assignedReference(db,scope,name) {
  const avatar = await db.get(scope,name);
  if (!avatar) return null;
  const custom = await db.getMoodAvatarBlobUrl(scope,name,IMAGE_REFERENCE);
  if (custom) return {url:custom,custom:true};
  const simple = avatar.builtinFile && builtinPortraitByFile(avatar.builtinFile).group === 'simple';
  const usable = !simple && avatar.mimeType !== 'image/gif';
  return {url:usable ? db._recordUrl(buildAvatarKey(scope,name),avatar) : null,custom:false};
}
