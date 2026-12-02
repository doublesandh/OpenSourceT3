/*
 * ChatScreen.jsx — 캐릭터와 대화
 * [담당: 곽수호]
 *
 * 주소 (chatLinks.js 참고)
 *   새 대화 : /chat/:id?p=목적ID[&c=기타 목적 글][&b=1(비교용 단순 프롬프트)]
 *             → 첫 메시지를 보낼 때 대화방을 만들고 대화방 주소로 바꾼다 (보내지 않고 나가면 빈 대화방이 남지 않게)
 *   대화방  : /chat/:id/:chatId
 *
 * 목적을 바꾸면 "이 대화에서 이어서 / 새 대화로 시작" 중에서 고른다 (목적별로 기록이 섞이지 않게).
 */
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { getPersona } from '../../persona/persona.js'
import { getPurpose, CRISIS_NOTICE, CUSTOM_PURPOSE_ID } from '../../common/purposes.js'
import { AppError, ErrCode, isAbortError } from '../../common/errors.js'
import { apiChat } from '../../api/api.js'
import { configFor, setCurrentProvider } from '../../common/config.js'
import { loadHistory, clearHistory, createChat, getChat, updateChat } from '../../memory/memory.js'
import { useApp } from '../AppContext.jsx'
import { useAsync } from '../hooks.js'
import { Avatar } from '../components/Avatar.jsx'
import { Icon } from '../components/Icons.jsx'
import { MessageText } from '../components/MessageText.jsx'
import { ConfirmModal, Modal } from '../components/Modal.jsx'
import { PurposePicker } from '../components/PurposePicker.jsx'
import { chatUrl, chatRoomUrl, chatTitle, purposeOfChat } from '../chatLinks.js'
import { ProviderSelect } from '../components/ProviderSelect.jsx'
import { pickProvider, providerLabel, rememberProvider, rememberedProvider } from '../providerChoice.js'

function Bubble({ role, name, meta, children }) {
  if (role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-[15px] leading-relaxed text-white dark:bg-brand-500 dark:text-stone-950">
          {children}
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-start gap-2.5">
      <Avatar name={name} size="sm" />
      <div className="min-w-0 max-w-[80%]">
        <p className="mb-1 text-xs font-semibold text-stone-500 dark:text-stone-400">{name}</p>
        <div className="rounded-2xl rounded-tl-md bg-white px-4 py-2.5 text-[15px] leading-relaxed shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-800">
          {children}
        </div>
        {/* 어느 회사·모델이 답했는지 (회사를 바꿔 가며 비교할 때 보려고) */}
        {meta && <p className="mt-1 text-[11px] text-stone-400 dark:text-stone-500">{meta}</p>}
      </div>
    </div>
  )
}

function Typing() {
  return (
    <span className="inline-flex gap-1 py-1" aria-label="답변 쓰는 중">
      {[0, 1, 2].map((i) => (
        <span key={i} className="typing-dot size-1.5 rounded-full bg-stone-400" />
      ))}
    </span>
  )
}

export function ChatScreen() {
  const { id, chatId } = useParams()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const { configured, settings, readyProviders, updateSettings, toastError, refreshData, dataVersion } = useApp()
  // 이 캐릭터와 대화할 회사: 지금 고른 값 → 이 캐릭터에서 마지막으로 쓴 회사 → 마지막에 쓴 회사 → 첫 회사
  // 고른 값은 캐릭터 id 와 같이 둔다 (다른 캐릭터 대화로 바로 넘어가도 이전 선택이 따라가지 않게)
  const [picked, setPicked] = useState({ id: null, provider: '' })
  const provider = pickProvider(readyProviders, picked.id === id ? picked.provider : '', rememberedProvider(id), settings.current)

  const { data: rec, loading } = useAsync(() => getPersona(id), [id, dataVersion])
  // 대화방 주소면 대화방 정보(목적·이름), 새 대화면 null.
  // 어느 대화방의 정보인지 같이 받아 둔다: 주소가 막 바뀐 순간에는 이전 결과가 남아 있어서 "없는 대화방"으로 착각하지 않게
  const chatKey = `${id}/${chatId || ''}`
  const { data: chatRes, error: chatError } = useAsync(async () => ({ key: chatKey, chat: chatId ? await getChat(id, chatId) : null }), [chatKey, dataVersion])
  const chatLoading = !chatError && chatRes?.key !== chatKey
  const chat = chatLoading || chatError ? null : chatRes.chat
  let purpose = chatId ? (chat ? purposeOfChat(chat) : null) : getPurpose(params.get('p'), params.get('c'))
  // 비교용 단순 프롬프트: 새 대화는 주소(?b=1), 대화방은 만들 때 기억해 둔 값 (목록에서 다시 열어도 같은 방식으로)
  let baseline = chatId ? chat?.baseline === true : params.get('b') === '1'
  // 첫 메시지 뒤 대화방 주소로 바뀌는 순간에는 대화방 정보를 아직 못 읽었다 → 화면을 비우지 않고 직전 값을 그대로 쓴다
  const last = useRef({ purpose: null, baseline: false })
  if (purpose) last.current = { purpose, baseline }
  else if (chatId && chatLoading) ({ purpose, baseline } = last.current)
  // 대화방 정보를 읽는 중에는 보내기·목적 바꾸기를 막는다 (직전 대화방의 목적으로 보내지 않게)
  const roomLoading = Boolean(chatId) && chatLoading
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(null) // 받는 중인 답변 (null이면 대기 상태)
  const [confirmClear, setConfirmClear] = useState(false)
  const [purposeOpen, setPurposeOpen] = useState(false) // 목적 바꾸기 창
  const [pendingPurpose, setPendingPurpose] = useState(null) // { pid, custom } "이어서 / 새 대화" 묻는 중
  const [renaming, setRenaming] = useState(null) // 이름 바꾸기 입력값 (null이면 창 닫힘)
  const [announce, setAnnounce] = useState('') // 화면 읽기 프로그램에 답이 왔다고 알리기
  const abortRef = useRef(null)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)
  // 답을 받는 사이 화면을 떠났거나 다른 대화방으로 옮겼는지 알기 위해 (그러면 끝난 뒤 주소·기록을 건드리지 않는다)
  const keyRef = useRef(chatKey)
  keyRef.current = chatKey
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const shownKeyRef = useRef(null) // 지금 화면에 보이는 기록이 어느 대화방(주소) 것인지
  useEffect(() => {
    if (!chatId) {
      // 새 대화는 아직 기록이 없다. 단 다른 주소에서 옮겨 왔을 때만 비운다
      // (데이터 새로고침 때마다 비우면, 첫 메시지 뒤 대화방 주소로 바뀌는 순간 화면이 잠깐 비어 보임)
      if (shownKeyRef.current !== chatKey) setMessages([])
      shownKeyRef.current = chatKey
      return
    }
    shownKeyRef.current = chatKey
    let alive = true // 늦게 끝난 이전 대화방 읽기가 지금 대화방을 덮어쓰지 않게
    loadHistory(id, chatId).then((h) => alive && setMessages(h), toastError)
    return () => {
      alive = false
    }
  }, [id, chatId, chatKey, toastError, dataVersion])

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'end' })
  }, [messages, streaming])

  // 화면을 떠나거나 다른 대화방으로 옮기면 받던 답을 멈춘다
  // (대화방 id 만 바뀌면 같은 화면이 계속 쓰여서, 떠날 때만 멈추면 다른 대화방 위에 답이 계속 쌓인다)
  useEffect(
    () => () => {
      abortRef.current?.abort()
      setStreaming(null) // 옮긴 대화방에 이전 대화방의 답이 잠깐 보이지 않게
    },
    [chatKey],
  )

  if (chatError)
    return (
      <div className="p-6 text-sm">
        대화방을 불러오지 못했어요.{' '}
        <Link to={`/characters/${id}`} className="font-semibold underline">
          캐릭터로 돌아가기
        </Link>
      </div>
    )
  if (!chatId && (!params.get('p') || !purpose)) return <Navigate to={`/characters/${id}`} replace />
  if ((loading && !rec) || (chatId && chatLoading && !purpose)) return <div className="p-6">불러오는 중…</div>
  if (!rec) return <Navigate to="/" replace />
  if (chatId && !chat && !chatLoading) return <Navigate to={`/characters/${id}`} replace /> // 지워진 대화방

  const name = rec.persona.character.name
  const busy = streaming !== null
  const customText = purpose.id === CUSTOM_PURPOSE_ID ? purpose.name : ''

  async function send(e) {
    e?.preventDefault()
    const text = input.trim()
    if (!text || busy || roomLoading) return
    // AI 연결이 없으면 대화방을 만들거나 입력을 지우지 않고 바로 알린다
    if (!provider) return toastError(new AppError(ErrCode.NOT_CONFIGURED, 'AI 연결 필요'))
    const prevCount = chatId ? messages.length : 0 // 보내기 전 저장된 메시지 수 (내 메시지가 저장됐는지 볼 때)
    setInput('')
    setMessages((m) => [...m, { role: 'user', content: text, at: Date.now() }])
    setStreaming('')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const startKey = chatKey
    let cid = chatId
    try {
      // 새 대화면 첫 메시지 때 대화방을 만든다 ("기타" 목적은 쓴 글을 이름으로 남겨 목적 설명으로 쓴다)
      if (!cid) cid = (await createChat(id, { purposeId: purpose.id, title: customText, baseline })).chatId
      await apiChat({
        personaId: id,
        chatId: cid,
        purpose,
        userText: text,
        baseline,
        signal: ctrl.signal,
        config: configFor(provider, settings), // 위에서 고른 회사로 보낸다
        // 다른 대화방으로 옮긴 뒤에 늦게 온 조각은 새 대화방 화면에 쓰지 않는다
        onChunk: (c) => keyRef.current === startKey && setStreaming((s) => (s ?? '') + c),
      })
    } catch (err) {
      if (!isAbortError(err)) toastError(err)
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null
      const saved = cid ? await loadHistory(id, cid).catch(() => []) : [] // 저장된 기록이 기준
      const created = cid && cid !== chatId
      // 새로 만든 대화방에 아무것도 저장되지 않았으면(바로 멈춤·오류) 지운다 → 목록에 안 보이는 빈 대화방이 남지 않게
      if (created && saved.length === 0) await clearHistory(id, cid).catch(() => {})
      // 그사이 화면을 떠났거나 다른 대화방으로 옮겼으면 기록·주소·받는 중 표시를 건드리지 않는다
      // (사용자를 다시 끌고 오지 않게, 새 대화방에서 받고 있는 답을 지우지 않게 — 옮길 때 이미 정리됨)
      if (mountedRef.current && keyRef.current === startKey) {
        setStreaming(null)
        setMessages(saved)
        // 답이 오기 전에 실패해서 내 메시지가 저장되지 않았으면 입력칸에 돌려놓는다 (쓴 글이 사라지지 않게)
        const sentSaved = saved.length > prevCount
        if (!sentSaved) setInput((cur) => cur || text)
        const reply = saved.at(-1)
        if (sentSaved && reply?.role === 'assistant') setAnnounce(`${name}의 답: ${reply.content.slice(0, 200)}`)
        // 답을 다 받은 뒤에 대화방 주소로 바꾼다 (받는 도중에 바꾸면 화면이 기록을 다시 읽어 입력이 잠깐 사라짐)
        if (created && saved.length) nav(chatRoomUrl(id, cid), { replace: true })
        inputRef.current?.focus()
      }
      refreshData()
    }
  }

  /** 목적 바꾸기 창에서 골랐을 때 */
  function onPickPurpose(pid, custom) {
    setPurposeOpen(false)
    if (pid === purpose.id && (custom || '') === customText) return
    // 아직 대화방이 없으면 묻지 않고 그 목적의 새 대화로
    if (!chatId) return nav(chatUrl(id, pid, custom, baseline), { replace: true })
    // 대화방은 있는데 대화가 없으면 묻지 않고 이 대화방의 목적만 바꾼다 (빈 대화방이 남지 않게)
    if (messages.length === 0) return changeRoomPurpose(pid, custom)
    setPendingPurpose({ pid, custom })
  }

  /**
   * 이 대화방의 목적 바꾸기. "기타" 목적은 쓴 글이 대화방 이름이자 목적 설명이라
   * 기타로 바꾸면 이름을 그 글로, 기타에서 다른 목적으로 바꾸면 이름을 비운다 (예전 글이 이름으로 남지 않게)
   */
  async function changeRoomPurpose(pid, custom) {
    const patch = { purposeId: pid }
    if (pid === CUSTOM_PURPOSE_ID) patch.title = custom
    else if (purpose.id === CUSTOM_PURPOSE_ID) patch.title = ''
    try {
      await updateChat(id, chatId, patch)
      refreshData()
    } catch (e) {
      toastError(e)
    }
  }

  /** "이 대화에서 이어서": 대화방의 목적만 바꾼다 */
  function continueHere() {
    const { pid, custom } = pendingPurpose
    setPendingPurpose(null)
    return changeRoomPurpose(pid, custom)
  }

  /** "새 대화로 시작" */
  function startNew() {
    const { pid, custom } = pendingPurpose
    setPendingPurpose(null)
    nav(chatUrl(id, pid, custom, baseline))
  }

  async function rename(e) {
    e.preventDefault()
    if (purpose.id === CUSTOM_PURPOSE_ID && !renaming.trim()) return // 기타 목적은 이름이 곧 목적이라 비울 수 없다
    try {
      await updateChat(id, chatId, { title: renaming })
      setRenaming(null)
      refreshData()
    } catch (err) {
      toastError(err)
    }
  }

  function chooseProvider(p) {
    setPicked({ id, provider: p })
    rememberProvider(id, p) // 이 캐릭터는 다음에도 이 회사로
    updateSettings(() => setCurrentProvider(p)) // 새 캐릭터·만들기 화면의 기본값도 이 회사로
  }

  /** 이 대화방만 지우고 캐릭터 화면으로 */
  async function clear() {
    try {
      await clearHistory(id, chatId)
      refreshData()
      nav(`/characters/${id}`, { replace: true })
    } catch (e) {
      toastError(e)
    }
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-stone-200 bg-stone-50/90 px-2 backdrop-blur dark:border-stone-800 dark:bg-stone-950/90">
        <Link to={`/characters/${id}`} className="icon-btn" aria-label="뒤로">
          <Icon name="back" />
        </Link>
        {/* 휴대폰에서는 아바타를 숨겨 이름·목적 자리를 확보한다 (버튼이 많아서) */}
        <span className="hidden sm:block">
          <Avatar name={name} size="sm" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold leading-tight">
            {name}
            {chat?.title && purpose.id !== CUSTOM_PURPOSE_ID && <span className="font-normal text-stone-500 dark:text-stone-400"> · {chat.title}</span>}
          </p>
          {/* 목적을 눌러 바꾼다 */}
          <button
            type="button"
            className="flex max-w-full items-center gap-0.5 truncate text-xs text-stone-500 hover:text-brand-700 disabled:opacity-50 dark:text-stone-400 dark:hover:text-brand-400"
            onClick={() => setPurposeOpen(true)}
            disabled={busy || roomLoading}
            title="목적 바꾸기"
          >
            <span className="truncate">
              {purpose.name}
              {baseline && ' · 비교용 단순 프롬프트'}
            </span>
            <span aria-hidden="true">▾</span>
            <span className="sr-only">목적 바꾸기</span>
          </button>
        </div>
        <ProviderSelect compact value={provider} onChange={chooseProvider} tier={purpose.tier} disabled={busy} />
        {chatId && (
          <button className="icon-btn" onClick={() => setRenaming(chat?.title || '')} aria-label="대화방 이름 바꾸기" title="대화방 이름 바꾸기" disabled={busy}>
            <Icon name="pen" />
          </button>
        )}
        {chatId && (
          <button className="icon-btn" onClick={() => setConfirmClear(true)} aria-label="이 대화방 지우기" title="이 대화방 지우기" disabled={busy}>
            <Icon name="trash" />
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-5">
          {purpose.crisis_notice && (
            <p className="rounded-xl bg-sky-50 p-3 text-xs leading-relaxed text-sky-900 dark:bg-sky-950/40 dark:text-sky-200" role="note">
              {CRISIS_NOTICE}
            </p>
          )}
          {!configured && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              AI 연결이 아직 안 되어 있어요.{' '}
              <Link to="/setup" className="font-semibold underline">
                지금 연결하기
              </Link>
            </p>
          )}
          {messages.length === 0 && !busy && (
            <div className="py-10 text-center text-sm text-stone-500 dark:text-stone-400">
              <Avatar name={name} size="lg" className="mx-auto mb-3" />
              <p className="font-semibold text-stone-700 dark:text-stone-200">{name}와(과) “{purpose.name}” 대화를 시작해 보세요.</p>
              {purpose.id !== CUSTOM_PURPOSE_ID && purpose.description && <p className="mt-1">{purpose.description}</p>}
              {/* 예시 질문: 누르면 입력칸에 채운다 (바로 보내지 않아 고쳐서 보낼 수 있게) */}
              {purpose.examples?.length > 0 && (
                <div className="mx-auto mt-4 flex max-w-xl flex-wrap justify-center gap-2">
                  {purpose.examples.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:border-brand-500 hover:text-brand-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:border-brand-400 dark:hover:text-brand-300"
                      onClick={() => {
                        setInput(ex)
                        inputRef.current?.focus()
                      }}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-4 text-xs">*별표*로 감싸면 행동이나 상황 묘사로 표시돼요.</p>
            </div>
          )}
          {messages.map((m, i) => (
            <Bubble key={`${m.at}-${i}`} role={m.role} name={name} meta={m.provider ? [providerLabel(m.provider), m.model].filter(Boolean).join(' · ') : ''}>
              <MessageText text={m.content} />
            </Bubble>
          ))}
          {busy && (
            <Bubble role="assistant" name={name} meta={providerLabel(provider)}>
              {streaming ? <MessageText text={streaming} /> : <Typing />}
            </Bubble>
          )}
          <div ref={bottomRef} />
          <p className="sr-only" aria-live="polite">
            {announce}
          </p>
        </div>
      </div>

      <form onSubmit={send} className="shrink-0 border-t border-stone-200 bg-stone-50 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 dark:border-stone-800 dark:bg-stone-950">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea
            ref={inputRef}
            className="input max-h-40 min-h-11 resize-none"
            rows={1}
            value={input}
            placeholder={`${name}에게 메시지 보내기`}
            aria-label="메시지"
            onChange={(e) => {
              setInput(e.target.value)
              e.target.style.height = 'auto'
              e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`
            }}
            onKeyDown={(e) => {
              // 한글 조합 중(isComposing) Enter는 글자 확정이라 보내지 않는다
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e)
            }}
          />
          {busy ? (
            <button type="button" className="btn btn-secondary size-11 shrink-0 p-0" onClick={() => abortRef.current?.abort()} aria-label="답변 중단" title="답변 중단">
              <Icon name="stop" />
            </button>
          ) : (
            <button className="btn btn-primary size-11 shrink-0 p-0" disabled={!input.trim() || roomLoading} aria-label="보내기">
              <Icon name="send" />
            </button>
          )}
        </div>
      </form>

      <ConfirmModal open={confirmClear} title="이 대화방을 지울까요?" danger confirmText="지우기" onConfirm={clear} onClose={() => setConfirmClear(false)}>
        “{chatTitle(chat)}” 대화가 지워져요. {name}와(과)의 다른 대화방과 캐릭터는 그대로 남아요.
      </ConfirmModal>

      <Modal open={purposeOpen} title="목적 바꾸기" onClose={() => setPurposeOpen(false)}>
        <PurposePicker onSelect={onPickPurpose} />
      </Modal>

      <Modal
        open={!!pendingPurpose}
        title="이 대화에서 이어서 할까요?"
        onClose={() => setPendingPurpose(null)}
        actions={
          <>
            <button className="btn btn-ghost" onClick={continueHere}>
              이어서 하기
            </button>
            <button className="btn btn-primary" onClick={startNew}>
              새 대화로 시작
            </button>
          </>
        }
      >
        새 대화로 시작하면 지금 대화는 그대로 남고, 목적에 맞는 대화방이 따로 생겨요. 이어서 하면 지금까지의 대화를 기억한 채로 목적만 바뀌어요.
      </Modal>

      <Modal
        open={renaming !== null}
        title="대화방 이름"
        onClose={() => setRenaming(null)}
        actions={
          <>
            <button className="btn btn-ghost" onClick={() => setRenaming(null)}>
              취소
            </button>
            <button className="btn btn-primary" form="rename-chat" disabled={purpose.id === CUSTOM_PURPOSE_ID && !renaming?.trim()}>
              저장
            </button>
          </>
        }
      >
        <form id="rename-chat" onSubmit={rename}>
          <label className="sr-only" htmlFor="chat-title">
            새 이름
          </label>
          <input
            id="chat-title"
            className="input"
            value={renaming ?? ''}
            maxLength={60}
            placeholder={purpose.id === CUSTOM_PURPOSE_ID ? '직접 쓴 목적' : purpose.name}
            onChange={(e) => setRenaming(e.target.value)}
            autoFocus
          />
          <p className="hint">{purpose.id === CUSTOM_PURPOSE_ID ? '직접 쓴 목적이라 이름이 곧 목적 설명이에요.' : '비우면 목적 이름으로 보여요.'}</p>
        </form>
      </Modal>
    </div>
  )
}
