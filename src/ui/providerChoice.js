/*
 * providerChoice.js — 대화·캐릭터 만들기에서 "어느 회사로 할지" 고르기 도우미
 * [담당: 곽수호]
 *
 * 캐릭터마다 마지막에 고른 회사를 이 브라우저에 기억한다 (윤서는 Claude, 다른 캐릭터는 Gemini처럼).
 * 다른 기기에서는 기억이 없으니 "지금 고른 회사"(마지막에 쓴 회사)로 시작한다.
 */

const CHAT_PROVIDER_KEY = 'ost3.chatProvider'

/** 화면에 보여 줄 짧은 이름 */
const SHORT_NAMES = { openai: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', test: '테스트 모드' }

export function providerLabel(id) {
  return SHORT_NAMES[id] || id || ''
}

function readMap() {
  try {
    const obj = JSON.parse(localStorage.getItem(CHAT_PROVIDER_KEY) || '{}')
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  } catch {
    return {} // 깨졌거나 저장소를 못 쓰면 기억 없음
  }
}

/** 이 캐릭터와 마지막으로 대화한 회사 (없으면 '') */
export function rememberedProvider(personaId) {
  const v = readMap()[personaId]
  return typeof v === 'string' ? v : ''
}

/** 이 캐릭터와 대화할 회사 기억하기 */
export function rememberProvider(personaId, providerId) {
  if (!personaId || !providerId) return
  try {
    localStorage.setItem(CHAT_PROVIDER_KEY, JSON.stringify({ ...readMap(), [personaId]: providerId }))
  } catch {
    /* 저장 실패는 무시: 이번 화면에서는 고른 값으로 계속 */
  }
}

/**
 * 쓸 회사 정하기: 고른 값 → 캐릭터별 기억 → 지금 고른 회사 → 쓸 수 있는 첫 회사 순서로,
 * 쓸 수 있는(키가 있는) 회사 중에서만 고른다. 하나도 없으면 ''.
 * @param {string[]} ready  쓸 수 있는 회사 id 목록
 * @param {...string} candidates  우선순위대로
 */
export function pickProvider(ready, ...candidates) {
  return candidates.find((id) => id && ready.includes(id)) || ready[0] || ''
}
