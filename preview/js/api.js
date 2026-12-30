/*
 * Real backend client. Same-origin fetch to the Next.js /api/* routes.
 *
 *  - Authentication is the backend's HTTP-only session cookie. JavaScript never sees it, and nothing
 *    about the session (token, password, CSRF token) is ever written to localStorage/sessionStorage.
 *  - The CSRF token comes from GET /api/auth/me and lives only in this variable. It is sent as the
 *    X-CSRF-Token header on every write, exactly as the backend requires.
 *  - Errors are normalised from the backend's { error: { code, message, problems? } } shape. Nothing
 *    here fabricates a success: a network failure or a non-2xx response is always reported as a failure.
 */
(function () {
  const UL = (window.UL = window.UL || {});
  let csrf = null;

  /** @returns {Promise<{ok:boolean,status:number,data:any,error:{code:string,message:string,problems:Array}|null}>} */
  async function call(method, path, body) {
    const headers = { Accept: 'application/json' };
    const opts = { method, credentials: 'same-origin', headers, cache: 'no-store' };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
    // Bound read waits, including the response body. Do not abort mutations here.
    const controller = method === 'GET' ? new AbortController() : null;
    if (controller) opts.signal = controller.signal;
    const timeout = controller ? setTimeout(() => controller.abort(), 12000) : null;
    let res, data = null;
    try {
      res = await fetch(path, opts);
      try { data = await res.json(); }
      catch (err) { if (controller?.signal.aborted) throw err; }
    } catch (err) {
      const timedOut = controller?.signal.aborted;
      return { ok: false, status: 0, data: null, error: { code: timedOut ? 'timeout' : 'network', message: timedOut ? 'The server took too long to respond. Please try again.' : 'We couldn’t reach the server. Check your connection and try again.', problems: [] } };
    } finally {
      if (timeout !== null) clearTimeout(timeout);
    }
    if (res.ok) return { ok: true, status: res.status, data, error: null };
    const e = (data && data.error) || {};
    const problems = Array.isArray(e.problems)
      ? e.problems.filter(p => typeof p?.field === 'string' && typeof p.reason === 'string') : [];
    return { ok: false, status: res.status, retryAfterSec: Number(res.headers.get('Retry-After')) || 0, data,
      error: {
        code: typeof e.code === 'string' && e.code ? e.code : 'error',
        message: typeof e.message === 'string' && e.message.trim() ? e.message : 'Something went wrong. Please try again.',
        problems,
      } };
  }

  UL.net = {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b === undefined ? {} : b),
    patch: (p, b) => call('PATCH', p, b),
    del: (p) => call('DELETE', p),
    setCsrf(t) { csrf = t || null; },
    hasCsrf: () => !!csrf,
  };

  /** Turns a backend error's `problems` ([{field, reason}]) into { field: message } for UL.showErrors. `labels` maps API field -> form field + label. */
  UL.problemsToErrors = (err, labels) => {
    const out = {};
    ((err && err.problems) || []).forEach((p) => {
      const l = p && labels && labels[p.field];
      if (l && !out[l[0]]) out[l[0]] = `${l[1]} ${p.reason}.`.replace(/\.\.$/, '.');
    });
    return out;
  };
})();
