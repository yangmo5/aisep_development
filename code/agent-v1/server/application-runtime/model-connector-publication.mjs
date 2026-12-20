// Trusted byte-only maintenance helper; importing it never publishes or reads model configuration.
import fs from 'node:fs';
import {createApplicationDependencyPublication} from '../engine2/application-dependency-registry.mjs';

export function createModelConnectorPublication() {
  const publication=createApplicationDependencyPublication({
    id:'aisep-model-connector',version:'1.0.0',entryPoints:['index.mjs'],builtins:['node:buffer','node:net'],
    files:[
      {path:'index.mjs',role:'module',content:fs.readFileSync(new URL('./model-connector.mjs',import.meta.url))},
      {path:'NOTICE.txt',role:'license',content:fs.readFileSync(new URL('./model-connector-NOTICE.txt',import.meta.url))},
    ],
    licenses:[{path:'NOTICE.txt',appliesTo:['index.mjs']}],dataReferences:[],
  });
  const pin=Object.freeze({id:publication.manifest.id,version:publication.manifest.version,
    manifestHash:publication.manifestHash,mount:'vendor/aisep-model-connector'});
  return {publication,pin};
}
export function getModelConnectorDependencyPin() {
  return createModelConnectorPublication().pin;
}

