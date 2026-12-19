
export const firebaseConfig = {
  apiKey: "AIzaSyDLaq1F5cRdof5q2D1U_6D3uigjnpmxvKc",
  authDomain: "vora-alugueis.firebaseapp.com",
  projectId: "vora-alugueis",
  storageBucket: "vora-alugueis.firebasestorage.app",
  messagingSenderId: "247750625071",
  appId: "1:247750625071:web:1defd397fe370c721743da"
};
export const isConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain &&
  firebaseConfig.projectId && firebaseConfig.appId
);
export const APP_VERSION = "1.0.2";
export const FIREBASE_VERSION = "11.10.0";
