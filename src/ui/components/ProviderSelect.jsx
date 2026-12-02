/*
 * ProviderSelect.jsx — 쓸 AI 회사 고르기 (대화 화면 위쪽, 캐릭터 만들기 화면)
 * [담당: 곽수호]
 *
 * 키를 넣어 둔 회사만 보여 준다. 고를 회사가 하나뿐이어도 어느 회사로 하는지 보이게 그대로 표시한다.
 */
import { useId } from 'react'
import { useApp } from '../AppContext.jsx'
import { configFor } from '../../common/config.js'
import { providerLabel } from '../providerChoice.js'

/**
 * @param {object} props
 * @param {string} props.value       고른 회사 id
 * @param {(id: string) => void} props.onChange
 * @param {'light'|'heavy'} [props.tier]  옆에 보여 줄 모델 (대화는 저비용, 만들기는 고성능)
 * @param {string} [props.label]     보이는 제목 (없으면 화면 읽기용 이름만)
 * @param {boolean} [props.compact]  대화 화면 머리줄처럼 좁은 곳
 * @param {boolean} [props.disabled]
 */
export function ProviderSelect({ value, onChange, tier = 'light', label, compact = false, disabled = false }) {
  const { settings, readyProviders } = useApp()
  const id = useId()
  if (!readyProviders.length) return null

  const modelOf = (p) => {
    if (p === 'test') return ''
    const c = configFor(p, settings)
    return tier === 'heavy' ? c.modelHeavy || c.modelLight : c.modelLight || c.modelHeavy
  }

  return (
    <div className={compact ? 'shrink-0' : ''}>
      {label ? (
        <label htmlFor={id} className="label">
          {label}
        </label>
      ) : null}
      <select
        id={id}
        aria-label={label ? undefined : '대화할 AI 회사'}
        className={
          compact
            ? 'max-w-24 truncate rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-semibold sm:max-w-56 dark:border-stone-700 dark:bg-stone-900'
            : 'input'
        }
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        title="쓸 AI 회사 (설정에서 키를 넣은 회사만 보여요)"
      >
        {readyProviders.map((p) => {
          const m = modelOf(p)
          return (
            <option key={p} value={p}>
              {m ? `${providerLabel(p)} · ${m}` : providerLabel(p)}
            </option>
          )
        })}
      </select>
    </div>
  )
}
