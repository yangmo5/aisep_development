import { existsSync } from 'node:fs'

// The shared development copy stages code only. Both layouts use the same
// repository evidence without copying it into the source tree.
const repository = new URL('../../../proposal/evidence/', import.meta.url)
const original = new URL('../../../../../proposal/evidence/', import.meta.url)

export function evidenceFile(path) {
  const primary = new URL(path, repository)
  return existsSync(primary) ? primary : new URL(path, original)
}
