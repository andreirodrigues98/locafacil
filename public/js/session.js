// Local inactivity policy. It controls this browser, not server-side token lifetime.
export const IDLE_LIMIT = 7 * 24 * 60 * 60 * 1000;
export const IDLE_NOTICE = "Sua sessão expirou. Entre novamente para continuar.";

export function createIdlePolicy({projectId, storage, now = Date.now}) {
  const prefix = "locafacil:idle:v1:" + projectId + ":";
  const memory = new Map(), localOnly = new Set();
  const key = uid => prefix + uid;
  function read(uid) {
    if (localOnly.has(uid)) return memory.get(uid);
    try {
      if (!storage) throw new Error("Storage unavailable");
      const raw = storage.getItem(key(uid));
      return raw === null ? undefined : Number(raw);
    } catch {
      return memory.get(uid);
    }
  }
  function write(uid, timestamp) {
    memory.set(uid, timestamp);
    try {
      if (!storage) throw new Error("Storage unavailable");
      storage.setItem(key(uid), String(timestamp));
      localOnly.delete(uid);
    } catch { localOnly.add(uid); }
  }
  function remaining(uid) {
    const t = read(uid), current = now();
    if (!Number.isSafeInteger(t) || t <= 0 || t > current) return 0;
    return Math.max(0, IDLE_LIMIT - (current - t));
  }
  function clear(uid) {
    if (!uid) return;
    memory.delete(uid);
    localOnly.delete(uid);
    try { storage?.removeItem(key(uid)); } catch { localOnly.add(uid); }
  }
  return {
    key, remaining, clear,
    start(uid) { write(uid, now()); },
    touch(uid) {
      if (!remaining(uid)) return false; // Never revive an expired session.
      write(uid, now());
      return true;
    }
  };
}

// Connect the local policy to Firebase Authentication and actual browser activity.
export function createSessionController({auth, api, policy, win, doc, onChange, onError,
  setTimer = setTimeout, clearTimer = clearTimeout}) {
  let activeUid = null, timer = null, published = undefined, manualLogin = false;
  let lockedUid = null, signOutJob = null, preparedUid = null;
  function stopTimer() { if (timer !== null) clearTimer(timer); timer = null; }
  function publish(user, notice) {
    if (user || published !== null || notice) onChange(user, notice);
    published = user?.uid ?? null;
  }
  function signOutOnce() {
    if (signOutJob) return signOutJob;
    const job = Promise.resolve().then(() => api.signOut(auth));
    signOutJob = job;
    job.finally(() => { if (signOutJob === job) signOutJob = null; }).catch(() => {});
    return job;
  }
  function lock(uid, notice) {
    lockedUid = uid;
    activeUid = null;
    stopTimer();
    policy.clear(uid);
    publish(null, notice);
    // Lock the UI immediately, even if the SDK cannot clear persistence yet.
    return signOutOnce();
  }
  function check(activity = false) {
    const uid = activeUid;
    if (!uid) return true;
    if (!policy.remaining(uid) || (activity && !policy.touch(uid))) {
      lock(uid, IDLE_NOTICE).catch(() => {});
      return false;
    }
    stopTimer();
    timer = setTimer(() => { timer = null; check(); }, policy.remaining(uid));
    return true;
  }
  function observe(user) {
    // Firebase can emit before the explicit login promise resolves.
    if (manualLogin) return;
    if (!user) { activeUid = null; lockedUid = null; stopTimer(); publish(null); return; }
    if (user.uid === lockedUid) return;
    const opening = activeUid !== user.uid;
    activeUid = user.uid;
    // Validate before releasing the app's private workspace or fetching documents.
    if (!check(opening)) return;
    publish(user);
  }
  function activity(event) {
    if (!activeUid || doc.visibilityState === "hidden") return;
    if (event && event.isTrusted === false) return;
    if (!check(true) && event) {
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation?.();
    }
  }
  function resume() {
    if (doc.visibilityState !== "hidden") activity();
  }
  // Write the new timestamp before Firebase publishes a manually authenticated
  // user to other tabs. Restored sessions and automatic token refreshes never do this.
  api.beforeAuthStateChanged(auth, user => {
    if (manualLogin && user) { preparedUid = user.uid; policy.start(user.uid); }
  }, () => { if (preparedUid) policy.clear(preparedUid); preparedUid = null; });
  api.onIdTokenChanged(auth, observe, error => {
    activeUid = null; stopTimer(); onError(error);
  });
  for (const type of ["pointerdown", "keydown", "click", "input", "submit", "wheel", "touchstart", "scroll"]) {
    doc.addEventListener(type, activity, {capture: true, passive: type === "scroll"});
  }
  doc.addEventListener("visibilitychange", resume, true);
  win.addEventListener("focus", resume);
  win.addEventListener("pageshow", resume);
  win.addEventListener("storage", event => {
    if (activeUid && (event.key === null || event.key === policy.key(activeUid))) check();
  });
  return {
    async login(email, password) {
      if (signOutJob) await signOutJob.catch(() => {});
      if (manualLogin) throw new Error("Aguarde a conclusão do acesso.");
      manualLogin = true;
      preparedUid = null;
      try {
        const result = await api.signInWithEmailAndPassword(auth, email, password);
        if (auth.currentUser?.uid !== result.user.uid) throw new Error("Sessão alterada. Entre novamente.");
        policy.start(result.user.uid);
        lockedUid = null;
        manualLogin = false;
        preparedUid = null;
        observe(result.user);
        return result;
      } catch (error) {
        if (preparedUid) policy.clear(preparedUid);
        preparedUid = null;
        manualLogin = false;
        throw error;
      }
    },
    logout() {
      const uid = auth.currentUser?.uid ?? activeUid;
      return lock(uid);
    }
  };
}
