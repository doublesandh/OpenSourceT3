/*
 * persona.js — 페르소나 엔진 (공개 함수)
 * [담당: 손석현]   규격은 docs/INTERFACE.md, 형식은 docs/persona-schema.md
 *
 * 저장 기록 모양 (storage/personasStore)
 *   { id, persona, origin: 'search'|'form'|'text'|'import'|'sample', sources: [{title, url}], generation?, createdAt, updatedAt }
 *   generation: AI로 만든 경우 어느 회사·모델이 조사하고 정리했는지 (generate.js 설명 참고)
 *
 * 사용하는 쪽: ui/ (목록·만들기·편집), api/ (대화할 때 설명문)
 */
import { AppError, ErrCode } from '../common/errors.js'
import { newId } from '../common/ids.js'
import { personasStore, getActiveUser } from '../storage/storage.js'
import { clearHistory } from '../memory/memory.js'
import { validatePersona, emptyPersona, SCHEMA_VERSION } from './schema.js'
import { buildPersonaPrompt, buildBaselinePrompt } from './prompt.js'
import { generateFromSearch, generateFromText } from './generate.js'
import yunseo from '../assets/personas/yunseo.json'
import hangyeol from '../assets/personas/hangyeol.json'

export { validatePersona, emptyPersona, SCHEMA_VERSION, buildPersonaPrompt, buildBaselinePrompt }

/** @returns {Promise<Array<object>>} 최근에 바뀐 순 */
export function listPersonas() {
  return personasStore.list()
}

/** @returns {Promise<object|null>} 저장 기록 (페르소나 JSON은 .persona) */
export function getPersona(id) {
  return personasStore.get(id)
}

/**
 * 저장 (새로 만들기 / 고치기). 형식이 틀리면 AppError(INVALID_ARG)를 던지고 저장하지 않는다.
 * @param {object} persona
 * @param {{id?: string, origin?: string, sources?: Array, generation?: object}} [opts]  id가 있으면 그 캐릭터를 덮어쓴다
 * @returns {Promise<object>} 저장된 기록
 */
export async function savePersona(persona, { id, origin = 'form', sources, generation } = {}) {
  const check = validatePersona(persona)
  if (!check.ok) throw new AppError(ErrCode.INVALID_ARG, check.errors.join(', '))
  const prev = id ? await personasStore.get(id) : null
  const gen = generation ?? prev?.generation
  return personasStore.put({
    id: id || newId('char'),
    persona,
    origin: prev?.origin || origin,
    sources: sources ?? prev?.sources ?? [],
    ...(gen ? { generation: gen } : {}),
    createdAt: prev?.createdAt || Date.now(),
  })
}

/** 캐릭터와 그 대화 기록까지 삭제 */
export async function deletePersona(id) {
  await personasStore.remove(id)
  await clearHistory(id)
}

/** 파일로 내보낼 JSON 문자열 (페르소나 JSON만) */
export function exportPersonaJson(record) {
  return JSON.stringify(record.persona, null, 2)
}

/** 파일에서 가져오기. 항상 새 캐릭터로 저장한다. */
export async function importPersonaJson(text) {
  let obj
  try {
    obj = JSON.parse(text)
  } catch (e) {
    throw new AppError(ErrCode.PARSE, 'JSON 파일이 아닙니다', e)
  }
  return savePersona(obj, { origin: 'import' })
}

/**
 * 검색으로 만들기 + 저장 (generate.js 설명 참고)
 * config 로 쓸 회사를 고른다 (생략하면 지금 고른 회사). crossCheck 로 다른 회사들도 같이 조사시켜 교차 검증한다.
 */
export async function createPersonaFromSearch({ name, source, keywords, onProgress, signal, config, crossCheck }) {
  const { persona, sources, generation } = await generateFromSearch({ name, source, keywords, onProgress, signal, config, crossCheck })
  onProgress?.({ percent: 95, step: '저장 중' })
  const rec = await savePersona(persona, { origin: 'search', sources, generation })
  onProgress?.({ percent: 100, step: '완료' })
  return rec
}

/** 설정 글로 만들기 + 저장. config 로 쓸 회사를, crossCheck 로 같이 추론할 회사들을 고른다 */
export async function createPersonaFromText({ name, source, text, onProgress, signal, config, crossCheck }) {
  const { persona, generation } = await generateFromText({ name, source, text, onProgress, signal, config, crossCheck })
  onProgress?.({ percent: 95, step: '저장 중' })
  const rec = await savePersona(persona, { origin: 'text', generation })
  onProgress?.({ percent: 100, step: '완료' })
  return rec
}

/**
 * 샘플 캐릭터 (모두 자체 창작). 새 샘플은 여기에 추가한다.
 *   onlyIfEmpty: 캐릭터가 하나도 없을 때만 넣는다 (윤서: 처음부터 있던 규칙 그대로)
 */
const SAMPLES = [
  { id: 'yunseo', persona: yunseo, onlyIfEmpty: true },
  { id: 'hangyeol', persona: hangyeol },
]

/**
 * 샘플 캐릭터 넣기. 샘플마다 이 브라우저(사용자별)에서 한 번만 넣는다 → 지워도 다시 안 생긴다.
 * 넣은 샘플 id 목록을 기억해서, 나중에 추가된 샘플은 이미 쓰던 사람에게도 한 번 들어간다.
 * 이미 있는 샘플은 덮어쓰지 않는다 (사용자가 고쳤을 수 있으므로).
 */
export async function ensureSamples() {
  const flag = `ost3.samplesSeeded.${getActiveUser() || 'guest'}`
  let seeded = []
  try {
    const raw = globalThis.localStorage?.getItem(flag)
    // 예전 값 '1' = 윤서만 넣었던 때
    seeded = raw === '1' ? ['yunseo'] : JSON.parse(raw || '[]')
    if (!Array.isArray(seeded)) seeded = []
  } catch {
    seeded = []
  }
  const todo = SAMPLES.filter((s) => !seeded.includes(s.id))
  if (!todo.length) return
  const empty = (await personasStore.list()).length === 0 // 샘플을 넣기 전에 한 번만 본다
  for (const s of todo) {
    if (!(await personasStore.get(s.id)) && (!s.onlyIfEmpty || empty)) {
      await savePersona(s.persona, { id: s.id, origin: 'sample' })
    }
    seeded.push(s.id)
  }
  try {
    globalThis.localStorage?.setItem(flag, JSON.stringify(seeded))
  } catch {
    /* 무시 */
  }
}
