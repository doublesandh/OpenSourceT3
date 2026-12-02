/*
 * generate.js — AI로 페르소나 만들기
 * [담당: 손석현]
 *
 * 2단계로 만든다 (토큰·비용 절약, 팀 합의)
 *   A. 조사·추론 — 고성능 모델 (tier 'heavy')
 *      검색으로 만들기: 웹 검색 + 근거 신뢰도 매기기 + 인격(행동 원칙) 추론을 한 번에 → 짧은 "특징 메모"
 *      설정 글로 만들기: 설정 글을 읽고 같은 "특징 메모"를 쓴다
 *   B. 형식 맞추기 — 저비용 모델 (tier 'light')
 *      특징 메모를 페르소나 JSON 형식으로 옮긴다 (새 내용을 지어내지 않음) → 형식 검사
 *      틀리면 저비용으로 한 번 고치고, 그래도 틀리면 고성능으로 한 번 더 고친다
 *
 * 왜: 페르소나 JSON은 길어서 출력 토큰이 많고, 출력은 입력보다 비싸다.
 *     어려운 판단(추론)은 고성능이 짧은 메모로만 쓰고, 긴 JSON 옮겨 적기는 저비용이 맡는다.
 *     검색으로 만들기는 예전(검색 → 고성능 추론 → JSON)보다 고성능 호출이 한 번 줄었다.
 *
 * 여러 회사 교차 검증 (앙상블, 선택)
 *   crossCheck 로 다른 회사 설정을 넘기면 A 단계를 회사마다 동시에 돌리고,
 *   B 단계에서 메모들을 합친다: 여러 회사가 같이 찾은 특징은 신뢰도를 올리고, 서로 다르면 "불확실"로 남긴다.
 *   합치기는 뜻이 같은지 판단하고 모순을 가려야 하는 "추론"이라 고성능 모델로 한다 (메모가 하나면 저비용).
 *   한 회사가 실패해도 나머지 회사 메모로 계속한다 (모두 실패하면 첫 오류).
 *   주 회사가 키·한도·연결 문제로 실패했으면 정리도 못 하니, 조사에 성공한 회사가 대신 정리한다.
 *
 * TODO(손석현):
 *   [ ] 검색을 주제별로 여러 번 (설정 / 대사 / 행적) 나눠서 자료를 더 모으기
 *   [ ] 참고 자료 캐시 (같은 캐릭터를 다시 만들 때 검색 생략)
 */
import { AppError, ErrCode, isAbortError } from '../common/errors.js'
import { loadConfig, modelForTier } from '../common/config.js'
import { apiComplete, apiSearch } from '../api/api.js'
import { SCHEMA_VERSION, validatePersona } from './schema.js'

/** 특징 메모 형식 (A 단계 결과). 문장 대신 짧은 항목으로 써서 고성능 출력 토큰을 줄인다 */
const NOTES_FORMAT = `특징 메모 형식 (짧은 항목으로, 완성된 문장이 아니어도 된다):
[근거] E1 | 장면 또는 설명 | 상황 → 행동 (또는 설명) | 출처 이름 | URL(있으면) | 신뢰도 높음/보통/낮음
[작품] 작품명 / 어떤 설정 기준인지
[성격] 특성 | 강도 0~1 | 직접 나옴 또는 추론 | 확신 높음/보통/낮음 | 근거 E1,E2
[가치관] 항목들
[말투] 어조 | 존댓말/반말 | 감정 표현 정도 | 예시 대사 2~4개 (한국어)
[행동 원칙] 어떤 상황에서 → 어떻게 행동 | 우선순위 | 예외(있으면) | 근거 E1  (3~8개, 새로운 상황에서도 판단할 수 있게 구체적으로)
[전문] 잘하는 분야 / 못하는 분야
[불확실] 자료로 확인 못 한 점 (추론했으면 "추론"이라고 표시)`

const REASONING_RULES = `규칙:
- 근거마다 신뢰도를 매긴다: 공식 자료·원작 장면 = 높음, 위키·기사 = 보통, 커뮤니티 추측 = 낮음.
- 자료에 직접 나온 특성은 "직접 나옴", 자료를 바탕으로 추론한 특성은 "추론"으로 표시하고 확신을 낮춘다.
- 근거끼리 모순되면 신뢰도가 높은 쪽을 따르고, 모순 자체는 [불확실]에 적는다.
- 자료로 확인할 수 없는 중요한 부분은 지어내지 말고 [불확실]에 남긴다.
- 모든 내용은 한국어로 쓴다.`

/** A 단계 (검색으로 만들기): 검색 + 추론을 한 번에 */
const RESEARCH_SYSTEM = [
  '너는 캐릭터 자료 조사원이자 인격 분석가다. 웹 검색으로 요청한 캐릭터의 자료를 찾고, 그 자료만 근거로 인격을 추론한다.',
  '찾을 것: 공식 설정(나이·직업·배경), 성격 묘사, 가치관, 말투와 대표 대사, 작중 행적(어떤 상황에서 어떻게 행동했는지), 잘하는 분야와 못하는 분야.',
  '각 근거마다 출처 이름, URL, 출처 종류(공식 / 위키 / 기사 / 커뮤니티)를 적는다. 팬들의 추측은 신뢰도 낮음으로 적는다.',
  '',
  REASONING_RULES,
  '',
  NOTES_FORMAT,
  '',
  '특징 메모만 출력한다.',
].join('\n')

/** A 단계 (설정 글로 만들기) */
const NOTES_SYSTEM = [
  '너는 캐릭터 인격 분석가다. 사용자가 쓴 설정 글만 근거로 캐릭터의 성격, 가치관, 말투, 상황별 행동 원칙을 추론한다.',
  '설정 글에 직접 나온 내용은 출처 "사용자 설정 글", 신뢰도 높음으로 적는다.',
  '',
  REASONING_RULES,
  '',
  NOTES_FORMAT,
  '',
  '특징 메모만 출력한다.',
].join('\n')

const SCHEMA_GUIDE = `출력 JSON 형식 (schema_version "${SCHEMA_VERSION}"):
{
  "schema_version": "${SCHEMA_VERSION}",
  "character": { "name": 이름, "source": 작품명 또는 "자체 창작", "setting_version": 어떤 설정 기준인지 },
  "personality": {
    "traits": [ { "name": 성격 특성, "strength": 0~1, "confidence": "low"|"medium"|"high", "basis": "explicit"|"inferred", "evidence_ids": ["E001"] } ],
    "values": [ 가치관 ],
    "speech_style": { "tone": 말투 설명, "formality": "formal"|"informal", "expressiveness": "low"|"medium"|"high", "sample_lines": [ 말투를 보여 주는 대사 2~4개 ] }
  },
  "evidence": [ { "id": "E001", "type": "scene"|"description", "situation": 상황(scene), "action": 행동(scene), "observation": 설명(description), "source": 출처 이름, "url": 출처 주소(있으면), "reliability": "low"|"medium"|"high" } ],
  "behavior_rules": [ { "condition": 어떤 상황에서, "priority": "low"|"medium"|"high", "response": 어떻게 행동하는지, "exception": 예외(있으면), "evidence_ids": ["E001"] } ],
  "expertise": { "strengths": [ 잘하는 분야 ], "limitations": [ 못하는 분야 ] },
  "uncertainties": [ { "question": 자료로 확인 못 한 점, "status": "unresolved"|"inferred" } ]
}`

const MAPPING_RULES = `옮기는 규칙:
- 메모에 있는 내용만 옮긴다. 새 특성·근거·대사를 지어내지 않는다.
- 높음/보통/낮음 → "high"/"medium"/"low", 직접 나옴 → "explicit", 추론 → "inferred", 존댓말 → "formal", 반말 → "informal".
- 근거 번호 E1, E2 … 는 "E001", "E002" … 로 바꾸고 evidence_ids 도 같이 바꾼다.
- 모든 문장은 한국어로 쓴다.
- JSON 객체 하나만 출력한다.`

/** B 단계: 메모 하나를 JSON으로 */
const STRUCTURE_SYSTEM = `너는 형식 변환기다. 캐릭터 "특징 메모"를 아래 페르소나 JSON 형식으로 그대로 옮긴다.\n\n${SCHEMA_GUIDE}\n\n${MAPPING_RULES}`

/** B 단계 (교차 검증): 여러 회사의 메모를 합쳐 JSON으로 */
const MERGE_SYSTEM = `너는 캐릭터 분석 검토자다. 같은 캐릭터를 여러 조사자가 따로 조사한 "특징 메모"들을 하나로 합쳐 아래 페르소나 JSON 형식으로 옮긴다.

합치는 규칙:
- 근거 번호는 조사자별로 붙어 있다 (R1-E1 은 조사자 1의 근거 1, R2-E1 은 조사자 2의 근거 1 — 서로 다른 근거).
  합친 뒤 근거를 "E001", "E002" … 로 새로 매기고, 각 특성·행동 원칙의 evidence_ids 가 원래 가리키던 근거를 그대로 가리키게 바꾼다.
- 같은 뜻의 근거·특성·행동 원칙은 하나로 합친다 (근거는 중복을 없애고 번호를 새로 매긴다).
- 두 명 이상이 같이 찾은 특성·행동 원칙은 confidence 를 한 단계 올린다 (최대 "high").
- 한 명만 찾은 특성은 confidence 를 "medium" 이하로 두고, 근거가 약하면 basis 를 "inferred" 로 둔다.
- 조사자끼리 서로 다르게 말한 점은 신뢰도가 높은 근거를 따르고, 다르다는 사실을 uncertainties 에 적는다.

${SCHEMA_GUIDE}

${MAPPING_RULES}`

/** 모델 답변에서 JSON 객체 꺼내기 (```json 코드 블록이나 앞뒤 설명이 붙어 와도) */
export function extractJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '')
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start < 0 || end <= start) throw new AppError(ErrCode.PARSE, 'JSON을 찾지 못했습니다')
  try {
    return JSON.parse(s.slice(start, end + 1))
  } catch (e) {
    throw new AppError(ErrCode.PARSE, 'JSON 형식이 깨졌습니다', e)
  }
}

/** 입력값으로 이름·작품명을 고정하고 빠진 기본 필드 채우기 */
function finalize(p, { name, source }) {
  p.schema_version = SCHEMA_VERSION
  p.character = { ...(p.character || {}) }
  if (name) p.character.name = name
  if (source) p.character.source = source
  if (!p.character.source) p.character.source = '알 수 없음'
  return p
}

/** 이 오류면 그 회사로는 다른 요청도 실패한다 (키·한도·연결·설정 문제) */
const PROVIDER_DOWN = new Set([ErrCode.AUTH, ErrCode.QUOTA, ErrCode.NETWORK, ErrCode.NOT_CONFIGURED])

/** 교차 검증 때 메모마다 근거 번호에 조사자 번호를 붙인다 (E1 → R2-E1). URL 안의 글자는 건드리지 않는다 */
function prefixEvidenceIds(text, i) {
  return String(text).replace(/(?<![\w/=?&.#-])E(\d+)\b/g, `R${i + 1}-E$1`)
}

/** 어느 회사·모델이 했는지 기록용 */
const who = (cfg, tier) => ({ provider: cfg.provider, model: modelForTier(cfg, tier) || '' })

/**
 * A 단계를 회사마다 동시에 돌린다. 한 회사가 실패해도 나머지로 계속한다.
 * @param {object[]} configs  [주 회사, ...교차 검증 회사]
 * @param {(cfg: object) => Promise<{notes: string, sources: Array}>} researchOne
 */
async function researchAll(configs, researchOne, { onProgress, signal }) {
  onProgress?.({
    percent: 10,
    step: configs.length > 1 ? `${configs.length}개 회사가 따로 조사·추론 중 (고성능 모델)` : '자료 조사·인격 추론 중 (고성능 모델)',
  })
  let done = 0
  const results = await Promise.allSettled(
    configs.map(async (cfg) => {
      const r = await researchOne(cfg)
      if (!String(r.notes || '').trim()) throw new AppError(ErrCode.API, '조사 결과가 비어 있습니다')
      done++
      if (configs.length > 1) onProgress?.({ percent: 10 + Math.round((45 * done) / configs.length), step: `조사 ${done}/${configs.length}곳 끝남` })
      return r
    }),
  )
  // 사용자가 멈췄으면 다른 회사 결과가 있어도 멈춘다
  if (signal?.aborted || results.some((r) => r.status === 'rejected' && isAbortError(r.reason))) {
    throw new AppError(ErrCode.CANCELLED, '요청 중단')
  }
  const ok = results.map((r, i) => ({ ...r, cfg: configs[i] })).filter((r) => r.status === 'fulfilled')
  if (!ok.length) throw results[0].reason
  const researchers = results.map((r, i) => ({
    ...who(configs[i], 'heavy'),
    ok: r.status === 'fulfilled',
    // 서버가 준 오류 글은 저장하지 않는다 (키 일부 등이 섞여 있을 수 있음, 기록은 계정에도 동기화됨) → 오류 종류만
    ...(r.status === 'rejected' ? { error: r.reason?.code || ErrCode.UNKNOWN } : {}),
  }))
  // 정리할 회사: 주 회사. 단 주 회사가 키·한도·연결 문제로 실패했으면 조사에 성공한 첫 회사
  const mainDown = results[0].status === 'rejected' && PROVIDER_DOWN.has(results[0].reason?.code)
  const structurer = mainDown ? ok[0].cfg : configs[0]
  return { notes: ok.map((r) => ({ provider: r.cfg.provider, ...r.value })), researchers, structurer }
}

/**
 * B 단계: 메모 → JSON → 형식 검사 → 고치기 (저비용 한 번, 그래도 안 되면 고성능 한 번)
 * 메모가 하나면 옮겨 적기라 저비용, 여러 개면 합치는 판단이 필요해서 고성능.
 */
async function structure({ notes, name, source, config, signal, onProgress }) {
  const meta = { name, source }
  const merging = notes.length > 1
  const system = merging ? MERGE_SYSTEM : STRUCTURE_SYSTEM
  const tier = merging ? 'heavy' : 'light'
  const body = merging
    ? notes.map((n, i) => `[조사자 ${i + 1}의 특징 메모]\n${prefixEvidenceIds(n.notes, i)}`).join('\n\n')
    : `[특징 메모]\n${notes[0].notes}`
  const prompt = `캐릭터 이름: ${name}\n작품명: ${source || '(메모에서 확인)'}\n\n${body}\n\n위 메모를 페르소나 JSON으로 옮겨라.`

  onProgress?.({ percent: 60, step: merging ? `조사 ${notes.length}곳 합쳐서 정리 중 (고성능 모델)` : '페르소나 형식으로 정리 중 (저비용 모델)' })
  let persona
  let fixedBy = null
  try {
    persona = finalize(extractJson(await apiComplete({ system, prompt, tier, json: true, signal, meta, config })), meta)
  } catch (e) {
    if (e?.code !== ErrCode.PARSE || tier === 'heavy') throw e
    // 저비용 모델이 JSON 자체를 못 만들면 고성능으로 한 번 다시 정리
    onProgress?.({ percent: 70, step: '다시 정리 중 (고성능 모델)' })
    persona = finalize(extractJson(await apiComplete({ system, prompt, tier: 'heavy', json: true, signal, meta, config })), meta)
    fixedBy = 'heavy'
  }

  onProgress?.({ percent: 85, step: '형식 검사 중' })
  let check = validatePersona(persona)
  for (const tier of fixedBy === 'heavy' || merging ? ['heavy'] : ['light', 'heavy']) {
    if (check.ok) break
    onProgress?.({ percent: tier === 'light' ? 88 : 92, step: tier === 'light' ? '형식 오류 고치는 중' : '형식 오류 고치는 중 (고성능 모델)' })
    const fixPrompt =
      `아래 페르소나 JSON에 형식 오류가 있다. 오류를 고친 JSON 객체 하나만 다시 출력해라.\n\n` +
      `[오류]\n${check.errors.map((e) => `- ${e}`).join('\n')}\n\n[JSON]\n${JSON.stringify(persona)}`
    try {
      persona = finalize(extractJson(await apiComplete({ system: STRUCTURE_SYSTEM, prompt: fixPrompt, tier, json: true, signal, meta, config })), meta)
      check = validatePersona(persona)
      fixedBy = tier
    } catch (e) {
      // 저비용이 JSON 자체를 못 낸 경우만 고성능으로 넘어간다 (키·한도 오류면 고성능도 실패하니 바로 알린다)
      if (e?.code !== ErrCode.PARSE || tier === 'heavy') throw e
    }
  }
  if (!check.ok) throw new AppError(ErrCode.PARSE, `페르소나 형식 오류: ${check.errors.join(', ')}`)
  const usedTier = merging || fixedBy === 'heavy' ? 'heavy' : 'light'
  return { persona, structuredBy: { ...who(config, usedTier), ...(fixedBy ? { fixedBy } : {}) } }
}

/** 주 회사 + 교차 검증 회사 목록 (같은 회사는 한 번만) */
function configList(config, crossCheck) {
  const main = config || loadConfig()
  const list = [main]
  for (const c of crossCheck || []) {
    if (c?.provider && !list.some((x) => x.provider === c.provider)) list.push(c)
  }
  return list
}

/** 근거 출처 합치기 (주소가 같은 건 한 번만) */
function mergeSources(notes) {
  const seen = new Set()
  const out = []
  for (const n of notes) {
    for (const s of n.sources || []) {
      if (!s?.url || seen.has(s.url)) continue
      seen.add(s.url)
      out.push(s)
    }
  }
  return out
}

/**
 * @typedef {object} GenerateResult
 * @property {object} persona
 * @property {Array<{title: string, url: string}>} sources
 * @property {{researchers: Array<{provider, model, ok, error?: string}>, structuredBy: {provider, model, fixedBy?}}} generation
 *   error 는 오류 종류(ErrCode)만 — 서버가 준 오류 글은 저장하지 않는다
 *   어느 회사·모델이 조사하고 정리했는지 (화면에 보여 주기·비교용)
 */

/**
 * 검색으로 만들기 (제안서 핵심 기능)
 * @param {object} req
 * @param {string} req.name       캐릭터 이름
 * @param {string} [req.source]   작품명 (모르면 비움)
 * @param {string} [req.keywords] 추가 키워드·설정
 * @param {(p: {percent: number, step: string}) => void} [req.onProgress]
 * @param {AbortSignal} [req.signal]
 * @param {object} [req.config]       쓸 회사 설정 (common/config.js 의 configFor(회사)). 생략하면 지금 고른 회사. B 단계(정리)도 이 회사
 *                                    (이 회사가 키·한도·연결 문제로 조사에 실패했으면 조사에 성공한 회사가 정리)
 * @param {object[]} [req.crossCheck] 같이 조사할 다른 회사 설정들 (교차 검증). 비우면 한 회사로만
 * @returns {Promise<GenerateResult>}
 */
export async function generateFromSearch({ name, source = '', keywords = '', onProgress, signal, config, crossCheck }) {
  const n = String(name || '').trim()
  if (!n) throw new AppError(ErrCode.INVALID_ARG, '캐릭터 이름을 입력하세요')
  const configs = configList(config, crossCheck)
  const query =
    `캐릭터: ${n}\n작품: ${source || '(모름 — 이름으로 찾아서 어떤 작품인지도 알려 줘)'}\n` +
    `추가 키워드: ${keywords || '없음'}\n\n이 캐릭터의 자료를 조사하고 특징 메모를 써 줘.`

  const { notes, researchers, structurer } = await researchAll(
    configs,
    async (cfg) => {
      const r = await apiSearch({ query, system: RESEARCH_SYSTEM, signal, config: cfg })
      return { notes: r.text, sources: r.sources || [] }
    },
    { onProgress, signal },
  )
  const sources = mergeSources(notes)
  // 메모 끝에 실제 검색 출처 목록을 붙여 준다 (정리할 때 URL을 지어내지 않게)
  const withSources = notes.map((x) => ({
    ...x,
    notes: x.sources?.length ? `${x.notes}\n\n[출처 목록]\n${x.sources.map((s, i) => `${i + 1}. ${s.title} — ${s.url}`).join('\n')}` : x.notes,
  }))
  const { persona, structuredBy } = await structure({ notes: withSources, name: n, source, config: structurer, signal, onProgress })
  return { persona, sources, generation: { researchers, structuredBy } }
}

/**
 * 설정 글로 만들기 (자체 창작 캐릭터)
 * @param {object} req
 * @param {string} req.name
 * @param {string} [req.source]  비우면 "자체 창작"
 * @param {string} req.text      사용자가 쓴 설정 글
 * @param {(p: {percent: number, step: string}) => void} [req.onProgress]
 * @param {AbortSignal} [req.signal]
 * @param {object} [req.config]  쓸 회사 설정. 생략하면 지금 고른 회사
 * @param {object[]} [req.crossCheck] 같이 추론할 다른 회사 설정들
 * @returns {Promise<GenerateResult>}
 */
export async function generateFromText({ name, source = '', text, onProgress, signal, config, crossCheck }) {
  const n = String(name || '').trim()
  const t = String(text || '').trim()
  if (!n) throw new AppError(ErrCode.INVALID_ARG, '캐릭터 이름을 입력하세요')
  if (t.length < 10) throw new AppError(ErrCode.INVALID_ARG, '설정 글을 조금 더 자세히 써 주세요 (10자 이상)')
  const src = source.trim() || '자체 창작'
  const configs = configList(config, crossCheck)
  const prompt = `캐릭터 이름: ${n}\n작품명: ${src}\n\n[사용자가 쓴 설정 글 — 이 캐릭터의 공식 설정으로 취급한다]\n${t}\n\n위 설정 글로 특징 메모를 써라.`

  const { notes, researchers, structurer } = await researchAll(
    configs,
    async (cfg) => ({ notes: await apiComplete({ system: NOTES_SYSTEM, prompt, tier: 'heavy', signal, config: cfg, meta: { name: n, source: src } }), sources: [] }),
    { onProgress, signal },
  )
  const { persona, structuredBy } = await structure({ notes, name: n, source: src, config: structurer, signal, onProgress })
  return { persona, sources: [], generation: { researchers, structuredBy } }
}
