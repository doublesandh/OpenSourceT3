/*
 * ChatsScreen.jsx — 대화 목록 (대화방 단위, 최근 순)
 * [담당: 곽수호]   한 캐릭터와 대화방이 여러 개면 여러 줄로 보인다.
 */
import { Link } from 'react-router'
import { listConversations } from '../../memory/memory.js'
import { listPersonas } from '../../persona/persona.js'
import { useApp } from '../AppContext.jsx'
import { useAsync, timeAgo } from '../hooks.js'
import { Page, PageHeader } from '../components/Layout.jsx'
import { Avatar } from '../components/Avatar.jsx'
import { chatRoomUrl, chatTitle } from '../chatLinks.js'

export function ChatsScreen() {
  const { dataVersion, ready } = useApp()
  const { data } = useAsync(async () => {
    if (!ready) return []
    const [convs, personas] = await Promise.all([listConversations(), listPersonas()])
    const byId = new Map(personas.map((p) => [p.id, p]))
    return convs.filter((c) => byId.has(c.personaId)).map((c) => ({ ...c, rec: byId.get(c.personaId) }))
  }, [dataVersion, ready])

  return (
    <Page>
      <PageHeader title="대화" />
      {data?.length === 0 && (
        <p className="py-16 text-center text-sm text-stone-500">
          아직 대화가 없어요.{' '}
          <Link to="/" className="font-semibold text-brand-700 underline dark:text-brand-400">
            캐릭터를 골라
          </Link>{' '}
          대화를 시작해 보세요.
        </p>
      )}
      <ul className="divide-y divide-stone-200 dark:divide-stone-800">
        {(data || []).map((c) => {
          const name = c.rec.persona.character.name
          return (
            <li key={`${c.personaId}:${c.chatId}`}>
              <Link to={chatRoomUrl(c.personaId, c.chatId)} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 transition hover:bg-stone-100 dark:hover:bg-stone-900">
                <Avatar name={name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate font-bold">
                      {name}
                      <span className="ml-1.5 text-sm font-normal text-stone-500 dark:text-stone-400">{chatTitle(c)}</span>
                    </p>
                    <span className="shrink-0 text-xs text-stone-400">{timeAgo(c.updatedAt)}</span>
                  </div>
                  <p className="truncate text-sm text-stone-500 dark:text-stone-400">
                    {c.last?.role === 'user' ? '나: ' : ''}
                    {c.last?.content}
                  </p>
                </div>
              </Link>
            </li>
          )
        })}
      </ul>
    </Page>
  )
}
