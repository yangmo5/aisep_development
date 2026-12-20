// Pure finite replay only. The worker has no deployment or approval capabilities.
import {parentPort, workerData} from 'node:worker_threads';
import {computeImplementationManifest} from '../requirements/identity.mjs';
import {requirementsReleaseReplayKey, verifyRequirementsRelease} from '../requirements/space/requirements-release.mjs';

function assertImplementation(actual, expected, message) {
  if (actual !== expected) throw Object.assign(new Error(message), {code:'RELEASE_REPLAY_IMPLEMENTATION_CHANGED'});
}

try {
  const implementationHash = computeImplementationManifest().hash;
  assertImplementation(implementationHash, workerData.implementationHash, 'The requirements validator changed before replay.');
  const results = workerData.requests.map(({key, bundle, options}) => {
    if (requirementsReleaseReplayKey(bundle, options, implementationHash) !== key) throw new Error('Release replay content does not match its request.');
    return {key, result:verifyRequirementsRelease(bundle, options)};
  });
  assertImplementation(computeImplementationManifest().hash, implementationHash, 'The requirements validator changed during replay.');
  parentPort.postMessage({implementationHash, results});
} catch (error) {
  parentPort.postMessage({error:{code:error.code ?? 'RELEASE_REPLAY_FAILED', message:error.message}});
} finally {parentPort.close();}
