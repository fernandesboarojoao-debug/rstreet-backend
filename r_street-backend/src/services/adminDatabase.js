const READ_TIMEOUT_MS = 15000;
const WRITE_TIMEOUT_MS = 45000;
const PAGE_SIZE = 400;
const MAX_ROWS = 20000;

function requestError(message, status = 503) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

async function withDeadline(timeoutMs, parentSignal, action, writing = false) {
  const controller = new AbortController();
  const signal = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal;
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(requestError(writing
      ? 'A confirmacao demorou. A alteracao pode ter sido recebida. Atualize os dados e confira antes de repetir.'
      : 'A consulta demorou. Tente atualizar a lista novamente.', 504));
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (signal.aborted) return await aborted;
    return await Promise.race([action(signal), aborted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

function createAdminDatabase({ url, key, fetchImpl = (...args) => fetch(...args),
  readTimeoutMs = READ_TIMEOUT_MS, writeTimeoutMs = WRITE_TIMEOUT_MS, maxRows = MAX_ROWS } = {}) {
  async function readResponse(resource, options, signal) {
    signal.throwIfAborted();
    const response = await fetchImpl(`${url}/rest/v1${resource}`, {
      ...options, signal, redirect: 'error',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
        Prefer: 'return=representation', ...(options.headers || {}) },
    });
    const text = await response.text();
    signal.throwIfAborted();
    if (!response.ok) throw new Error(text);
    return { data: text ? JSON.parse(text) : null, range: response.headers?.get('Content-Range') };
  }

  async function readAll(resource, options, signal) {
    const parsed = new URL(resource, 'https://admin.invalid');
    const params = parsed.searchParams;
    const order = params.get('order') || 'id.asc';
    params.set('order', /(^|,)id\.(asc|desc)(,|$)/.test(order) ? order : `${order},id.asc`);
    params.set('limit', String(PAGE_SIZE));
    const rows = [], ids = new Set();
    let total = null;
    for (;;) {
      params.set('offset', String(rows.length));
      const { data, range } = await readResponse(`${parsed.pathname}?${params}`, {
        ...options, headers: { ...(options.headers || {}), Prefer: 'return=representation,count=exact' },
      }, signal);
      if (!Array.isArray(data)) throw requestError('Resposta de lista invalida. Tente atualizar novamente.');
      const match = /^(?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(range || '');
      if (!match) throw requestError('Nao foi possivel confirmar a lista completa. Tente atualizar novamente.');
      const count = Number(match[3]);
      if (!Number.isSafeInteger(count) || count > maxRows) throw requestError('A lista excede o limite desta consulta. Nenhum resultado parcial foi retornado.');
      if (total !== null && count !== total) throw requestError('A lista mudou durante a consulta. Atualize novamente.', 409);
      total = count;
      if (!data.length) {
        if (total === 0 && rows.length === 0) return [];
        throw requestError('A lista retornou incompleta. Tente atualizar novamente.');
      }
      if (Number(match[1]) !== rows.length || Number(match[2]) !== rows.length + data.length - 1 || data.length > PAGE_SIZE)
        throw requestError('A paginacao retornou uma lista inconsistente. Atualize novamente.');
      for (const row of data) {
        const id = Number(row?.id);
        if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id))
          throw requestError('A lista mudou durante a consulta. Atualize novamente.', 409);
        ids.add(id); rows.push(row);
      }
      if (rows.length > total || rows.length > maxRows) throw requestError('Resposta de lista inconsistente.');
      if (rows.length === total) return rows;
    }
  }

  return async function request(resource, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const params = new URL(resource, 'https://admin.invalid').searchParams;
    const paginate = method === 'GET' && !params.has('limit') && !params.has('offset');
    return withDeadline(method === 'GET' ? readTimeoutMs : writeTimeoutMs, options.signal,
      async signal => paginate ? readAll(resource, options, signal) : (await readResponse(resource, options, signal)).data,
      method !== 'GET');
  };
}

module.exports = { createAdminDatabase, withDeadline, READ_TIMEOUT_MS, WRITE_TIMEOUT_MS };
