/* [담당: 오승민] API 키 없이 OpenAI·FactChat 연결과 대화방 보존을 검증한다. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { apiChat, apiComplete, apiSearch, apiListModels, apiTestConnection, SAFETY_PROMPT } from './api.js'
import { saveProviderConfig, setCurrentProvider, configFor } from '../common/config.js'
import { savePersona } from '../persona/persona.js'
import { loadHistory, createChat } from '../memory/memory.js'
import { clearLocalData } from '../storage/storage.js'
import yunseo from '../assets/personas/yunseo.json'

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const streamResponse = (data) => new Response(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
const gateway = 'https://factchat-cloud.mindlogic.ai/v1/gateway/'
let personaId

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  await clearLocalData()
  personaId = (await savePersona(yunseo)).id
  saveProviderConfig('openai', { apiKey: 'fake-openai-key', modelLight: 'gpt-4o-mini', modelHeavy: 'gpt-4o' })
  saveProviderConfig('factchat', { apiKey: 'fake-factchat-key', modelLight: 'gpt-4o-mini', modelHeavy: 'claude-sonnet-4-6' })
  setCurrentProvider('factchat')
})
afterEach(() => vi.unstubAllGlobals())

describe('FactChat 연결', () => {
  it('모델 없이도 키를 확인하고 LLM만 조회한다', async () => {
    const mock = vi.fn(async () => jsonResponse({ data: [{ id: 'gpt-4o-mini', type: 'llm' }, { id: 'image', type: 'image' }, { id: 'google/gemma-4-31B-it', type: 'llm' }] }))
    vi.stubGlobal('fetch', mock)
    expect(await apiListModels({ provider: 'factchat', apiKey: '  fake-key  ' })).toEqual(['google/gemma-4-31B-it', 'gpt-4o-mini'])
    expect(mock.mock.calls[0][0]).toBe(`${gateway}models/?type=llm`)
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer fake-key')
  })

  it.each([
    ['openai', 'https://api.openai.com/v1/models', 'fake-openai-key'],
    ['factchat', `${gateway}models/?type=llm`, 'fake-factchat-key'],
  ])('%s를 고르면 해당 회사 주소와 키만 사용한다', async (provider, url, key) => {
    const mock = vi.fn(async () => jsonResponse({ data: [{ id: 'gpt-4o-mini' }] }))
    vi.stubGlobal('fetch', mock)
    expect(await apiTestConnection(configFor(provider))).toBe(true)
    expect(mock.mock.calls[0][0]).toBe(url)
    expect(mock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${key}`)
  })

  it('스트리밍 답변의 회사·모델 정보를 해당 대화방에 기록한다', async () => {
    const mock = vi.fn(async () => streamResponse({ choices: [{ delta: { content: '안녕' }, finish_reason: 'stop' }] }))
    vi.stubGlobal('fetch', mock)
    const chat = await createChat(personaId, { purposeId: 'chat_daily' })
    const other = await createChat(personaId, { purposeId: 'study_math' })
    const onChunk = vi.fn()
    expect(await apiChat({ personaId, chatId: chat.chatId, userText: '안녕', onChunk })).toBe('안녕')
    expect(mock.mock.calls[0][0]).toBe(`${gateway}chat/completions/`)
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer fake-factchat-key')
    const body = JSON.parse(mock.mock.calls[0][1].body)
    expect(body.model).toBe('gpt-4o-mini')
    expect(body.messages[0].content.startsWith(SAFETY_PROMPT)).toBe(true)
    expect(onChunk).toHaveBeenCalledWith('안녕')
    expect((await loadHistory(personaId, chat.chatId))[1]).toMatchObject({ content: '안녕', provider: 'factchat', model: 'gpt-4o-mini' })
    expect(await loadHistory(personaId, other.chatId)).toEqual([])
  })

  it('JSON 정리는 light, 추론은 heavy 모델로 호출한다', async () => {
    const mock = vi.fn(async () => jsonResponse({ choices: [{ message: { content: '{"ok":true}' } }] }))
    vi.stubGlobal('fetch', mock)
    expect(await apiComplete({ prompt: 'JSON', json: true, tier: 'light' })).toBe('{"ok":true}')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({ model: 'gpt-4o-mini', response_format: { type: 'json_object' } })
    await apiComplete({ prompt: '추론', tier: 'heavy' })
    expect(JSON.parse(mock.mock.calls[1][1].body).model).toBe('claude-sonnet-4-6')
    expect(mock.mock.calls.every(([url]) => url === `${gateway}chat/completions/`)).toBe(true)
  })

  it('검색 자료를 heavy 모델로 정리하고 출처를 반환한다', async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ results: [{ title: '자료', url: 'https://example.com/a', text: '검색 본문' }] }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '근거 정리' } }] }))
    vi.stubGlobal('fetch', mock)
    const signal = new AbortController().signal
    expect(await apiSearch({ query: '인물', system: '근거 중심', signal })).toEqual({ text: '근거 정리', sources: [{ title: '자료', url: 'https://example.com/a' }] })
    expect(mock.mock.calls[0][0]).toBe(`${gateway}exa/search/`)
    expect(mock.mock.calls[1][0]).toBe(`${gateway}chat/completions/`)
    expect(JSON.parse(mock.mock.calls[1][1].body).model).toBe('claude-sonnet-4-6')
    expect(mock.mock.calls[1][1].body).toContain('검색 본문')
    expect(mock.mock.calls.every(([, init]) => init.signal === signal)).toBe(true)
  })

  it.each([[401, 'AUTH'], [403, 'AUTH'], [402, 'QUOTA'], [429, 'QUOTA']])('인증·잔액 실패(%s)는 성공으로 표시하지 않는다', async (status, code) => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: { message: 'denied' } }, status)))
    await expect(apiTestConnection()).rejects.toMatchObject({ code })
  })

  it.each(['openai', 'factchat'])('%s의 잘못되거나 빈 모델 목록은 연결 실패다', async (provider) => {
    for (const body of [{}, { data: [] }]) {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(body)))
      await expect(apiTestConnection(configFor(provider))).rejects.toBeTruthy()
    }
  })

  it('중단은 CANCELLED로 전달한다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('aborted', 'AbortError') }))
    await expect(apiComplete({ prompt: 'x', signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it.each([{ error: { message: 'unavailable' } }, { choices: [] }])('스트림 오류·빈 응답은 대화로 저장하지 않는다', async (data) => {
    vi.stubGlobal('fetch', vi.fn(async () => streamResponse(data)))
    const chat = await createChat(personaId, { purposeId: 'chat_daily' })
    await expect(apiChat({ personaId, chatId: chat.chatId, userText: '안녕' })).rejects.toBeTruthy()
    expect(await loadHistory(personaId, chat.chatId)).toEqual([])
  })
})
