import {execFile} from 'node:child_process';
import path from 'node:path';

// execFile observes ChildProcess errors, but a Windows stdio Socket can emit its
// own error before completion. Keep that failure inside this generated call.
export function createGeneratedProcessExecutor(execFileImpl = execFile) {
  return (file, args, options) => new Promise((resolve, reject) => {
    let child, settled = false;
    const complete = (error, stdout, stderr) => {
      if (settled) return;
      settled = true;
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else resolve({stdout, stderr});
    };
    const streamFailed = error => {
      if (settled) return;
      settled = true;
      try {child.kill();}
      catch (terminationError) {
        if (error.cause === undefined) error.cause = terminationError;
      }
      reject(error);
    };
    try {
      // CreateProcess rejects long Windows cwd strings before the child starts.
      // Keep canonical archive paths and all other invocation options unchanged.
      const childOptions = process.platform === 'win32' && typeof options?.cwd === 'string'
        ? {...options, cwd: path.toNamespacedPath(options.cwd)} : options;
      child = execFileImpl(file, args, childOptions, complete);
      for (const stream of new Set([child.stdin, child.stdout, child.stderr, ...(child.stdio ?? [])])) {
        if (typeof stream?.on === 'function') stream.on('error', streamFailed);
      }
    } catch (error) {complete(error);}
  });
}
