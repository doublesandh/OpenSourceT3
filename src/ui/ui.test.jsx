// [곽수호] 화면 기본 동작 테스트 (테스트 모드)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { App } from './App.jsx'
import { saveConfig, saveProviderConfig, setTestMode, loadSettings } from '../common/config.js'
import { loadHistory, listChats, createChat, appendMessages, getChat } from '../memory/memory.js'
import { clearLocalData } from '../storage/storage.js'

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

beforeEach(async () => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  await clearLocalData()
})
afterEach(() => {
  cleanup() // 마지막 테스트의 화면도 내려서, 테스트 환경이 닫힌 뒤 React 가 그리려다 오류 나지 않게
  vi.unstubAllGlobals()
})

describe('화면', () => {
  it('처음 열면 AI 연결 안내와 샘플 캐릭터', async () => {
    renderAt('/')
    expect(await screen.findByText('윤서')).toBeTruthy()
    expect(screen.getAllByText('AI 연결하기').length).toBeGreaterThan(0)
  })

  it('테스트 모드로 대화하면 답변이 보인다', async () => {
    saveConfig({ provider: 'test' })
    renderAt('/chat/yunseo?p=chat_daily')
    const box = await screen.findByLabelText('메시지')
    fireEvent.change(box, { target: { value: '안녕' } })
    fireEvent.click(screen.getByLabelText('보내기'))
    expect(await screen.findByText(/테스트 모드라서/)).toBeTruthy()
  })

  it('상담 목적이면 위기 상담 안내', async () => {
    saveConfig({ provider: 'test' })
    renderAt('/chat/yunseo?p=talk_mind')
    expect(await screen.findByText(/109/)).toBeTruthy()
  })

  it('목적 없이 대화 주소로 오면 프로필로', async () => {
    renderAt('/chat/yunseo')
    expect(await screen.findByText('무엇을 할까요?')).toBeTruthy()
  })

  it('모델 목록을 불러오면 대화용 모델로 추천값을 채운다 (잘못 저장된 값도 바꿈)', async () => {
    saveConfig({ provider: 'gemini', apiKey: 'g-key', modelLight: 'lyria-realtime-exp', modelHeavy: 'lyria-realtime-exp' })
    const ids = ['lyria-realtime-exp', 'gemini-2.5-computer-use-preview-10-2025', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id: `models/${id}` })) }), { status: 200 })))
    renderAt('/setup')
    fireEvent.click(await screen.findByText('변경')) // 키가 있는 Gemini 카드 펼치기
    fireEvent.click(await screen.findByText('모델 목록 불러오기'))
    await screen.findByText(/대화용 모델 2개/)
    expect(screen.getByLabelText('일상 대화용 (저비용)').value).toBe('gemini-3.8-flash')
    expect(screen.getByLabelText('캐릭터 생성·어려운 작업용 (고성능)').value).toBe('gemini-3.8-flash')
  })

  it('목록에 없는 이름을 직접 썼으면 그대로 둔다 (별칭일 수 있음)', async () => {
    saveConfig({ provider: 'claude', apiKey: 'k', modelLight: 'claude-haiku-4-5', modelHeavy: '' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'claude-haiku-4-5-20251001' }, { id: 'claude-sonnet-4-5-20250929' }] }), { status: 200 })))
    renderAt('/setup')
    fireEvent.click(await screen.findByText('변경'))
    fireEvent.click(await screen.findByText('모델 목록 불러오기'))
    await screen.findByText(/대화용 모델 2개/)
    expect(screen.getByLabelText('일상 대화용 (저비용)').value).toBe('claude-haiku-4-5')
    expect(screen.getByLabelText('캐릭터 생성·어려운 작업용 (고성능)').value).toBe('claude-sonnet-4-5-20250929')
  })

  it('설정에는 화면(어두운 화면) 항목이 없다', async () => {
    renderAt('/settings')
    await screen.findByText('AI 연결')
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByText('어두운 화면')).toBeNull()
  })
})

describe('회사별 키', () => {
  const geminiReply = () =>
    new Response('data: {"choices":[{"delta":{"content":"제미나이 답"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })

  it('처음 설정: 회사 카드 4개, 하나라도 저장해야 시작할 수 있다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'gemini-3.8-flash' }] }), { status: 200 })))
    renderAt('/setup')
    expect(await screen.findByText('키를 하나 이상 넣으면 시작할 수 있어요')).toBeTruthy()
    expect(screen.getAllByText('키를 넣지 않았어요')).toHaveLength(4)
    expect(screen.getByText('OpenAI (ChatGPT) 저장')).toBeTruthy() // 처음엔 첫 카드가 펼쳐져 있음
    fireEvent.click(screen.getByText('Google Gemini'))
    fireEvent.change(screen.getByLabelText('API 키'), { target: { value: 'g-key' } })
    fireEvent.change(screen.getByLabelText('일상 대화용 (저비용)'), { target: { value: 'gemini-3.8-flash' } })
    fireEvent.click(screen.getByText('Google Gemini 저장'))
    expect(await screen.findByText('시작하기')).toBeTruthy()
    expect(loadSettings()).toMatchObject({ current: 'gemini', providers: { gemini: { apiKey: 'g-key', modelLight: 'gemini-3.8-flash' } } })
  })

  it('테스트 모드를 켜 둔 뒤 실제 키를 넣으면 그 회사가 기본이 된다 (더미 답변이 계속 나오지 않게)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'mini' }] }), { status: 200 })))
    renderAt('/setup')
    fireEvent.click(await screen.findByLabelText(/테스트 모드/))
    expect(loadSettings().current).toBe('test')
    fireEvent.change(screen.getByLabelText('API 키'), { target: { value: 'sk-o' } }) // 펼쳐진 OpenAI 카드
    fireEvent.change(screen.getByLabelText('일상 대화용 (저비용)'), { target: { value: 'mini' } })
    fireEvent.click(screen.getByText('OpenAI (ChatGPT) 저장'))
    expect(await screen.findByText('OpenAI (ChatGPT) 연결을 저장했어요.')).toBeTruthy()
    expect(loadSettings().current).toBe('openai')
  })

  it('대화 화면에서 회사를 고르면 그 회사로 보내고, 답변 아래에 회사·모델을 보여 주고, 캐릭터별로 기억한다', async () => {
    saveProviderConfig('gemini', { apiKey: 'g-key', modelLight: 'gemini-3.8-flash' })
    setTestMode(true)
    const fetchMock = vi.fn(async () => geminiReply())
    vi.stubGlobal('fetch', fetchMock)
    renderAt('/chat/yunseo?p=chat_daily')
    const select = await screen.findByLabelText('대화할 AI 회사')
    expect([...select.options].map((o) => o.textContent)).toEqual(['Gemini · gemini-3.8-flash', '테스트 모드'])
    expect(select.value).toBe('gemini')

    // 테스트 모드로 바꿔서 보내기 → 실제 AI 회사로는 안 감
    fireEvent.change(select, { target: { value: 'test' } })
    fireEvent.change(screen.getByLabelText('메시지'), { target: { value: '안녕' } })
    fireEvent.click(screen.getByLabelText('보내기'))
    expect(await screen.findByText(/테스트 모드라서/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await loadHistory('yunseo')).at(-1).provider).toBe('test')

    // Gemini 로 바꿔서 보내기
    fireEvent.change(select, { target: { value: 'gemini' } })
    fireEvent.change(screen.getByLabelText('메시지'), { target: { value: '다시 안녕' } })
    await waitFor(() => expect(screen.getByLabelText('보내기').disabled).toBe(false)) // 대화방 정보를 읽는 동안은 못 보냄
    fireEvent.click(screen.getByLabelText('보내기'))
    expect(await screen.findByText('제미나이 답')).toBeTruthy()
    expect(fetchMock.mock.calls[0][0]).toContain('generativelanguage.googleapis.com')
    expect(await screen.findByText('Gemini · gemini-3.8-flash', { selector: 'p' })).toBeTruthy() // 답변 아래 표시
    expect(JSON.parse(localStorage.getItem('ost3.chatProvider'))).toEqual({ yunseo: 'gemini' })
  })

  it('다시 들어오면 이 캐릭터에서 마지막으로 고른 회사로 시작', async () => {
    saveProviderConfig('gemini', { apiKey: 'g-key', modelLight: 'gemini-3.8-flash' })
    setTestMode(true)
    localStorage.setItem('ost3.chatProvider', JSON.stringify({ yunseo: 'test' }))
    renderAt('/chat/yunseo?p=chat_daily')
    expect((await screen.findByLabelText('대화할 AI 회사')).value).toBe('test')
  })

  it('캐릭터 만들기에서도 쓸 회사를 고른다 (고성능 모델 표시)', async () => {
    saveProviderConfig('claude', { apiKey: 'c-key', modelLight: 'haiku', modelHeavy: 'sonnet' })
    setTestMode(true)
    renderAt('/create')
    fireEvent.click(await screen.findByText('설정 글로 만들기'))
    const select = screen.getByLabelText('사용할 AI')
    expect([...select.options].map((o) => o.textContent)).toEqual(['Claude · sonnet', '테스트 모드'])
    fireEvent.change(select, { target: { value: 'test' } })
    fireEvent.change(screen.getByLabelText(/캐릭터 이름/), { target: { value: '하루' } })
    fireEvent.change(screen.getByLabelText(/설정 글/), { target: { value: '조용하지만 친구를 위해서라면 앞장서는 고등학생 탐정.' } })
    fireEvent.click(screen.getAllByText('만들기').find((el) => el.closest('form')))
    expect(await screen.findByText(/캐릭터를 만들었어요/, {}, { timeout: 4000 })).toBeTruthy()
    expect(loadSettings().current).toBe('test') // 다음에도 이 회사가 기본값
  })

  it('캐릭터 만들기에서 다른 회사로도 교차 검증하고, 캐릭터 화면에 만든 방법을 보여 준다', async () => {
    saveProviderConfig('openai', { apiKey: 'sk-o', modelLight: 'gpt-light', modelHeavy: 'gpt-heavy' })
    saveProviderConfig('claude', { apiKey: 'sk-ant', modelLight: 'claude-light', modelHeavy: 'claude-heavy' })
    setTestMode(true)
    const yunseo = (await import('../assets/personas/yunseo.json')).default
    const res = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } })
    const fetchMock = vi.fn(async (url) => {
      url = String(url)
      if (url.endsWith('/responses')) return res({ output: [{ type: 'message', content: [{ type: 'output_text', text: '[성격] 다정함', annotations: [] }] }] })
      if (url.includes('anthropic.com')) return res({ content: [{ type: 'text', text: '[성격] 다정함' }], stop_reason: 'end_turn' })
      return res({ choices: [{ message: { content: JSON.stringify(yunseo) }, finish_reason: 'stop' }] })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderAt('/create')
    fireEvent.click(await screen.findByText('검색으로 만들기'))
    fireEvent.change(screen.getByLabelText('사용할 AI'), { target: { value: 'openai' } })
    const cross = screen.getByLabelText(/Claude로도 따로 조사해서 교차 검증/) // 테스트 모드는 교차 검증에서 뺀다
    fireEvent.click(cross)
    fireEvent.change(screen.getByLabelText(/캐릭터 이름/), { target: { value: '하루' } })
    fireEvent.click(screen.getAllByText('만들기').find((el) => el.closest('form')))
    expect(await screen.findByText('만든 방법', {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByText('교차 검증')).toBeTruthy()
    expect(screen.getByText(/Claude \(claude-heavy\)/)).toBeTruthy()
    // 조사 줄과 정리 줄에 모두 ChatGPT 고성능 (교차 검증이면 합치기도 고성능)
    expect(screen.getAllByText('ChatGPT (gpt-heavy)')).toHaveLength(2)
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('anthropic.com'))).toBe(true)
  })

  it('고른 회사 말고 다른 실제 회사가 없으면 교차 검증 칸이 없다', async () => {
    saveProviderConfig('openai', { apiKey: 'sk-o', modelLight: 'gpt-light' })
    setTestMode(true)
    renderAt('/create')
    fireEvent.click(await screen.findByText('설정 글로 만들기'))
    expect(screen.getByLabelText('사용할 AI')).toBeTruthy()
    expect(screen.queryByText(/교차 검증/)).toBeNull()
  })
})

describe('대화방', () => {
  const send = async (text) => {
    fireEvent.change(await screen.findByLabelText('메시지'), { target: { value: text } })
    await waitFor(() => expect(screen.getByLabelText('보내기').disabled).toBe(false)) // 대화방 정보를 읽는 동안은 못 보냄
    fireEvent.click(screen.getByLabelText('보내기'))
  }
  /** 일상 대화방 하나에 메시지 2개를 넣어 둔다 */
  async function seedChat() {
    const c = await createChat('yunseo', { purposeId: 'chat_daily' })
    await appendMessages('yunseo', [{ role: 'user', content: '예전 일상 이야기', purposeId: 'chat_daily' }, { role: 'assistant', content: '응' }], c.chatId)
    return c.chatId
  }

  it('새 대화는 첫 메시지 때 대화방이 생기고, 같은 화면에서 보내면 같은 대화방에 이어진다', async () => {
    saveConfig({ provider: 'test' })
    renderAt('/chat/yunseo?p=chat_daily')
    await screen.findByLabelText('메시지')
    expect(await listChats('yunseo')).toEqual([]) // 열기만 해서는 빈 대화방이 생기지 않는다
    await send('안녕')
    expect(await screen.findByText(/테스트 모드라서/)).toBeTruthy()
    // 대화방 주소로 바뀐 뒤에도 대화 화면에 그대로 있어야 한다 (예전엔 "없는 대화방"으로 착각해 프로필로 튕김)
    await waitFor(async () => expect(await listChats('yunseo')).toHaveLength(1))
    await waitFor(() => expect(screen.getByLabelText('이 대화방 지우기')).toBeTruthy()) // 대화방 주소로 바뀜
    expect(screen.queryByText('무엇을 할까요?')).toBeNull()
    expect(screen.getByText('안녕')).toBeTruthy()
    await send('또 안녕')
    await waitFor(async () => expect((await listChats('yunseo'))[0]?.count).toBe(4))
    const chats = await listChats('yunseo')
    expect(chats).toHaveLength(1)
    expect(chats[0].purposeId).toBe('chat_daily')
  })

  it('목적을 바꾸고 "새 대화로 시작"하면 대화방이 따로 생긴다 (기록이 섞이지 않음)', async () => {
    saveConfig({ provider: 'test' })
    const first = await seedChat()
    renderAt(`/chat/yunseo/${first}`)
    expect(await screen.findByText('예전 일상 이야기')).toBeTruthy()
    fireEvent.click(screen.getByTitle('목적 바꾸기'))
    fireEvent.click(await screen.findByRole('tab', { name: '상담' }))
    fireEvent.click(screen.getByText('연애 상담'))
    expect(await screen.findByText('이 대화에서 이어서 할까요?')).toBeTruthy()
    fireEvent.click(screen.getByText('새 대화로 시작'))
    await waitFor(() => expect(screen.queryByText('예전 일상 이야기')).toBeNull())
    await send('고민이 있어')
    await screen.findByText(/테스트 모드라서/)
    await waitFor(async () => expect(await listChats('yunseo')).toHaveLength(2))
    const love = (await listChats('yunseo')).find((c) => c.purposeId === 'talk_love')
    expect((await loadHistory('yunseo', love.chatId))[0].content).toBe('고민이 있어')
    expect((await loadHistory('yunseo', first)).map((m) => m.content)).toEqual(['예전 일상 이야기', '응'])
  })

  it('목적을 바꾸고 "이어서 하기"면 같은 대화방의 목적만 바뀐다', async () => {
    saveConfig({ provider: 'test' })
    const first = await seedChat()
    renderAt(`/chat/yunseo/${first}`)
    await screen.findByText('예전 일상 이야기')
    fireEvent.click(screen.getByTitle('목적 바꾸기'))
    fireEvent.click(await screen.findByRole('tab', { name: '학습' }))
    fireEvent.click(screen.getByText('수학 공부'))
    fireEvent.click(await screen.findByText('이어서 하기'))
    await waitFor(async () => expect((await getChat('yunseo', first)).purposeId).toBe('study_math'))
    expect(screen.getByText('예전 일상 이야기')).toBeTruthy()
    expect(await listChats('yunseo')).toHaveLength(1)
  })

  it('캐릭터 화면과 대화 목록에 대화방이 따로 보이고, 눌러서 이어서 할 수 있다', async () => {
    const first = await seedChat()
    const love = await createChat('yunseo', { purposeId: 'talk_love' })
    await appendMessages('yunseo', [{ role: 'user', content: '연애 고민', purposeId: 'talk_love' }], love.chatId)
    await createChat('yunseo', { purposeId: 'study_math' }) // 빈 대화방은 목록에 안 보임
    renderAt('/characters/yunseo')
    const rooms = within((await screen.findByText('이어서 대화하기')).closest('section'))
    // 메시지가 있는 대화방 2개만 (빈 대화방 제외). 순서는 최근 순이라 같은 시각이면 바뀔 수 있어 정렬해서 비교
    expect(rooms.getAllByRole('link').map((a) => a.getAttribute('href')).sort()).toEqual([`/chat/yunseo/${first}`, `/chat/yunseo/${love.chatId}`].sort())
    expect(rooms.getByText('연애 상담')).toBeTruthy()
    fireEvent.click(rooms.getByText('일상 대화'))
    expect(await screen.findByText('예전 일상 이야기')).toBeTruthy() // 그 대화방으로 들어감
    cleanup()
    renderAt('/chats')
    expect(await screen.findByText('연애 상담')).toBeTruthy()
    expect(screen.getByText('일상 대화')).toBeTruthy() // 같은 캐릭터라도 대화방마다 한 줄
  })

  it('대화방 이름 바꾸기와 이 대화방만 지우기', async () => {
    saveConfig({ provider: 'test' })
    const first = await seedChat()
    const other = await createChat('yunseo', { purposeId: 'talk_love' })
    await appendMessages('yunseo', [{ role: 'user', content: '남는 대화' }], other.chatId)
    renderAt(`/chat/yunseo/${first}`)
    await screen.findByText('예전 일상 이야기')
    fireEvent.click(screen.getByLabelText('대화방 이름 바꾸기'))
    fireEvent.change(await screen.findByLabelText('새 이름'), { target: { value: '주말 이야기' } })
    fireEvent.click(screen.getByText('저장'))
    expect(await screen.findByText(/주말 이야기/)).toBeTruthy()
    expect((await getChat('yunseo', first)).title).toBe('주말 이야기')
    fireEvent.click(screen.getByLabelText('이 대화방 지우기'))
    fireEvent.click(await screen.findByText('지우기'))
    expect(await screen.findByText('무엇을 할까요?')).toBeTruthy() // 캐릭터 화면으로
    expect((await listChats('yunseo')).map((c) => c.chatId)).toEqual([other.chatId])
  })

  it('첫 답을 받는 중에 화면을 떠나면 다시 끌고 오지 않고, 저장된 게 없으면 빈 대화방을 남기지 않는다', async () => {
    saveConfig({ provider: 'test' })
    const { testOptions } = await import('../api/providers/test.js')
    testOptions.chunkDelayMs = 30 // 답이 천천히 오게
    try {
      renderAt('/chat/yunseo?p=chat_daily')
      await send('안녕')
      await screen.findByText(/더미/) // 답의 앞부분이 오기 시작한 뒤
      fireEvent.click(screen.getByLabelText('뒤로')) // 다 받기 전에 떠남 (받은 부분은 "…(중단됨)"으로 저장됨)
      expect(await screen.findByText('무엇을 할까요?')).toBeTruthy()
      await new Promise((r) => setTimeout(r, 300))
      expect(screen.getByText('무엇을 할까요?')).toBeTruthy() // 대화 화면으로 다시 끌려가지 않음
      // 멈춘 시점까지 받은 글이 있으면 대화방이 남고, 없으면 지운다 → 어느 쪽이든 빈 대화방은 없다
      for (const c of await listChats('yunseo')) expect(c.count).toBeGreaterThan(0)
    } finally {
      testOptions.chunkDelayMs = 0
    }
  })

  it('비교용 단순 프롬프트 대화방은 목록에서 다시 열어도 비교 모드로 이어진다', async () => {
    saveConfig({ provider: 'test' })
    renderAt('/chat/yunseo?p=chat_daily&b=1')
    await send('안녕')
    expect(await screen.findByText(/비교용 단순 프롬프트 \/ 이전 대화 0개/)).toBeTruthy() // 더미 답변에 방식이 적힘
    const [room] = await listChats('yunseo')
    expect(room.baseline).toBe(true)
    cleanup()
    renderAt(`/chat/yunseo/${room.chatId}`) // 주소에 b=1 이 없어도
    expect(await screen.findByText(/일상 대화 · 비교용 단순 프롬프트/)).toBeTruthy()
    await send('다시')
    expect(await screen.findByText(/비교용 단순 프롬프트 \/ 이전 대화 2개/)).toBeTruthy() // 보낼 때도 비교 방식
  })

  it('답이 오기 전에 실패하면 쓴 메시지를 입력칸에 돌려놓고, 빈 대화방을 남기지 않는다', async () => {
    saveProviderConfig('openai', { apiKey: 'sk-bad', modelLight: 'gpt-light' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })))
    renderAt('/chat/yunseo?p=chat_daily')
    expect(screen.queryByLabelText('이 대화방 지우기')).toBeNull() // 새 대화에는 지우기 버튼이 없다
    await send('사라지면 안 되는 메시지')
    await waitFor(() => expect(screen.getByLabelText('메시지').value).toBe('사라지면 안 되는 메시지'))
    await waitFor(async () => expect(await listChats('yunseo')).toEqual([]))
  })

  it('같은 글을 두 번 보내서 두 번째가 실패해도 입력칸에 돌려놓는다', async () => {
    saveProviderConfig('openai', { apiKey: 'sk-bad', modelLight: 'gpt-light' })
    setTestMode(true)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })))
    renderAt('/chat/yunseo?p=chat_daily')
    fireEvent.change(await screen.findByLabelText('대화할 AI 회사'), { target: { value: 'test' } })
    await send('안녕')
    await screen.findByText(/테스트 모드라서/)
    await waitFor(() => expect(screen.getByLabelText('이 대화방 지우기')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('대화할 AI 회사'), { target: { value: 'openai' } })
    await send('안녕') // 같은 글, 이번엔 키 오류
    await waitFor(() => expect(screen.getByLabelText('메시지').value).toBe('안녕'))
  })

  it('대화 첫 화면: 목적 설명과 예시 질문, 누르면 입력칸에 채운다', async () => {
    setTestMode(true)
    renderAt('/chat/yunseo?p=study_exam')
    await screen.findByText('요점 정리, 예상 문제, 암기 점검')
    fireEvent.click(screen.getByRole('button', { name: '시험이 일주일 남았는데 공부 계획 좀 세워 줘' }))
    expect(screen.getByLabelText('메시지').value).toBe('시험이 일주일 남았는데 공부 계획 좀 세워 줘')
  })

  it('AI 연결이 없으면 보내기 전에 알리고 입력을 지우지 않는다', async () => {
    renderAt('/chat/yunseo?p=chat_daily')
    fireEvent.change(await screen.findByLabelText('메시지'), { target: { value: '안녕' } })
    fireEvent.click(screen.getByLabelText('보내기'))
    expect(await screen.findByText(/설정에서 API 키와 모델을 먼저 입력해 주세요/)).toBeTruthy() // 알림
    expect(screen.getByLabelText('메시지').value).toBe('안녕')
    expect(await listChats('yunseo')).toEqual([])
  })
})

describe('캐릭터 만들기 중단', () => {
  it('만드는 도중 다른 메뉴로 가면 요청을 멈추고, 끝나도 캐릭터 화면으로 끌고 오지 않는다', async () => {
    saveProviderConfig('openai', { apiKey: 'sk-o', modelLight: 'gpt-light', modelHeavy: 'gpt-heavy' })
    let aborted = false
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url, init) =>
          new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => {
              aborted = true
              reject(new DOMException('aborted', 'AbortError'))
            })
          }),
      ),
    )
    renderAt('/create')
    fireEvent.click(await screen.findByText('설정 글로 만들기'))
    fireEvent.change(screen.getByLabelText(/캐릭터 이름/), { target: { value: '하루' } })
    fireEvent.change(screen.getByLabelText(/설정 글/), { target: { value: '조용하지만 친구를 위해서라면 앞장서는 고등학생 탐정.' } })
    fireEvent.click(screen.getAllByText('만들기').find((el) => el.closest('form')))
    expect(await screen.findByRole('status')).toBeTruthy() // 진행 표시
    fireEvent.click(screen.getAllByText('홈')[0]) // 메뉴로 다른 화면
    await waitFor(() => expect(aborted).toBe(true))
    expect(await screen.findByText('윤서')).toBeTruthy() // 홈에 그대로
  })
})


// [담당: 곽수호] 키 저장 전에 확인하되, 회사별 저장과 기존 대화방 기능은 유지한다.
describe('OpenAI·FactChat 연결 확인', () => {
  const modelResponse = () => new Response(JSON.stringify({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] }), { status: 200 })

  it.each([
    ['OpenAI (ChatGPT)', 'openai', 'https://api.openai.com/v1/models'],
    ['FactChat (팩트챗)', 'factchat', 'https://factchat-cloud.mindlogic.ai/v1/gateway/models/?type=llm'],
  ])('%s 카드에 키만 입력하고 저장하면 모델이 자동 선택된다', async (name, provider, url) => {
    saveProviderConfig('gemini', { apiKey: 'other-key', modelLight: 'gemini-3.8-flash' })
    const mock = vi.fn(async () => modelResponse())
    vi.stubGlobal('fetch', mock)
    renderAt('/setup')
    fireEvent.click(await screen.findByText(name))
    fireEvent.change(screen.getByLabelText('API 키'), { target: { value: '  fake-key  ' } })
    fireEvent.click(screen.getByText(`${name} 저장`))
    await screen.findByText(`${name} 연결을 저장했어요.`)
    expect(mock.mock.calls[0][0]).toBe(url)
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer fake-key')
    expect(loadSettings().providers[provider]).toMatchObject({ apiKey: 'fake-key', modelLight: 'gpt-4o-mini', modelHeavy: 'gpt-4o' })
    expect(loadSettings().providers.gemini).toMatchObject({ apiKey: 'other-key', modelLight: 'gemini-3.8-flash' })
  })

  it('인증 실패 시 저장된 회사별 키를 덮어쓰지 않는다', async () => {
    saveProviderConfig('factchat', { apiKey: 'old-key', modelLight: 'gpt-4o' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 })))
    renderAt('/setup')
    fireEvent.click(await screen.findByText('FactChat (팩트챗)'))
    fireEvent.change(screen.getByLabelText('API 키'), { target: { value: 'invalid-key' } })
    fireEvent.click(screen.getByText('FactChat (팩트챗) 저장'))
    expect((await screen.findByRole('alert')).textContent).toContain('API 키가 올바르지 않거나')
    expect(loadSettings().providers.factchat.apiKey).toBe('old-key')
  })

  it('저장 중에는 수정·중복 제출을 막고, 카드를 닫으면 늦게 온 결과를 저장하지 않는다', async () => {
    let finish
    const mock = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    vi.stubGlobal('fetch', mock)
    renderAt('/setup')
    await screen.findByText('OpenAI (ChatGPT) 저장')
    const input = screen.getByLabelText('API 키')
    fireEvent.change(input, { target: { value: 'fake-key' } })
    const form = input.closest('form')
    fireEvent.submit(form)
    expect(input.closest('fieldset').disabled).toBe(true)
    fireEvent.submit(form)
    expect(mock).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText('OpenAI (ChatGPT)'))
    await act(async () => { finish(modelResponse()) })
    await waitFor(() => expect(screen.queryByText('연결 확인 중…')).toBeNull())
    expect(loadSettings().providers.openai?.apiKey || '').toBe('')
    expect(screen.queryByText('OpenAI (ChatGPT) 연결을 저장했어요.')).toBeNull()
  })

  it('FactChat에 대화 API로 쓸 수 있는 모델이 없으면 저장하지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'gpt-5-pro', type: 'llm' }] }), { status: 200 })))
    renderAt('/setup')
    fireEvent.click(await screen.findByText('FactChat (팩트챗)'))
    fireEvent.change(screen.getByLabelText('API 키'), { target: { value: 'fake-key' } })
    fireEvent.click(screen.getByText('FactChat (팩트챗) 저장'))
    expect((await screen.findByRole('alert')).textContent).toContain('대화용 모델이 없습니다')
    expect(loadSettings().providers.factchat?.apiKey || '').toBe('')
  })
})
