export const SETTINGS_STORAGE_KEY = 'aisep.studio.settings.v1'
export const COUNTDOWN_OPTIONS = [5, 10, 15]
export const THEME_OPTIONS = ['system', 'light', 'dark']
export const WORK_STYLE_OPTIONS = ['knowledge', 'engineering']
export const DEFAULT_MODEL_ID = 'deepseek-flash'
export const DEFAULT_HARNESS_ID = 'deepseek-harness'

export const DEFAULT_SETTINGS = Object.freeze({
  planAutoContinue: false,
  planCountdownSec: 5,
  showStrategyHintInChat: false,
  theme: 'system',
  workStyle: 'knowledge',
  selectedModelId: DEFAULT_MODEL_ID,
  selectedHarnessId: DEFAULT_HARNESS_ID,
})

function safeId(value, fallback) {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed && /^[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : fallback
}

export function normalizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const sec = Number(input.planCountdownSec)
  const theme = THEME_OPTIONS.includes(input.theme) ? input.theme : DEFAULT_SETTINGS.theme
  const workStyle = WORK_STYLE_OPTIONS.includes(input.workStyle)
    ? input.workStyle
    : DEFAULT_SETTINGS.workStyle
  const rawModelId = safeId(input.selectedModelId, DEFAULT_SETTINGS.selectedModelId)
  const selectedModelId = rawModelId === 'deepseek-reasoner' ? DEFAULT_SETTINGS.selectedModelId : rawModelId
  const rawHarnessId = safeId(input.selectedHarnessId, DEFAULT_SETTINGS.selectedHarnessId)
  const selectedHarnessId = rawHarnessId === 'aisep-kernel-native' ? DEFAULT_SETTINGS.selectedHarnessId : rawHarnessId
  return {
    planAutoContinue: input.planAutoContinue === true,
    planCountdownSec: COUNTDOWN_OPTIONS.includes(sec) ? sec : DEFAULT_SETTINGS.planCountdownSec,
    showStrategyHintInChat: input.showStrategyHintInChat === true,
    theme,
    workStyle,
    selectedModelId,
    selectedHarnessId,
  }
}

export function loadSettings(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return { ...DEFAULT_SETTINGS }
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY)
    return normalizeSettings(raw ? JSON.parse(raw) : null)
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const normalized = normalizeSettings(settings)
  if (!storage) return normalized
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
  return normalized
}

export function applyTheme(theme, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.documentElement) return
  const safe = THEME_OPTIONS.includes(theme) ? theme : 'system'
  if (safe === 'system') {
    doc.documentElement.dataset.theme = 'system'
  } else {
    doc.documentElement.dataset.theme = safe
  }
}
