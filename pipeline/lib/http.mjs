import { USER_AGENT } from '../config.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch avec User-Agent, délai maximum et nouvelles tentatives (backoff exponentiel).
 * Ne retente pas les 4xx (sauf 408 et 429).
 */
export async function request(url, { retries = 4, timeoutMs = 90_000, method = 'GET', headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers },
        signal: ctrl.signal,
        redirect: 'follow',
      });
      clearTimeout(timer);
      if (res.ok || res.status === 304) return res;
      const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
      lastErr = new Error(`HTTP ${res.status} ${url}`);
      lastErr.status = res.status;
      if (!retryable) throw lastErr;
      const wait = res.status === 429 ? 60_000 : 2 ** attempt * 1500;
      await sleep(wait);
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (err.status && err.status < 500 && err.status !== 408 && err.status !== 429) throw err;
      if (attempt < retries) await sleep(2 ** attempt * 1500);
    }
  }
  throw lastErr;
}

export async function getJson(url, opts) {
  const res = await request(url, opts);
  return res.json();
}

export async function getText(url, opts) {
  const res = await request(url, opts);
  return res.text();
}

export async function getBuffer(url, opts) {
  const res = await request(url, opts);
  return Buffer.from(await res.arrayBuffer());
}

/** Exécute `fn` sur chaque élément avec au plus `limit` tâches en parallèle. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
