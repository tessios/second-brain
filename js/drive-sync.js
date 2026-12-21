/* drive-sync.js — Google Drive 번들 자동 동기화 + 사용자 편집·첨부 저장

   · Hemory(https://tessios.github.io/my-hemory/)와 **같은 Google OAuth 클라이언트**를
     그대로 씁니다(personal-mode-app · "Hemory Web (personal)").
     승인된 자바스크립트 출처가 `https://tessios.github.io` 라서 /second-brain/ 에서도
     팝업 로그인이 됩니다(출처에는 경로가 없습니다).
   · 로그인은 GIS(Google Identity Services) 토큰 팝업. 액세스 토큰 수명은 1시간이고,
     만료되면 `prompt=none` 으로 조용히 다시 받습니다(구글에 로그인돼 있으면 화면 없음).
   · 범위: drive.readonly(기존 번들 읽기) + drive.file(앱이 만든 메모·첨부만 쓰기).
     주간 번들은 다른 클라이언트(gog)가 만들므로 readonly 로 읽고,
     사용자의 편집은 앱이 만든 second_brain_memos.json 에 따로 쌓아 번들 위에 얹습니다.
   · 서버가 없습니다. 토큰은 이 브라우저의 localStorage 에만 남습니다. */

import { MEMOS_FILE, sanitizeMemos, emptyMemos, mergeMemos } from './memos.js?v=10';

export const DRIVE = {
  clientId: '746533653611-s8keromh27u55lptk5l05guldvhiq7lo.apps.googleusercontent.com',
  scope: 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
  filename: 'second_brain_bundle.json',
  memosFilename: MEMOS_FILE,
  folderName: 'SecondBrain-Attachments',
  api: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3'
};

const SCOPE_V = 2;
const WRITE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const MULTIPART_LIMIT = 4 * 1024 * 1024;   // 이하는 multipart, 초과는 resumable
const CHUNK = 4 * 1024 * 1024;             // resumable 청크 (256KB 배수)

const T_KEY = 'sb.drive.token';     // { access_token, expiresAt, scope }
const S_KEY = 'sb.drive.session';   // { email, name, since } — 토큰이 만료돼도 '연결한 적 있음'
const M_KEY = 'sb.drive.meta';      // { lastSyncAt, fileId, modifiedTime, generatedAt, ids, ... }
const V_KEY = 'sb.drive.scope_v';   // 이 앱이 요구하는 권한 세대

const read = (k, d = null) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const drop = k => { try { localStorage.removeItem(k); } catch {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hasWriteScope = scope => String(scope || '').split(/\s+/).includes(WRITE_SCOPE);
const qName = name => `name = '${String(name).replace(/'/g, "\\'")}' and trashed = false`;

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
  _folderId: '',

  init() {
    const t = read(T_KEY, {});
    if (t && t.access_token) { this.token = t.access_token; this.expiresAt = Number(t.expiresAt) || 0; }
    this.tokenScope = (t && t.scope) || '';
    const s = read(S_KEY, {});
    this.email = (s && s.email) || '';
    this.name = (s && s.name) || '';
    this.meta = read(M_KEY, {});
    this._folderId = this.meta.folderId || '';
    this._inflight = null;
    return this;
  },

  get connected() { return !!(this.token || this.email || read(S_KEY)); },
  get tokenValid() { return !!this.token && this.expiresAt > Date.now() + 60000 && (!this.tokenScope || hasWriteScope(this.tokenScope)); },
  get lastSyncAt() { return Number(this.meta.lastSyncAt) || 0; },
  get generatedAt() { return this.meta.generatedAt || ''; },
  /* 이전 버전(drive.readonly)으로 연결한 사용자는 파일 첨부·수정을 위해 한 번 더 승인해야 한다 */
  get scopeStale() {
    if (!this.connected) return false;
    if ((Number(read(V_KEY, 0)) || 0) !== SCOPE_V) return true;
    return !!(this.token && this.tokenScope && !hasWriteScope(this.tokenScope));
  },

  _saveMeta(patch) { this.meta = { ...this.meta, ...patch }; write(M_KEY, this.meta); },

  _store(resp) {
    if (!resp || !resp.access_token) return;
    this.token = resp.access_token;
    this.expiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000 - 60000;
    this.tokenScope = resp.scope || DRIVE.scope;
    write(T_KEY, { access_token: this.token, expiresAt: this.expiresAt, scope: this.tokenScope });
  },

  _forget() {
    this.token = ''; this.expiresAt = 0; this.tokenScope = '';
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
      const j = await this._json('/about?fields=user(displayName,emailAddress)');
      const u = (j && j.user) || {};
      if (u.emailAddress) this.email = u.emailAddress;
      if (u.displayName) this.name = u.displayName;
      if (this.email || this.name) write(S_KEY, { email: this.email, name: this.name, since: Date.now() });
    } catch { /* 이메일을 몰라도 동기화는 됩니다 */ }
  },

  /* 사용자가 직접 누르는 최초 연결 / 다시 연결 (권한이 늘었으면 동의 화면을 다시 띄운다) */
  async connect() {
    const stale = this.scopeStale;
    const prompt = stale ? (this.email ? 'consent' : 'select_account consent') : (this.email ? '' : 'select_account');
    try {
      await this._request({ prompt, timeout: 180000 });
    } catch (e) {
      if (e && (e.code === 'popup_closed' || e.code === 'access_denied' || e.code === 'popup_closed_by_user')) {
        throw new DriveAuthError('로그인을 취소했습니다.', 'cancelled');
      }
      throw e;
    }
    if (!this.email) write(S_KEY, { email: '', name: '', since: Date.now() });
    if (hasWriteScope(this.tokenScope)) write(V_KEY, SCOPE_V);   // 실제로 받은 권한이 확인된 뒤에만
    this._identify();
    this._saveMeta({ connectedAt: Date.now() });
  },

  disconnect() {
    const t = this.token;
    this._forget();
    drop(S_KEY);
    drop(M_KEY);
    drop(V_KEY);
    this.meta = {};
    this._folderId = '';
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

  /* Drive REST 한 번 — 401이면 토큰을 버리고 한 번만 다시 */
  async _raw(url, { method = 'GET', headers = {}, body = null, retry = true, signal = null } = {}) {
    const token = await this.ensureToken();
    const res = await fetch(url, { method, headers: { Authorization: 'Bearer ' + token, ...headers }, body, cache: 'no-store', signal });
    if (res.status === 401 && retry) { this._forget(); return this._raw(url, { method, headers, body, retry: false, signal }); }
    return res;
  },

  async _json(path, { method = 'GET', body = null, retry = true } = {}) {
    const headers = body != null ? { 'Content-Type': 'application/json' } : {};
    const res = await this._raw(DRIVE.api + path, { method, headers, body, retry });
    if (res.status === 401) { this._forget(); return this._json(path, { method, body, retry: false }); }
    const text = await res.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const msg = (j && j.error && j.error.message) || `Drive ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.code = res.status === 403 ? 'forbidden' : '';
      throw err;
    }
    return j;
  },

  /* 드라이브에서 파일 찾기 — 같은 이름이 여럿이면 가장 최근에 고친 것 */
  async findFile(name = DRIVE.filename, { order = 'modifiedTime desc' } = {}) {
    const path = '/files?q=' + encodeURIComponent(qName(name))
      + '&fields=' + encodeURIComponent('files(id,name,modifiedTime,createdTime,size,parents)')
      + '&orderBy=' + encodeURIComponent(order) + '&pageSize=10';
    const j = await this._json(path);
    const files = (j && j.files) || [];
    return files[0] || null;
  },

  async download(fileId) {
    const res = await this._raw(`${DRIVE.api}/files/${encodeURIComponent(fileId)}?alt=media`);
    if (!res.ok) {
      const err = new Error(`드라이브 파일을 내려받지 못했습니다 (${res.status})`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    return JSON.parse(text);
  },

  /* ── 사용자 편집 오버레이(second_brain_memos.json) ── */
  async readMemos() {
    // 두 기기가 동시에 처음 만들었으면 가장 먼저 만든 것을 정본으로
    const file = await this.findFile(DRIVE.memosFilename, { order: 'createdTime' });
    if (!file) return { state: emptyMemos(), file: null, missing: true };
    try {
      const raw = await this.download(file.id);
      return { state: sanitizeMemos(raw), file, missing: false };
    } catch (e) {
      return { state: emptyMemos(), file, missing: false, error: e };
    }
  },

  /* 메모 오버레이를 드라이브에 저장 (없으면 새로 만든다). 저장된 파일 정보를 돌려준다.
     쓰기 직전에 원격 최신본을 다시 읽어 항목별로 합친다 — 다른 기기의 저장을 덮어쓰지 않는다. */
  async writeMemos(state) {
    let merged = sanitizeMemos(state);
    try {
      const remote = await this.readMemos();
      if (remote.file) merged = mergeMemos(remote.state, merged).state;
    } catch { /* 원격을 못 읽어도 로컬본은 저장한다 */ }
    const body = JSON.stringify(merged);
    const file = await this.findFile(DRIVE.memosFilename, { order: 'createdTime' });
    if (file) {
      const res = await this._raw(`${DRIVE.upload}/files/${encodeURIComponent(file.id)}?uploadType=media&fields=${encodeURIComponent('id,name,modifiedTime,size')}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body });
      const j = await this._uploadJson(res, '메모를 드라이브에 저장하지 못했습니다');
      this._saveMeta({ memosFileId: j.id || file.id, memosModifiedTime: j.modifiedTime || '' });
      return { file: j, state: merged };
    }
    const boundary = 'sb' + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name: DRIVE.memosFilename, mimeType: 'application/json', appProperties: { app: 'second-brain' } });
    const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`
      + `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n--${boundary}--`;
    const res = await this._raw(`${DRIVE.upload}/files?uploadType=multipart&fields=${encodeURIComponent('id,name,modifiedTime,size')}`,
      { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: payload });
    const j = await this._uploadJson(res, '메모를 드라이브에 저장하지 못했습니다');
    this._saveMeta({ memosFileId: j.id || '', memosModifiedTime: j.modifiedTime || '' });
    return { file: j, state: merged };
  },

  async _uploadJson(res, fallback) {
    const text = await res.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const err = new Error((j && j.error && j.error.message) || `${fallback} (${res.status})`);
      err.status = res.status;
      err.code = res.status === 403 ? 'forbidden' : '';
      throw err;
    }
    return j || {};
  },

  /* ── 첨부 파일 ── */
  async ensureFolder() {
    if (this._folderId) return this._folderId;
    const q = `mimeType = 'application/vnd.google-apps.folder' and ${qName(DRIVE.folderName)}`;
    const path = '/files?q=' + encodeURIComponent(q)
      + '&fields=' + encodeURIComponent('files(id,name,createdTime)') + '&orderBy=' + encodeURIComponent('createdTime') + '&pageSize=10';
    const j = await this._json(path);
    const found = ((j && j.files) || [])[0];
    if (found) { this._folderId = found.id; this._saveMeta({ folderId: found.id }); return this._folderId; }
    const made = await this._json(`/files?fields=${encodeURIComponent('id,name')}`, {
      method: 'POST',
      body: JSON.stringify({ name: DRIVE.folderName, mimeType: 'application/vnd.google-apps.folder', appProperties: { app: 'second-brain' } })
    });
    this._folderId = (made && made.id) || '';
    if (this._folderId) this._saveMeta({ folderId: this._folderId });
    return this._folderId;
  },

  /* resumable 업로드 — 4MB 청크, 진행률, 끊기면 상태 조회로 이어올리기(2회) */
  async _resumable(loc, file, { onProgress, signal } = {}) {
    const total = Number(file.size) || 0;
    let start = 0, tries = 0;
    const type = file.type || 'application/octet-stream';
    while (start < total) {
      if (signal && signal.aborted) throw new DriveAuthError('업로드를 취소했습니다.', 'cancelled');
      const end = Math.min(start + CHUNK, total) - 1;
      const res = await this._raw(loc, {
        method: 'PUT',
        headers: { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${total}` },
        body: file.slice(start, end + 1), signal
      });
      if (res.status === 308) {
        const range = res.headers.get('Range') || '';           // bytes=0-4194303
        const m = range.match(/bytes=\d+-(\d+)/);
        start = m ? Number(m[1]) + 1 : end + 1;
        if (onProgress) onProgress(Math.min(start, total), total);
        continue;
      }
      if (res.status === 200 || res.status === 201) {
        if (onProgress) onProgress(total, total);
        return this._uploadJson(res, '파일을 올리지 못했습니다');
      }
      if (tries++ >= 2) await this._uploadJson(res, '파일을 올리지 못했습니다');
      // 어디까지 올라갔는지 물어보고 이어서
      const st = await this._raw(loc, { method: 'PUT', headers: { 'Content-Range': `bytes */${total}` }, body: '' });
      const range = st.headers.get('Range') || '';
      const m = range.match(/bytes=\d+-(\d+)/);
      start = m ? Number(m[1]) + 1 : 0;
      await sleep(700);
    }
    throw new Error('파일을 올리지 못했습니다');
  },

  /* 파일 1개 업로드 → 메모에 넣을 메타데이터 */
  async uploadFile(file, { onProgress, signal } = {}) {
    if (!this.connected) throw new DriveAuthError('Google Drive에 연결되어 있지 않습니다.', 'not_connected');
    const folderId = await this.ensureFolder();
    const meta = { name: file.name || '첨부 파일', parents: folderId ? [folderId] : undefined, appProperties: { app: 'second-brain' } };
    const fields = encodeURIComponent('id,name,mimeType,size,webViewLink');
    let out;
    if ((Number(file.size) || 0) <= MULTIPART_LIMIT) {
      if (onProgress) onProgress(0, Number(file.size) || 0);
      const boundary = 'sb' + Math.random().toString(36).slice(2);
      const head = JSON.stringify(meta);
      const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${head}\r\n`
        + `--${boundary}\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`;
      const tail = `\r\n--${boundary}--`;
      const blob = new Blob([payload, file, tail], { type: `multipart/related; boundary=${boundary}` });
      const res = await this._raw(`${DRIVE.upload}/files?uploadType=multipart&fields=${fields}`,
        { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: blob, signal });
      out = await this._uploadJson(res, '파일을 올리지 못했습니다');
      if (onProgress) onProgress(Number(file.size) || 0, Number(file.size) || 0);
    } else {
      const res = await this._raw(`${DRIVE.upload}/files?uploadType=resumable&fields=${fields}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': file.type || 'application/octet-stream',
          'X-Upload-Content-Length': String(Number(file.size) || 0)
        },
        body: JSON.stringify(meta), signal
      });
      const loc = res.headers.get('Location') || res.headers.get('location');
      if (!res.ok || !loc) await this._uploadJson(res, '파일을 올리지 못했습니다');
      out = await this._resumable(loc, file, { onProgress, signal });
    }
    return {
      id: String(out.id || ''),
      name: String(out.name || file.name || '첨부 파일'),
      mimeType: String(out.mimeType || file.type || ''),
      size: Number(out.size || file.size || 0),
      webViewLink: String(out.webViewLink || ''),
      uploadedAt: new Date().toISOString()
    };
  },

  /* ── 한 번 동기화: 번들 + 메모 오버레이를 함께 읽는다 ── */
  async sync() {
    if (!this.connected) throw new DriveAuthError('Google Drive에 연결되어 있지 않습니다.', 'not_connected');
    const file = await this.findFile(DRIVE.filename);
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
    const bundleChanged = generatedAt ? generatedAt !== prevGenerated : file.id !== this.meta.fileId;

    let memo = { state: emptyMemos(), file: null, missing: true };
    try { memo = await this.readMemos(); } catch (e) { memo = { state: emptyMemos(), file: null, error: e }; }
    const memosChanged = memo.file
      ? memo.file.modifiedTime !== this.meta.memosModifiedTime
      : !!(this.meta.memosFileId || this.meta.memosModifiedTime);

    return {
      ok: true,
      updated: bundleChanged || memosChanged,
      items: list,
      memos: memo.state,
      memosFile: memo.file || null,
      memosMissing: !!memo.missing,
      memosError: memo.error || null,
      fileId: file.id,
      fileName: file.name,
      modifiedTime: file.modifiedTime || '',
      generatedAt,
      health: (bundle && !Array.isArray(bundle) && bundle.health) ? bundle.health : null,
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
      memosFileId: result.memosFile ? result.memosFile.id : (this.meta.memosFileId || ''),
      memosModifiedTime: result.memosFile ? (result.memosFile.modifiedTime || '') : '',
      ids: Array.isArray(ids) ? ids : (this.meta.ids || [])
    });
  }
};
