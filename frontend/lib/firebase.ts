"use client"

/**
 * Firebase Authentication & Cloud Firestore Client Integration.
 *
 * Configured for SoulSync's Firebase project (soulsync-b23fe).
 * Preloads only the lightweight App + Auth SDKs so Google popup sign-in opens
 * synchronously on user click without popup-blocker delays or Firestore hangs.
 */

declare global {
  interface Window {
    firebase?: any
  }
}

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyC2N1y6E01Ga6EhM40Z5Nj6_EXZlaMAMvo",
  authDomain: "soulsync-b23fe.firebaseapp.com",
  projectId: "soulsync-b23fe",
  storageBucket: "soulsync-b23fe.firebasestorage.app",
  messagingSenderId: "30766783030",
  appId: "1:30766783030:web:775be2db25e7fcc6a89697",
  measurementId: "G-QWWDER9V2W",
}

const FIRESTORE_ENABLED = process.env.NEXT_PUBLIC_ENABLE_FIRESTORE === "true"

export function isFirebaseConfigured(): boolean {
  return Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.apiKey.startsWith("AIza"))
}

let _authSdkPromise: Promise<any> | null = null
let _firestoreSdkPromise: Promise<any> | null = null

function loadScript(id: string, src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(id) as HTMLScriptElement | null
    if (existing) {
      if (existing.dataset.loaded === "true") {
        resolve()
        return
      }
      const onLoad = () => resolve()
      const onError = () => reject(new Error(`Failed to load ${src}`))
      existing.addEventListener("load", onLoad, { once: true })
      existing.addEventListener("error", onError, { once: true })
      return
    }
    const s = document.createElement("script")
    s.id = id
    s.src = src
    s.async = true
    s.onload = () => {
      s.dataset.loaded = "true"
      resolve()
    }
    s.onerror = () => {
      s.remove()
      reject(new Error(`Failed to load ${src}`))
    }
    document.head.appendChild(s)
  })
}

export async function getFirebaseApp(): Promise<any | null> {
  if (typeof window === "undefined" || !isFirebaseConfigured()) {
    return null
  }
  if (window.firebase?.apps?.length > 0 && typeof window.firebase.auth === "function") {
    return window.firebase
  }
  if (_authSdkPromise) {
    return _authSdkPromise
  }

  _authSdkPromise = (async () => {
    try {
      await loadScript(
        "fb-app-sdk",
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"
      )
      await loadScript(
        "fb-auth-sdk",
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"
      )

      const fb = window.firebase
      if (!fb) {
        _authSdkPromise = null
        return null
      }
      if (!fb.apps || fb.apps.length === 0) {
        fb.initializeApp(FIREBASE_CONFIG)
      }
      return fb
    } catch (err) {
      _authSdkPromise = null
      throw err
    }
  })()

  return _authSdkPromise
}

export type FirebaseGoogleAuthResult = {
  idToken: string
  email: string
  name: string
  uid: string
}

function extractUserPayload(user: any, idToken: string): FirebaseGoogleAuthResult {
  const providerProfile = (user?.providerData && user.providerData[0]) || {}
  const email = user?.email || providerProfile?.email || ""
  const name =
    user?.displayName ||
    providerProfile?.displayName ||
    (email ? email.split("@")[0] : "SoulSync User")
  return {
    idToken,
    email,
    name,
    uid: user?.uid || "",
  }
}

export async function consumeFirebaseRedirectResult(): Promise<FirebaseGoogleAuthResult | null> {
  if (typeof window === "undefined" || !isFirebaseConfigured()) return null
  try {
    const fb = await getFirebaseApp()
    if (!fb) return null
    const result = await fb.auth().getRedirectResult()
    if (result && result.user) {
      const idToken = await result.user.getIdToken()
      return extractUserPayload(result.user, idToken)
    }
  } catch (err) {
    console.warn("Firebase redirect check failed:", err)
  }
  return null
}

export async function signInWithFirebaseGoogle(): Promise<FirebaseGoogleAuthResult | "REDIRECTING"> {
  const fb = await getFirebaseApp()
  if (!fb) {
    throw new Error("Unable to load Google authentication services. Check your connection.")
  }

  const provider = new fb.auth.GoogleAuthProvider()
  provider.addScope("email")
  provider.addScope("profile")
  provider.setCustomParameters({ prompt: "select_account" })

  try {
    const result = await fb.auth().signInWithPopup(provider)
    const user = result.user
    if (!user) {
      throw new Error("No Google user returned from sign-in.")
    }
    const idToken = await user.getIdToken(true)
    return extractUserPayload(user, idToken)
  } catch (err: any) {
    const code = err?.code || ""
    // If browser blocked the popup window, seamlessly fall back to full-page redirect
    if (code === "auth/popup-blocked") {
      await fb.auth().signInWithRedirect(provider)
      return "REDIRECTING"
    }
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw new Error("Google sign-in popup was closed before finishing.")
    }
    throw err
  }
}

export async function syncDocumentToFirestore(
  collectionName: string,
  docId: string,
  data: Record<string, any>
): Promise<void> {
  if (typeof window === "undefined" || !FIRESTORE_ENABLED || !isFirebaseConfigured()) return
  try {
    const fb = await getFirebaseApp()
    if (!fb) return
    if (!_firestoreSdkPromise) {
      _firestoreSdkPromise = loadScript(
        "fb-firestore-sdk",
        "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js"
      )
    }
    await _firestoreSdkPromise
    const writePromise = fb
      .firestore()
      .collection(collectionName)
      .doc(docId)
      .set(
        {
          ...data,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
    // Never allow Firestore offline queue to hang caller
    await Promise.race([
      writePromise,
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ])
  } catch (err) {
    console.debug(`Firestore sync (${collectionName}/${docId}) skipped:`, err)
  }
}
