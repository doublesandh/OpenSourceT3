// [공통] 설정·목적·회사 목록 테스트
import { describe, it, expect, beforeEach } from 'vitest'
import { listPurposes, purposesByCategory, getPurpose, makeCustomPurpose, CATEGORIES, CATEGORY_GUIDE, purposeGuide, purposeReminder } from './purposes.js'
import { listProviders, getProvider } from './providers.js'
import {
  loadConfig,
  saveConfig,
  clearApiKey,
  isConfigured,
  modelForTier,
  loadSettings,
  configFor,
  configuredProviders,
  currentProvider,
  saveProviderConfig,
  removeProviderConfig,
  setCurrentProvider,
  setTestMode,
  setRememberKey,
} from './config.js'
import { AppError, ErrCode, errorMessage } from './errors.js'
import { newId, isValidId } from './ids.js'

describe('사용 목적', () => {
  it('26개 목적이 4개 분류로 나뉜다', () => {
    expect(listPurposes()).toHaveLength(26)
    const by = purposesByCategory()
    expect(Object.keys(by)).toEqual(CATEGORIES)
    expect(Object.values(by).flat()).toHaveLength(26)
  })
  it('기타 목적은 입력한 글로 만든다', () => {
    expect(makeCustomPurpose('  ')).toBeNull()
    const p = getPurpose('custom', '면접 연습')
    expect(p.name).toBe('면접 연습')
    expect(p.instruction).toContain('면접 연습')
    expect(getPurpose('study_physics').tier).toBe('light')
  })
})

describe('AI 회사', () => {
  it('4개 회사 + 테스트 모드', () => {
    expect(listProviders().map((p) => p.id)).toEqual(['openai', 'factchat', 'gemini', 'claude', 'test'])
    expect(getProvider('claude').api).toBe('anthropic')
    expect(getProvider('nope')).toBeNull()
  })
})

describe('설정 저장', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })
  it('OpenAI와 FactChat 키를 분리 보관하고 전환해도 유지한다', () => {
    saveProviderConfig('openai', { apiKey: 'fake-openai-key', modelLight: 'gpt-4o-mini' })
    saveProviderConfig('factchat', { apiKey: 'fake-factchat-key', modelLight: 'gemini-2.5-flash', modelHeavy: 'claude-sonnet-4-6' })
    expect(configuredProviders()).toEqual(['openai', 'factchat'])
    setCurrentProvider('factchat')
    expect(loadConfig()).toMatchObject({ provider: 'factchat', apiKey: 'fake-factchat-key', modelHeavy: 'claude-sonnet-4-6' })
    setCurrentProvider('openai')
    expect(loadConfig().apiKey).toBe('fake-openai-key')
    expect(configFor('factchat').apiKey).toBe('fake-factchat-key')
    expect(localStorage.getItem('ost3.config')).not.toContain('fake-')
    clearApiKey('factchat')
    expect(configuredProviders()).toEqual(['openai'])
    expect(configFor('openai').apiKey).toBe('fake-openai-key')
  })
  it('키 기억하기를 켜면 localStorage, 끄면 sessionStorage에만', () => {
    saveConfig({ provider: 'openai', apiKey: 'sk-1', modelLight: 'a', rememberKey: true })
    expect(JSON.parse(localStorage.getItem('ost3.apiKeys'))).toEqual({ openai: 'sk-1' })
    expect(localStorage.getItem('ost3.config')).not.toContain('sk-1') // 설정 JSON에는 키가 없다
    saveConfig({ provider: 'openai', apiKey: 'sk-2', modelLight: 'a', rememberKey: false })
    expect(localStorage.getItem('ost3.apiKeys')).toBeNull()
    expect(JSON.parse(sessionStorage.getItem('ost3.apiKeys'))).toEqual({ openai: 'sk-2' })
    expect(loadConfig().apiKey).toBe('sk-2')
    clearApiKey()
    expect(loadConfig().apiKey).toBe('')
    expect(loadConfig().modelLight).toBe('a') // 모델 이름은 남는다
  })
  it('회사마다 키·모델을 따로 저장하고 골라 쓴다', () => {
    saveProviderConfig('openai', { apiKey: 'sk-o', modelLight: 'mini', modelHeavy: 'big' })
    saveProviderConfig('gemini', { apiKey: 'g-k', modelLight: 'flash' })
    saveProviderConfig('claude', { apiKey: 'c-k' }) // 모델이 없으면 아직 쓸 수 없음
    expect(configuredProviders()).toEqual(['openai', 'gemini'])
    expect(configFor('gemini')).toMatchObject({ provider: 'gemini', apiKey: 'g-k', modelLight: 'flash', modelHeavy: '' })
    expect(currentProvider()).toBe('openai') // 아직 고르지 않았으면 쓸 수 있는 첫 회사
    setCurrentProvider('gemini')
    expect(loadConfig()).toMatchObject({ provider: 'gemini', apiKey: 'g-k' })
    // 다른 회사를 저장해도 기존 회사 설정은 그대로
    saveConfig({ provider: 'claude', apiKey: 'c-k', modelLight: 'haiku' })
    expect(loadConfig().provider).toBe('claude')
    expect(configFor('openai').apiKey).toBe('sk-o')
    expect(JSON.parse(localStorage.getItem('ost3.apiKeys'))).toEqual({ openai: 'sk-o', gemini: 'g-k', claude: 'c-k' })
  })
  it('고른 회사를 지우면 쓸 수 있는 다른 회사로', () => {
    saveProviderConfig('openai', { apiKey: 'sk-o', modelLight: 'mini' })
    saveProviderConfig('gemini', { apiKey: 'g-k', modelLight: 'flash' })
    setCurrentProvider('gemini')
    removeProviderConfig('gemini')
    expect(configuredProviders()).toEqual(['openai'])
    expect(loadConfig().provider).toBe('openai')
    clearApiKey('openai')
    expect(configuredProviders()).toEqual([])
    expect(configFor('openai').modelLight).toBe('mini')
  })
  it('테스트 모드와 키 기억하기는 모든 회사에 같이 적용', () => {
    saveProviderConfig('openai', { apiKey: 'sk-o', modelLight: 'mini' })
    setTestMode(true)
    expect(configuredProviders()).toEqual(['openai', 'test'])
    setCurrentProvider('test')
    expect(loadConfig().provider).toBe('test')
    setTestMode(false)
    expect(loadConfig().provider).toBe('openai')
    setRememberKey(false)
    expect(localStorage.getItem('ost3.apiKeys')).toBeNull()
    expect(configFor('openai').apiKey).toBe('sk-o')
    expect(loadSettings().rememberKey).toBe(false)
  })
  it('키를 지우면 "연결 안 됨"이 된다 (테스트 모드로 몰래 바뀌지 않음)', () => {
    setTestMode(true)
    saveConfig({ provider: 'openai', apiKey: 'sk-o', modelLight: 'mini' })
    // 예전 화면의 "키 지우기"와 같은 순서
    clearApiKey()
    saveConfig({ ...loadConfig(), apiKey: '' })
    expect(loadConfig().provider).toBe('openai')
    expect(isConfigured(loadConfig())).toBe(false)
    expect(currentProvider()).toBe('') // 키 있는 실제 회사가 없으면 비움 (테스트 모드는 직접 골라야)
    expect(configuredProviders()).toEqual(['test'])
  })
  it('다른 탭에 남은 예전 형식 키는 예전 설정의 회사에만 붙이고, 어느 경우든 지운다', () => {
    // 예전 형식(Gemini) → 자동 이전. 그 뒤 다른 탭이 예전 칸에 키를 남긴 상황
    localStorage.setItem('ost3.config', JSON.stringify({ provider: 'gemini', modelLight: 'flash', rememberKey: false }))
    loadConfig()
    sessionStorage.setItem('ost3.apiKey', 'left-over')
    expect(configFor('gemini').apiKey).toBe('left-over')
    expect(sessionStorage.getItem('ost3.apiKey')).toBeNull()
    // 지금 고른 회사가 다른 회사여도 그 회사에는 붙이지 않는다
    setCurrentProvider('claude')
    clearApiKey('gemini')
    saveProviderConfig('gemini', { apiKey: 'g-new', modelLight: 'flash' })
    sessionStorage.setItem('ost3.apiKey', 'stale')
    expect(configFor('claude').apiKey).toBe('')
    expect(configFor('gemini').apiKey).toBe('g-new') // 이미 키가 있으면 덮지 않음
    expect(sessionStorage.getItem('ost3.apiKey')).toBeNull() // 그래도 지운다
    // 회사 하나만 지울 때도 남은 예전 키를 지운다 (지운 키가 되살아나지 않게)
    sessionStorage.setItem('ost3.apiKey', 'stale2')
    clearApiKey('gemini')
    expect(configFor('gemini').apiKey).toBe('')
  })
  it('예전 형식(회사 하나) 설정은 자동으로 옮긴다', () => {
    localStorage.setItem('ost3.config', JSON.stringify({ provider: 'gemini', modelLight: 'flash', modelHeavy: 'pro', temperature: null, rememberKey: false }))
    sessionStorage.setItem('ost3.apiKey', 'old-key')
    expect(loadConfig()).toMatchObject({ provider: 'gemini', apiKey: 'old-key', modelLight: 'flash', modelHeavy: 'pro', rememberKey: false })
    expect(sessionStorage.getItem('ost3.apiKey')).toBeNull() // 예전 칸은 비운다
    expect(JSON.parse(sessionStorage.getItem('ost3.apiKeys'))).toEqual({ gemini: 'old-key' })
    expect(JSON.parse(localStorage.getItem('ost3.config')).version).toBe(2)
  })
  it('예전 형식의 테스트 모드도 옮긴다', () => {
    localStorage.setItem('ost3.config', JSON.stringify({ provider: 'test', modelLight: '', modelHeavy: '', rememberKey: true }))
    expect(loadConfig().provider).toBe('test')
    expect(loadSettings().testMode).toBe(true)
  })
  it('깨진 값이나 모르는 회사는 무시', () => {
    localStorage.setItem('ost3.config', '{broken')
    localStorage.setItem('ost3.apiKeys', JSON.stringify({ evil: 'x', openai: 123 }))
    expect(configuredProviders()).toEqual([])
    expect(loadConfig().provider).toBe('')
    saveProviderConfig('evil', { apiKey: 'x', modelLight: 'm' })
    expect(Object.keys(loadSettings().providers)).toEqual([])
  })
  it('설정 완료 판단과 모델 라우팅', () => {
    expect(isConfigured({ provider: 'test' })).toBe(true)
    expect(isConfigured({ provider: 'openai', apiKey: 'k' })).toBe(false)
    const cfg = { provider: 'openai', apiKey: 'k', modelLight: 'mini', modelHeavy: '' }
    expect(isConfigured(cfg)).toBe(true)
    expect(modelForTier(cfg, 'heavy')).toBe('mini') // 고성능을 비워 두면 저비용 모델로
    expect(modelForTier({ ...cfg, modelHeavy: 'big' }, 'heavy')).toBe('big')
  })
})

describe('오류와 ID', () => {
  it('오류 메시지는 한국어', () => {
    expect(errorMessage(new AppError(ErrCode.AUTH))).toContain('API 키')
    expect(errorMessage(new Error('x'))).toContain('알 수 없는')
    expect(errorMessage(new AppError(ErrCode.WRONG_PASSWORD, '', null, { remaining: 3 }))).toContain('남은 기회 3번')
    expect(errorMessage(new AppError(ErrCode.LOCKED, '', null, { retryAfter: 30 }))).toContain('30초 뒤')
    expect(new AppError(ErrCode.API).details).toEqual({})
  })
  it('ID 규칙', () => {
    const id = newId()
    expect(isValidId(id)).toBe(true)
    expect(isValidId('../etc')).toBe(false)
  })
})

describe('목적 효과 강화', () => {
  it('모든 목적에 예시 질문 2개와 분류별 답하는 방식이 있다', () => {
    for (const p of listPurposes()) {
      expect(p.examples, p.id).toHaveLength(2)
      expect(CATEGORY_GUIDE[p.category], p.id).toBeTruthy()
      expect(purposeGuide(p)).toContain(p.instruction)
    }
    expect(purposeGuide(makeCustomPurpose('면접 연습'))).toContain('[답하는 방식]')
  })

  it('학습·실무만 실용 우선', () => {
    expect(CATEGORY_GUIDE.학습).toContain('[실용 우선]')
    expect(CATEGORY_GUIDE.실무).toContain('[실용 우선]')
    expect(CATEGORY_GUIDE.대화).not.toContain('[실용 우선]')
    expect(CATEGORY_GUIDE.상담).not.toContain('[실용 우선]')
  })

  it('목적 알림: 바뀐 경우만 이전 목적을 말한다', () => {
    expect(purposeReminder(getPurpose('study_math'))).not.toContain('이전 대화')
    expect(purposeReminder(getPurpose('study_math'), '일상 대화')).toContain("이전 대화는 '일상 대화'")
    expect(purposeReminder(null)).toBe('')
  })
})
