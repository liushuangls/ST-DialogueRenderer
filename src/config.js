// Reading presets use the existing color-mode and font-family settings so backups
// and synchronized preferences keep the same format.
export const READING_PALETTES = {
  light: { label: '白天', paper: 'transparent', ink: '#3B3935', narration: '#53504B', speech: '#2D2B27', name: '#000000', bubbleBorder: 'rgba(83,80,75,.26)' },
  dark: { label: '黑夜', paper: '#2C2C2C', ink: '#E0DDD8', narration: '#CFCBC4', speech: '#EFEDE8', name: '#FFFFFF', bubbleBorder: 'rgba(207,203,196,.26)' },
};
// Older profiles stored a shared or per-character ink color. Use its
// brightness to choose the corresponding paper without rewriting their backup.
export function readingPaletteId(settings) {
  const mode = settings.style_textColorMode;
  if (Object.hasOwn(READING_PALETTES, mode)) return mode;
  if (mode !== 'global' && mode !== 'character') throw new Error('未知阅读配色：' + mode);
  const hex = String(settings.style_globalTextColor).trim().replace(/^#([\da-f])([\da-f])([\da-f])$/i, '#$1$1$2$2$3$3');
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error('旧版正文字色无效：' + hex);
  const [r, g, b] = hex.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  return 0.213 * r + 0.715 * g + 0.072 * b > 128 ? 'dark' : 'light';
}

export const READING_FONTS = {
  SimHei: { label: '黑体', stack: '"SimHei", "Heiti SC", "STHeiti", "WenQuanYi Zen Hei", "Microsoft YaHei", sans-serif' },
  'system-ui': { label: '系统字体', stack: 'system-ui, sans-serif' },
  'BD Noto Serif SC': { label: '思源宋体', stack: '"Noto Serif SC", "Source Han Serif SC", "BD Noto Serif SC", serif' },
  'BD LXGW WenKai': { label: '霞鹜文楷', stack: '"LXGW WenKai", "霞鹜文楷", "BD LXGW WenKai", serif' },
};

const STYLE_DEFAULTS = {
  style_dialogueFontSize: 15,
  style_narrationFontSize: 17,
  // A negative length selects the reader's responsive CSS default. Existing
  // backups store explicit pixel lengths, including zero for flush text.
  style_dialogueSpacing: -1,
  style_textColorMode: 'global',
  style_globalTextColor: '#d9d9d9',
  style_dialogueFontWeight: 400,
  style_narrationFontWeight: 400,
  style_nameFontWeight: 400,
  style_narrationBgColor: '#ffffff',
  style_narrationBgOpacity: 0,
  style_avatarSize: -1,
  style_narrationIndent: -1,
  style_narrationFontFamily: 'SimHei',
  style_dialogueFontFamily: 'SimHei',
  style_nameFontFamily: 'SimHei',
  style_fontConfigUrl: '',
  style_narrationBorderRadius: 0,
  style_avatarShape: 'square',
  style_globalAvatarFallback: true,
  style_narrationTextIndent: 2,
  style_narrationLineHeight: 1.85,
  style_narrationPaddingRight: -1,
  style_imageCompressEnabled: true,
  style_imageCompressQuality: 0.82,
};
const STYLE_CONFIG_KEYS = Object.freeze(Object.keys(STYLE_DEFAULTS));

export function readingSettings(config) {
  const settings = { ...STYLE_DEFAULTS };
  for (const key of STYLE_CONFIG_KEYS) {
    if (config[key] !== undefined) settings[key] = config[key];
  }
  // Older versions saved two independent sizes even when the panel showed one slider.
  if (config.style_narrationFontSize === undefined && config.style_dialogueFontSize !== undefined) {
    settings.style_narrationFontSize = Number(config.style_dialogueFontSize) + 2;
  }
  settings.style_dialogueFontSize = settings.style_narrationFontSize - 2;
  return settings;
}

const STYLE_CACHE_KEY = 'bubbleDialogueStyleSnapshotV8';
function readStyleSnapshot() {
  try {
    const raw = localStorage.getItem(STYLE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeStyleSnapshot(settings, { replace = false } = {}) {
  try {
    const next = replace ? {} : readStyleSnapshot();
    STYLE_CONFIG_KEYS.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(settings, key)) next[key] = settings[key];
    });
    localStorage.setItem(STYLE_CACHE_KEY, JSON.stringify(next));
  } catch (_) {
    // ignore local cache errors
  }
}

function clearStyleSnapshot() {
  try {
    localStorage.removeItem(STYLE_CACHE_KEY);
  } catch (_) {
    // ignore local cache errors
  }
}

export { STYLE_DEFAULTS, STYLE_CONFIG_KEYS, writeStyleSnapshot, clearStyleSnapshot };
