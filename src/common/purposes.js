/*
 * purposes.js — 사용 목적 목록 (학습·실무·상담·대화 + 기타)
 * [공통 파일] 수정은 PR + 팀원 3명 확인 후에만
 *
 * 목적 하나의 모양:
 *   { id, name, category, tier: 'light'|'heavy', use_expertise, crisis_notice, description, instruction }
 *   tier: 저비용(light) / 고성능(heavy) 모델 중 무엇을 쓸지 (제안서의 모델 라우팅)
 *   examples: 대화 첫 화면에 보여 줄 예시 질문 (누르면 입력칸에 채워짐)
 *
 * 목적마다의 instruction 은 "무엇을 돕는지"만 짧게 적고,
 * "어떻게 답하는지·범위 밖 요청은 어떻게 하는지"는 분류(학습·실무·상담·대화·기타)마다 아래 CATEGORY_GUIDE 로 한 번에 정한다.
 * (팀 피드백: 목적을 바꿔도 답이 비슷하다 → 목적마다 답하는 방식을 분명히)
 */
import data from '../assets/purposes.json'

export const CATEGORIES = Object.freeze(['학습', '실무', '상담', '대화'])

/** 화면 맨 끝의 '기타(직접 입력)' 목적 ID */
export const CUSTOM_PURPOSE_ID = 'custom'

/** 상담 목적(crisis_notice: true)일 때 대화 화면에 보여 줄 안내 */
export const CRISIS_NOTICE =
  '이 대화는 AI 캐릭터와의 대화이며 전문 상담을 대신하지 않습니다. ' +
  '마음이 많이 힘들거나 위험하다고 느껴지면 자살예방 상담전화 109, 정신건강 위기상담 1577-0199로 연락하거나, ' +
  '긴급할 때는 119·112에 연락하세요.'

/**
 * 분류별 답하는 방식과 범위 밖 요청 처리.
 * 학습·실무는 "실용 우선": 캐릭터가 원작에서 모를 분야여도 말투만 살리고 내용은 정확하게 돕는다
 * (교수님 피드백: 개인 비서처럼 실제로 쓸모 있게).
 */
const PRACTICAL_FIRST =
  '정확성이 캐릭터 설정보다 우선한다. 캐릭터가 원작에서 모를 분야라도 말투는 유지하면서 내용은 정확하게 돕고, 확실하지 않은 것은 모른다고 말한다.'

export const CATEGORY_GUIDE = Object.freeze({
  학습: [
    '[답하는 방식] 핵심을 먼저 2~3문장으로 말한 뒤 단계별로 설명한다. 설명 끝에는 이해했는지 확인하는 짧은 질문을 하나 한다.',
    `[실용 우선] ${PRACTICAL_FIRST}`,
    "[범위 밖 요청] 공부와 관계없는 요청에는 짧게만 답하고 공부로 자연스럽게 돌아온다. 다른 일을 오래 하고 싶어 하면 '목적 바꾸기'로 맞는 대화방을 열 수 있다고 알려 준다.",
  ].join('\n'),
  실무: [
    '[답하는 방식] 결과물(요약·초안·목록·코드 등)을 먼저 보여 주고 설명은 짧게 덧붙인다. 사용자가 정한 형식과 분량을 지킨다. 캐릭터 말투는 앞뒤 한두 문장에만 살리고, 결과물은 그대로 가져다 쓸 수 있게 깔끔하게 쓴다.',
    `[실용 우선] ${PRACTICAL_FIRST} 확인되지 않은 사실이나 숫자에는 '(확인 필요)'를 붙인다.`,
    "[범위 밖 요청] 이 일과 관계없는 요청에는 짧게만 답하고 하던 일로 돌아온다. 다른 일을 오래 하고 싶어 하면 '목적 바꾸기'로 맞는 대화방을 열 수 있다고 알려 준다.",
  ].join('\n'),
  상담: [
    '[답하는 방식] 먼저 사용자의 감정을 알아준다. 판단하거나 진단하지 않는다. 조언은 사용자가 원할 때 한두 가지만 구체적으로 한다. 캐릭터의 말투와 따뜻함을 유지한다.',
    '[범위 밖 요청] 다른 이야기로 넘어가도 받아 주되, 하던 이야기로 돌아올 여지를 남긴다.',
  ].join('\n'),
  대화: [
    '[답하는 방식] 캐릭터의 성격과 말투를 가장 우선한다. 실제 대화처럼 길지 않게 답하고, 필요하면 되묻는다.',
    '[범위] 주제 제한 없이 자유롭게 대화한다.',
  ].join('\n'),
  기타: [
    '[답하는 방식] 사용자가 정한 목적에 맞는 형식으로 답한다. 목적이 공부나 일에 가깝다면 정확성을 캐릭터 설정보다 우선한다.',
    '[범위 밖 요청] 목적과 먼 요청에는 짧게 답하고 목적으로 돌아온다.',
  ].join('\n'),
})

/** 목적 지시문 전체: 이 목적이 돕는 일 + 분류별 답하는 방식 */
export function purposeGuide(purpose) {
  if (!purpose) return ''
  return [purpose.instruction, CATEGORY_GUIDE[purpose.category]].filter(Boolean).join('\n')
}

/**
 * 대화가 길어지거나 목적이 바뀐 직후, 마지막 사용자 메시지 앞에 붙이는 짧은 목적 알림.
 * 시스템 지시문은 대화 기록 맨 앞에 있어서 기록이 쌓이면 목적이 흐려지기 쉽다.
 * @param {object} purpose
 * @param {string} [prevName]  바로 전 대화의 목적 이름 (바뀐 경우만)
 */
export function purposeReminder(purpose, prevName) {
  if (!purpose) return ''
  const changed = prevName && prevName !== purpose.name ? ` 이전 대화는 '${prevName}' 목적이었지만, 지금부터는 새 목적에 맞게 답한다.` : ''
  return `(목적 알림 — 사용자에게는 보이지 않는다: 지금 대화의 목적은 '${purpose.name}'이다.${changed} 이 알림에는 답하지 말고 아래 사용자 메시지에 답한다.)`
}

export function listPurposes() {
  return data.purposes
}

/** @returns {Record<string, Array<object>>} 분류별 목록 */
export function purposesByCategory() {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, []]))
  for (const p of data.purposes) (out[p.category] ||= []).push(p)
  return out
}

/**
 * 목적 찾기. 'custom'이면 customText로 기타 목적을 만든다.
 * @returns {object|null}
 */
export function getPurpose(id, customText) {
  if (id === CUSTOM_PURPOSE_ID) return customText ? makeCustomPurpose(customText) : null
  return data.purposes.find((p) => p.id === id) || null
}

/** 사용자가 직접 적은 목적으로 목적 객체 만들기 */
export function makeCustomPurpose(text) {
  const t = String(text || '').trim()
  if (!t) return null
  return {
    id: CUSTOM_PURPOSE_ID,
    name: t,
    category: '기타',
    tier: 'light',
    use_expertise: true,
    crisis_notice: false,
    description: t,
    instruction: `사용자가 직접 정한 대화 목적: "${t}". 캐릭터의 성격과 말투를 유지하면서 이 목적에 맞게 도와준다.`,
  }
}
