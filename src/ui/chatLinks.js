/*
 * chatLinks.js — 대화 화면 주소와 대화방 이름 도우미
 * [담당: 곽수호]
 *
 * 주소
 *   새 대화   : /chat/캐릭터id?p=목적[&c=직접 쓴 목적][&b=1]   (첫 메시지를 보낼 때 대화방이 만들어진다)
 *   대화방    : /chat/캐릭터id/대화방id   (비교 모드인지는 대화방이 기억한다)
 *
 * "기타(직접 입력)" 목적은 사용자가 쓴 글이 곧 목적 설명이라 대화방 이름(title)에 그 글을 넣어 둔다.
 */
import { CUSTOM_PURPOSE_ID, getPurpose } from '../common/purposes.js'

/** 새 대화 주소 (목적을 골랐을 때) */
export function chatUrl(id, purposeId, customText, baseline) {
  const q = new URLSearchParams({ p: purposeId })
  if (customText) q.set('c', customText)
  if (baseline) q.set('b', '1')
  return `/chat/${id}?${q}`
}

/** 이미 있는 대화방 주소 */
export function chatRoomUrl(id, chatId) {
  return `/chat/${id}/${chatId}`
}

/** 대화방의 목적 객체 (알 수 없으면 일상 대화) */
export function purposeOfChat(chat) {
  const p = chat?.purposeId === CUSTOM_PURPOSE_ID ? getPurpose(CUSTOM_PURPOSE_ID, chat.title) : getPurpose(chat?.purposeId)
  return p || getPurpose('chat_daily')
}

/** 대화방 이름: 직접 붙인 이름 → 목적 이름 */
export function chatTitle(chat) {
  return chat?.title || purposeOfChat(chat)?.name || '대화'
}
