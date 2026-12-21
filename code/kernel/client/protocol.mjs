const jsonType = 'application/json; charset=utf-8';
export function send(response, status, value, type = jsonType, policy = "default-src 'none'") {
  response.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': policy, 'Referrer-Policy': 'no-referrer',
  });
  response.end(type === jsonType ? JSON.stringify(value) : value);
}
export function queryArgs(q, params) {
  const input = Object.create(null);
  let id;
  for (const [key, value] of params) {
    const field = q?.input?.find(f => f.id === key);
    if (key === '_id' || (key === 'id' && !field)) {
      id = id === undefined && /^\d+$/u.test(value) ? Number(value) : NaN;
    } else if (key !== 'actorId' || field) {
      if (field?.type === 'boolean' && ['true', 'false'].includes(value)) input[key] = value === 'true';
      else if (field && (field.type === 'integer' || field.type.startsWith('ref(')) && /^-?\d+$/u.test(value)) input[key] = Number(value);
      else input[key] = value;
    }
  }
  return { input, id };
}
