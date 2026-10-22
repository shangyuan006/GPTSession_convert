// Plain script so the same conversion helpers work from HTTP and file://.
(() => {
  const maxRecords = 10000;
  const credentialFields = ['access_token', 'refresh_token', 'session_token', 'id_token'];
  const directFields = [...credentialFields, 'accessToken', 'token', 'api_key', 'apiKey', 'key', 'refreshToken', 'sessionToken', 'idToken'];
  const hasCredential = value => credentialFields.some(field => Boolean(value && value[field]));
  const hasDirectCredential = value => directFields.some(field => Boolean(value && value[field]));

  function looksLikeGrokMap(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.entries(value).some(([key, entry]) => entry && typeof entry === 'object' &&
      (entry.key || entry.access_token || entry.accessToken) &&
      (key.includes('::') || entry.auth_mode || entry.principal_id || entry.user_id ||
        String(entry.oidc_issuer || entry.issuer || entry.token_endpoint || '').includes('auth.x.ai')));
  }

  function expandRecords(value, source, limit = maxRecords) {
    const records = [];
    const append = record => {
      if (records.length >= limit) throw new Error('导入记录超过 ' + limit + ' 条限制');
      records.push(record);
    };
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        if ((source === 'sub2api' || item.type === 'sub2api-data') && Array.isArray(item.accounts)) {
          for (const account of item.accounts) append(account);
          continue;
        }
        if ((source === 'grok' || source === 'grok2api' || looksLikeGrokMap(item)) && !hasDirectCredential(item)) {
          let found = false;
          for (const [key, entry] of Object.entries(item)) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
            const separator = key.lastIndexOf('::');
            const account = { ...entry };
            if (separator > 0) {
              const issuer = key.slice(0, separator);
              const userId = key.slice(separator + 2);
              const explicitIssuer = entry.oidc_issuer || entry.issuer;
              const explicitId = entry.user_id || entry.userId || entry.principal_id || entry.principalId || entry.sub;
              if ((explicitIssuer && explicitIssuer !== issuer) || (explicitId && explicitId !== userId)) {
                throw new Error('Grok 字典键与账号身份不一致，请检查输入');
              }
              if (!explicitIssuer) account.oidc_issuer = issuer;
              if (!explicitId) account.user_id = userId;
            }
            append(account);
            found = true;
          }
          if (found) continue;
        }
      }
      append(item);
    }
    return records;
  }

  function compatible(left, right) {
    if (left.provider !== right.provider) return false;
    let shared = false;
    for (const field of credentialFields) {
      if (!left[field] || !right[field]) continue;
      if (left[field] !== right[field]) return false;
      shared = true;
    }
    return shared;
  }

  function dedupe(accounts) {
    const unique = [];
    const index = new Map();
    let merged = 0;
    let conflicts = 0;
    const indexAccount = (account, position) => {
      for (const field of credentialFields) {
        if (!account[field]) continue;
        const key = JSON.stringify([account.provider, field, account[field]]);
        if (!index.has(key)) index.set(key, new Set());
        index.get(key).add(position);
      }
    };
    for (const account of accounts) {
      const candidates = new Set();
      for (const field of credentialFields) {
        if (!account[field]) continue;
        const key = JSON.stringify([account.provider, field, account[field]]);
        for (const position of index.get(key) || []) candidates.add(position);
      }
      // Preserve the original first-compatible-record rule when several tokens overlap.
      const position = [...candidates].sort((a, b) => a - b).find(candidate => compatible(unique[candidate], account));
      if (position === undefined) {
        unique.push({ ...account });
        indexAccount(account, unique.length - 1);
        continue;
      }
      const existing = unique[position];
      for (const [key, value] of Object.entries(account)) {
        if (value === undefined || value === null || value === '') continue;
        if (existing[key] === undefined || existing[key] === null || existing[key] === '') existing[key] = value;
        else if (!credentialFields.includes(key) && existing[key] !== value) conflicts += 1;
      }
      indexAccount(existing, position);
      merged += 1;
    }
    return { accounts: unique, merged, conflicts };
  }

  async function mapConcurrent(items, mapper, isCurrent = () => true, concurrency = 8) {
    const results = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length && isCurrent()) {
        const position = next++;
        results[position] = await mapper(items[position], position);
      }
    }));
    return results;
  }

  globalThis.SessionForgeCredentials = Object.freeze({
    maxRecords, hasCredential, hasDirectCredential, looksLikeGrokMap, expandRecords, dedupe, mapConcurrent
  });
})();
