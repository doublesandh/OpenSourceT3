/*
 * SetupScreen.jsx — 처음 설정 (AI 연결)
 * [담당: 곽수호]
 */
import { useNavigate } from 'react-router'
import { Page, PageHeader } from '../components/Layout.jsx'
import { ProviderSetup } from '../components/ProviderSetup.jsx'

export function SetupScreen() {
  const nav = useNavigate()
  return (
    <Page>
      <PageHeader title="AI 연결하기" subtitle="내 API 키(BYOK)로 AI를 연결해요. 키는 이 브라우저에 저장되고, 로그인하면 비밀번호로 잠가 계정에도 저장할 수 있어요." back="/" />
      <ProviderSetup doneText="시작하기" onDone={() => nav('/')} />
    </Page>
  )
}
