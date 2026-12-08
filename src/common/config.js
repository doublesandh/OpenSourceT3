/*
 * config.js — AI 연결 설정 (회사별 API 키, 모델)
 * [공통 파일] 수정은 PR + 팀원 3명 확인 후에만
 *
 * OpenAI·Gemini·Claude 키를 각각 넣어 두고, 대화·캐릭터 만들기 화면에서 그중 하나를 골라 쓴다.
 *
 * 저장 위치 (BYOK 원칙: 키는 사용자 브라우저에만, 계정 DB에 원문으로 올리지 않음)
 *   - 회사별 모델 이름, 마지막에 고른 회사 등 : localStorage 'ost3.config'
 *   - 회사별 API 키 { openai: 'sk-…', … }    : rememberKey가 true면 localStorage, false면 sessionStorage(탭을 닫으면 지워짐)
 *
 * 다른 모듈이 쓰는 방법
 *   - 회사 하나의 설정이 필요하면 configFor(회사) → AppConfig (예전과 같은 모양이라 api 모듈이 그대로 받는다)
 *   - loadConfig() 는 "지금 고른 회사"의 AppConfig 를 준다 (config 를 안 넘긴 호출이 쓰는 기본값)
 *
 * 예전(회사 하나만 저장하던) 형식은 처음 읽을 때 자동으로 새 형식으로 옮긴다. 키를 다시 넣을 필요가 없다.
 */
import { getProvider, listProviders } from './providers.js'

const CONFIG_KEY = 'ost3.config'
const API_KEYS_KEY = 'ost3.apiKeys'
const LEGACY_API_KEY_KEY = 'ost3.apiKey' // 예전 형식 (회사 하나의 키 문자열)
const SETTINGS_VERSION = 2
const TEST_ID = 'test'

/**
 * 회사 하나의 연결 설정. api 모듈이 받는 모양 (예전과 같음)
 * @typedef {object} AppConfig
 * @property {string} provider   'openai' | 'factchat' | 'gemini' | 'claude' | 'test'
 * @property {string} apiKey
 * @property {string} modelLight 일상 대화용 저비용 모델
 * @property {string} modelHeavy 인격 생성·복잡한 작업용 고성능 모델
 * @property {number|null} temperature null이면 모델 기본값
 * @property {boolean} rememberKey
 */

/**
 * 전체 설정 (회사별)
 * @typedef {object} Settings
 * @property {string} current   마지막에 고른 회사 (새 대화·캐릭터 만들기의 기본값)
 * @property {Record<string, {apiKey: string, modelLight: string, modelHeavy: string}>} providers
 * @property {number|null} temperature
 * @property {boolean} rememberKey  모든 회사 키에 같이 적용
 * @property {boolean} testMode     켜면 'test'(키 없이 더미 답변)도 고를 수 있다
 */

/** @returns {AppConfig} */
export function defaultConfig() {
  return { provider: '', apiKey: '', modelLight: '', modelHeavy: '', temperature: null, rememberKey: true }
}

/** @returns {Settings} */
export function defaultSettings() {
  return { current: '', providers: {}, temperature: null, rememberKey: true, testMode: false }
}

function safeGet(storage, key) {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null // 사생활 보호 모드 등에서 저장소 접근이 막힐 수 있다
  }
}

function safeSet(storage, key, value) {
  try {
    if (value === null) storage?.removeItem(key)
    else storage?.setItem(key, value)
  } catch {
    /* 저장 실패는 무시: 이번 탭에서는 메모리 값으로 계속 동작 */
  }
}

function parseJson(raw) {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return null // 깨진 값은 없는 것으로
  }
}

const isRealProvider = (id) => typeof id === 'string' && id !== TEST_ID && Boolean(getProvider(id))
const str = (v) => (typeof v === 'string' ? v : '')

/** 저장된 키 묶음 { 회사: 키 }. localStorage 를 먼저 본다 */
function readKeys() {
  const obj = parseJson(safeGet(globalThis.localStorage, API_KEYS_KEY)) || parseJson(safeGet(globalThis.sessionStorage, API_KEYS_KEY))
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
}

/**
 * 예전 형식 { provider, modelLight, modelHeavy, … } + 'ost3.apiKey' → 새 형식.
 * 옮긴 뒤 바로 저장하고 예전 키 항목은 지운다.
 */
function migrateLegacy(old) {
  const s = defaultSettings()
  // 예전 형식에서 어느 회사 키였는지 기억해 둔다 (다른 탭에 남은 예전 키를 엉뚱한 회사에 붙이지 않게)
  if (isRealProvider(old.provider)) s.legacyProvider = old.provider
  if (typeof old.temperature === 'number') s.temperature = old.temperature
  if (typeof old.rememberKey === 'boolean') s.rememberKey = old.rememberKey
  const legacyKey = safeGet(globalThis.localStorage, LEGACY_API_KEY_KEY) || safeGet(globalThis.sessionStorage, LEGACY_API_KEY_KEY) || ''
  if (old.provider === TEST_ID) {
    s.testMode = true
    s.current = TEST_ID
  } else if (isRealProvider(old.provider)) {
    s.current = old.provider
    s.providers[old.provider] = { apiKey: legacyKey, modelLight: str(old.modelLight), modelHeavy: str(old.modelHeavy) }
  }
  saveSettings(s)
  safeSet(globalThis.localStorage, LEGACY_API_KEY_KEY, null)
  safeSet(globalThis.sessionStorage, LEGACY_API_KEY_KEY, null)
  return s
}

/**
 * 전체 설정 읽기
 * @returns {Settings}
 */
export function loadSettings() {
  const raw = parseJson(safeGet(globalThis.localStorage, CONFIG_KEY))
  if (raw && typeof raw === 'object' && raw.version !== SETTINGS_VERSION && ('provider' in raw || 'modelLight' in raw)) {
    return migrateLegacy(raw)
  }
  const s = defaultSettings()
  if (raw && typeof raw === 'object') {
    if (typeof raw.current === 'string') s.current = raw.current
    if (typeof raw.temperature === 'number') s.temperature = raw.temperature
    if (typeof raw.rememberKey === 'boolean') s.rememberKey = raw.rememberKey
    if (typeof raw.testMode === 'boolean') s.testMode = raw.testMode
    if (isRealProvider(raw.legacyProvider)) s.legacyProvider = raw.legacyProvider
    for (const [id, p] of Object.entries(raw.providers || {})) {
      if (isRealProvider(id) && p && typeof p === 'object') s.providers[id] = { apiKey: '', modelLight: str(p.modelLight), modelHeavy: str(p.modelHeavy) }
    }
  }
  for (const [id, key] of Object.entries(readKeys())) {
    if (!isRealProvider(id) || !str(key)) continue
    s.providers[id] = { modelLight: '', modelHeavy: '', ...s.providers[id], apiKey: key }
  }
  // 탭 여러 개를 열어 둔 채 업데이트되면, 다른 탭의 sessionStorage 에 예전 형식 키가 남을 수 있다.
  // 예전 설정의 회사(legacyProvider)에 키가 없을 때만 그 회사로 옮기고, 남은 예전 키는 어느 경우든 지운다
  // (지운 키가 되살아나거나 다른 회사로 보내지지 않게)
  const leftover = safeGet(globalThis.sessionStorage, LEGACY_API_KEY_KEY) || safeGet(globalThis.localStorage, LEGACY_API_KEY_KEY)
  if (leftover) {
    const to = s.legacyProvider
    if (to && !s.providers[to]?.apiKey) {
      s.providers[to] = { modelLight: '', modelHeavy: '', ...s.providers[to], apiKey: leftover }
      saveSettings(s)
    }
    safeSet(globalThis.localStorage, LEGACY_API_KEY_KEY, null)
    safeSet(globalThis.sessionStorage, LEGACY_API_KEY_KEY, null)
  }
  return s
}

/**
 * 전체 설정 저장. 키는 설정 JSON에 넣지 않고 따로 한 곳(rememberKey)에만 둔다.
 * @param {Settings} settings
 */
export function saveSettings(settings) {
  const s = { ...defaultSettings(), ...settings }
  const models = {}
  const keys = {}
  for (const [id, p] of Object.entries(s.providers || {})) {
    if (!isRealProvider(id) || !p) continue
    models[id] = { modelLight: str(p.modelLight), modelHeavy: str(p.modelHeavy) }
    if (str(p.apiKey)) keys[id] = p.apiKey
  }
  const stored = { version: SETTINGS_VERSION, current: str(s.current), providers: models, temperature: s.temperature ?? null, rememberKey: s.rememberKey !== false, testMode: Boolean(s.testMode) }
  if (isRealProvider(s.legacyProvider)) stored.legacyProvider = s.legacyProvider
  safeSet(globalThis.localStorage, CONFIG_KEY, JSON.stringify(stored))
  // 키는 한 곳에만 둔다 (기억하기를 끄면 localStorage 에서 지운다)
  safeSet(globalThis.localStorage, API_KEYS_KEY, null)
  safeSet(globalThis.sessionStorage, API_KEYS_KEY, null)
  if (Object.keys(keys).length) {
    safeSet(stored.rememberKey ? globalThis.localStorage : globalThis.sessionStorage, API_KEYS_KEY, JSON.stringify(keys))
  }
}

/**
 * 회사 하나의 AppConfig (api 모듈에 그대로 넘긴다)
 * @param {string} providerId
 * @param {Settings} [settings]
 * @returns {AppConfig}
 */
export function configFor(providerId, settings = loadSettings()) {
  const p = settings.providers?.[providerId] || {}
  return {
    ...defaultConfig(),
    provider: providerId || '',
    apiKey: providerId === TEST_ID ? '' : str(p.apiKey),
    modelLight: str(p.modelLight),
    modelHeavy: str(p.modelHeavy),
    temperature: settings.temperature ?? null,
    rememberKey: settings.rememberKey !== false,
  }
}

/**
 * 지금 바로 쓸 수 있는 회사 id 목록 (providers.json 순서, 테스트 모드는 맨 뒤)
 * @param {Settings} [settings]
 * @returns {string[]}
 */
export function configuredProviders(settings = loadSettings()) {
  return listProviders()
    .map((p) => p.id)
    .filter((id) => (id === TEST_ID ? settings.testMode : isConfigured(configFor(id, settings))))
}

/**
 * 지금 고른 회사. 고른 회사를 쓸 수 없게 됐으면(키를 지움 등) 키가 있는 첫 회사.
 * 테스트 모드로는 저절로 넘어가지 않는다 (사용자가 모르게 더미 답변이 나오지 않게).
 * @param {Settings} [settings]
 */
export function currentProvider(settings = loadSettings()) {
  const ready = configuredProviders(settings)
  if (ready.includes(settings.current)) return settings.current
  return ready.find((id) => id !== TEST_ID) || ''
}

/** 회사 하나의 키·모델 저장 (다른 회사 설정은 그대로) */
export function saveProviderConfig(providerId, { apiKey = '', modelLight = '', modelHeavy = '' } = {}) {
  if (!isRealProvider(providerId)) return
  const s = loadSettings()
  s.providers[providerId] = { apiKey: str(apiKey).trim(), modelLight: str(modelLight).trim(), modelHeavy: str(modelHeavy).trim() }
  saveSettings(s)
}

/** 회사 하나의 키·모델 지우기 */
export function removeProviderConfig(providerId) {
  const s = loadSettings()
  delete s.providers[providerId]
  if (s.current === providerId) s.current = ''
  saveSettings(s)
}

/** 마지막에 고른 회사 기억 */
export function setCurrentProvider(providerId) {
  if (providerId !== TEST_ID && !isRealProvider(providerId)) return
  const s = loadSettings()
  s.current = providerId
  saveSettings(s)
}

/** 테스트 모드(키 없이 더미 답변) 켜고 끄기 */
export function setTestMode(on) {
  const s = loadSettings()
  s.testMode = Boolean(on)
  if (!s.testMode && s.current === TEST_ID) s.current = ''
  saveSettings(s)
}

/** 모든 회사 키를 이 브라우저에 기억할지 (끄면 탭을 닫을 때 지워짐) */
export function setRememberKey(on) {
  const s = loadSettings()
  s.rememberKey = Boolean(on)
  saveSettings(s)
}

/**
 * 지금 고른 회사의 설정 (예전과 같은 모양) @returns {AppConfig}
 * 고른 회사가 있으면 키를 지웠더라도 그 회사 그대로 돌려준다 → 화면이 "연결 안 됨"으로 알려 준다.
 * (다른 회사로 몰래 바꾸지 않는다. 고른 회사가 아직 없을 때만 키가 있는 첫 회사)
 */
export function loadConfig() {
  const s = loadSettings()
  return configFor(s.current || currentProvider(s), s)
}

/**
 * 예전 방식 저장: 회사 하나의 설정을 저장하고 그 회사를 "지금 고른 회사"로 한다.
 * @param {AppConfig} cfg
 */
export function saveConfig(cfg) {
  const c = { ...defaultConfig(), ...cfg }
  const s = loadSettings()
  if (typeof c.rememberKey === 'boolean') s.rememberKey = c.rememberKey
  if (c.temperature === null || typeof c.temperature === 'number') s.temperature = c.temperature
  if (c.provider === TEST_ID) {
    s.testMode = true
    s.current = TEST_ID
  } else if (isRealProvider(c.provider)) {
    s.providers[c.provider] = { apiKey: str(c.apiKey).trim(), modelLight: str(c.modelLight).trim(), modelHeavy: str(c.modelHeavy).trim() }
    s.current = c.provider
  }
  saveSettings(s)
}

/**
 * 이 브라우저에서 API 키 지우기 (모델 이름은 남김)
 * @param {string} [providerId] 생략하면 모든 회사 키
 */
export function clearApiKey(providerId) {
  const s = loadSettings()
  for (const [id, p] of Object.entries(s.providers)) {
    if (!providerId || id === providerId) p.apiKey = ''
  }
  saveSettings(s)
  // 예전 형식 키가 남아 있을 수도 있으니 같이 지운다 (회사 하나만 지울 때도: 지운 키가 되살아나지 않게)
  safeSet(globalThis.localStorage, LEGACY_API_KEY_KEY, null)
  safeSet(globalThis.sessionStorage, LEGACY_API_KEY_KEY, null)
}

/** 이 회사 설정으로 대화를 시작할 수 있는지 */
export function isConfigured(cfg) {
  if (!cfg?.provider || !getProvider(cfg.provider)) return false
  if (cfg.provider === TEST_ID) return true
  return Boolean(cfg.apiKey && (cfg.modelLight || cfg.modelHeavy))
}

/**
 * 목적의 tier에 맞는 모델 이름 (모델 라우팅). 한쪽만 입력했으면 그쪽을 쓴다.
 * @param {AppConfig} cfg
 * @param {'light'|'heavy'} tier
 */
export function modelForTier(cfg, tier) {
  return tier === 'heavy' ? cfg.modelHeavy || cfg.modelLight : cfg.modelLight || cfg.modelHeavy
}
