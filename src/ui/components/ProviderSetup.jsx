/*
 * ProviderSetup.jsx — AI 연결 설정: 회사별 카드 (OpenAI·FactChat·Gemini·Claude)
 * [담당: 곽수호]   첫 설정 화면과 설정 화면에서 같이 쓴다.
 *
 * 카드마다 키 발급 안내 → 키 입력 → 모델 고르기 → 저장. 회사마다 따로 저장되고,
 * 대화·캐릭터 만들기 화면에서 키를 넣은 회사 중 하나를 골라 쓴다.
 * 맨 아래 공통 옵션: 키 기억하기, 계정에도 저장(로그인한 경우), 테스트 모드.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { listProviders } from '../../common/providers.js'
import { configFor, isConfigured, saveProviderConfig, clearApiKey, setRememberKey, setTestMode, setCurrentProvider, currentProvider } from '../../common/config.js'
import { AppError, ErrCode, errorMessage } from '../../common/errors.js'
import { apiListModels } from '../../api/api.js'
import { useApp } from '../AppContext.jsx'
import { Icon } from './Icons.jsx'
import { chatModelsFor, recommendModels } from '../modelPicker.js'
import { useKeyVault } from '../KeyVaultContext.jsx'

const REAL_PROVIDERS = () => listProviders().filter((p) => p.id !== 'test')

/** 회사 하나의 카드: 머리줄(상태) + 펼치면 입력 칸 */
function ProviderCard({ provider: p, open, onToggle, onSaved }) {
  const { settings } = useApp()
  const saved = configFor(p.id, settings)
  const ready = isConfigured(saved)
  const fieldId = useId()

  return (
    <div className={`card overflow-hidden ${open ? 'ring-2 ring-brand-500/30' : ''}`}>
      <button type="button" className="flex w-full items-center gap-3 p-4 text-left" onClick={onToggle} aria-expanded={open} aria-controls={open ? fieldId : undefined}>
        <span className={`size-2.5 shrink-0 rounded-full ${ready ? 'bg-emerald-500' : 'bg-stone-300 dark:bg-stone-600'}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{p.name}</span>
          <span className="block truncate text-xs text-stone-500 dark:text-stone-400">
            {ready ? `연결됨 · 저비용 ${saved.modelLight || '—'} · 고성능 ${saved.modelHeavy || '(저비용과 같음)'}` : saved.apiKey ? '모델 이름을 넣어 주세요' : '키를 넣지 않았어요'}
          </span>
        </span>
        <span className="shrink-0 text-sm font-semibold text-brand-700 dark:text-brand-400">{open ? '접기' : ready ? '변경' : '키 넣기'}</span>
      </button>
      {/* 펼칠 때마다, 그리고 저장된 값이 바뀌면(예: 계정에서 불러온 키) 새로 만들어서 칸이 그 값으로 채워지게 */}
      {open && <ProviderForm key={`${saved.apiKey}|${saved.modelLight}|${saved.modelHeavy}`} id={fieldId} provider={p} saved={saved} onSaved={onSaved} />}
    </div>
  )
}

/** 펼친 카드의 입력 칸 */
function ProviderForm({ id: fieldId, provider: p, saved, onSaved }) {
  const { updateSettings, toast } = useApp()
  const [draft, setDraft] = useState(() => ({ apiKey: saved.apiKey, modelLight: saved.modelLight, modelHeavy: saved.modelHeavy }))
  const [showKey, setShowKey] = useState(false)
  const [models, setModels] = useState([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const listId = useId()
  const loadSeq = useRef(0) // 불러오는 중에 키를 바꾸면 늦게 온 결과를 버리기 위한 번호
  const savingRef = useRef(false)
  // 카드를 접거나 화면을 떠난 뒤 끝난 요청은 설정을 저장하지 않는다.
  useEffect(() => () => { loadSeq.current++ }, [])

  const set = (patch) => {
    setError('')
    setDraft((d) => ({ ...d, ...patch }))
  }

  async function loadModels() {
    if (savingRef.current) return
    const seq = ++loadSeq.current
    setLoadingModels(true)
    setError('')
    try {
      const raw = await apiListModels({ ...saved, ...draft, provider: p.id })
      if (seq !== loadSeq.current) return // 그사이 키를 바꿨으면 버림
      const list = chatModelsFor(p.id, raw) // 대화용 모델만, 최신 순
      if (!list.length) throw new AppError(ErrCode.API, '이 키로 사용할 수 있는 대화용 모델이 없습니다.')
      setModels(list)
      // 비어 있거나, 목록에는 있지만 대화용이 아닌 모델(예: 음악 모델)이면 추천값으로 바꾼다.
      // 목록에 없는 이름은 사용자가 직접 쓴 별칭일 수 있어서 그대로 둔다.
      const rec = recommendModels(p.id, list)
      const keep = (v) => v && (list.includes(v) || !raw.includes(v))
      setDraft((d) => ({ ...d, modelLight: keep(d.modelLight) ? d.modelLight : rec.light, modelHeavy: keep(d.modelHeavy) ? d.modelHeavy : rec.heavy }))
      toast(`대화용 모델 ${list.length}개를 불러왔어요. 키가 정상이에요.`)
    } catch (e) {
      if (seq === loadSeq.current) setError(errorMessage(e))
    } finally {
      if (seq === loadSeq.current) setLoadingModels(false)
    }
  }

  async function save(e) {
    e.preventDefault()
    if (savingRef.current) return
    savingRef.current = true
    const seq = ++loadSeq.current
    setLoadingModels(false)
    setSaving(true)
    setError('')
    try {
      const config = { ...saved, ...draft, provider: p.id, apiKey: draft.apiKey.trim() }
      const raw = await apiListModels(config)
      if (seq !== loadSeq.current) return
      const list = chatModelsFor(p.id, raw)
      if (!list.length) throw new AppError(ErrCode.API, '이 키로 사용할 수 있는 대화용 모델이 없습니다.')
      const rec = recommendModels(p.id, list)
      // 직접 입력한 별칭은 남기고, 빈 칸이나 대화용이 아닌 모델만 추천값으로 바꾼다.
      const keep = (v) => v && (list.includes(v) || !raw.includes(v))
      const next = { apiKey: config.apiKey, modelLight: keep(draft.modelLight) ? draft.modelLight : rec.light, modelHeavy: keep(draft.modelHeavy) ? draft.modelHeavy : rec.heavy }
      if (!isConfigured({ provider: p.id, ...next })) {
        setError('API 키와 모델 이름(적어도 하나)을 입력해 주세요.')
        return
      }
      updateSettings(() => {
        const hadCurrent = currentProvider()
        saveProviderConfig(p.id, next)
        // 처음 넣은 회사는 바로 "지금 고른 회사"로 (테스트 모드였어도 실제 키가 생기면 그쪽으로)
        if (!hadCurrent || hadCurrent === 'test') setCurrentProvider(p.id)
      })
      toast(`${p.name} 연결을 저장했어요.`)
      onSaved?.(p.id)
    } catch (e) {
      if (seq === loadSeq.current) setError(errorMessage(e))
    } finally {
      savingRef.current = false
      if (seq === loadSeq.current) setSaving(false)
    }
  }

  function removeKey() {
    loadSeq.current++
    setLoadingModels(false)
    updateSettings(() => clearApiKey(p.id))
    set({ apiKey: '' })
    toast(`이 브라우저에서 ${p.name} 키를 지웠어요.`)
  }

  return (
        <form id={fieldId} onSubmit={save} className="space-y-5 border-t border-stone-200 p-4 dark:border-stone-800">
          <fieldset disabled={saving} className="min-w-0 space-y-5">
          <div className="rounded-2xl bg-stone-100 p-4 text-sm dark:bg-stone-800/60">
            <p className="mb-2 font-semibold">{p.name} API 키 발급 방법</p>
            <ol className="space-y-1 text-stone-600 dark:text-stone-400">
              {p.guide.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ol>
            {p.note && <p className="mt-2 text-xs text-stone-500">※ {p.note}</p>}
            {p.key_url && (
              <a href={p.key_url} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-400">
                <Icon name="link" className="size-4" /> 키 발급 페이지 열기
              </a>
            )}
          </div>

          <div>
            <label className="label" htmlFor={`${fieldId}-key`}>
              API 키
            </label>
            <div className="flex gap-2">
              <input
                id={`${fieldId}-key`}
                className="input font-mono"
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={draft.apiKey}
                onChange={(e) => {
                  loadSeq.current++ // 키를 바꾸면 이전 키로 불러오던 목록은 버린다
                  setLoadingModels(false)
                  setModels([])
                  set({ apiKey: e.target.value.trim() })
                }}
                placeholder="붙여 넣기"
              />
              <button type="button" className="btn btn-secondary shrink-0" onClick={() => setShowKey((s) => !s)}>
                {showKey ? '숨기기' : '보기'}
              </button>
            </div>
            <p className="hint">AI 회사 사이트에서 월 사용 한도(예산)를 꼭 설정해 두세요.</p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="label mb-0">모델 고르기</span>
              <button type="button" className="btn btn-secondary px-3 py-1.5 text-xs" disabled={!draft.apiKey || loadingModels} onClick={loadModels}>
                <Icon name="refresh" className="size-4" />
                {loadingModels ? '불러오는 중…' : '모델 목록 불러오기'}
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-stone-500" htmlFor={`${fieldId}-light`}>
                  일상 대화용 (저비용)
                </label>
                <input id={`${fieldId}-light`} className="input mt-1" list={listId} value={draft.modelLight} onChange={(e) => set({ modelLight: e.target.value.trim() })} placeholder="'모델 목록 불러오기'를 누르면 추천값이 채워져요" />
              </div>
              <div>
                <label className="text-xs font-semibold text-stone-500" htmlFor={`${fieldId}-heavy`}>
                  캐릭터 생성·어려운 작업용 (고성능)
                </label>
                <input id={`${fieldId}-heavy`} className="input mt-1" list={listId} value={draft.modelHeavy} onChange={(e) => set({ modelHeavy: e.target.value.trim() })} placeholder="비우면 저비용 모델 사용" />
              </div>
            </div>
            <datalist id={listId}>
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            {p.models_url && (
              <p className="hint">
                모델 설명:{' '}
                <a className="underline" href={p.models_url} target="_blank" rel="noreferrer">
                  {p.models_url}
                </a>
              </p>
            )}
          </div>

          {error && (
            <p className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-300" role="alert">
              <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary flex-1">{saving ? '연결 확인 중…' : `${p.name} 저장`}</button>
            {saved.apiKey && (
              <button type="button" className="btn btn-ghost" onClick={removeKey}>
                키 지우기
              </button>
            )}
          </div>
          </fieldset>
        </form>
  )
}

/**
 * @param {object} props
 * @param {() => void} [props.onDone]   있으면 맨 아래 버튼을 보여 준다 (첫 설정 화면의 "시작하기")
 * @param {string} [props.doneText]
 */
export function ProviderSetup({ onDone, doneText = '시작하기' }) {
  const { settings, updateSettings, readyProviders, user, toast } = useApp()
  const keyVault = useKeyVault()
  const providers = REAL_PROVIDERS()
  // 처음(아무 회사도 없을 때)은 첫 카드를 펼쳐 둔다
  const [openId, setOpenId] = useState(() => (readyProviders.some((id) => id !== 'test') ? null : providers[0]?.id))
  // 로그인했을 때만 보이는 "계정에도 저장". 사용자가 건드리기 전에는, 계정에 저장된 키가 없을 때만 켜 둔다
  // (이미 저장돼 있는데 모델만 바꿔 저장할 때마다 비밀번호 창이 뜨지 않게)
  const [saveChoice, setSaveChoice] = useState(null)
  // (계정 정보를 아직 못 받았으면 꺼 둔다. 저장 때 어차피 계정에 키가 있는지 다시 확인하고, 있으면 합쳐서 저장한다)
  const saveToAccount = saveChoice ?? keyVault.info === null

  function onCardSaved() {
    setOpenId(null)
    // 로그인했으면: 비밀번호를 정해서 이 브라우저의 모든 회사 키를 계정에도 저장 (창은 화면이 바뀌어도 유지됨)
    if (user && saveToAccount) keyVault.openSave()
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600 dark:text-stone-400">
        쓰고 싶은 회사의 API 키를 넣으세요. 하나만 넣어도 되고, 여러 개 넣으면 대화·캐릭터 만들기 화면에서 골라 쓸 수 있어요.
      </p>

      <div className="space-y-3">
        {providers.map((p) => (
          <ProviderCard key={p.id} provider={p} open={openId === p.id} onToggle={() => setOpenId((o) => (o === p.id ? null : p.id))} onSaved={onCardSaved} />
        ))}
      </div>

      <div className="space-y-2 rounded-2xl bg-stone-100 p-4 text-sm dark:bg-stone-800/60">
        <label className="flex items-center gap-2 text-stone-700 dark:text-stone-300">
          <input type="checkbox" className="accent-brand-600" checked={settings.rememberKey} onChange={(e) => updateSettings(() => setRememberKey(e.target.checked))} />
          이 브라우저에 키 기억하기 (끄면 탭을 닫을 때 지워져요)
        </label>
        {user ? (
          <label className="flex items-start gap-2 text-stone-700 dark:text-stone-300">
            <input type="checkbox" className="mt-0.5 accent-brand-600" checked={saveToAccount} onChange={(e) => setSaveChoice(e.target.checked)} />
            <span>
              {keyVault.info ? '저장할 때 계정에 저장된 키도 바꾸기 (API 키 비밀번호로 잠금)' : '저장할 때 계정에도 저장 (API 키 비밀번호로 잠금)'}
              <span className="hint block">이 브라우저의 모든 회사 키를 비밀번호 하나로 잠가 저장해요. 다른 기기에서는 로그인 후 이 비밀번호만 입력하면 돼요.</span>
            </span>
          </label>
        ) : (
          <p className="hint mt-0">키는 이 브라우저에만 저장돼요. 로그인하면 비밀번호로 잠가 계정에도 저장할 수 있어요.</p>
        )}
        <label className="flex items-start gap-2 text-stone-700 dark:text-stone-300">
          <input
            type="checkbox"
            className="mt-0.5 accent-brand-600"
            checked={settings.testMode}
            onChange={(e) => {
              const on = e.target.checked
              updateSettings(() => {
                setTestMode(on)
                if (on && !currentProvider()) setCurrentProvider('test')
              })
              toast(on ? '테스트 모드를 켰어요. 대화 화면에서 "테스트 모드"를 고를 수 있어요.' : '테스트 모드를 껐어요.')
            }}
          />
          <span>
            테스트 모드 (API 키 없이 더미 답변)
            <span className="hint block">실제 AI를 부르지 않아 요금이 들지 않아요. 화면과 흐름을 확인할 때 써요.</span>
          </span>
        </label>
      </div>

      {onDone && (
        <button type="button" className="btn btn-primary w-full" disabled={!readyProviders.length} onClick={onDone}>
          {readyProviders.length ? doneText : '키를 하나 이상 넣으면 시작할 수 있어요'}
        </button>
      )}
    </div>
  )
}
