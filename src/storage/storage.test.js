// [오승민] 저장소 동기화 테스트 — 계정(Supabase) 대신 가짜 계정 저장소로 여러 기기 상황을 흉내 낸다
import { describe, it, expect, beforeEach, vi } from 'vitest'

// 가짜 계정 저장소: { 표 이름: Map(키 → 기록) }
const remote = vi.hoisted(() => ({ tables: { personas: new Map(), conversations: new Map() } }))
vi.mock('./cloud.js', () => {
  const keyOf = (store, rec) => (store === 'personas' ? rec.id : rec.personaId)
  const clone = (x) => JSON.parse(JSON.stringify(x))
  return {
    cloud: {
      enabled: () => true,
      getAll: async (store) => [...remote.tables[store].values()].map(clone),
      get: async (store, key) => (remote.tables[store].has(key) ? clone(remote.tables[store].get(key)) : null),
      put: async (store, rec) => void remote.tables[store].set(keyOf(store, rec), clone(rec)),
      remove: async (store, key) => void remote.tables[store].delete(key),
      removeAll: async () => Object.values(remote.tables).forEach((t) => t.clear()),
    },
  }
})

const { setActiveUser, conversationsStore, syncFromCloud, copyGuestDataToAccount, clearLocalData, mergeConversations, LEGACY_CHAT_ID } = await import('./storage.js')
const { createChat, appendMessages, listChats, clearHistory, loadHistory } = await import('../memory/memory.js')

const wait = () => new Promise((r) => setTimeout(r, 5))
const ids = async (pid) => (await listChats(pid)).map((c) => c.chatId).sort()

beforeEach(async () => {
  for (const u of ['u1', null]) {
    setActiveUser(u)
    await clearLocalData()
  }
  remote.tables.personas.clear()
  remote.tables.conversations.clear()
})

describe('대화방 단위로 합치기', () => {
  it('같은 대화방은 최근 것, 한쪽에만 있는 대화방은 둘 다, 지운 대화방은 뺀다', () => {
    const room = (id, updatedAt, text = id) => ({ id, purposeId: null, title: '', messages: [{ role: 'user', content: text, at: updatedAt }], createdAt: 1, updatedAt })
    const a = { personaId: 'p', chats: [room('x', 10, 'A의 x'), room('onlyA', 5)], deletedChats: [{ id: 'gone', at: 20 }] }
    const b = { personaId: 'p', chats: [room('x', 15, 'B의 x'), room('onlyB', 5), room('gone', 10), room('reused', 30)], deletedChats: [{ id: 'reused', at: 25 }] }
    const m = mergeConversations(a, b)
    const byId = Object.fromEntries(m.chats.map((c) => [c.id, c]))
    expect(Object.keys(byId).sort()).toEqual(['onlyA', 'onlyB', 'reused', 'x']) // 지운 뒤에 또 쓴 대화방(reused)은 남김
    expect(byId.x.messages[0].content).toBe('B의 x')
    expect(m.deletedChats.map((d) => d.id).sort()).toEqual(['gone', 'reused'])
  })

  it('어느 쪽을 먼저 넣어도 같은 결과 (동기화 때마다 다시 올리지 않게)', () => {
    const room = (id, createdAt) => ({ id, messages: [], createdAt, updatedAt: createdAt })
    const a = { personaId: 'p', chats: [room('x', 1), room('y', 2)], deletedChats: [{ id: 'd1', at: 5 }] }
    const b = { personaId: 'p', chats: [room('x', 1), room('z', 3)], deletedChats: [{ id: 'd2', at: 5 }] }
    const ab = mergeConversations(a, b)
    const ba = mergeConversations(b, a)
    expect(JSON.stringify([ab.chats, ab.deletedChats])).toBe(JSON.stringify([ba.chats, ba.deletedChats]))
  })

  it('예전 모양 기록도 첫 대화방으로 합친다', () => {
    const old = { personaId: 'p', messages: [{ role: 'user', content: '예전', at: 1 }], updatedAt: 1 }
    const now = { personaId: 'p', chats: [{ id: 'chat_new', messages: [], createdAt: 2, updatedAt: 2 }] }
    expect(mergeConversations(now, old).chats.map((c) => c.id).sort()).toEqual([LEGACY_CHAT_ID, 'chat_new'].sort())
  })
})

describe('여러 기기', () => {
  it('다른 기기가 만든 대화방을 모르는 채로 메시지를 보내도 지워지지 않는다', async () => {
    setActiveUser('u1')
    const a = await createChat('yunseo', { purposeId: 'talk_love' }) // 기기 A
    await appendMessages('yunseo', [{ role: 'user', content: 'A에서 연애 상담' }], a.chatId)
    // 기기 B: 이 기기에는 A의 대화방이 없다 (아직 동기화 전)
    const fromA = remote.tables.conversations.get('yunseo')
    await clearLocalData()
    await wait()
    const b = await createChat('yunseo', { purposeId: 'chat_daily' })
    await appendMessages('yunseo', [{ role: 'user', content: 'B에서 일상' }], b.chatId)
    // 계정에는 두 대화방이 모두 남고, B 기기에도 A의 대화방이 들어온다
    expect(remote.tables.conversations.get('yunseo').chats.map((c) => c.id).sort()).toEqual([a.chatId, b.chatId].sort())
    expect(await ids('yunseo')).toEqual([a.chatId, b.chatId].sort())
    expect(fromA.chats).toHaveLength(1)
  })

  it('로그인 직후 동기화도 대화방 단위로 합쳐서 양쪽에 저장한다', async () => {
    setActiveUser('u1')
    remote.tables.conversations.set('yunseo', {
      personaId: 'yunseo',
      chats: [{ id: 'chat_remote', purposeId: null, title: '', messages: [{ role: 'user', content: '계정', at: 1 }], createdAt: 1, updatedAt: 1 }],
      updatedAt: 1,
    })
    // 이 기기에만 있는 대화방 (계정에 올리기 전 상태를 흉내 내려고 저장소에 직접 넣음)
    const { db, dbNameFor, STORES } = await import('./db.js')
    await db.put(dbNameFor('u1'), STORES.conversations, {
      personaId: 'yunseo',
      chats: [{ id: 'chat_local', purposeId: null, title: '', messages: [{ role: 'user', content: '이 기기', at: 2 }], createdAt: 2, updatedAt: 2 }],
      updatedAt: 99,
    })
    await syncFromCloud()
    expect(await ids('yunseo')).toEqual(['chat_local', 'chat_remote'])
    expect(remote.tables.conversations.get('yunseo').chats.map((c) => c.id).sort()).toEqual(['chat_local', 'chat_remote'])
  })

  it('한 기기에서 지운 대화방은 다른 기기와 합쳐도 되살아나지 않는다', async () => {
    setActiveUser('u1')
    const c = await createChat('yunseo', { purposeId: 'chat_daily' })
    await appendMessages('yunseo', [{ role: 'user', content: '지울 대화' }], c.chatId)
    const stale = JSON.parse(JSON.stringify(remote.tables.conversations.get('yunseo'))) // 다른 기기가 들고 있던 옛 기록
    await wait()
    await clearHistory('yunseo', c.chatId)
    remote.tables.conversations.set('yunseo', stale) // 다른 기기가 옛 기록을 다시 올린 상황
    await syncFromCloud()
    expect(await ids('yunseo')).toEqual([])
    expect(remote.tables.conversations.get('yunseo').chats).toEqual([])
  })

  it('로그인 전 대화를 계정으로 옮길 때 같은 캐릭터(윤서)의 대화방을 합친다', async () => {
    setActiveUser(null)
    const g = await createChat('yunseo', { purposeId: 'chat_daily' })
    await appendMessages('yunseo', [{ role: 'user', content: '로그인 전' }], g.chatId)
    setActiveUser('u1')
    await wait()
    const u = await createChat('yunseo', { purposeId: 'talk_love' })
    await appendMessages('yunseo', [{ role: 'user', content: '계정' }], u.chatId)
    await copyGuestDataToAccount()
    expect(await ids('yunseo')).toEqual([g.chatId, u.chatId].sort())
    expect((await loadHistory('yunseo', g.chatId))[0].content).toBe('로그인 전')
  })
})

describe('오류 모양', () => {
  it('저장소 오류도 AppError 로 (화면에서 알맞은 안내가 나오게)', async () => {
    await expect(conversationsStore.put({ chats: [] })).rejects.toMatchObject({ code: 'STORAGE' })
    const { importAll } = await import('./storage.js')
    await expect(importAll({ app: 'other' })).rejects.toMatchObject({ code: 'INVALID_ARG' })
  })
})
