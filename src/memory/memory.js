/*
 * memory.js — 대화 기록과 기억 (대화방)
 * [담당: 오승민]   규격은 docs/INTERFACE.md
 *
 * 한 캐릭터와 대화방을 여러 개 둘 수 있다 (목적별로 따로, 또는 같은 목적으로 새로 시작).
 * 저장은 캐릭터마다 기록 하나에 대화방 목록을 넣는다:
 *   { personaId, chats: [ { id, purposeId, title, baseline?, messages, createdAt, updatedAt } ], updatedAt }
 *   baseline: 비교용 단순 프롬프트 모드로 시작한 대화방 (다시 열어도 같은 방식으로 이어 가야 비교가 섞이지 않는다)
 * 왜 캐릭터마다 한 기록인가: 저장소(IndexedDB 칸, Supabase 표)를 바꾸지 않아도 되고,
 * 예전 기록 { personaId, messages } 도 읽을 때 자동으로 "첫 대화방"이 된다 (이전 작업 불필요).
 *
 * 메시지 모양: { role: 'user' | 'assistant', content, at(밀리초), purposeId, provider?, model? }
 *
 * chatId 를 생략하면 "가장 최근 대화방"을 쓴다 (예전처럼 캐릭터 id만으로 부르던 코드가 그대로 동작하게).
 *
 * TODO(오승민):
 *   [ ] 긴 대화 요약 기억: 오래된 메시지를 저비용 모델로 요약해 summary 필드에 보관 → buildContext에 포함
 *   [ ] 메시지 하나 삭제 / 다시 생성
 *   [ ] 두 기기에서 같은 캐릭터의 다른 대화방을 동시에 쓰면 나중에 저장한 쪽만 남는다 (기록 단위가 캐릭터라서)
 */
import { AppError, ErrCode } from '../common/errors.js'
import { newId } from '../common/ids.js'
import { conversationsStore } from '../storage/storage.js'

/** LLM에 보낼 최근 메시지 수 (토큰 절약) */
export const RECENT_MESSAGES = 20
/** 예전 기록(대화방이 없던 때)을 옮긴 첫 대화방 id */
export const LEGACY_CHAT_ID = 'chat_first'
const MAX_TITLE = 60

const lastOf = (chat) => chat.messages[chat.messages.length - 1] ?? null
const newest = (chats) => [...chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] ?? null
const cleanTitle = (t) => (typeof t === 'string' ? t.trim().slice(0, MAX_TITLE) : '')

/** 저장된 기록 → 대화방 목록 (예전 모양이면 바꿔서) */
function chatsOf(rec) {
  if (!rec) return []
  if (Array.isArray(rec.chats)) return rec.chats.filter((c) => c?.id && Array.isArray(c.messages))
  if (Array.isArray(rec.messages) && rec.messages.length) {
    const msgs = rec.messages
    return [
      {
        id: LEGACY_CHAT_ID,
        purposeId: [...msgs].reverse().find((m) => m.purposeId)?.purposeId ?? null, // 마지막에 쓴 목적
        title: '',
        messages: msgs,
        createdAt: msgs[0]?.at || rec.updatedAt || Date.now(),
        updatedAt: rec.updatedAt || msgs[msgs.length - 1]?.at || Date.now(),
      },
    ]
  }
  return []
}

async function readChats(personaId) {
  return chatsOf(await conversationsStore.get(personaId))
}

/** 대화방 목록 저장 (하나도 없으면 기록을 지운다). 예전 messages 칸은 버린다 */
async function writeChats(personaId, chats) {
  if (!chats.length) return conversationsStore.remove(personaId)
  return conversationsStore.put({ personaId, chats })
}

/** 화면용 요약 */
function summary(personaId, chat) {
  return {
    personaId,
    chatId: chat.id,
    purposeId: chat.purposeId ?? null,
    title: chat.title || '',
    baseline: chat.baseline === true,
    last: lastOf(chat),
    count: chat.messages.length,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  }
}

/**
 * 대화방 하나의 메시지
 * @param {string} personaId
 * @param {string} [chatId] 생략하면 가장 최근 대화방
 * @returns {Promise<Array<object>>} 메시지 목록 (없으면 빈 배열)
 */
export async function loadHistory(personaId, chatId) {
  const chats = await readChats(personaId)
  const chat = chatId ? chats.find((c) => c.id === chatId) : newest(chats)
  return chat?.messages ?? []
}

/** 짧은 글자만 남기기 (회사·모델 이름 기록용) */
const shortText = (v) => (typeof v === 'string' && v && v.length <= 200 ? v : null)

/**
 * 메시지 여러 개를 대화방 끝에 추가
 * AI 답변에는 어느 회사·모델이 답했는지(provider, model)도 같이 남긴다 (회사별 일관성 비교용)
 * @param {string} personaId
 * @param {Array<{role: string, content: string, purposeId?: string, provider?: string, model?: string}>} messages
 * @param {string} [chatId] 생략하면 가장 최근 대화방 (대화방이 없으면 새로 만든다). 없는 대화방 id면 NOT_FOUND
 */
export async function appendMessages(personaId, messages, chatId) {
  const chats = await readChats(personaId)
  let chat = chatId ? chats.find((c) => c.id === chatId) : newest(chats)
  if (chatId && !chat) throw new AppError(ErrCode.NOT_FOUND, '대화방을 찾을 수 없습니다')
  const now = Date.now()
  const added = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m, i) => {
      const msg = { role: m.role, content: m.content, at: m.at ?? now + i, purposeId: m.purposeId ?? null }
      if (m.role === 'assistant' && shortText(m.provider)) {
        msg.provider = m.provider
        if (shortText(m.model)) msg.model = m.model
      }
      return msg
    })
  if (!chat) {
    chat = { id: newId('chat'), purposeId: added[0]?.purposeId ?? null, title: '', messages: [], createdAt: now }
    chats.push(chat)
  }
  chat.messages = [...chat.messages, ...added]
  chat.updatedAt = now
  await writeChats(personaId, chats)
}

/**
 * 새 대화방 만들기
 * @param {string} personaId
 * @param {{purposeId?: string|null, title?: string, baseline?: boolean}} [opts]  baseline: 비교용 단순 프롬프트 대화방
 * @returns {Promise<object>} 만든 대화방 요약 (chatId 포함)
 */
export async function createChat(personaId, { purposeId = null, title = '', baseline = false } = {}) {
  if (!personaId) throw new AppError(ErrCode.INVALID_ARG, '캐릭터 id가 없습니다')
  const chats = await readChats(personaId)
  const now = Date.now()
  const chat = { id: newId('chat'), purposeId, title: cleanTitle(title), messages: [], createdAt: now, updatedAt: now }
  if (baseline) chat.baseline = true
  chats.push(chat)
  await writeChats(personaId, chats)
  return summary(personaId, chat)
}

/**
 * 대화방 정보 바꾸기 (목적을 바꿔서 이어 할 때, 이름 바꾸기)
 * @param {{purposeId?: string|null, title?: string}} patch
 * @returns {Promise<object>} 바뀐 대화방 요약
 */
export async function updateChat(personaId, chatId, patch = {}) {
  const chats = await readChats(personaId)
  const chat = chats.find((c) => c.id === chatId)
  if (!chat) throw new AppError(ErrCode.NOT_FOUND, '대화방을 찾을 수 없습니다')
  if ('purposeId' in patch) chat.purposeId = patch.purposeId ?? null
  if ('title' in patch) chat.title = cleanTitle(patch.title)
  chat.updatedAt = Date.now()
  await writeChats(personaId, chats)
  return summary(personaId, chat)
}

/** 대화방 하나 정보 (없으면 null) */
export async function getChat(personaId, chatId) {
  const chat = (await readChats(personaId)).find((c) => c.id === chatId)
  return chat ? summary(personaId, chat) : null
}

/**
 * 이 캐릭터의 대화방 목록 (최근 순)
 * @returns {Promise<Array<{personaId, chatId, purposeId, title, baseline, last, count, createdAt, updatedAt}>>}
 */
export async function listChats(personaId) {
  const chats = await readChats(personaId)
  return chats.map((c) => summary(personaId, c)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

/**
 * 대화 기록 지우기
 * @param {string} personaId
 * @param {string} [chatId] 주면 그 대화방만, 생략하면 이 캐릭터의 대화방 전부 (캐릭터 삭제 때)
 */
export async function clearHistory(personaId, chatId) {
  if (!chatId) return conversationsStore.remove(personaId)
  const chats = await readChats(personaId)
  await writeChats(personaId, chats.filter((c) => c.id !== chatId))
}

/** 최근 n개만 고르기 (LLM 요청에 넣을 부분) */
export function recentMessages(history, n = RECENT_MESSAGES) {
  if (!Array.isArray(history) || n <= 0) return []
  return history.slice(-n)
}

/**
 * 대화 목록 화면용: 모든 캐릭터의 대화방 (메시지가 있는 것만, 최근 순)
 * @returns {Promise<Array<{personaId, chatId, purposeId, title, last, count, createdAt, updatedAt}>>}
 */
export async function listConversations() {
  const all = await conversationsStore.list()
  return all
    .flatMap((rec) => chatsOf(rec).map((c) => summary(rec.personaId, c)))
    .filter((c) => c.count > 0)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}
