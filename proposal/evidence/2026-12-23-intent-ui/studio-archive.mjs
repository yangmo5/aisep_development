import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assertLocalPath, readJson, saveJson } from './studio-launch.mjs'

export const projectIdPattern = /^p_\d{8}_[a-f0-9]{6}$/
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const rawPath = /^raw\/\d{2}\.txt$/
const sensitive = /(?:\bsk-[a-z0-9_-]{12,}|\bBearer\s+[a-z0-9_.-]{12,}|DEEPSEEK_API_KEY\s*[:=]|<\s*\/?think(?:ing)?\b|"(?:reasoning_content|reasoningContent|chainOfThought)"\s*:)/iu
const privateKey = /^(?:api[-_]?key|authorization|password|secret|session(?:Id)?|credentials|modelConfig|payload|prompt|systemPrompt|trace|trajectory|reasoning(?:_content|Content)|chainOfThought)$/i
const turnFields = ['requestId', 'intent', 'text', 'answers', 'intakeRequestId', 'feedbackRequestId',
  'createdAt', 'finishedAt', 'status', 'initial', 'workSteps']
const resultFields = ['productDraft', 'brief', 'removed', 'understanding', 'knowledge', 'intake', 'clarification',
  'message', 'unimplemented', 'verification', 'stageSummary', 'visualReview', 'trialWork', 'title', 'resumedView']
const usageFields = ['mode', 'event', 'level', 'stage', 'group', 'retry', 'call', 'model', 'ms', 'maxTokens',
  'reasoningEffort', 'promptTokens', 'completionTokens', 'reasoningTokens', 'tokens', 'reportedTokens',
  'finish', 'error', 'transport', 'responseFailure', 'status', 'output', 'stop']
const specFields = ['number', 'request', 'contract', 'labels', 'design', 'verification', 'startEvidence']
const files = [
  'product-draft.md', 'contract.json', 'contract-before-alignment.json', 'design.json', 'labels.json',
  'expectation-input.json', 'expectations.json', 'observations-1.json', 'observations-2.json',
  'comparison-1.json', 'comparison.json', 'comparison-rejected.json',
  'ui-check.json', 'ui/index.html', 'ui-before-alignment/ui-check.json', 'ui-before-alignment/ui/index.html',
]

function publicValue(value) {
  if (Array.isArray(value)) return value.map(publicValue)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !privateKey.test(key)).map(([key, item]) => [key, publicValue(item)]))
}

const pick = (value, keys) => Object.fromEntries(keys.filter(key => value && Object.hasOwn(value, key))
  .map(key => [key, publicValue(value[key])]))
const cleanTurn = turn => ({ ...pick(turn, turnFields), result: pick(turn.result, resultFields) })

function list(directory) {
  try { return readdirSync(assertLocalPath(directory), { withFileTypes: true }) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

function read(file) {
  try { return readFileSync(assertLocalPath(file), 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

function output(destination, text, notes) {
  if (text === undefined) return false
  if (sensitive.test(text)) { notes.push({ file: destination.split(/[\\/]/).at(-1), code: 'PRIVATE_CONTENT_WITHHELD' }); return false }
  assertLocalPath(destination)
  mkdirSync(dirname(destination), { recursive: true })
  writeFileSync(destination, text)
  return true
}

function json(destination, data, notes) {
  if (sensitive.test(JSON.stringify(data))) {
    notes.push({ file: destination.split(/[\\/]/).at(-1), code: 'PRIVATE_CONTENT_WITHHELD' })
    return false
  }
  saveJson(destination, data)
  return true
}

export function runDirectories(dataRoot, projectId) {
  if (!projectIdPattern.test(projectId)) throw new Error('INVALID_PROJECT_ID')
  const directory = join(dataRoot, 'projects', projectId, 'kernel')
  return list(directory).filter(entry => entry.isDirectory() && uuid.test(entry.name)).map(entry => entry.name).sort()
}

function archiveUsage(directory, requestId, target, notes) {
  const ledger = read(join(directory, 'usage.jsonl'))
  if (ledger === undefined) return null
  const rows = []
  for (const line of ledger.split('\n').filter(Boolean)) {
    try {
      const entry = JSON.parse(line)
      if (entry.level !== requestId) continue
      const row = pick(entry, usageFields)
      if (sensitive.test(JSON.stringify(row))) {
        notes.push({ code: 'PRIVATE_USAGE_WITHHELD' })
        continue
      }
      if (row.output) {
        const call = String(row.call ?? '').padStart(2, '0')
        if (!rawPath.test(row.output) || (row.call !== undefined && row.output !== 'raw/' + call + '.txt')) {
          delete row.output
          notes.push({ code: 'INVALID_RAW_REFERENCE' })
        } else if (!output(join(target, row.output), read(join(directory, row.output)), notes)) {
          delete row.output
          notes.push({ code: 'RAW_NOT_ARCHIVED', call: row.call })
        }
      }
      rows.push(row)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      notes.push({ code: 'UNREADABLE_USAGE_LINE' })
    }
  }
  if (rows.length) output(join(target, 'usage.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n', notes)
  return rows
}

function archiveGeneration(directory, target, notes) {
  for (const file of files) output(join(target, file), read(join(directory, file)), notes)
  for (const subdirectory of ['', 'ui-before-alignment']) {
    const source = join(directory, subdirectory)
    for (const entry of list(source)) {
      if (!entry.isFile() || !/^(?:(?:[a-z-]+-)?failure(?:-\d+)?|contract-normalization-\d+)\.json$/.test(entry.name)) continue
      const file = join(source, entry.name)
      const destination = join(target, subdirectory, entry.name)
      try {
        json(destination, pick(readJson(file), ['failure', 'error', 'diagnostics', 'retained', 'paths']), notes)
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        notes.push({ file: entry.name, code: 'UNREADABLE_FAILURE' })
      }
    }
  }
}

export function archiveRequest({ directory, dataRoot, intent, turn, progress, result, snapshot, otherTurns, nextDirectories }) {
  const { projectId, requestId, baselineDirectories } = intent
  const project = join(dataRoot, 'projects', projectId, 'kernel')
  const notes = []
  if (turn) json(join(directory, 'turn.json'), cleanTurn(turn), notes)
  if (snapshot?.request === requestId) {
    const spec = pick(snapshot, specFields)
    for (const key of ['contract', 'labels', 'design', 'verification']) {
      if (spec[key] !== undefined) json(join(directory, 'snapshot', key + '.json'), spec[key], notes)
    }
    if (result?.state !== 'confirmed' && !turn) notes.push({ code: 'WORKING_SPEC_WITHOUT_SAVED_TURN' })
  }
  const generation = []
  const usage = []
  for (const id of runDirectories(dataRoot, projectId)) {
    const run = join(project, id)
    const rows = archiveUsage(run, requestId, join(directory, 'model', id), notes)
    if (rows) usage.push(...rows)
    else if (!baselineDirectories.includes(id) && (!nextDirectories || nextDirectories.includes(id))) generation.push(id)
  }
  if (!progress.running) {
    if (generation.length === 1 && !otherTurns) archiveGeneration(join(project, generation[0]), join(directory, 'generation'), notes)
    else if (generation.length > 1 || (generation.length && otherTurns)) {
      notes.push({ code: 'GENERATION_DIRECTORY_AMBIGUOUS', count: generation.length })
    }
  }
  const calls = usage.filter(row => row.event === 'call')
  const known = calls.filter(row => Number.isFinite(row.tokens))
  return {
    meter: {
      modes: [...new Set(usage.map(row => row.mode))],
      calls: calls.length,
      knownTokens: known.length ? known.reduce((sum, row) => sum + row.tokens, 0) : null,
      unknownCalls: calls.length - known.length,
      complete: calls.length > 0 && known.length === calls.length && !progress.running,
    },
    notes,
  }
}
