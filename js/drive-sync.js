/* drive-sync.js — Google Drive 번들 자동 동기화

   · Hemory(https://tessios.github.io/my-hemory/)와 **같은 Google OAuth 클라이언트**를
     그대로 씁니다(personal-mode-app · "Hemory Web (personal)").
     승인된 자바스크립트 출처가 `https://tessios.github.io` 라서 /second-brain/ 에서도
     팝업 로그인이 됩니다(출처에는 경로가 없습니다).
   · 로그인은 GIS(Google Identity Services) 토큰 팝업. 액세스 토큰 수명은 1시간이고,
     만료되면 `prompt=none` 으로 조용히 다시 받습니다(구글에 로그인돼 있으면 화면 없음).
   · 요청 범위는 읽기 전용(drive.readonly). 이 앱은 드라이브를 읽기만 합니다.
   · 서버가 없습니다. 토큰은 이 브라우저의 localStorage 에만 남습니다. */

export const DRIVE = {
  clientId: '746533653611-s8keromh27u55lptk5l05guldvhiq7lo.apps.googleusercontent.com',
  scope: 'https://www.googleapis.com/auth/drive.readonly',
  filename: 'second_brain_bundle.json',
  api: 'https://www.googleapis.com/drive/v3'
};

const T_KEY = 'sb.drive.token';     // { access_token, expiresAt }
const S_KEY = 'sb.drive.session';   // { email, name, since } — 토큰이 만료돼도 '연결한 적 있음'
const M_KEY = 'sb.drive.meta';      // { lastSyncAt, fileId, modifiedTime, generatedAt, ids }

const read = (k, d = null) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const drop = k => { try { localStorage.removeItem(k); } catch {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));

export class DriveAuthError extends Error {
  constructor(message, code = 'auth') { super(message); this.name = 'DriveAuthError'; this.code = code; }
}

export const drive = {
  token: '',
  expiresAt: 0,
  email: '',
  name: '',
  meta: {},
  _inflight: null,

  init() {
    const t = read(T_KEY, {});
    if (t && t.access_token) { this.token = t.access_token; this.expiresAt = Number(t.expiresAt) || 0; }
    const s = read(S_KEY, {});
    this.email = (s && s.email) || '';
    this.name = (s && s.name) || '';
    this.meta = read(M_KEY, {});
    this._inflight = null;
    return this;
  },

  get connected() { return !!(this.token || this.email || read(S_KEY)); },
  get tokenValid() { return !!this.token && this.expiresAt > Date.now() + 60000; },
  get lastSyncAt() { return Number(this.meta.lastSyncAt) || 0; },
  get generatedAt() { return this.meta.generatedAt || ''; },

  _saveMeta(patch) { this.meta = { ...this.meta, ...patch }; write(M_KEY, this.meta); },

  _store(resp) {
    if (!resp || !resp.access_token) return;
    this.token = resp.access_token;
    this.expiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000 - 60000;
    write(T_KEY, { access_token: this.token, expiresAt: this.expiresAt });
  },

  _forget() {
    this.token = ''; this.expiresAt = 0;
    drop(T_KEY);
  },

  async _waitGis(ms = 5000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (window.google && google.accounts && google.accounts.oauth2) return true;
      await sleep(120);
    }
    return !!(window.google && google.accounts && google.accounts.oauth2);
  },

  /* GIS 토큰 요청 — 사용자 클릭 안에서 바로 불러야 팝업이 막히지 않습니다. */
  _request({ prompt = '', timeout = 90000 } = {}) {
    if (!window.google || !google.accounts || !google.accounts.oauth2) {
      return Promise.reject(new DriveAuthError('Google 로그인 스크립트를 불러오지 못했습니다.', 'gis_missing'));
    }
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
      const timer = setTimeout(() => finish(reject, new DriveAuthError('Google 응답이 없습니다.', 'timeout')), timeout);
      let client;
      try {
        client = google.accounts.oauth2.initTokenClient({
          client_id: DRIVE.clientId,
          scope: DRIVE.scope,
          prompt,
          hint: this.email || undefined,
          callback: resp => {
            if (resp && resp.error) return finish(reject, new DriveAuthError(resp.error_description || resp.error, resp.error));
            this._store(resp);
            finish(resolve, resp);
          },
          error_callback: err => finish(reject, new DriveAuthError((err && err.message) || 'silent_failed', (err && err.type) || 'silent_failed'))
        });
      } catch (e) { return finish(reject, e); }
      try { client.requestAccessToken(prompt ? { prompt } : {}); }
      catch (e) { finish(reject, e); }
    });
  },

  async _identify() {
    try {
      const j = await this._fetch('/about?fields=user(displayName,emailAddress)');
      const u = (j && j.user) || {};
      if (u.emailAddress) this.email = u.emailAddress;
      if (u.displayName) this.name = u.displayName;
      if (this.email || this.name) write(S_KEY, { email: this.email, name: this.name, since: Date.now() });
    } catch { /* 이메일을 몰라도 동기화는 됩니다 */ }
  },

  /* 사용자가 직접 누르는 최초 연결 / 다시 연결 */
  async connect() {
    const prompt = this.email ? '' : 'select_account';
    try {
      await this._request({ prompt, timeout: 180000 });
    } catch (e) {
      if (e && (e.code === 'popup_closed' || e.code === 'access_denied' || e.code === 'popup_closed_by_user')) {
        throw new DriveAuthError('로그인을 취소했습니다.', 'cancelled');
      }
      throw e;
    }
    if (!this.email) write(S_KEY, { email: '', name: '', since: Date.now() });
    this._identify();
    this._saveMeta({ connectedAt: Date.now() });
  },

  disconnect() {
    const t = this.token;
    this._forget();
    drop(S_KEY);
    drop(M_KEY);
    this.meta = {};
    this.email = ''; this.name = '';
    try { if (t && window.google && google.accounts && google.accounts.oauth2) google.accounts.oauth2.revoke(t, () => {}); } catch {}
  },

  async ensureToken() {
    if (this.tokenValid) return this.token;
    if (this._inflight) { await this._inflight.catch(() => {}); if (this.tokenValid) return this.token; }
    this._inflight = this._silent().finally(() => { this._inflight = null; });
    try { await this._inflight; } catch (e) { throw new DriveAuthError('Google 연결을 다시 확인해야 합니다.', 'needs_reconnect'); }
    if (!this.tokenValid) throw new DriveAuthError('Google 연결을 다시 확인해야 합니다.', 'needs_reconnect');
    return this.token;
  },

  async _silent() {
    if (!(await this._waitGis(5000))) throw new DriveAuthError('Google 로그인 스크립트를 불러오지 못했습니다.', 'gis_missing');
    await this._request({ prompt: 'none', timeout: 20000 });
  },

  async _fetch(path, { retry = true } = {}) {
    const token = await this.ensureToken();
    const res = await fetch(DRIVE.api + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    if (res.status === 401 && retry) {
      this._forget();
      return this._fetch(path, { retry: false });
    }
    if (!res.ok) {
      let msg = `Drive ${res.status}`;
      try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch {}
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return res.json();
  },

  /* 드라이브에서 번들 파일 찾기 — 같은 이름이 여럿이면 가장 최근에 고친 것 */
  async findFile() {
    const q = `name = '${DRIVE.filename.replace(/'/g, "\\'")}' and trashed = false`;
    const path = '/files?q=' + encodeURIComponent(q)
      + '&fields=' + encodeURIComponent('files(id,name,modifiedTime,size,parents)')
      + '&orderBy=' + encodeURIComponent('modifiedTime desc') + '&pageSize=10';
    const j = await this._fetch(path);
    const files = (j && j.files) || [];
    return files[0] || null;
  },

  async download(fileId) {
    const token = await this.ensureToken();
    const url = `${DRIVE.api}/files/${encodeURIComponent(fileId)}?alt=media`;
    let res = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    if (res.status === 401) {
      this._forget();
      const t2 = await this.ensureToken();
      res = await fetch(url, { headers: { Authorization: 'Bearer ' + t2 }, cache: 'no-store' });
    }
    if (!res.ok) {
      const err = new Error(`번들을 내려받지 못했습니다 (${res.status})`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    return JSON.parse(text);
  },

  /* 한 번 동기화: 파일 찾기 → 내려받기 → 지난번과 다른지 판단 */
  async sync() {
    if (!this.connected) throw new DriveAuthError('Google Drive에 연결되어 있지 않습니다.', 'not_connected');
    const file = await this.findFile();
    if (!file) {
      const err = new Error(`드라이브에 ${DRIVE.filename} 파일이 없습니다.`);
      err.code = 'file_missing';
      throw err;
    }
    const bundle = await this.download(file.id);
    const list = Array.isArray(bundle) ? bundle : (bundle.items || []);
    if (!Array.isArray(list)) throw new Error('번들 형식을 알아볼 수 없습니다.');
    const generatedAt = String(bundle.generatedAt || bundle.exportedAt || '');
    const prevGenerated = this.meta.generatedAt || '';
    const changed = generatedAt ? generatedAt !== prevGenerated : file.id !== this.meta.fileId;
    return {
      ok: true,
      updated: changed,
      items: list,
      fileId: file.id,
      fileName: file.name,
      modifiedTime: file.modifiedTime || '',
      generatedAt,
      prevIds: Array.isArray(this.meta.ids) ? this.meta.ids : [],
      firstSync: !prevGenerated && !this.meta.fileId
    };
  },

  /* 동기화 결과를 '지금 반영했다'로 확정 기록 */
  commit(result, ids) {
    this._saveMeta({
      lastSyncAt: Date.now(),
      fileId: result.fileId,
      modifiedTime: result.modifiedTime,
      generatedAt: result.generatedAt || '',
      ids: Array.isArray(ids) ? ids : (this.meta.ids || [])
    });
  }
};
