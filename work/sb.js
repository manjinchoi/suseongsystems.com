// Supabase Auth·REST 최소 클라이언트 (라이브러리 없이 fetch만 사용)
// 공개(publishable) 키는 브라우저에 두는 키다. 데이터 보호는 DB의 행 수준 보안(RLS)이 맡는다.
const URL_ = 'https://rzdadxooyfstueaolgug.supabase.co';
const KEY = 'sb_publishable_B0oUgN0dSUi9S-yo5PO2jw_9tkB1nGC';
const STORE = 'suseong-work-session';
const HOME = location.origin + location.pathname;

let sess = load();
function load() { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch { return null; } }
function keep(s) {
  sess = s ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600), user: s.user } : null;
  try { sess ? localStorage.setItem(STORE, JSON.stringify(sess)) : localStorage.removeItem(STORE); } catch { /* 저장 불가 브라우저 */ }
}
export const session = () => sess;

async function call(path, { method = 'GET', body, headers = {}, token } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const e = new Error((data && (data.msg || data.message || data.error_description || data.error)) || res.statusText);
    e.status = res.status; e.code = data && data.code; throw e;
  }
  return data;
}

let refreshing = null;
async function token() {
  if (!sess) { const e = new Error('로그인 필요'); e.status = 401; throw e; }
  if (sess.expires_at - 60 > Date.now() / 1000) return sess.access_token;
  refreshing = refreshing || call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: sess.refresh_token } })
    .then((s) => keep(s)).catch((e) => { keep(null); e.status = 401; throw e; }).finally(() => { refreshing = null; });
  await refreshing;
  return sess.access_token;
}

export const auth = {
  async signIn(email, password) { keep(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })); },
  async signUp(email, password, name) {
    const r = await call('/auth/v1/signup?redirect_to=' + encodeURIComponent(HOME), { method: 'POST', body: { email, password, data: { name } } });
    if (r && r.access_token) { keep(r); return { session: true }; }
    return { session: false };
  },
  async recover(email) { await call('/auth/v1/recover?redirect_to=' + encodeURIComponent(HOME), { method: 'POST', body: { email } }); },
  async updatePassword(password) { await call('/auth/v1/user', { method: 'PUT', body: { password }, token: await token() }); },
  async signOut() {
    try { if (sess) await call('/auth/v1/logout', { method: 'POST', token: sess.access_token }); } catch { /* 이미 만료 */ }
    keep(null);
  },
  // 메일 링크(#access_token=…&type=signup|recovery)로 들어오면 세션을 잡고 주소를 정리한다
  async fromUrl() {
    if (!location.hash.includes('access_token=')) {
      if (location.hash.includes('error_description=')) {
        const p = new URLSearchParams(location.hash.slice(1)); history.replaceState(null, '', HOME);
        throw new Error(p.get('error_description') || '링크가 만료됐습니다.');
      }
      return null;
    }
    const p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', HOME);
    const s = { access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_in: Number(p.get('expires_in') || 3600) };
    s.user = await call('/auth/v1/user', { token: s.access_token });
    keep(s);
    return p.get('type');
  },
};

const qs = (q) => '?' + new URLSearchParams(q).toString();
export const api = {
  async get(table, q) { return call('/rest/v1/' + table + qs(q), { token: await token() }); },
  async post(table, body) { return call('/rest/v1/' + table, { method: 'POST', body, headers: { Prefer: 'return=representation' }, token: await token() }); },
  async patch(table, q, body) {
    const r = await call('/rest/v1/' + table + qs(q), { method: 'PATCH', body, headers: { Prefer: 'return=representation' }, token: await token() });
    if (Array.isArray(r) && !r.length) { const e = new Error('row-level security: 고칠 수 없는 기록입니다'); e.status = 403; throw e; }
    return r;
  },
  async del(table, q) {
    const r = await call('/rest/v1/' + table + qs(q), { method: 'DELETE', headers: { Prefer: 'return=representation' }, token: await token() });
    if (Array.isArray(r) && !r.length) { const e = new Error('row-level security: 지울 수 없는 기록입니다'); e.status = 403; throw e; }
    return r;
  },
};
