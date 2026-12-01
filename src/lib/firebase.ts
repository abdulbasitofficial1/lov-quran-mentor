import type { FirebaseApp, FirebaseOptions } from "firebase/app";
import type { Auth } from "firebase/auth";
import type { Firestore } from "firebase/firestore";

export type FirebaseServices = {
  app: FirebaseApp;
  auth: Auth;
  firestore: Firestore;
};

let servicesPromise: Promise<FirebaseServices | null> | null = null;

function readFirebaseOptions(): FirebaseOptions | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  if (!apiKey) return null;

  return {
    apiKey,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "quran-mentor-3e7bc.firebaseapp.com",
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "quran-mentor-3e7bc",
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "quran-mentor-3e7bc.firebasestorage.app",
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "91375069975",
    appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:91375069975:web:0bef8d8a6b1b25cf7c2552",
  };
}

/** Initialize Firebase only in the browser; this app continues using Supabase for current features. */
export async function initializeFirebase(): Promise<FirebaseServices | null> {
  if (typeof window === "undefined") return null;
  const options = readFirebaseOptions();
  if (!options) return null;
  if (servicesPromise) return servicesPromise;

  servicesPromise = (async () => {
    const [appSdk, authSdk, firestoreSdk] = await Promise.all([
      import("firebase/app"),
      import("firebase/auth"),
      import("firebase/firestore"),
    ]);
    const existingApp = appSdk.getApps().find((app) => app.name === "[DEFAULT]");
    const app = existingApp ?? appSdk.initializeApp(options);
    return {
      app,
      auth: authSdk.getAuth(app),
      firestore: firestoreSdk.getFirestore(app),
    };
  })();

  try {
    return await servicesPromise;
  } catch (error) {
    servicesPromise = null;
    throw error;
  }
}