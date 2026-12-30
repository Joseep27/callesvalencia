import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// Misma cuenta de Supabase que Sitios Relevantes; tabla separada para este callejero.
const supabase = createClient(
  'https://mbmxfyslftdeobecbske.supabase.co',
  'sb_publishable_wMp1B0NTMZJQ89sr6-Xkhg_CBvkeX7j',
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
);
const TABLE = 'calles_sync_state';
const USER_KEY = 'calles_cloud_user_v1';
const BASE_KEY = 'calles_cloud_base_v1';
const DIRTY_KEY = 'calles_cloud_dirty_v1';
const BASE_DB = 'calles_cloud_sync_v1';
const BASE_STORE = 'baselines';
const GROUP_KEYS = new Set(['grupoSel_todas', 'grupoSel_no-aprendidas', 'grupoSel_repaso']);
let session = null;
let ready = false;
let timer = null;
let pushing = false;
let pushAgain = false;
let baselineCache = null;
let baselineUser = null;
let deltaAvailable = true;
let dirtySince = null;
const PUSH_DELAY = 2500;
const MAX_PUSH_DELAY = 8000;
let syncPromise = null;
let retryTimer = null;
let retryCount = 0;

const element = id => document.getElementById(id);
const same = (a, b) => a === b;
function parse(raw) { try { return JSON.parse(raw); } catch { return null; } }
function isAppKey(key) { return key.startsWith('quiz_calles_vlc_v2_') || GROUP_KEYS.has(key); }
function openBaselineDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BASE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(BASE_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readStoredBaseline(userId) {
  try {
    const db = await openBaselineDb();
    const value = await new Promise((resolve, reject) => {
      const request = db.transaction(BASE_STORE, 'readonly').objectStore(BASE_STORE).get(userId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (value && (!value.cloudUserId || value.cloudUserId === userId)) return value;
  } catch {}
  try {
    const value = parse(localStorage.getItem(BASE_KEY));
    return value && (!value.cloudUserId || value.cloudUserId === userId) ? value : null;
  }
  catch { return null; }
}
async function storeBaseline(userId, snapshot, updatedAt = '', migrate = false) {
  // Save the server revision together with the exact snapshot it identifies.
  // Legacy snapshots (without a revision) remain merge bases, not cache hits.
  const stored = { ...normalize(snapshot), cloudUserId: userId, cloudUpdatedAt: updatedAt };
  if (baselineUser === userId && baselineCache?.cloudUpdatedAt === updatedAt
      && snapshotsEqual(baselineCache, stored) && !migrate) return;
  baselineCache = stored;
  baselineUser = userId;
  try {
    const db = await openBaselineDb();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(BASE_STORE, 'readwrite');
      transaction.objectStore(BASE_STORE).put(stored, userId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
    localStorage.removeItem(BASE_KEY);
  } catch {
    // La sincronización no debe fallar si el navegador no permite guardar la
    // copia técnica. Se conserva en memoria durante esta sesión.
    try { localStorage.setItem(BASE_KEY, JSON.stringify(stored)); }
    catch { try { localStorage.removeItem(BASE_KEY); } catch {} }
  }
}
function capture() {
  const values = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && isAppKey(key)) values[key] = localStorage.getItem(key);
  }
  return { version: 1, values };
}
function normalize(value) {
  return { version: 1, values: value?.values && typeof value.values === 'object' ? value.values : {} };
}
function mergeArray(remote, local) {
  const seen = new Set();
  return [...(Array.isArray(remote) ? remote : []), ...(Array.isArray(local) ? local : [])].filter(item => {
    const id = JSON.stringify(item);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
function mergeConflict(key, remoteRaw, localRaw, baseRaw) {
  if (remoteRaw == null) return localRaw;
  if (localRaw == null) return remoteRaw;
  if (same(remoteRaw, localRaw)) return localRaw;
  const remote = parse(remoteRaw), local = parse(localRaw);
  if (/^quiz_calles_vlc_v2_CONSOLIDATION_/.test(key) && remote?.version === 1 && local?.version === 1)
    return JSON.stringify(window.mergeConsolidation(remote, local));
  if (key === 'quiz_calles_vlc_v2_DELETED') return JSON.stringify(mergeArray(remote, local));
  if (key === 'quiz_calles_vlc_v2_HISTORIAL') return JSON.stringify(mergeArray(remote, local));
  if (/^quiz_calles_vlc_v2_(Josep|Tudón)$/.test(key) && remote && local) {
    if (!baseRaw) return JSON.stringify(window.mergeProgress(remote, local));
    const base = parse(baseRaw) || {}, values = {};
    for (const street of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const r = remote[street], l = local[street], b = base[street];
      if (JSON.stringify(l) === JSON.stringify(b)) values[street] = r ?? l;
      else if (JSON.stringify(r) === JSON.stringify(b)) values[street] = l ?? r;
      else values[street] = window.mergeRecord(r || {}, l || {});
    }
    return JSON.stringify(values);
  }
  if (/^quiz_calles_vlc_v2_(PLAN|STREET_PLAN)_(Josep|Tudón)$/.test(key) && remote && local) {
    if (!baseRaw) return JSON.stringify(window.mergePlan(remote, local));
    const base = parse(baseRaw) || {}, values = {};
    for (const item of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const r = remote[item], l = local[item], b = base[item];
      if (JSON.stringify(l) === JSON.stringify(b)) values[item] = r ?? l;
      else if (JSON.stringify(r) === JSON.stringify(b)) values[item] = l ?? r;
      else values[item] = window.mergePlanItem(r || {}, l || {});
    }
    return JSON.stringify(values);
  }
  if (key.startsWith('quiz_calles_vlc_v2_IMAGES_') && remote && local) {
    const images = { ...remote };
    for (const [id, record] of Object.entries(local)) {
      if (!images[id] || Number(record.updatedAt || 0) >= Number(images[id].updatedAt || 0)) images[id] = record;
    }
    return JSON.stringify(images);
  }
  if (remote && local && !Array.isArray(remote) && !Array.isArray(local) && typeof remote === 'object' && typeof local === 'object')
    return JSON.stringify({ ...remote, ...local });
  return localRaw;
}
function reconcile(remoteValue, localValue, baseValue) {
  const remote = normalize(remoteValue).values;
  const local = normalize(localValue).values;
  const base = baseValue ? normalize(baseValue).values : null;
  const values = {};
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    if (!isAppKey(key)) continue;
    const r = remote[key], l = local[key], b = base?.[key];
    if (base) {
      if (l === b) values[key] = r ?? l;
      else if (r === b) values[key] = l ?? r;
      else values[key] = mergeConflict(key, r, l, b);
    } else values[key] = mergeConflict(key, r, l, null);
  }
  return { version: 1, values };
}
function apply(snapshot) {
  const changed = [];
  for (const [key, raw] of Object.entries(normalize(snapshot).values)) {
    if (!isAppKey(key) || typeof raw !== 'string' || localStorage.getItem(key) === raw) continue;
    localStorage.setItem(key, raw);
    changed.push(key);
  }
  // Update the running quiz, never navigate away from the selected profile.
  if (changed.length) {
    window.refreshAfterCloudSync?.(changed);
    window.dispatchEvent(new Event('image-notes-refresh'));
  }
  return changed;
}
function status(kind, text) {
  for (const id of ['profile-sync-button', 'header-sync-button']) {
    const button = element(id);
    button.textContent = text;
    button.className = `sync-status-btn${kind ? ` ${kind}` : ''}`;
  }
}
function message(text, kind = '') {
  element('sync-message').textContent = text;
  element('sync-message').className = `sync-message${kind ? ` ${kind}` : ''}`;
}
function authUI() {
  const signedIn = !!session?.user;
  element('sync-signed-out').hidden = signedIn;
  element('sync-signed-in').hidden = !signedIn;
  element('sync-user-email').textContent = signedIn ? session.user.email || 'Cuenta conectada' : '';
  if (!signedIn) status('', '☁ Sin conectar');
}
function prepareLocal() {
  // La migración existente de la web se ejecuta antes de capturar, también si
  // se conecta desde la pantalla de perfiles sin haber elegido ninguno.
  if (localStorage.getItem(USER_KEY) === session?.user?.id) return;
  window.migrateUserData('Josep');
  window.migrateUserData('Tudón');
}
async function baseline(userId) {
  if (localStorage.getItem(USER_KEY) !== userId) return null;
  if (baselineUser === userId && baselineCache) return baselineCache;
  const stored = await readStoredBaseline(userId);
  if (session?.user?.id !== userId || localStorage.getItem(USER_KEY) !== userId) return null;
  baselineCache = stored;
  baselineUser = userId;
  // Migra una copia antigua de localStorage antes de aplicar datos remotos,
  // liberando su espacio para que esos datos sí puedan guardarse.
  if (stored && localStorage.getItem(BASE_KEY))
    await storeBaseline(userId, stored, stored.cloudUpdatedAt || '', true);
  return baselineCache;
}
function snapshotsEqual(a, b) {
  const x = normalize(a).values, y = normalize(b).values;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every(key => x[key] === y[key]);
}
// Only snapshots in the exact current wire format can be patched or cached
// by revision. Unexpected/legacy payloads always use the existing full path.
function compatibleSnapshot(payload) {
  return payload?.version === 1 && payload.values && typeof payload.values === 'object'
    && !Array.isArray(payload.values) && Object.keys(payload).length === 2
    && Object.entries(payload.values).every(([key, raw]) => isAppKey(key) && typeof raw === 'string');
}
async function cloudRow(userId, base, forceFull = false) {
  const known = !forceFull && base?.cloudUserId === userId && base.cloudUpdatedAt
    && compatibleSnapshot(normalize(base));
  if (known) {
    // The timestamp is tiny; only download a multi-MB snapshot if it changed.
    const meta = await supabase.from(TABLE).select('updated_at').eq('user_id', userId).maybeSingle();
    if (meta.error) throw meta.error;
    if (!meta.data) return null;
    if (meta.data.updated_at === base.cloudUpdatedAt)
      return { payload: normalize(base), updated_at: meta.data.updated_at };
  }
  const response = await supabase.from(TABLE).select('payload,updated_at').eq('user_id', userId).maybeSingle();
  if (response.error) throw response.error;
  return response.data;
}
function snapshotDelta(next, previous) {
  const changed_values = Object.fromEntries(Object.entries(next.values).filter(([key, raw]) => previous.values[key] !== raw));
  const removed_keys = Object.keys(previous.values).filter(key => !Object.hasOwn(next.values, key));
  return { changed_values, removed_keys };
}
async function upload(snapshot, row, userId) {
  // A changed street should never re-upload unchanged images and notes.
  // The optional additive RPC keeps the same updated_at CAS condition; old
  // deployments without the RPC can still use the full-snapshot endpoint.
  if (deltaAvailable && row?.updated_at && compatibleSnapshot(row.payload) && compatibleSnapshot(snapshot)) {
    const delta = snapshotDelta(snapshot, row.payload);
    const response = await supabase.rpc('save_calles_sync_delta', {
      expected_updated_at: row.updated_at, ...delta
    }).maybeSingle();
    if (response.error?.code === '40001') return null;
    if (!response.error) return response.data;
    if (!['PGRST202','42883'].includes(response.error.code)) throw response.error;
    deltaAvailable = false;
  }
  // Compare-and-swap prevents a concurrent device overwriting a newer snapshot.
  const table = supabase.from(TABLE);
  const response = row
    ? await table.update({ payload: snapshot }).eq('user_id', userId).eq('updated_at', row.updated_at).select('updated_at').maybeSingle()
    : await table.insert({ user_id: userId, payload: snapshot }).select('updated_at').single();
  if (response.error?.code === '23505' && !row) return null;
  if (response.error) throw response.error;
  return response.data;
}
function syncError(error) {
  ready = false;
  status('error', '☁ Pendiente');
  const missingTable = ['42P01', 'PGRST205'].includes(error?.code);
  message(missingTable ? 'Falta crear la tabla de este callejero en Supabase. Los datos siguen en este dispositivo.'
    : `No se pudo sincronizar. Los datos siguen en este dispositivo. ${error?.message || ''}`, 'error');
}
// All entry points share one synchronization loop. A write during a request
// is captured again rather than clearing its dirty flag or losing its state.
function initialSync() {
  if (!session?.user) return Promise.resolve();
  if (syncPromise) { pushAgain = true; return syncPromise; }
  const userId = session.user.id;
  clearTimeout(timer);
  clearTimeout(retryTimer);
  dirtySince = null;
  pushing = true;
  syncPromise = (async () => {
    status('', '☁ Sincronizando…');
    try {
      prepareLocal();
      const base = await baseline(userId);
      for (let attempt = 0; attempt < 4; attempt++) {
        const row = await cloudRow(userId, base, attempt > 0);
        if (session?.user?.id !== userId) return;
        // Capture after the async read: never apply a stale local copy.
        const local = capture();
        const merged = row ? reconcile(row.payload, local, base) : local;
        apply(merged);
        const unchanged = row && snapshotsEqual(merged, row.payload);
        const saved = unchanged ? row : await upload(merged, row, userId);
        if (session?.user?.id !== userId) return;
        if (!saved) continue;
        localStorage.setItem(USER_KEY, userId);
        await storeBaseline(userId, merged, (!unchanged || compatibleSnapshot(row.payload)) ? saved.updated_at || '' : '');
        if (session?.user?.id !== userId) return;
        ready = true;
        retryCount = 0;
        if (snapshotsEqual(capture(), merged)) {
          localStorage.removeItem(DIRTY_KEY);
          status('online', '☁ Sincronizado');
          message('Últimos cambios guardados.', 'ok');
        } else {
          localStorage.setItem(DIRTY_KEY, '1');
          pushAgain = true;
        }
        return;
      }
      throw new Error('Cambios simultáneos; se reintentará la sincronización.');
    } catch (error) {
      localStorage.setItem(DIRTY_KEY, '1');
      syncError(error);
      if (session?.user?.id === userId && navigator.onLine !== false && retryCount < 3) {
        const delay = 10000 * 2 ** retryCount++;
        retryTimer = setTimeout(initialSync, delay);
      }
    }
  })().finally(() => {
    pushing = false;
    syncPromise = null;
    if (pushAgain) {
      pushAgain = false;
      if (ready && session?.user?.id === userId && localStorage.getItem(DIRTY_KEY) === '1')
        timer = setTimeout(() => { if (localStorage.getItem(DIRTY_KEY) === '1') initialSync(); }, 400);
    }
  });
  return syncPromise;
}
function push() { return initialSync(); }
window.addEventListener('image-notes-change', schedule);
window.addEventListener('consolidation-change', schedule);
function schedule() {
  // Some UI saves do not actually change data. Avoid generating requests
  // for these, but re-check any edits that occur during an in-flight write.
  if (ready && !syncPromise && baselineUser === session?.user?.id && baselineCache?.cloudUpdatedAt
      && snapshotsEqual(capture(), baselineCache)) return;
  localStorage.setItem(DIRTY_KEY, '1');
  retryCount = 0;
  clearTimeout(timer);
  if (!session?.user || navigator.onLine === false) return;
  const now = Date.now();
  if (dirtySince === null) dirtySince = now;
  const delay = Math.min(PUSH_DELAY, Math.max(0, MAX_PUSH_DELAY - (now - dirtySince)));
  timer = setTimeout(() => { if (localStorage.getItem(DIRTY_KEY) === '1') push(); }, delay);
}
function wrap(name) {
  const original = window[name];
  if (typeof original !== 'function') return;
  window[name] = function (...args) { const result = original.apply(this, args); schedule(); return result; };
}
['saveStorage', 'saveOverrides', 'saveHist', 'saveDeleted', 'saveStreetOverrides', 'saveAddedStreets', 'saveGeo',
  'savePlan', 'saveGrupoSel', 'setAnswerMode', 'setExitCount', 'advancePersistentAllQueue', 'importFullBackupText',
  'bootstrapExistingThemes'].forEach(wrap);

function openModal() { element('sync-modal').classList.add('open'); authUI(); }
function closeModal() { element('sync-modal').classList.remove('open'); }
for (const id of ['profile-sync-button', 'header-sync-button']) element(id).addEventListener('click', openModal);
element('sync-close').addEventListener('click', closeModal);
element('sync-modal').addEventListener('click', event => { if (event.target === element('sync-modal')) closeModal(); });
element('sync-sign-in').addEventListener('click', async () => {
  const email = element('sync-email').value.trim(), password = element('sync-password').value;
  if (!email.includes('@') || password.length < 6) { message('Introduce un correo y una contraseña válidos.', 'error'); return; }
  message('Entrando…');
  const result = await supabase.auth.signInWithPassword({ email, password });
  if (result.error) { message(result.error.message, 'error'); return; }
  session = result.data.session;
  element('sync-password').value = '';
  authUI();
  await initialSync();
});
element('sync-sign-up').addEventListener('click', async () => {
  const email = element('sync-email').value.trim(), password = element('sync-password').value;
  if (!email.includes('@') || password.length < 6) { message('Introduce un correo y una contraseña válida de al menos 6 caracteres.', 'error'); return; }
  message('Creando el acceso…');
  const result = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  if (result.error) { message(result.error.message, 'error'); return; }
  element('sync-password').value = '';
  if (result.data.session) { session = result.data.session; authUI(); await initialSync(); }
  else message('Confirma el acceso desde tu correo y después entra.', 'ok');
});
element('sync-now').addEventListener('click', async () => { retryCount = 0; await initialSync(); });
element('sync-sign-out').addEventListener('click', async () => {
  if (syncPromise) await syncPromise;
  if (localStorage.getItem(DIRTY_KEY) === '1') await push();
  clearTimeout(timer); clearTimeout(retryTimer);
  const result = await supabase.auth.signOut();
  if (result.error) { message(result.error.message, 'error'); return; }
  session = null; ready = false; baselineCache = null; baselineUser = null; deltaAvailable = true; dirtySince = null; retryCount = 0; authUI();
  message('Sesión cerrada. Los datos locales se conservan.', 'ok');
});
document.addEventListener('visibilitychange', () => {
  if (!session?.user) return;
  if (document.visibilityState === 'hidden' && localStorage.getItem(DIRTY_KEY) === '1') push();
  if (document.visibilityState === 'visible' && !pushing) initialSync();
});
window.addEventListener('online', () => { retryCount = 0; if (session?.user) initialSync(); });
window.addEventListener('storage', event => {
  if (!event.key || !isAppKey(event.key)) return;
  window.refreshAfterCloudSync?.([event.key]);
  window.dispatchEvent(new Event('image-notes-refresh'));
  if (session?.user) schedule();
});

const result = await supabase.auth.getSession();
if (result.error) { status('error', '☁ Error de conexión'); message(result.error.message, 'error'); }
else { session = result.data.session; authUI(); if (session?.user) await initialSync(); }
