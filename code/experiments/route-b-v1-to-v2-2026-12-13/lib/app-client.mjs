// Deterministic HTTP client for a generated AISEP forum application. It never
// modifies generated sources: every operation is discovered from the adopted
// application profile and exercised through the declared transport contract.
import fs from 'node:fs';
import path from 'node:path';

const CSRF_HEADERS = ['x-csrf-token', 'x-csrf', 'x-xsrf-token'];

export function readDevelopmentInput(projectDir) {
  const file = path.join(projectDir, 'development', 'development-input.json');
  if (!fs.existsSync(file)) return null;
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  const input = stored?.input ?? stored;
  return input?.applicationProfile ? {stored, input, profile: input.applicationProfile} : null;
}

function tokens(value) {
  return String(value ?? '').toLowerCase().replace(/^(?:action|query)\./u, '').split(/[^a-z0-9]+/u).filter(Boolean).sort();
}

/** Exact contract lookup with a deterministic token-equivalence fallback. */
export function findOperation(contract, operationId) {
  const operations = contract?.http?.operations ?? [];
  const exact = operations.find(item => item.operationId === operationId);
  if (exact) return exact;
  const wanted = tokens(operationId);
  const exactTokens = operations.find(item => {
    const actual = tokens(item.operationId);
    return actual.length === wanted.length && wanted.every(token => actual.includes(token));
  });
  if (exactTokens) return exactTokens;
  // A new operation must carry the candidate namespace prefix, so the wanted token
  // sequence is matched as the exact suffix of the declared one.
  return operations.find(item => {
    const actual = tokens(item.operationId);
    if (actual.length < wanted.length) return false;
    return wanted.every((token, index) => actual[actual.length - wanted.length + index] === token);
  }) ?? null;
}

/** Map semantic values onto a declared request schema by their leaf name. */
export function inputFor(operation, values) {
  const schema = operation?.requestSchema ?? {};
  const keys = schema.required ?? Object.keys(schema.properties ?? {});
  const out = {};
  for (const key of keys) {
    const leaf = String(key).split('.').pop().toLowerCase();
    const name = Object.keys(values).find(candidate => candidate.toLowerCase() === leaf);
    if (name === undefined) {
      throw Object.assign(new Error(`The application contract requires ${key}, which the caller does not declare.`),
        {code: 'APP_CONTRACT_DRIFT'});
    }
    out[key] = values[name];
  }
  return out;
}

export function loginPath(contract) {
  const routes = contract?.http?.transportRoutes ?? [];
  return routes.find(item => /\/auth\/login$/u.test(item.path))?.path ?? '/auth/login';
}

export function publicWebIncludes(contract) {
  return contract?.http?.publicWeb?.bodyIncludes ?? null;
}

export function createAppClient({baseUrl, contract, label = 'app'}) {
  const cookies = new Map();
  let csrf = null;
  let principal = null;
  const headerName = CSRF_HEADERS[0];

  const cookieHeader = () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  function absorbCookies(response) {
    const raw = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const entry of raw) {
      const [pair] = String(entry).split(';');
      const index = pair.indexOf('=');
      if (index > 0) cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
  }

  async function request(method, pathname, {body, timeoutMs = 30_000, csrfRequired = false} = {}) {
    const headers = {'Accept': 'application/json'};
    const cookie = cookieHeader();
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (csrfRequired && csrf) headers[headerName] = csrf;
    const response = await fetch(baseUrl + pathname, {method, headers,
      ...(body === undefined ? {} : {body: JSON.stringify(body)}), signal: AbortSignal.timeout(timeoutMs)});
    absorbCookies(response);
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
    return {status: response.status, json, text};
  }

  async function login(username, password) {
    const result = await request('POST', loginPath(contract), {body: {username, password}});
    if (result.status !== 200 || !result.json?.principal) {
      throw Object.assign(new Error(`Login failed for ${username}: ${result.status} ${result.text.slice(0, 200)}`),
        {code: 'APP_LOGIN_FAILED'});
    }
    principal = result.json.principal;
    csrf = result.json.csrfToken ?? null;
    return principal;
  }

  function operation(operationId) {
    const declared = findOperation(contract, operationId);
    if (!declared) throw Object.assign(new Error(`The application contract has no operation for ${operationId}.`),
      {code: 'APP_OPERATION_UNKNOWN'});
    return declared;
  }

  async function command(operationId, body, {timeoutMs} = {}) {
    const declared = operation(operationId);
    return request(declared.method ?? 'POST', declared.path, {body, csrfRequired: true,
      ...(timeoutMs ? {timeoutMs} : {})});
  }

  async function query(operationId, params = {}, {timeoutMs} = {}) {
    const declared = operation(operationId);
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, String(value));
    const suffix = search.toString() ? `?${search}` : '';
    return request(declared.method ?? 'GET', declared.path + suffix, {...(timeoutMs ? {timeoutMs} : {})});
  }

  return {label, baseUrl, contract, login, command, query, request,
    get principal() { return principal; }, get csrf() { return csrf; }, get cookies() { return [...cookies]; },
    reset() { cookies.clear(); csrf = null; principal = null; }};
}

/** Ask the application which declared operations exist, in contract order. */
export function operationIds(contract) {
  return (contract?.http?.operations ?? []).map(item => item.operationId);
}
