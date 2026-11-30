/*
 * KeyVaultContext.jsx — API 키 계정 저장 화면 흐름 (팝업들)
 * [담당: 곽수호]   실제 암호화·저장은 storage/keyVault.js
 *
 * 회사별 키(OpenAI·Gemini·Claude)를 비밀번호 하나로 한꺼번에 잠가 저장하고, 한꺼번에 불러온다.
 *
 * 로그인 직후 자동으로 묻는 것
 *   - 계정에 키 있음 + 이 기기에 키 없음 → "저장된 API 키를 불러오시겠습니까?" (비밀번호 입력)
 *   - 계정에 키 없음 + 이 기기에 키 있음 → "이 API 키를 계정에 저장할까요?" (비밀번호 정하기)
 *
 * 계정에 이미 키가 있을 때 저장하면 지금 비밀번호를 받아 계정의 키와 합쳐서 저장한다
 * (계정에만 있는 다른 회사 키가 지워지지 않게).
 *   "아니요"를 누르면 이 기기에서는 그 계정으로 다시 묻지 않는다 (설정에서 언제든 가능).
 *
 * 화면에서는 const { info, openLoad, openSave, openChange, removeFromAccount } = useKeyVault()
 *   info.providers = { 회사: { modelLight, modelHeavy } } — 계정에 저장된 회사 목록 (키는 없음)
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { listProviders } from '../common/providers.js'
import { loadSettings, saveProviderConfig, setCurrentProvider, configuredProviders } from '../common/config.js'
import {
  getAccountKeyInfo,
  saveKeysToAccount,
  unlockKeyFromAccount,
  changeKeyPassword,
  deleteKeyFromAccount,
} from '../storage/keyVault.js'
import { useApp } from './AppContext.jsx'
import { PasswordModal } from './components/PasswordModal.jsx'
import { Modal } from './components/Modal.jsx'

const KeyVaultContext = createContext(null)
export const useKeyVault = () => useContext(KeyVaultContext)

const dismissKey = (uid) => `ost3.keyPromptDismissed.${uid}`

function isDismissed(uid) {
  try {
    return localStorage.getItem(dismissKey(uid)) === '1'
  } catch {
    return false
  }
}

function setDismissed(uid) {
  try {
    localStorage.setItem(dismissKey(uid), '1')
  } catch {
    /* 무시 */
  }
}

/** 이 기기에 실제 AI 키가 하나라도 있는지 (테스트 모드 제외) */
export function hasLocalKey(settings) {
  return Object.values(settings?.providers || {}).some((p) => p?.apiKey)
}

/** 회사 id 목록 → "OpenAI (ChatGPT) · Google Gemini" */
export function providerNames(ids) {
  return listProviders()
    .filter((p) => ids.includes(p.id))
    .map((p) => p.name)
    .join(' · ')
}

export function KeyVaultProvider({ children }) {
  const { settings, updateSettings, user, ready, migrateOpen, toast, toastError } = useApp()
  const navigate = useNavigate()
  // 계정에 저장된 키 정보: undefined = 아직 모름(불러오는 중·실패), null = 없음, 객체 = 있음
  const [info, setInfo] = useState(undefined)
  // kind: 'load' 불러오기 | 'save' 처음 저장(비밀번호 정하기) | 'merge' 계정 키와 합쳐 저장(지금 비밀번호) | 'change'
  const [modal, setModal] = useState(null) // { kind, auto?: bool }
  const [confirmForget, setConfirmForget] = useState(false)
  const [forgetting, setForgetting] = useState(false)
  const uid = user?.id ?? null

  // 로그아웃하면 계정 키 정보도 지운다
  useEffect(() => {
    if (!uid) setInfo(null)
  }, [uid])

  /** 정보를 새로 받는다. 실패하면 undefined (없다고 착각해 덮어쓰지 않게) */
  const refreshInfo = useCallback(async () => {
    if (!uid) {
      setInfo(null)
      return null
    }
    try {
      const i = await getAccountKeyInfo()
      setInfo(i)
      return i
    } catch (e) {
      toastError(e)
      return undefined
    }
  }, [uid, toastError])

  // 로그인 직후 한 번: 상황에 맞는 팝업 (옮기기 질문 창이 닫힌 뒤에)
  useEffect(() => {
    if (!ready || !uid || migrateOpen) return
    let alive = true
    refreshInfo().then((i) => {
      if (!alive || isDismissed(uid) || i === undefined) return
      const local = hasLocalKey(loadSettings())
      if (i && !local) setModal({ kind: 'load', auto: true })
      else if (!i && local) setModal({ kind: 'save', auto: true })
    })
    return () => {
      alive = false
    }
    // settings 는 일부러 넣지 않는다: 설정을 바꿀 때마다 다시 묻지 않게 (로그인했을 때만)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, uid, migrateOpen, refreshInfo])

  const close = useCallback(() => {
    setModal((m) => {
      if (m?.auto && uid) setDismissed(uid) // 자동으로 물은 것에 "아니요" → 다시 안 묻기
      return null
    })
  }, [uid])

  async function handleSubmit({ password, newPassword }) {
    if (modal.kind === 'load') {
      const k = await unlockKeyFromAccount(password)
      const ids = Object.keys(k.providers || {})
      // 계정에 있는 회사만 덮어쓰고, 이 기기에만 있는 다른 회사 키는 그대로 둔다
      updateSettings(() => {
        for (const id of ids) saveProviderConfig(id, k.providers[id])
        // 고른 회사가 없거나 테스트 모드였으면 불러온 첫 회사로 (실제 키가 생겼는데 더미 답변이 나오지 않게)
        const cur = loadSettings().current
        if ((cur === 'test' || !configuredProviders().includes(cur)) && ids[0]) setCurrentProvider(ids[0])
      })
      toast(`${providerNames(ids)} API 키 ${ids.length}개를 불러왔어요.`)
    } else if (modal.kind === 'save') {
      // 렌더링 때의 값 대신 지금 저장된 설정으로 (방금 저장한 카드까지 포함)
      await saveKeysToAccount(loadSettings().providers, newPassword)
      toast('API 키를 비밀번호로 잠가 계정에 저장했어요.')
    } else if (modal.kind === 'merge') {
      // 계정의 키를 풀어서, 이 기기의 키를 그 위에 덮은 뒤 같은 비밀번호로 다시 잠근다
      const acct = await unlockKeyFromAccount(password)
      const merged = { ...acct.providers }
      for (const [id, p] of Object.entries(loadSettings().providers)) if (p?.apiKey) merged[id] = p
      await saveKeysToAccount(merged, password)
      toast('이 기기의 키를 계정에 저장했어요. 계정에만 있던 다른 회사 키도 그대로예요.')
    } else if (modal.kind === 'change') {
      await changeKeyPassword(password, newPassword)
      toast('API 키 비밀번호를 바꿨어요.')
    }
    setModal(null)
    refreshInfo()
  }

  async function forget() {
    setForgetting(true)
    try {
      await deleteKeyFromAccount()
      setModal(null)
      setConfirmForget(false)
      await refreshInfo()
      toast('계정에 저장된 키를 지웠어요. 키를 다시 입력하고 새 비밀번호로 저장해 주세요.')
      navigate('/settings#ai')
    } catch (e) {
      toastError(e)
    } finally {
      setForgetting(false)
    }
  }

  const value = useMemo(
    () => ({
      info,
      refreshInfo,
      // 열기 직전에 정보를 새로 받아 잠금 남은 시간이 정확하게 (로그인 때 받은 값은 낡았을 수 있음)
      openLoad: async () => {
        await refreshInfo()
        setModal({ kind: 'load' })
      },
      // 계정에 키가 이미 있는지 새로 확인한 뒤: 있으면 합쳐 저장(지금 비밀번호), 없으면 새 비밀번호 정하기
      openSave: async () => {
        const i = await refreshInfo()
        if (i === undefined) return // 확인 실패 → 덮어쓰지 않게 열지 않는다 (오류는 이미 알림)
        setModal({ kind: i ? 'merge' : 'save' })
      },
      openChange: () => setModal({ kind: 'change' }),
      removeFromAccount: async () => {
        await deleteKeyFromAccount()
        await refreshInfo()
      },
    }),
    [info, refreshInfo],
  )

  const savedIds = Object.keys(info?.providers || {})
  const localIds = Object.entries(settings.providers || {})
    .filter(([, p]) => p?.apiKey)
    .map(([id]) => id)
  const accountOnly = savedIds.filter((id) => !localIds.includes(id))
  const texts = {
    load: {
      title: '저장된 API 키를 불러오시겠습니까?',
      description: savedIds.length ? `${providerNames(savedIds)} 키 ${savedIds.length}개가 저장돼 있어요.` : '',
      submitText: '불러오기',
      cancelText: modal?.auto ? '아니요' : '취소',
    },
    save: {
      title: '이 API 키를 계정에 저장할까요?',
      description: `${providerNames(localIds) || 'API'} 키를 비밀번호 하나로 잠가 계정에 저장해요. 다른 기기에서는 로그인 후 이 비밀번호만 입력하면 돼요. 원래 키는 서버에 저장되지 않아요.`,
      submitText: '저장',
      cancelText: modal?.auto ? '아니요' : '취소',
    },
    merge: {
      title: '계정에 저장된 키를 이 기기의 키로 바꿀까요?',
      description:
        `${providerNames(localIds) || 'API'} 키를 계정에 저장해요.` +
        (accountOnly.length ? ` 계정에만 있는 ${providerNames(accountOnly)} 키는 그대로 남아요.` : '') +
        ' 지금 쓰는 API 키 비밀번호를 입력해 주세요.',
      submitText: '저장',
      cancelText: '취소',
    },
    change: { title: 'API 키 비밀번호 바꾸기', description: '', submitText: '바꾸기', cancelText: '취소' },
  }
  const t = modal ? texts[modal.kind] : texts.load

  return (
    <KeyVaultContext.Provider value={value}>
      {children}
      <PasswordModal
        open={Boolean(modal) && !confirmForget}
        mode={modal?.kind === 'save' ? 'create' : modal?.kind === 'change' ? 'change' : 'unlock'}
        title={t.title}
        description={t.description}
        submitText={t.submitText}
        cancelText={t.cancelText}
        lockedSeconds={modal?.kind === 'load' || modal?.kind === 'merge' ? info?.lockedSeconds || 0 : 0}
        onSubmit={handleSubmit}
        onClose={close}
        onForgot={() => setConfirmForget(true)}
      />
      {/* 지우는 동안 비밀번호 창이 다시 보이지 않게, 지우기가 끝난 뒤에 닫는다 */}
      <Modal
        open={confirmForget}
        title="계정에 저장된 키를 지울까요?"
        onClose={forgetting ? undefined : () => setConfirmForget(false)}
        actions={
          <>
            <button className="btn btn-ghost" onClick={() => setConfirmForget(false)} disabled={forgetting}>
              취소
            </button>
            <button className="btn bg-red-600 text-white hover:bg-red-700" onClick={forget} disabled={forgetting}>
              {forgetting ? '지우는 중…' : '지우기'}
            </button>
          </>
        }
      >
        비밀번호는 어디에도 저장하지 않아서 되찾을 수 없어요. 저장된 키를 지운 뒤, 키를 다시 입력하고 새 비밀번호로 저장하면 돼요.
      </Modal>
    </KeyVaultContext.Provider>
  )
}
