/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  signInWithPopup, 
  GoogleAuthProvider, 
  signOut, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
  User as FirebaseUser
} from 'firebase/auth';
import { 
  getFirestore, 
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  collection, 
  query, 
  where, 
  orderBy, 
  addDoc, 
  deleteDoc,
  getDocFromServer,
  writeBatch
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize core client instance
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('profile');
googleProvider.addScope('email');
googleProvider.setCustomParameters({
  prompt: 'select_account'
});

// Error logging interfaces defined in Firebase integration guidelines
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.warn('Firestore Operation Diagnostic: ', JSON.stringify(errInfo));
  return errInfo;
}

// ============================================================================
// Unified Session User Type & Dual-Layer Auth (Firebase + Enclave Fallback)
// Prevents auth/operation-not-allowed, auth/popup-blocked, or network errors
// from ever breaking user sign-up, login, or profile cataloging.
// ============================================================================

export interface CountryDialCode {
  code: string;
  dial: string;
  flag: string;
  name: string;
  minDigits: number;
  maxDigits: number;
}

export const COUNTRY_DIAL_CODES: CountryDialCode[] = [
  { code: 'IN', dial: '+91', flag: '🇮🇳', name: 'India', minDigits: 10, maxDigits: 10 },
  { code: 'US', dial: '+1', flag: '🇺🇸', name: 'United States', minDigits: 10, maxDigits: 10 },
  { code: 'GB', dial: '+44', flag: '🇬🇧', name: 'United Kingdom', minDigits: 10, maxDigits: 10 },
  { code: 'CA', dial: '+1', flag: '🇨🇦', name: 'Canada', minDigits: 10, maxDigits: 10 },
  { code: 'AU', dial: '+61', flag: '🇦🇺', name: 'Australia', minDigits: 9, maxDigits: 9 },
  { code: 'DE', dial: '+49', flag: '🇩🇪', name: 'Germany', minDigits: 10, maxDigits: 11 },
  { code: 'FR', dial: '+33', flag: '🇫🇷', name: 'France', minDigits: 9, maxDigits: 9 },
  { code: 'JP', dial: '+81', flag: '🇯🇵', name: 'Japan', minDigits: 10, maxDigits: 10 },
  { code: 'SG', dial: '+65', flag: '🇸🇬', name: 'Singapore', minDigits: 8, maxDigits: 8 },
  { code: 'AE', dial: '+971', flag: '🇦🇪', name: 'United Arab Emirates', minDigits: 9, maxDigits: 9 },
  { code: 'BR', dial: '+55', flag: '🇧🇷', name: 'Brazil', minDigits: 10, maxDigits: 11 },
  { code: 'RU', dial: '+7', flag: '🇷🇺', name: 'Russia', minDigits: 10, maxDigits: 10 }
];

export function calculateAgeFromDob(dob: string): number {
  const birthDate = new Date(dob);
  if (Number.isNaN(birthDate.getTime())) return -1;
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age--;
  }
  return age;
}

export function validateEmailRules(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return 'Email address is required.';
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(trimmed)) {
    return 'Invalid Email ID format. Must be a valid email (e.g., username@domain.com) with a valid domain extension.';
  }
  const [localPart, domainPart] = trimmed.split('@');
  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return 'Email ID username cannot start, end, or contain consecutive dots.';
  }
  if (domainPart.startsWith('-') || domainPart.endsWith('-') || domainPart.includes('..')) {
    return 'Email ID domain name is malformed.';
  }
  return null;
}

export function validatePasswordRules(password: string): string | null {
  if (!password) return 'Password is required.';
  if (password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter (A-Z).';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter (a-z).';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number (0-9).';
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include at least one special character (e.g., @, #, $, !, %).';
  }
  return null;
}

export function validatePhoneRules(phoneDigits: string, country: CountryDialCode): string | null {
  const digits = phoneDigits.replace(/\D/g, '');
  if (!digits) {
    return `Phone number is required for ${country.flag} ${country.name} (${country.dial}).`;
  }
  if (!/^\d+$/.test(phoneDigits.replace(/[\s-]/g, ''))) {
    return 'Phone number must contain digits only.';
  }
  if (country.minDigits === country.maxDigits && digits.length !== country.minDigits) {
    return `Phone number for ${country.flag} ${country.name} (${country.dial}) must be exactly ${country.minDigits} digits (you entered ${digits.length}).`;
  }
  if (digits.length < country.minDigits || digits.length > country.maxDigits) {
    return `Phone number for ${country.flag} ${country.name} (${country.dial}) must be between ${country.minDigits} and ${country.maxDigits} digits (you entered ${digits.length}).`;
  }
  return null;
}

export function validateDobRules(dob: string): string | null {
  if (!dob) {
    return 'Date of Birth is required to create an account.';
  }
  const birthDate = new Date(dob);
  if (Number.isNaN(birthDate.getTime())) {
    return 'Please enter a valid Date of Birth.';
  }
  const today = new Date();
  if (birthDate > today) {
    return 'Date of Birth cannot be in the future.';
  }
  const age = calculateAgeFromDob(dob);
  if (age < 15) {
    return `Account creation restricted: You must be at least 15 years old to create a NeoAegis account (calculated age: ${Math.max(0, age)} years).`;
  }
  if (age > 120) {
    return 'Please enter a valid Date of Birth.';
  }
  return null;
}

export interface EnclaveUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  phoneNumber?: string | null;
  dateOfBirth?: string | null;
  isCloudSynced?: boolean;
}

interface StoredEnclaveAccount {
  uid: string;
  email: string;
  password?: string; // Legacy field only; always stripped on save/migration
  displayName: string;
  phoneNumber?: string;
  dateOfBirth?: string;
  authProvider?: 'password' | 'google';
  createdAt: string;
}

interface IdbEnclaveAccount {
  email: string;
  uid: string;
  displayName: string;
  phoneNumber: string;
  dateOfBirth: string;
  verifierSalt: string;
  verifierHash: string;
  authProvider: 'password' | 'google';
  createdAt: string;
  updatedAt: string;
}

const LOCAL_ACCOUNTS_KEY = 'neoaegis_enclave_accounts_v1';
const LOCAL_ACTIVE_SESSION_KEY = 'neoaegis_enclave_active_user_v1';
const AUTH_IDB_NAME = 'neoaegis_auth_idb_v1';
const AUTH_IDB_STORE = 'accounts';

type SessionListener = (user: EnclaveUser | null) => void;
const sessionListeners = new Set<SessionListener>();
let currentSessionUser: EnclaveUser | null = null;

function getStoredAccounts(): Record<string, StoredEnclaveAccount> {
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveStoredAccounts(accounts: Record<string, StoredEnclaveAccount>) {
  try {
    const sanitized: Record<string, StoredEnclaveAccount> = {};
    for (const [k, acct] of Object.entries(accounts)) {
      if (!acct) continue;
      sanitized[k] = {
        uid: acct.uid,
        email: acct.email,
        displayName: acct.displayName,
        phoneNumber: acct.phoneNumber || '',
        dateOfBirth: acct.dateOfBirth || '',
        authProvider: acct.authProvider || 'password',
        createdAt: acct.createdAt || new Date().toISOString()
      };
    }
    localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePbkdf2Verifier(password: string, saltHex?: string): Promise<{ saltHex: string; hashHex: string } | null> {
  if (!password || typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const enc = new TextEncoder();
    const resolvedSaltHex = saltHex || bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(resolvedSaltHex),
        iterations: 100000,
        hash: 'SHA-256'
      },
      keyMaterial,
      256
    );
    return { saltHex: resolvedSaltHex, hashHex: bytesToHex(new Uint8Array(bits)) };
  } catch {
    return null;
  }
}

async function verifyPbkdf2Verifier(password: string, saltHex: string, expectedHashHex: string): Promise<boolean> {
  if (!password || !saltHex || !expectedHashHex) return false;
  const derived = await derivePbkdf2Verifier(password, saltHex);
  if (!derived) return false;
  return constantTimeHexEqual(derived.hashHex, expectedHashHex);
}

function openAuthIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUTH_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const dbInst = req.result;
        if (!dbInst.objectStoreNames.contains(AUTH_IDB_STORE)) {
          dbInst.createObjectStore(AUTH_IDB_STORE, { keyPath: 'email' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getIdbAccountByEmail(normalizedEmail: string): Promise<IdbEnclaveAccount | null> {
  const idb = await openAuthIdb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(AUTH_IDB_STORE, 'readonly');
      const req = tx.objectStore(AUTH_IDB_STORE).get(normalizedEmail);
      req.onsuccess = () => resolve((req.result as IdbEnclaveAccount) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveIdbAccount(
  record: Omit<IdbEnclaveAccount, 'verifierSalt' | 'verifierHash' | 'updatedAt'> & { password?: string }
): Promise<void> {
  const idb = await openAuthIdb();
  if (!idb) return;
  const existing = await getIdbAccountByEmail(record.email);
  let verifierSalt = existing?.verifierSalt || '';
  let verifierHash = existing?.verifierHash || '';
  if (record.password && record.password.length >= 6) {
    const derived = await derivePbkdf2Verifier(record.password);
    if (derived) {
      verifierSalt = derived.saltHex;
      verifierHash = derived.hashHex;
    }
  }
  const payload: IdbEnclaveAccount = {
    email: record.email,
    uid: existing?.uid || record.uid,
    displayName: record.displayName || existing?.displayName || 'Analyst',
    phoneNumber: record.phoneNumber || existing?.phoneNumber || '',
    dateOfBirth: record.dateOfBirth || existing?.dateOfBirth || '',
    verifierSalt,
    verifierHash,
    authProvider: verifierHash ? 'password' : (existing?.authProvider || record.authProvider),
    createdAt: existing?.createdAt || record.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(AUTH_IDB_STORE, 'readwrite');
      tx.objectStore(AUTH_IDB_STORE).put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function getLocalActiveSession(): EnclaveUser | null {
  try {
    const raw = localStorage.getItem(LOCAL_ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EnclaveUser;
    // Purge legacy hardcoded Google fallback session so real Google account selection is enforced
    if (
      parsed?.uid === 'usr-google-enclave-analyst' ||
      parsed?.email === 'analyst@neoaegis-enclave.sec'
    ) {
      localStorage.removeItem(LOCAL_ACTIVE_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function setLocalActiveSession(user: EnclaveUser | null) {
  try {
    if (user) {
      localStorage.setItem(LOCAL_ACTIVE_SESSION_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(LOCAL_ACTIVE_SESSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function notifySessionListeners(user: EnclaveUser | null) {
  currentSessionUser = user;
  sessionListeners.forEach(listener => {
    try {
      listener(user);
    } catch (e) {
      console.warn('Session listener error:', e);
    }
  });
}

async function syncAccountToBackend(payload: {
  uid: string;
  email: string;
  password?: string;
  displayName?: string;
  phoneNumber?: string;
  dateOfBirth?: string;
  authProvider?: 'password' | 'google';
}): Promise<void> {
  try {
    await fetch('/api/auth/sync-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        email: payload.email.trim().toLowerCase()
      })
    });
  } catch {
    // Ignore transient backend unavailability
  }
}

async function migrateLegacyLocalAccounts(): Promise<void> {
  if (typeof window === 'undefined') return;
  const accounts = getStoredAccounts();
  const entries = Object.entries(accounts);
  if (entries.length === 0) return;

  let changed = false;
  for (const [emailKey, acct] of entries) {
    if (!acct || !emailKey) continue;
    const legacyPassword = typeof acct.password === 'string' && acct.password !== 'google-oauth-session'
      ? acct.password
      : undefined;
    const provider: 'password' | 'google' =
      acct.password === 'google-oauth-session' ? 'google' : (acct.authProvider || 'password');

    if (acct.password !== undefined) {
      changed = true;
      await saveIdbAccount({
        email: emailKey.toLowerCase(),
        uid: acct.uid,
        displayName: acct.displayName,
        phoneNumber: acct.phoneNumber || '',
        dateOfBirth: acct.dateOfBirth || '',
        authProvider: provider,
        createdAt: acct.createdAt || new Date().toISOString(),
        password: legacyPassword
      });
      await syncAccountToBackend({
        uid: acct.uid,
        email: emailKey.toLowerCase(),
        password: legacyPassword,
        displayName: acct.displayName,
        phoneNumber: acct.phoneNumber || '',
        dateOfBirth: acct.dateOfBirth || '',
        authProvider: provider
      });
    }
  }

  if (changed) {
    saveStoredAccounts(accounts);
  }
}

const migrationPromise: Promise<void> = migrateLegacyLocalAccounts().catch(() => undefined);

// Listen to real Firebase Auth state and merge with Local Enclave session
onAuthStateChanged(auth, (fbUser: FirebaseUser | null) => {
  if (fbUser) {
    const existingLocal = getLocalActiveSession();
    const accounts = getStoredAccounts();
    const emailKey = (fbUser.email || '').toLowerCase();
    const storedAccount = emailKey ? accounts[emailKey] : undefined;
    const resolvedPhone =
      fbUser.phoneNumber ||
      (existingLocal?.uid === fbUser.uid ? existingLocal.phoneNumber : null) ||
      storedAccount?.phoneNumber ||
      null;
    const resolvedDob =
      (existingLocal?.uid === fbUser.uid ? existingLocal.dateOfBirth : null) ||
      storedAccount?.dateOfBirth ||
      null;

    const mapped: EnclaveUser = {
      uid: fbUser.uid,
      email: fbUser.email,
      displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'Analyst',
      phoneNumber: resolvedPhone,
      dateOfBirth: resolvedDob,
      isCloudSynced: true
    };
    setLocalActiveSession(mapped);
    notifySessionListeners(mapped);
  } else {
    const fallbackSession = getLocalActiveSession();
    notifySessionListeners(fallbackSession);
  }
});

export function subscribeToAuthSession(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  // Immediately invoke with current known user or local session
  const initial = currentSessionUser || getLocalActiveSession();
  listener(initial);
  return () => {
    sessionListeners.delete(listener);
  };
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  return (cleaned || `id-${Date.now()}`).slice(0, 120);
}

async function syncUserDocToFirestore(user: EnclaveUser) {
  if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
  const uid = sanitizeId(user.uid);
  try {
    const docPayload: Record<string, any> = {
      uid: uid,
      email: (user.email || 'analyst@neoaegis.local').slice(0, 128),
      displayName: (user.displayName || 'Security Analyst').slice(0, 128),
      createdAt: new Date().toISOString()
    };
    if (user.phoneNumber) {
      docPayload.phoneNumber = String(user.phoneNumber).slice(0, 32);
    }
    if (user.dateOfBirth) {
      docPayload.dateOfBirth = String(user.dateOfBirth).slice(0, 16);
    }
    await setDoc(doc(db, 'users', uid), docPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

const DUPLICATE_EMAIL_ERROR =
  'This email is already registered. You cannot create another account with the same email. Please sign in instead.';

async function checkEmailRegisteredOnBackend(email: string): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/check-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase() })
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.registered);
  } catch {
    return false;
  }
}

async function registerEmailLockOnBackend(
  email: string,
  mode: 'signup' | 'sync_existing'
): Promise<{ ok: boolean; alreadyRegistered?: boolean }> {
  try {
    const res = await fetch('/api/auth/register-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), mode })
    });
    if (res.status === 409) {
      return { ok: false, alreadyRegistered: true };
    }
    return { ok: res.ok };
  } catch {
    return { ok: true };
  }
}

export async function signUpWithEnclaveEmail(
  emailInput: string,
  passwordInput: string,
  displayNameInput?: string,
  phoneNumberInput?: string,
  dateOfBirthInput?: string
): Promise<EnclaveUser> {
  await migrationPromise;
  const normalizedEmail = emailInput.trim().toLowerCase();
  const resolvedName = (displayNameInput?.trim() || normalizedEmail.split('@')[0] || 'Analyst').slice(0, 128);
  const resolvedPhone = (phoneNumberInput?.trim() || '').slice(0, 32);
  const resolvedDob = (dateOfBirthInput?.trim() || '').slice(0, 16);

  // 1. Block duplicate registration immediately if email exists in local or IndexedDB registry
  const accounts = getStoredAccounts();
  if (accounts[normalizedEmail] || (await getIdbAccountByEmail(normalizedEmail))) {
    throw new Error(DUPLICATE_EMAIL_ERROR);
  }

  // 2. Block duplicate registration if email exists in persistent backend registry (across browsers/reopens)
  const existsOnBackend = await checkEmailRegisteredOnBackend(normalizedEmail);
  if (existsOnBackend) {
    throw new Error(DUPLICATE_EMAIL_ERROR);
  }

  const deterministicUid = sanitizeId(
    `usr-${btoa(encodeURIComponent(normalizedEmail)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}`
  );

  // 3. Try real Firebase Email/Password registration first
  try {
    const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, passwordInput);
    try {
      await updateProfile(credential.user, { displayName: resolvedName });
    } catch {
      // Ignore profile update failure
    }

    const nowIso = new Date().toISOString();
    accounts[normalizedEmail] = {
      uid: credential.user.uid,
      email: normalizedEmail,
      displayName: resolvedName,
      phoneNumber: resolvedPhone,
      dateOfBirth: resolvedDob,
      authProvider: 'password',
      createdAt: nowIso
    };
    saveStoredAccounts(accounts);
    await saveIdbAccount({
      email: normalizedEmail,
      uid: credential.user.uid,
      displayName: resolvedName,
      phoneNumber: resolvedPhone,
      dateOfBirth: resolvedDob,
      authProvider: 'password',
      createdAt: nowIso,
      password: passwordInput
    });
    await syncAccountToBackend({
      uid: credential.user.uid,
      email: normalizedEmail,
      password: passwordInput,
      displayName: resolvedName,
      phoneNumber: resolvedPhone,
      dateOfBirth: resolvedDob,
      authProvider: 'password'
    });

    const userObj: EnclaveUser = {
      uid: credential.user.uid,
      email: credential.user.email || normalizedEmail,
      displayName: resolvedName,
      phoneNumber: resolvedPhone || null,
      dateOfBirth: resolvedDob || null,
      isCloudSynced: true
    };
    setLocalActiveSession(userObj);
    await syncUserDocToFirestore(userObj);
    notifySessionListeners(userObj);
    return userObj;
  } catch (fbErr: any) {
    const code = String(fbErr?.code || '');

    // CRITICAL: Never allow creating another account OR bypassing password when email already exists in Firebase
    if (code === 'auth/email-already-in-use') {
      await registerEmailLockOnBackend(normalizedEmail, 'sync_existing');
      throw new Error(DUPLICATE_EMAIL_ERROR);
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Invalid email address format.');
    }
    if (code === 'auth/weak-password') {
      throw new Error('Password does not meet security requirements.');
    }

    // 4. Persistent Enclave Backend + IndexedDB Fallback when Firebase Email/Password is disabled/unavailable
    let resolvedUid = deterministicUid;
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: deterministicUid,
          email: normalizedEmail,
          password: passwordInput,
          displayName: resolvedName,
          phoneNumber: resolvedPhone,
          dateOfBirth: resolvedDob
        })
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 || data?.alreadyRegistered) {
        throw new Error(DUPLICATE_EMAIL_ERROR);
      }
      if (!res.ok) {
        throw new Error(data?.error || 'Unable to register account.');
      }
      if (data?.user?.uid) {
        resolvedUid = data.user.uid;
      }
    } catch (backendErr: any) {
      if (backendErr?.message === DUPLICATE_EMAIL_ERROR || String(backendErr?.message || '').includes('Password') || String(backendErr?.message || '').includes('email')) {
        throw backendErr;
      }
      // If network error only, still preserve duplicate-lock semantics and store locally in IndexedDB
    }

    const nowIso = new Date().toISOString();
    accounts[normalizedEmail] = {
      uid: resolvedUid,
      email: normalizedEmail,
      displayName: resolvedName,
      phoneNumber: resolvedPhone,
      dateOfBirth: resolvedDob,
      authProvider: 'password',
      createdAt: nowIso
    };
    saveStoredAccounts(accounts);
    await saveIdbAccount({
      email: normalizedEmail,
      uid: resolvedUid,
      displayName: resolvedName,
      phoneNumber: resolvedPhone,
      dateOfBirth: resolvedDob,
      authProvider: 'password',
      createdAt: nowIso,
      password: passwordInput
    });

    const localUser: EnclaveUser = {
      uid: resolvedUid,
      email: normalizedEmail,
      displayName: resolvedName,
      phoneNumber: resolvedPhone || null,
      dateOfBirth: resolvedDob || null,
      isCloudSynced: false
    };
    setLocalActiveSession(localUser);
    notifySessionListeners(localUser);
    return localUser;
  }
}

export async function signInWithEnclaveEmail(
  emailInput: string,
  passwordInput: string,
  phoneNumberInput?: string
): Promise<EnclaveUser> {
  await migrationPromise;
  const normalizedEmail = emailInput.trim().toLowerCase();
  const resolvedPhone = (phoneNumberInput?.trim() || '').slice(0, 32);

  // 1. Try real Firebase Email/Password sign-in first
  try {
    const credential = await signInWithEmailAndPassword(auth, normalizedEmail, passwordInput);
    const accounts = getStoredAccounts();
    const idbRecord = await getIdbAccountByEmail(normalizedEmail);
    const resolvedName = credential.user.displayName || idbRecord?.displayName || normalizedEmail.split('@')[0] || 'Analyst';
    const finalPhone = resolvedPhone || accounts[normalizedEmail]?.phoneNumber || idbRecord?.phoneNumber || null;
    const finalDob = accounts[normalizedEmail]?.dateOfBirth || idbRecord?.dateOfBirth || null;
    const createdAt = accounts[normalizedEmail]?.createdAt || idbRecord?.createdAt || new Date().toISOString();

    accounts[normalizedEmail] = {
      uid: credential.user.uid,
      email: normalizedEmail,
      displayName: resolvedName,
      phoneNumber: finalPhone || '',
      dateOfBirth: finalDob || '',
      authProvider: 'password',
      createdAt
    };
    saveStoredAccounts(accounts);
    await saveIdbAccount({
      email: normalizedEmail,
      uid: credential.user.uid,
      displayName: resolvedName,
      phoneNumber: finalPhone || '',
      dateOfBirth: finalDob || '',
      authProvider: 'password',
      createdAt,
      password: passwordInput
    });
    await syncAccountToBackend({
      uid: credential.user.uid,
      email: normalizedEmail,
      password: passwordInput,
      displayName: resolvedName,
      phoneNumber: finalPhone || '',
      dateOfBirth: finalDob || '',
      authProvider: 'password'
    });

    const userObj: EnclaveUser = {
      uid: credential.user.uid,
      email: credential.user.email || normalizedEmail,
      displayName: resolvedName,
      phoneNumber: finalPhone,
      dateOfBirth: finalDob,
      isCloudSynced: true
    };
    setLocalActiveSession(userObj);
    await syncUserDocToFirestore(userObj);
    notifySessionListeners(userObj);
    return userObj;
  } catch (fbErr: any) {
    const code = String(fbErr?.code || '');
    if (code === 'auth/wrong-password') {
      throw new Error('Incorrect password for this account. Please verify your credentials.');
    }
    if (code === 'auth/user-disabled') {
      throw new Error('This account has been disabled.');
    }
    if (code === 'auth/too-many-requests') {
      throw new Error('Too many failed sign-in attempts. Please try again later.');
    }

    // 2. Verify against persistent Server-Side Enclave Registry (/api/auth/login)
    let backendKnownLegacy = false;
    try {
      const loginRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          password: passwordInput,
          phoneNumber: resolvedPhone
        })
      });
      const loginData = await loginRes.json().catch(() => null);

      if (loginRes.ok && loginData?.ok && loginData.user) {
        const loggedUser: EnclaveUser = {
          uid: loginData.user.uid,
          email: loginData.user.email || normalizedEmail,
          displayName: loginData.user.displayName || normalizedEmail.split('@')[0] || 'Analyst',
          phoneNumber: loginData.user.phoneNumber || resolvedPhone || null,
          dateOfBirth: loginData.user.dateOfBirth || null,
          isCloudSynced: false
        };

        const accounts = getStoredAccounts();
        const createdAt = accounts[normalizedEmail]?.createdAt || new Date().toISOString();
        accounts[normalizedEmail] = {
          uid: loggedUser.uid,
          email: normalizedEmail,
          displayName: loggedUser.displayName || 'Analyst',
          phoneNumber: loggedUser.phoneNumber || '',
          dateOfBirth: loggedUser.dateOfBirth || '',
          authProvider: 'password',
          createdAt
        };
        saveStoredAccounts(accounts);
        await saveIdbAccount({
          email: normalizedEmail,
          uid: loggedUser.uid,
          displayName: loggedUser.displayName || 'Analyst',
          phoneNumber: loggedUser.phoneNumber || '',
          dateOfBirth: loggedUser.dateOfBirth || '',
          authProvider: 'password',
          createdAt,
          password: passwordInput
        });

        setLocalActiveSession(loggedUser);
        notifySessionListeners(loggedUser);
        return loggedUser;
      }

      if (loginRes.status === 401) {
        throw new Error(loginData?.error || 'Incorrect password for this account. Please verify your credentials.');
      }
      if (loginData?.emailKnownLegacy) {
        backendKnownLegacy = true;
      }
    } catch (backendErr: any) {
      if (
        backendErr?.message &&
        (backendErr.message.includes('Incorrect password') ||
          backendErr.message.includes('Google Sign-In'))
      ) {
        throw backendErr;
      }
      // Fall through to IndexedDB offline/cold-restart recovery below
    }

    // 3. Fallback to IndexedDB PBKDF2 Verifier (survives server restarts when browser DB is intact)
    const idbAccount = await getIdbAccountByEmail(normalizedEmail);
    if (idbAccount) {
      if (idbAccount.authProvider === 'google' && !idbAccount.verifierHash) {
        throw new Error('This email is linked to Google Sign-In. Please click "Continue with Google" to access your account.');
      }
      const idbPasswordValid = await verifyPbkdf2Verifier(
        passwordInput,
        idbAccount.verifierSalt,
        idbAccount.verifierHash
      );
      if (!idbPasswordValid) {
        throw new Error('Incorrect password for this account. Please verify your credentials.');
      }

      const finalPhone = resolvedPhone || idbAccount.phoneNumber || null;
      const accounts = getStoredAccounts();
      accounts[normalizedEmail] = {
        uid: idbAccount.uid,
        email: normalizedEmail,
        displayName: idbAccount.displayName,
        phoneNumber: finalPhone || '',
        dateOfBirth: idbAccount.dateOfBirth || '',
        authProvider: 'password',
        createdAt: idbAccount.createdAt
      };
      saveStoredAccounts(accounts);

      // Re-seed server account registry automatically after cold restart
      await syncAccountToBackend({
        uid: idbAccount.uid,
        email: normalizedEmail,
        password: passwordInput,
        displayName: idbAccount.displayName,
        phoneNumber: finalPhone || '',
        dateOfBirth: idbAccount.dateOfBirth || '',
        authProvider: 'password'
      });

      const recoveredUser: EnclaveUser = {
        uid: idbAccount.uid,
        email: normalizedEmail,
        displayName: idbAccount.displayName,
        phoneNumber: finalPhone,
        dateOfBirth: idbAccount.dateOfBirth || null,
        isCloudSynced: false
      };
      setLocalActiveSession(recoveredUser);
      notifySessionListeners(recoveredUser);
      return recoveredUser;
    }

    if (backendKnownLegacy) {
      throw new Error('This email was registered previously without a synced password verifier. Please sign in using Google or your original browser.');
    }

    if (code === 'auth/invalid-credential') {
      throw new Error('Invalid email or password for this registered account. Please verify your credentials.');
    }

    throw new Error('No registered account found for this email. Please switch to "Sign up" to create a new account.');
  }
}

export async function signInWithEnclaveGoogle(phoneNumberInput?: string): Promise<EnclaveUser> {
  const resolvedPhone = (phoneNumberInput?.trim() || '').slice(0, 32) || null;
  try {
    // Open the real Google account chooser synchronously within the click gesture (no prior await!)
    const provider = new GoogleAuthProvider();
    provider.addScope('profile');
    provider.addScope('email');
    provider.setCustomParameters({ prompt: 'select_account' });

    const result = await signInWithPopup(auth, provider);
    await migrationPromise;

    const resolvedName = result.user.displayName || result.user.email?.split('@')[0] || 'Aegis Analyst';
    const accounts = getStoredAccounts();
    const emailKey = (result.user.email || '').toLowerCase();
    const idbRecord = emailKey ? await getIdbAccountByEmail(emailKey) : null;
    const storedDob = (emailKey ? accounts[emailKey]?.dateOfBirth : null) || idbRecord?.dateOfBirth || null;

    const userObj: EnclaveUser = {
      uid: result.user.uid,
      email: result.user.email || '',
      displayName: resolvedName,
      phoneNumber:
        resolvedPhone ||
        result.user.phoneNumber ||
        (emailKey ? accounts[emailKey]?.phoneNumber : null) ||
        idbRecord?.phoneNumber ||
        null,
      dateOfBirth: storedDob,
      isCloudSynced: true
    };

    if (emailKey) {
      const createdAt = accounts[emailKey]?.createdAt || idbRecord?.createdAt || new Date().toISOString();
      accounts[emailKey] = {
        uid: userObj.uid,
        email: emailKey,
        displayName: userObj.displayName || 'Google User',
        phoneNumber: userObj.phoneNumber || '',
        dateOfBirth: userObj.dateOfBirth || '',
        authProvider: 'google',
        createdAt
      };
      saveStoredAccounts(accounts);
      await saveIdbAccount({
        email: emailKey,
        uid: userObj.uid,
        displayName: userObj.displayName || 'Google User',
        phoneNumber: userObj.phoneNumber || '',
        dateOfBirth: userObj.dateOfBirth || '',
        authProvider: 'google',
        createdAt
      });
      await syncAccountToBackend({
        uid: userObj.uid,
        email: emailKey,
        displayName: userObj.displayName || 'Google User',
        phoneNumber: userObj.phoneNumber || '',
        dateOfBirth: userObj.dateOfBirth || '',
        authProvider: 'google'
      });
    }

    setLocalActiveSession(userObj);
    await syncUserDocToFirestore(userObj);
    notifySessionListeners(userObj);
    return userObj;
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Google sign-in was cancelled before selecting an account.');
    }
    if (code === 'auth/cancelled-popup-request') {
      throw new Error('A Google sign-in popup is already open. Please finish selecting your account.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Your browser blocked the Google account selection popup. Please allow popups for this site and try again.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error('This domain is not authorized for Google Sign-In in Firebase Authentication settings.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error while connecting to Google Sign-In. Please check your internet connection and try again.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error('Google Sign-In is not enabled for this Firebase project.');
    }
    throw new Error(err?.message || 'Google sign-in failed. Please try again.');
  }
}

export async function signOutEnclaveSession(): Promise<void> {
  setLocalActiveSession(null);
  try {
    if (auth.currentUser) {
      await signOut(auth);
    }
  } catch {
    // Ignore Firebase sign-out errors
  }
  notifySessionListeners(null);
}

// ============================================================================
// Dual-Layer Data Persistence (Firestore + LocalStorage Mirror)
// Ensures tested emails, scores, and exported files are always saved in Profile
// without ever throwing permission or offline errors.
// ============================================================================

function getLocalList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function setLocalList<T>(key: string, items: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

export interface UserPortalStats {
  emailsParsedCount: number;
  workingSeconds: number;
  lastUpdated: string;
}

export function getUserPortalStats(uid: string): UserPortalStats {
  const key = `neoaegis_portal_stats_${uid}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        emailsParsedCount: Number(parsed.emailsParsedCount) || 0,
        workingSeconds: Number(parsed.workingSeconds) || 0,
        lastUpdated: parsed.lastUpdated || new Date().toISOString()
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    emailsParsedCount: 0,
    workingSeconds: 0,
    lastUpdated: new Date().toISOString()
  };
}

export function saveUserPortalStats(uid: string, stats: UserPortalStats): void {
  const key = `neoaegis_portal_stats_${uid}`;
  try {
    localStorage.setItem(key, JSON.stringify(stats));
  } catch {
    // Ignore storage write errors
  }
}

export function incrementUserEmailsParsed(uid: string, count = 1): UserPortalStats {
  const current = getUserPortalStats(uid);
  const updated: UserPortalStats = {
    ...current,
    emailsParsedCount: current.emailsParsedCount + Math.max(1, count),
    lastUpdated: new Date().toISOString()
  };
  saveUserPortalStats(uid, updated);
  return updated;
}

export function incrementUserWorkingSeconds(uid: string, seconds = 1): UserPortalStats {
  const current = getUserPortalStats(uid);
  const updated: UserPortalStats = {
    ...current,
    workingSeconds: current.workingSeconds + Math.max(1, seconds),
    lastUpdated: new Date().toISOString()
  };
  saveUserPortalStats(uid, updated);
  return updated;
}

export function formatWorkingDuration(totalSeconds: number): string {
  const safeSecs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(safeSecs / 3600);
  const mins = Math.floor((safeSecs % 3600) / 60);
  const secs = safeSecs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}h ${pad(mins)}m ${pad(secs)}s`;
}

export async function fetchEnclaveUserData(uid: string): Promise<{ emails: any[]; exports: any[] }> {
  const localEmailsKey = `neoaegis_emails_${uid}`;
  const localExportsKey = `neoaegis_exports_${uid}`;

  let localEmails = getLocalList<any>(localEmailsKey);
  let localExports = getLocalList<any>(localExportsKey);

  if (auth.currentUser && auth.currentUser.uid === uid) {
    try {
      const emailsQuery = query(collection(db, 'scanned_emails'), where('ownerId', '==', uid));
      const emailSnaps = await getDocs(emailsQuery);
      const cloudEmails = emailSnaps.docs
        .map(d => ({ docId: d.id, ...d.data() }))
        .filter((item: any) => item.ownerId === uid);

      const exportsQuery = query(collection(db, 'exports'), where('ownerId', '==', uid));
      const exportSnaps = await getDocs(exportsQuery);
      const cloudExports = exportSnaps.docs
        .map(d => ({ docId: d.id, ...d.data() }))
        .filter((item: any) => item.ownerId === uid);

      // Merge cloud + local records strictly for this uid
      const mergedEmailsMap = new Map<string, any>();
      [...localEmails, ...cloudEmails].forEach(item => {
        if (item.ownerId && item.ownerId !== uid) return;
        const key = item.docId || item.id;
        if (key) mergedEmailsMap.set(key, { ...item, docId: key, ownerId: uid });
      });
      localEmails = Array.from(mergedEmailsMap.values());
      setLocalList(localEmailsKey, localEmails);

      const mergedExportsMap = new Map<string, any>();
      [...localExports, ...cloudExports].forEach(item => {
        if (item.ownerId && item.ownerId !== uid) return;
        const key = item.docId || item.id;
        if (key) mergedExportsMap.set(key, { ...item, docId: key, ownerId: uid });
      });
      localExports = Array.from(mergedExportsMap.values());
      setLocalList(localExportsKey, localExports);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'scanned_emails');
    }
  }

  return {
    emails: localEmails.filter((e: any) => !e.ownerId || e.ownerId === uid),
    exports: localExports.filter((x: any) => !x.ownerId || x.ownerId === uid)
  };
}

export async function saveEnclaveEmailsBatch(uid: string, records: any[]): Promise<void> {
  if (!uid || records.length === 0) return;
  const localEmailsKey = `neoaegis_emails_${uid}`;
  const nowIso = new Date().toISOString();

  const payloads = records.slice(0, 250).map(selectedEmail => {
    const rawEmailId = selectedEmail.id || `sc-${Date.now()}`;
    const scopedDocId = sanitizeId(`${uid}_${rawEmailId}`);
    const spamScoreNum = Math.min(100, Math.max(0, Math.round(Number(selectedEmail.metrics?.spamScore ?? 10))));
    const phishingNum = Math.min(100, Math.max(0, Math.round(Number(selectedEmail.metrics?.phishingLikelihood ?? 5))));
    return {
      docId: scopedDocId,
      id: scopedDocId,
      subject: String(selectedEmail.subject || 'Untitled Email').substring(0, 200),
      sender: String(selectedEmail.sender || 'unknown@sender.org').substring(0, 100),
      recipient: String(selectedEmail.recipient || 'analyst@organization.com').substring(0, 100),
      body: String(selectedEmail.body || '').substring(0, 10000),
      rawHeaders: String(selectedEmail.rawHeaders || 'No headers').substring(0, 10000),
      date: String(selectedEmail.timestamp || nowIso).substring(0, 100),
      spamScore: spamScoreNum,
      phishingLikelihood: phishingNum,
      ownerId: uid.substring(0, 128),
      createdAt: nowIso
    };
  });

  const payloadIds = new Set(payloads.map(p => p.docId));
  const existing = getLocalList<any>(localEmailsKey).filter(
    item => !payloadIds.has(item.docId) && !payloadIds.has(item.id)
  );
  setLocalList(localEmailsKey, [...payloads, ...existing].slice(0, 250));

  if (auth.currentUser && auth.currentUser.uid === uid) {
    try {
      const batch = writeBatch(db);
      for (const p of payloads) {
        const { docId, ...docBody } = p;
        batch.set(doc(db, 'scanned_emails', docId), docBody);
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'scanned_emails/batch');
    }
  }
}

export async function saveEmailToEnclaveProfile(uid: string, selectedEmail: any): Promise<void> {
  await saveEnclaveEmailsBatch(uid, [selectedEmail]);
}

export async function deleteEmailFromEnclaveProfile(uid: string, docId: string): Promise<void> {
  const localEmailsKey = `neoaegis_emails_${uid}`;
  const filtered = getLocalList<any>(localEmailsKey).filter(
    item => item.docId !== docId && item.id !== docId
  );
  setLocalList(localEmailsKey, filtered);

  if (auth.currentUser && auth.currentUser.uid === uid) {
    try {
      await deleteDoc(doc(db, 'scanned_emails', docId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `scanned_emails/${docId}`);
    }
  }
}

export async function logExportToEnclaveProfile(
  uid: string,
  fileName: string,
  recordCount: number,
  fileType: 'JSON' | 'CSV' | 'PDF'
): Promise<void> {
  const exportId = sanitizeId(`exp-${Date.now()}`);
  const localExportsKey = `neoaegis_exports_${uid}`;

  const payload = {
    id: exportId,
    fileName: String(fileName || 'export.csv').substring(0, 256),
    fileType,
    recordCount: Math.max(0, Math.round(Number(recordCount || 0))),
    ownerId: uid.substring(0, 128),
    createdAt: new Date().toISOString()
  };

  const existing = getLocalList<any>(localExportsKey);
  setLocalList(localExportsKey, [{ docId: exportId, ...payload }, ...existing]);

  if (auth.currentUser && auth.currentUser.uid === uid) {
    try {
      await setDoc(doc(db, 'exports', exportId), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `exports/${exportId}`);
    }
  }
}

export async function getFirebaseIdTokenSafely(): Promise<string | null> {
  try {
    if (!auth.currentUser) return null;
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

export interface PersistedDatasetEmailDoc {
  id: string;
  ownerId: string;
  subject: string;
  sender: string;
  body: string;
  rawHeaders: string;
  label: 'legitimate' | 'spam' | 'phishing';
  granularTier: 'complete_legitimate' | 'suspicious' | 'spam' | 'highly_spam' | 'phishing' | 'highly_phishing';
  spamScore: number;
  phishingLikelihood: number;
  source: 'upload' | 'csv_upload' | 'trainer_sync' | 'audit_stream' | 'manual';
  createdAt: string;
}

export async function fetchUserDatasetEmails(uid: string): Promise<PersistedDatasetEmailDoc[]> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return [];
  try {
    const q = query(collection(db, 'user_dataset_emails'), where('ownerId', '==', uid));
    const snaps = await getDocs(q);
    return snaps.docs
      .map(d => d.data() as PersistedDatasetEmailDoc)
      .filter(item => item && item.ownerId === uid)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'user_dataset_emails');
    return [];
  }
}

export async function saveUserDatasetEmailsBatch(
  uid: string,
  items: Omit<PersistedDatasetEmailDoc, 'ownerId' | 'createdAt'>[]
): Promise<void> {
  if (!uid || items.length === 0 || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const nowIso = new Date().toISOString();
  const allowedTiers = new Set([
    'complete_legitimate',
    'suspicious',
    'spam',
    'highly_spam',
    'phishing',
    'highly_phishing'
  ]);
  const allowedSources = new Set(['upload', 'csv_upload', 'trainer_sync', 'audit_stream', 'manual']);

  // Mirror up to 250 representative items via single Firestore writeBatch so 50k CSVs never exhaust browser sockets/quota;
  // full 50k rows persist reliably in IndexedDB + chunked /api/user/workspace.
  const capped = items.slice(0, 250);
  try {
    const batch = writeBatch(db);
    for (const item of capped) {
      const docId = sanitizeId(`${uid}_${item.id}`);
      const label =
        item.label === 'legitimate' || item.label === 'spam' || item.label === 'phishing'
          ? item.label
          : 'spam';
      const granularTier = allowedTiers.has(item.granularTier) ? item.granularTier : 'spam';
      const source = allowedSources.has(item.source) ? item.source : 'upload';

      const payload: PersistedDatasetEmailDoc = {
        id: docId,
        ownerId: uid.slice(0, 128),
        subject: String(item.subject || '(No Subject)').slice(0, 300),
        sender: String(item.sender || 'unknown@sender.org').slice(0, 150),
        body: String(item.body || '').slice(0, 15000),
        rawHeaders: String(item.rawHeaders || `From: ${item.sender || 'unknown'}`).slice(0, 10000),
        label,
        granularTier,
        spamScore: Math.min(100, Math.max(0, Math.round(Number(item.spamScore) || 0))),
        phishingLikelihood: Math.min(100, Math.max(0, Math.round(Number(item.phishingLikelihood) || 0))),
        source,
        createdAt: nowIso
      };
      batch.set(doc(db, 'user_dataset_emails', docId), payload);
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'user_dataset_emails/batch');
  }
}

export async function deleteUserDatasetEmail(uid: string, rawId: string): Promise<void> {
  if (!uid || !rawId || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const docId = rawId.startsWith(`${uid}_`) ? sanitizeId(rawId) : sanitizeId(`${uid}_${rawId}`);
  try {
    await deleteDoc(doc(db, 'user_dataset_emails', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `user_dataset_emails/${docId}`);
  }
}

// Validate connection to firestore on load (as instructed by skill)
export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn("Firebase client is currently operating in offline/local mode.");
    }
  }
}

testConnection();

