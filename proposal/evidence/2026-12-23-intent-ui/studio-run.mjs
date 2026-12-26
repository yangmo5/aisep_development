import { request as httpRequest } from 'node:http'
import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { answerBody, currentCard } from '../../../code/studio-prototype/src/kernel-client.mjs'
import { limitProjectTitle } from '../../../code/agent-v1/ui/shared/project-title.js'
import {
  assertLocalPath, dataRoot, fail, liveStudio, log, origin, readJson, root, safeCode, saveJson,
} from './studio-launch.mjs'
import { archiveRequest, projectIdPattern, runDirectories } from './studio-archive.mjs'

const taskFile = join(import.meta.dirname, 'studio-tasks.md')
const projectPath = id => '/api/projects/' + id + '/requirement-space'
const slug = /^[a-z][a-z0-9-]*$/
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const now = () => new Date().toISOString()

export function parseTasks(text) {
  const tasks = new Map()
  for (const raw of text.split(/\r?\n/)) {
    const row = raw.trim()
    if (!row.startsWith('|') || /^\|\s*(?:---|代号\s*\|)/.test(row)) continue
    const cells = row.slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
    const [id, original] = cells
    if (!row.endsWith('|') || cells.length !== 3 || !slug.test(id) || !original || tasks.has(id)) throw fail('TASK_ROW_INVALID')
    tasks.set(id, original)
  }
  if (!tasks.size) throw fail('TASKS_EMPTY')
  return tasks
}

export function resolveExplicitAnswers(card, input) {
  const questions = card?.questions
  if (!Array.isArray(questions) || !questions.length) throw fail('STALE_CARD')
  const mapped = Array.isArray(input)
    ? Object.fromEntries(questions.map(({ id }, i) => [id, input[i]]))
    : input
  if (!mapped || typeof mapped !== 'object' ||
      (Array.isArray(input) ? input.length : Object.keys(mapped).length) !== questions.length) throw fail('ANSWER_COUNT')
  return questions.map(({ id }) => {
    const text = Object.hasOwn(mapped, id) ? mapped[id] : null
    if (typeof text !== 'string' || !text.trim() || /^(?:first|recommended?|recommendation|auto|default|默认|推荐)$/iu.test(text.trim())) {
      throw fail('EXPLICIT_ANSWER_REQUIRED')
    }
    return { questionId: id, text }
  })
}

// Studio can take several minutes before sending headers. Use one socket with
// one explicit deadline. Never follow a redirect or replay a failed POST.
export async function localPost(path, body, send = httpRequest) {
  if (!path.startsWith('/api/projects')) throw fail('INVALID_STUDIO_PATH')
  const bytes = Buffer.from(JSON.stringify(body))
  const response = await new Promise((accept, reject) => {
    const req = send(origin + path, {
      method: 'POST', agent: false, signal: AbortSignal.timeout(1_200_000),
      headers: { 'content-type': 'application/json', 'content-length': bytes.length },
    }, accept)
    req.once('error', reject)
    req.end(bytes)
  })
  const chunks = []
  for await (const chunk of response) chunks.push(chunk)
  return new Response(Buffer.concat(chunks), { status: response.statusCode, headers: response.headers })
}

async function studioRequest(path, { body } = {}) {
  if (body) await liveStudio()
  const response = body ? await localPost(path, body) : await fetch(origin + path, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
  })
  if (!response.headers.get('content-type')?.startsWith('application/json')) throw fail('UNEXPECTED_HTTP_BODY')
  const value = await response.json()
  if (!response.ok) {
    const code = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value.error) ? value.error.toUpperCase() : 'HTTP_ERROR'
    throw Object.assign(fail(code), { status: response.status })
  }
  return value
}

const exception = error => ({
  code: safeCode(error),
  ...(Number.isInteger(error.status) && { status: error.status }),
})

function projectIds(list) {
  if (!Array.isArray(list.projects) || list.projects.some(p => !projectIdPattern.test(p.id) || p.trialBackend !== 'kernel')) {
    throw fail('PROJECT_LIST_INVALID')
  }
  return list.projects.map(p => p.id)
}

function recordedRequests(directory) {
  try {
    return readdirSync(assertLocalPath(join(directory, 'requests'))).filter(id => uuid.test(id))
      .map(id => requestRecord(directory, id)).sort((a, b) => a.intent.at.localeCompare(b.intent.at))
  } catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

function requestRecord(directory, requestId) {
  const folder = join(directory, 'requests', requestId)
  const intent = readJson(join(folder, 'intent.json'))
  if (intent?.requestId !== requestId) throw fail('REQUEST_RECORD_INVALID')
  return { folder, intent, result: readJson(join(folder, 'result.json')) }
}

function summarizeCard(card) {
  if (!card) return undefined
  return {
    requestId: card.requestId, hash: card.hash ?? card.questionnaireHash,
    questions: card.questions.map(({ id, text, options, recommendation }) => ({
      id, text, options: options.map(({ text }) => text),
      ...(recommendation && { recommendation: { kind: recommendation.kind, reason: recommendation.reason } }),
    })),
  }
}

export function makeRunner({ api, tasks, archiveRoot, dataRoot: data, progressRoot, source }) {
  const paths = id => {
    if (!slug.test(id) || !tasks.has(id)) throw fail('TASK_UNKNOWN')
    const directory = assertLocalPath(join(archiveRoot, id))
    return { id, directory, text: tasks.get(id), logFile: join(progressRoot, 'studio-progress-' + id + '.jsonl') }
  }
  const at = (context, name) => join(context.directory, name)
  function projectId(context) {
    const id = readJson(at(context, 'project.json'))?.projectId
    if (id !== undefined && !projectIdPattern.test(id)) throw fail('INVALID_PROJECT_ID')
    if (id) assertLocalPath(join(data, 'projects', id))
    return id
  }
  async function writeOperation(context, file, intent, action) {
    saveJson(file, intent, { exclusive: true })
    log(context.logFile, { event: 'sending', requestId: intent.requestId, kind: intent.kind, projectId: intent.projectId, pid: process.pid, studioPid: source?.pid })
    let result
    try { result = { state: 'confirmed', observation: await action() } }
    catch (error) { result = { state: Number.isInteger(error.status) ? 'failed' : 'unknown', failure: exception(error) } }
    saveJson(join(file, '..', 'result.json'), { ...result, at: now() })
    log(context.logFile, { event: result.state, requestId: intent.requestId, ...result.failure, projectId: result.observation?.projectId ?? intent.projectId })
    return result
  }
  async function submit(context, id, body, turns, kind, answerKey) {
    const requestId = randomUUID()
    const folder = at(context, 'requests/' + requestId)
    const intent = {
      requestId, projectId: id, kind, at: now(), answerKey, body: { requestId, ...body },
      baselineDirectories: runDirectories(data, id), baselineTurns: turns.map(t => t.requestId),
      studio: source && { id: source.id, pid: source.pid, source: source.source },
    }
    await writeOperation(context, join(folder, 'intent.json'), intent, async () => {
      const { turn } = await api(projectPath(id) + '/conversation', { body: intent.body })
      if (turn?.requestId !== requestId || typeof turn.status !== 'string') throw fail('TURN_RESPONSE_INVALID')
      return { status: turn.status }
    })
  }
  async function inspectCase(caseId) {
    const context = paths(caseId)
    const id = projectId(context)
    if (!id) {
      const creation = readJson(at(context, 'creation/intent.json'))
      if (!creation) return { caseId, status: 'not-started' }
      const candidates = projectIds(await api('/api/projects')).filter(candidate => !creation.baselineProjects.includes(candidate))
      const state = {
        caseId, status: 'creation-unconfirmed', requestId: creation.requestId, candidateProjectIds: candidates,
        creation: readJson(at(context, 'creation/result.json')),
      }
      saveJson(at(context, 'receipt.json'), state)
      return state
    }
    const base = projectPath(id)
    const [{ turns }, { kernel }, { projects }] = await Promise.all([
      api(base + '/conversation'), api(base + '/workbench'), api('/api/projects'),
    ])
    if (!Array.isArray(turns) || !kernel) throw fail('PROJECT_RESPONSE_INVALID')
    const requests = []
    const records = recordedRequests(context.directory)
    for (const [index, { folder, intent, result }] of records.entries()) {
      if (id !== intent.projectId) throw fail('REQUEST_PROJECT_MISMATCH')
      const nextIntent = records[index + 1]?.intent
      const turn = turns.find(t => t.requestId === intent.requestId)
      const progress = turn ? { running: false, steps: turn.workSteps } :
        await api(base + '/conversation?progress=' + intent.requestId)
      const snapshot = [kernel.preview, kernel.current, ...(kernel.history ?? [])].find(spec => spec?.request === intent.requestId)
      const otherTurns = turns.some(t => t !== turn && !intent.baselineTurns.includes(t.requestId) &&
        (!nextIntent || nextIntent.baselineTurns.includes(t.requestId)))
      const evidence = archiveRequest({ directory: folder, dataRoot: data, intent, result, turn, progress, snapshot, otherTurns,
        nextDirectories: nextIntent?.baselineDirectories })
      const status = turn?.status ?? (progress.running ? 'running' : result?.state === 'failed' ? 'failed' : 'unconfirmed')
      const record = {
        checkedAt: now(), kind: intent.kind, requestId: intent.requestId, status, steps: progress.steps,
        ...(intent.kind === 'answer' && { simulatedAnswer: true }),
        ...evidence, ...(result?.failure && { failure: result.failure }),
      }
      saveJson(join(folder, 'inspection.json'), record)
      log(context.logFile, { event: 'inspected', projectId: id, ...record })
      requests.push(record)
    }
    const overview = {
      caseId, projectId: id, title: projects.find(project => project.id === id)?.title,
      status: requests.at(-1)?.status ?? 'initial-not-sent', currentVersion: kernel.current?.number,
      card: summarizeCard(currentCard(turns)), requests,
      evidence: context.directory, trialOnly: true,
    }
    saveJson(at(context, 'receipt.json'), overview)
    return overview
  }
  async function withCase(caseId, action) {
    const context = paths(caseId)
    mkdirSync(context.directory, { recursive: true })
    const lock = at(context, 'operation.lock')
    saveJson(lock, { pid: process.pid, at: now() }, { exclusive: true })
    try { return await action(context) } finally { unlinkSync(lock) }
  }
  async function newCase(caseId) {
    return withCase(caseId, async context => {
      if (readJson(at(context, 'creation/intent.json'))) return inspectCase(caseId)
      const baselineProjects = projectIds(await api('/api/projects'))
      const body = { title: limitProjectTitle(context.text), titleSource: 'opening' }
      const intent = { at: now(), requestId: randomUUID(), kind: 'create', baselineProjects, body }
      const created = await writeOperation(context, at(context, 'creation/intent.json'), intent, async () => {
        const { project } = await api('/api/projects', { body })
        if (!projectIdPattern.test(project?.id) || project.trialBackend !== 'kernel' || baselineProjects.includes(project.id)) {
          throw fail('PROJECT_CREATE_RESPONSE_INVALID')
        }
        assertLocalPath(join(data, 'projects', project.id))
        saveJson(at(context, 'project.json'), { projectId: project.id, trialBackend: 'kernel', creationId: intent.requestId }, { exclusive: true })
        return { projectId: project.id }
      })
      if (created.state !== 'confirmed') return inspectCase(caseId)
      const id = created.observation.projectId
      await submit(context, id, { text: context.text }, [], 'opening')
      return inspectCase(caseId)
    })
  }
  async function answerCase(caseId, cardId, values) {
    return withCase(caseId, async context => {
      const id = projectId(context)
      if (!id) throw fail('PROJECT_UNBOUND')
      const { turns } = await api(projectPath(id) + '/conversation')
      const turn = turns.find(t => (t.result?.intake ?? t.result?.clarification)?.requestId === cardId)
      const card = turn?.result.intake ?? turn?.result.clarification
      const answers = resolveExplicitAnswers(card, values)
      const body = { ...answerBody(card, Object.fromEntries(answers.map(a => [a.questionId, a.text]))), answers }
      const answerKey = createHash('sha256').update(JSON.stringify(body)).digest('hex')
      const previous = recordedRequests(context.directory)
      if (previous.some(r => r.intent.answerKey === answerKey)) return inspectCase(caseId)
      if (currentCard(turns)?.requestId !== cardId) throw fail('STALE_CARD')
      if (previous.some(r => r.result?.state !== 'failed' && !turns.some(t => t.requestId === r.intent.requestId))) {
        throw fail('PRIOR_REQUEST_UNRESOLVED')
      }
      await submit(context, id, body, turns, 'answer', answerKey)
      return inspectCase(caseId)
    })
  }
  return { newCase, inspectCase, answerCase }
}

async function main([command, caseId, ...args]) {
  const tasks = parseTasks(readFileSync(taskFile, 'utf8'))
  if (command === 'prepare' && !caseId) return { tasks: [...tasks.keys()], studio: origin }
  if (!tasks.has(caseId)) throw fail('TASK_UNKNOWN')
  let answers
  if (command === 'answer' && args[0] === '--card' && args[1] && args.length > 2) {
    answers = args[2] === '--answers-json' && args.length === 4 ? JSON.parse(args[3]) : args.slice(2)
  } else if (!['new', 'inspect'].includes(command) || args.length) throw fail('USE_NEW_INSPECT_OR_EXPLICIT_ANSWER')
  const instance = await liveStudio()
  const runner = makeRunner({
    api: studioRequest, tasks, dataRoot, source: instance,
    archiveRoot: join(import.meta.dirname, 'studio'), progressRoot: join(import.meta.dirname, 'studio', 'logs'),
  })
  if (command === 'new') return runner.newCase(caseId)
  if (command === 'inspect') return runner.inspectCase(caseId)
  return runner.answerCase(caseId, args[1], answers)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(JSON.stringify({ error: exception(error) }))
    process.exitCode = 1
  })
}
