// [손석현] AI로 만들기 2단계(고성능 조사 → 저비용 정리)와 여러 회사 교차 검증 테스트
// 실제 AI 회사로 요청하지 않는다: fetch 를 가짜 응답으로 바꿔서 어느 주소·모델로 보냈는지만 본다.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import yunseo from '../assets/personas/yunseo.json'
import { generateFromSearch, generateFromText } from './generate.js'
import { createPersonaFromSearch, savePersona, getPersona } from './persona.js'
import { testOptions } from '../api/providers/test.js'
import { clearLocalData } from '../storage/storage.js'

const OPENAI = { provider: 'openai', apiKey: 'sk-test', modelLight: 'gpt-light', modelHeavy: 'gpt-heavy', temperature: null, rememberKey: true }
const CLAUDE = { provider: 'claude', apiKey: 'sk-ant', modelLight: 'claude-light', modelHeavy: 'claude-heavy', temperature: null, rememberKey: true }
const TEST = { provider: 'test', apiKey: '', modelLight: '', modelHeavy: '', temperature: null, rememberKey: true }

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } })
/** OpenAI Responses API (검색) 답 */
const searchReply = (text) =>
  json({ output: [{ type: 'message', content: [{ type: 'output_text', text, annotations: [{ type: 'url_citation', title: '공식', url: 'https://ex.com/a' }] }] }] })
/** OpenAI chat/completions 답 */
const chatReply = (content) => json({ choices: [{ message: { content }, finish_reason: 'stop' }] })
const VALID = JSON.stringify(yunseo)
const INVALID = JSON.stringify({ ...yunseo, personality: { ...yunseo.personality, traits: [{ name: 'x', strength: 9, confidence: 'wow' }] } })

/** 보낸 요청 기록: { url, body } */
let calls
function stubFetch(handler) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {}
      calls.push({ url: String(url), body })
      return handler(String(url), body, calls.length)
    }),
  )
}

beforeEach(async () => {
  localStorage.clear()
  await clearLocalData()
  testOptions.chunkDelayMs = 0
})
afterEach(() => vi.unstubAllGlobals())

describe('2단계 생성', () => {
  it('검색으로 만들기: 고성능이 검색+추론 메모, 저비용이 JSON 정리 (고성능 1번, 저비용 1번)', async () => {
    stubFetch((url) => (url.endsWith('/responses') ? searchReply('[성격] 다정함 | 0.8 | 직접 나옴') : chatReply(VALID)))
    const r = await generateFromSearch({ name: '윤서', config: OPENAI })
    expect(calls.map((c) => [c.url.split('/').pop(), c.body.model])).toEqual([
      ['responses', 'gpt-heavy'],
      ['completions', 'gpt-light'],
    ])
    expect(calls[0].body.tools).toEqual([{ type: 'web_search' }])
    expect(calls[1].body.messages[1].content).toContain('[성격] 다정함') // 메모를 넘김
    expect(calls[1].body.messages[1].content).toContain('https://ex.com/a') // 실제 출처 목록도 같이
    expect(r.persona.character.name).toBe('윤서')
    expect(r.sources).toEqual([{ title: '공식', url: 'https://ex.com/a' }])
    expect(r.generation).toEqual({
      researchers: [{ provider: 'openai', model: 'gpt-heavy', ok: true }],
      structuredBy: { provider: 'openai', model: 'gpt-light' },
    })
  })

  it('설정 글로 만들기: 고성능이 메모, 저비용이 JSON', async () => {
    stubFetch((url, body) => chatReply(body.model === 'gpt-heavy' ? '[성격] 조용함' : VALID))
    const r = await generateFromText({ name: '하루', text: '조용하지만 친구를 위해서라면 앞장서는 탐정.', config: OPENAI })
    expect(calls.map((c) => c.body.model)).toEqual(['gpt-heavy', 'gpt-light'])
    expect(calls[0].body.response_format).toBeUndefined() // 메모는 JSON이 아님
    expect(calls[1].body.response_format).toEqual({ type: 'json_object' })
    expect(r.persona.character).toMatchObject({ name: '하루', source: '자체 창작' })
  })

  it('저비용이 형식을 두 번 틀리면 고성능으로 한 번 더 고친다', async () => {
    stubFetch((url, body) => {
      if (url.endsWith('/responses')) return searchReply('메모')
      return chatReply(body.model === 'gpt-light' ? INVALID : VALID)
    })
    const r = await generateFromSearch({ name: '윤서', config: OPENAI })
    expect(calls.map((c) => c.body.model)).toEqual(['gpt-heavy', 'gpt-light', 'gpt-light', 'gpt-heavy'])
    expect(r.generation.structuredBy).toEqual({ provider: 'openai', model: 'gpt-heavy', fixedBy: 'heavy' })
  })

  it('저비용이 JSON 자체를 못 내면 고성능으로 다시 정리', async () => {
    stubFetch((url, body) => {
      if (url.endsWith('/responses')) return searchReply('메모')
      return chatReply(body.model === 'gpt-light' ? '죄송해요, 못 하겠어요' : VALID)
    })
    const r = await generateFromSearch({ name: '윤서', config: OPENAI })
    expect(calls.map((c) => c.body.model)).toEqual(['gpt-heavy', 'gpt-light', 'gpt-heavy'])
    expect(r.generation.structuredBy.fixedBy).toBe('heavy')
  })

  it('고성능으로 고쳐도 틀리면 PARSE 오류', async () => {
    stubFetch((url) => (url.endsWith('/responses') ? searchReply('메모') : chatReply(INVALID)))
    await expect(generateFromSearch({ name: '윤서', config: OPENAI })).rejects.toMatchObject({ code: 'PARSE' })
  })
})

describe('여러 회사 교차 검증', () => {
  it('회사마다 따로 조사하고, 주 회사의 고성능 모델이 메모들을 합친다 (근거 번호는 조사자별로 구분)', async () => {
    stubFetch((url) => {
      if (url.endsWith('/responses')) return searchReply('[근거] E1 | 설명 | 다정함\n[성격] 다정함 | 근거 E1')
      if (url.includes('anthropic.com')) return json({ content: [{ type: 'text', text: '[근거] E1 | 설명 | 고집 https://x.com/?id=E7\n[성격] 고집 | 근거 E1' }], stop_reason: 'end_turn' })
      return chatReply(VALID)
    })
    const r = await generateFromSearch({ name: '윤서', config: OPENAI, crossCheck: [CLAUDE, OPENAI /* 같은 회사는 한 번만 */] })
    const merge = calls.find((c) => c.url.endsWith('/chat/completions'))
    expect(merge.body.model).toBe('gpt-heavy') // 합치기는 판단이 필요해서 고성능
    expect(merge.body.messages[0].content).toContain('여러 조사자')
    const prompt = merge.body.messages[1].content
    expect(prompt).toContain('[조사자 1의 특징 메모]')
    expect(prompt).toContain('[조사자 2의 특징 메모]')
    expect(prompt).toContain('[근거] R1-E1 | 설명 | 다정함')
    expect(prompt).toContain('[성격] 고집 | 근거 R2-E1')
    expect(prompt).toContain('https://x.com/?id=E7') // URL 안의 글자는 그대로
    expect(r.generation.structuredBy).toEqual({ provider: 'openai', model: 'gpt-heavy' })
    expect(r.generation.researchers.map((x) => [x.provider, x.model, x.ok])).toEqual([
      ['openai', 'gpt-heavy', true],
      ['claude', 'claude-heavy', true],
    ])
  })

  it('한 회사가 실패해도 나머지로 계속하고, 실패한 회사를 기록한다', async () => {
    stubFetch((url) => {
      if (url.endsWith('/responses')) return searchReply('[성격] 다정함')
      if (url.includes('anthropic.com')) return json({ error: { message: 'bad key' } }, 401)
      return chatReply(VALID)
    })
    const r = await generateFromSearch({ name: '윤서', config: OPENAI, crossCheck: [CLAUDE] })
    expect(r.generation.researchers[1]).toEqual({ provider: 'claude', model: 'claude-heavy', ok: false, error: 'AUTH' }) // 오류 종류만 (서버 글은 저장 안 함)
    // 메모가 하나만 남았으면 합치기 대신 그냥 정리
    expect(calls.find((c) => c.body.model === 'gpt-light').body.messages[0].content).not.toContain('여러 조사자')
  })

  /** Claude: 검색(도구 있음)은 메모, 나머지는 JSON */
  const claudeReply = (body, notes = '[성격] 고집') =>
    json({ content: [{ type: 'text', text: body.tools ? notes : VALID }], stop_reason: 'end_turn' })

  it('주 회사가 형식 문제 등으로 조사에 실패하면, 다른 회사 메모로 주 회사가 정리한다', async () => {
    stubFetch((url, body) => {
      if (url.endsWith('/responses')) return json({ output: [] }) // 빈 결과 (키 문제 아님)
      if (url.includes('anthropic.com')) return claudeReply(body)
      return chatReply(VALID)
    })
    const r = await generateFromSearch({ name: '윤서', config: OPENAI, crossCheck: [CLAUDE] })
    expect(r.generation.researchers.map((x) => x.ok)).toEqual([false, true])
    expect(r.generation.structuredBy).toEqual({ provider: 'openai', model: 'gpt-light' })
  })

  it('주 회사가 키·한도 문제로 실패했으면 조사에 성공한 회사가 대신 정리한다 (낸 비용이 헛되지 않게)', async () => {
    stubFetch((url, body) => {
      if (url.includes('openai.com')) return json({ error: { message: 'quota' } }, 429)
      return claudeReply(body)
    })
    const r = await generateFromSearch({ name: '윤서', config: OPENAI, crossCheck: [CLAUDE] })
    expect(r.generation.researchers.map((x) => [x.provider, x.ok, x.error])).toEqual([
      ['openai', false, 'QUOTA'],
      ['claude', true, undefined],
    ])
    expect(r.generation.structuredBy).toEqual({ provider: 'claude', model: 'claude-light' })
    expect(calls.filter((c) => c.url.includes('openai.com'))).toHaveLength(1) // 실패한 회사로 다시 보내지 않음
  })

  it('저비용으로 고치다가 키·한도 오류가 나면 고성능으로 넘어가지 않고 바로 알린다', async () => {
    let n = 0
    stubFetch((url, body) => {
      if (url.endsWith('/responses')) return searchReply('메모')
      n++
      if (n === 1) return chatReply(INVALID) // 정리 결과가 형식 오류
      return json({ error: { message: 'quota' } }, 429) // 고치기 요청에서 한도 초과
    })
    await expect(generateFromSearch({ name: '윤서', config: OPENAI })).rejects.toMatchObject({ code: 'QUOTA' })
    expect(calls.map((c) => c.body.model)).toEqual(['gpt-heavy', 'gpt-light', 'gpt-light'])
  })

  it('모든 회사가 실패하면 첫 오류', async () => {
    stubFetch((url) => (url.endsWith('/responses') ? json({ error: { message: 'bad' } }, 401) : json({ error: { message: 'q' } }, 429)))
    await expect(generateFromSearch({ name: '윤서', config: OPENAI, crossCheck: [CLAUDE] })).rejects.toMatchObject({ code: 'AUTH' })
  })

  it('멈추면 다른 회사 결과가 있어도 CANCELLED', async () => {
    const ctrl = new AbortController()
    stubFetch(async (url) => {
      if (url.endsWith('/responses')) return searchReply('메모')
      ctrl.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    await expect(generateFromSearch({ name: '윤서', config: OPENAI, crossCheck: [CLAUDE], signal: ctrl.signal })).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('테스트 모드끼리도 돌아가고, 만든 기록에 어느 회사가 했는지 남는다 (고쳐 저장해도 유지)', async () => {
    const rec = await createPersonaFromSearch({ name: '테스트 캐릭터', config: TEST, crossCheck: [{ ...TEST }] })
    expect(rec.generation.researchers).toHaveLength(1) // 같은 회사는 한 번만
    const saved = await getPersona(rec.id)
    expect(saved.generation.structuredBy.provider).toBe('test')
    await savePersona(saved.persona, { id: rec.id }) // 편집 저장
    expect((await getPersona(rec.id)).generation).toEqual(saved.generation)
  })
})
