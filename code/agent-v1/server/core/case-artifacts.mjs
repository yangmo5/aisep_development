// File presence selects an optional reader. Only the original reader can
// validate a case registration or its operational evidence.
import fs from 'node:fs';
import path from 'node:path';

export const OPERATIONAL_RUNTIME_FILE = 'operational-runtime.json';
export const FULLCASE_RUNTIME_FILE = 'fullcase-runtime.json';
export const isFullcaseProject = directory => fs.existsSync(path.join(directory,'.aisep/fullcase-requirements/source.json'));
export const needsFullcaseConversation = directory => isFullcaseProject(directory) ||
  fs.existsSync(path.join(directory,'.aisep/fullcase-requirements/pending-adoption.json'));

const present = (directory,name) => Boolean(fs.lstatSync(path.join(directory,name),{throwIfNoEntry:false}));
export function runtimeReadersReady(directory,readers) {
  return (Boolean(readers.fullcase) || !present(directory,FULLCASE_RUNTIME_FILE)) &&
    (Boolean(readers.operational) || !present(directory,OPERATIONAL_RUNTIME_FILE));
}

export async function loadRuntimeReaders(directory) {
  const readers = {};
  if (present(directory,FULLCASE_RUNTIME_FILE)) {
    readers.fullcase = (await import('./fullcase-runtime-evidence.mjs')).readFullcaseRuntimeEvidence;
  }
  if (present(directory,OPERATIONAL_RUNTIME_FILE)) {
    readers.operational = (await import('./operational-runtime-evidence.mjs')).readOperationalRuntimeEvidence;
  }
  return readers;
}
