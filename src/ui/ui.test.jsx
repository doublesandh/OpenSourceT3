// [곽수호] 화면 기본 동작 테스트 (테스트 모드)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { App } from './App.jsx'
import { saveConfig, saveProviderConfig, setTestMode, loadSettings } from '../common/config.js'
import { loadHistory } from '../memory/memory.js'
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

  it('처음 설정: 회사 카드 3개, 하나라도 저장해야 시작할 수 있다', async () => {
    renderAt('/setup')
    expect(await screen.findByText('키를 하나 이상 넣으면 시작할 수 있어요')).toBeTruthy()
    expect(screen.getAllByText('키를 넣지 않았어요')).toHaveLength(3)
    expect(screen.getByText('OpenAI (ChatGPT) 저장')).toBeTruthy() // 처음엔 첫 카드가 펼쳐져 있음
    fireEvent.click(screen.getByText('Google Gemini'))
    fireEvent.change(screen.getByLabelText('API 키'), { target: { value: 'g-key' } })
    fireEvent.change(screen.getByLabelText('일상 대화용 (저비용)'), { target: { value: 'gemini-3.8-flash' } })
    fireEvent.click(screen.getByText('Google Gemini 저장'))
    expect(await screen.findByText('시작하기')).toBeTruthy()
    expect(loadSettings()).toMatchObject({ current: 'gemini', providers: { gemini: { apiKey: 'g-key', modelLight: 'gemini-3.8-flash' } } })
  })

  it('테스트 모드를 켜 둔 뒤 실제 키를 넣으면 그 회사가 기본이 된다 (더미 답변이 계속 나오지 않게)', async () => {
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
