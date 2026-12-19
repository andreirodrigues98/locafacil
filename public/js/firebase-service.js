import { firebaseConfig, isConfigured, FIREBASE_VERSION } from "./config.js";

import { createIdlePolicy, createSessionController } from "./session.js";

let auth, authApi, session;
export async function initAuth(onChange, onError) {
  if (!isConfigured) return false;
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
  const [appApi, api] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`)
  ]);
  authApi = api;
  auth = api.getAuth(appApi.initializeApp(firebaseConfig));
  auth.languageCode = "pt-BR";
  await api.setPersistence(auth, api.browserLocalPersistence);
  let storage;
  try { storage = window.localStorage; } catch { /* session stays local to this page */ }
  const policy = createIdlePolicy({projectId: firebaseConfig.projectId, storage});
  session = createSessionController({auth, api, policy, win: window, doc: document, onChange, onError});
  return true;
}
export async function login(email, password) {
  return session.login(email, password);
}
export async function logout() { return session.logout(); }
export async function resetPassword(email) { return authApi.sendPasswordResetEmail(auth, email); }
export async function changePassword(current, next) {
  const user = auth?.currentUser;
  if (!user?.email) throw new Error("Conta não autenticada.");
  const credential = authApi.EmailAuthProvider.credential(user.email, current);
  await authApi.reauthenticateWithCredential(user, credential);
  await authApi.updatePassword(user, next);
  await logout();
}
export async function updateName(displayName) {
  if (!auth?.currentUser) throw new Error("Conta não autenticada.");
  await authApi.updateProfile(auth.currentUser, { displayName });
  return auth.currentUser;
}
export function errorMessage(error) {
  switch (error?.code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "E-mail ou senha incorretos. Confira os dados e tente novamente.";
    case "auth/invalid-email": return "Informe um e-mail válido.";
    case "auth/weak-password":
    case "auth/password-does-not-meet-requirements": return "A nova senha não atende aos requisitos definidos para sua conta.";
    case "auth/too-many-requests": return "Muitas tentativas. Aguarde um pouco e tente novamente.";
    case "auth/network-request-failed": return "Falha na conexão. Verifique sua internet e tente novamente.";
    case "auth/user-disabled": return "Não foi possível acessar esta conta. Entre em contato com o responsável.";
    case "auth/requires-recent-login": return "Sua sessão precisa ser confirmada. Entre novamente.";
    case "auth/operation-not-allowed": return "Não foi possível acessar a conta. Entre em contato com o responsável.";
    default: return "Não foi possível concluir a operação. Tente novamente.";
  }
}
