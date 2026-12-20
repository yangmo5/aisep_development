/* HTTP 访问层：fetch 封装 + SSE 事件封装。零依赖，仅浏览器内置 API。 */

export class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function readPayload(response) {
  const type = String(response.headers.get('content-type') || '');
  if (type.includes('application/json')) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  try {
    return await response.text();
  } catch {
    return null;
  }
}

function errorMessage(status, payload) {
  if (payload && typeof payload === 'object') {
    if (typeof payload.error === 'string' && payload.error) return payload.error;
    if (typeof payload.message === 'string' && payload.message) return payload.message;
  }
  if (typeof payload === 'string' && payload.trim() && payload.length < 300) return payload.trim();
  if (status === 404) return 'Endpoint not found (HTTP 404)';
  return `Request failed (HTTP ${status})`;
}

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      cache: 'no-store',
      headers: { accept: 'application/json', ...(options.headers || {}) },
      ...options,
    });
  } catch (cause) {
    throw new ApiError('Cannot connect to the local service. Check that the server is running.', 0, null);
  }
  if (!response.ok) {
    const payload = await readPayload(response);
    throw new ApiError(errorMessage(response.status, payload), response.status, payload);
  }
  return response;
}

export const api = {
  async getRequirementInteraction(projectId, {archiveRevision, archiveStateHash} = {}) {
    const endpoint = `/api/projects/${encodeURIComponent(projectId)}/requirement-interaction`;
    const query = archiveRevision !== undefined || archiveStateHash !== undefined
      ? `?archiveRevision=${encodeURIComponent(archiveRevision ?? '')}&archiveStateHash=${encodeURIComponent(archiveStateHash ?? '')}` : '';
    return api.getJson(endpoint + query);
  },
  async getJson(url) {
    const response = await request(url);
    const payload = await readPayload(response);
    if (typeof payload === 'string') {
      try {
        return JSON.parse(payload);
      } catch {
        throw new ApiError('The service returned non-JSON content.', response.status, payload);
      }
    }
    return payload;
  },
  async postJson(url, body = {}, options = {}) {
    const response = await request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...options,
    });
    const payload = await readPayload(response);
    return payload;
  },
  async putJson(url, body = {}, options = {}) {
    const response = await request(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...options,
    });
    return readPayload(response);
  },
  async getText(url) {
    const response = await request(url);
    return response.text();
  },
  rawUrl(path) {
    return String(path || '');
  },
};

/** 简单 SSE 封装：由调用方处理重连与补发。onEvent 收到解析后的 JSON 事件与原始 seq。 */
export class EventStream {
  constructor({ url, onEvent, onOpen, onError }) {
    this.url = url;
    this.onEvent = onEvent;
    this.onOpen = onOpen;
    this.onError = onError;
    this.source = null;
    this.closed = false;
  }

  open() {
    if (this.closed) return;
    this.closeSource();
    let source;
    try {
      source = new EventSource(this.url);
    } catch {
      if (this.onError) this.onError(new Error('Cannot open the event connection.'));
      return;
    }
    this.source = source;
    source.onopen = () => {
      if (this.onOpen) this.onOpen();
    };
    source.onmessage = (event) => {
      if (!event || typeof event.data !== 'string') return;
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (this.onEvent) this.onEvent(payload);
    };
    source.onerror = () => {
      if (this.closed) return;
      if (this.onError) this.onError(new Error('The event connection was interrupted.'));
    };
  }

  closeSource() {
    if (this.source) {
      try {
        this.source.close();
      } catch {
        /* 忽略 */
      }
      this.source = null;
    }
  }

  close() {
    this.closed = true;
    this.closeSource();
  }
}
