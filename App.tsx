/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { 
  LayoutDashboard, Mail, Image, FileSpreadsheet, BrainCircuit, Bot, Gauge,
  ShieldCheck, Activity, Sparkles, Clock, AlertTriangle, 
  Settings, Shield, ChevronRight, CheckCircle2, XCircle, User, LogIn, UserPlus, LogOut, Lock, X,
  Menu, Info, Database, Phone, Moon, Sun, Calendar, FileDown
} from 'lucide-react';
import { 
  EnclaveUser,
  COUNTRY_DIAL_CODES,
  validateEmailRules,
  validatePasswordRules,
  validatePhoneRules,
  validateDobRules,
  calculateAgeFromDob,
  subscribeToAuthSession,
  signUpWithEnclaveEmail,
  signInWithEnclaveEmail,
  signInWithEnclaveGoogle,
  signOutEnclaveSession,
  fetchEnclaveUserData,
  fetchUserDatasetEmails,
  getFirebaseIdTokenSafely,
  saveEmailToEnclaveProfile,
  saveEnclaveEmailsBatch,
  saveUserDatasetEmailsBatch,
  getUserPortalStats,
  incrementUserEmailsParsed
} from './src/lib/firebase';
import {
  CollectiveBackendStats,
  classifyGranularEmailTier,
  contributeSamplesToBackend,
  contributeImagesToBackend,
  fetchCollectiveModelFromBackend,
  fetchUserWorkspaceFromBackend,
  hydrateUserLargeDatasetsFromIdb,
  loadUserActiveInspectorImage,
  loadUserBatchReportMeta,
  loadUserBatchRows,
  loadUserImageAssessments,
  loadUserTrainedModel,
  loadUserTrainerImages,
  loadUserTrainerSamples,
  mergeBatchRowsByKey,
  mergeImagesByKey,
  mergeSamplesByKey,
  prepareModelVocabCache,
  saveUserActiveInspectorImage,
  saveUserBatchReportMeta,
  saveUserBatchRows,
  saveUserImageAssessment,
  saveUserImageAssessmentsList,
  saveUserTrainerImages,
  saveUserTrainerSamples,
  setActiveMlUserUid,
  syncUserWorkspaceToBackend
} from './src/lib/localMlEngine';
import Dashboard from './Dashboard';
import EmailAnalyzer from './EmailAnalyzer';
import ImageAnalyzer from './ImageAnalyzer';
import BatchAnalyzer from './BatchAnalyzer';
import ChatAssistant from './ChatAssistant';
import PerformanceMetrics from './PerformanceMetrics';
import TrainerLab from './src/components/TrainerLab';
import UserProfile from './src/components/UserProfile';
import AboutSection, { NeoAegisSymbol } from './src/components/AboutSection';
import InfoButton from './src/components/InfoButton';
import WorkingDurationLabel, { setWorkingDurationUid } from './src/components/WorkingDurationLabel';
import { analyzeEmailWithModel } from './spamEngine';
import { EmailRecord, TrainedModelArtifact, TrainingSample, ImageTrainingSample } from './types';

type PortalTab = 'dashboard' | 'email' | 'image' | 'batch' | 'rag' | 'metrics' | 'trainer' | 'profile' | 'about';

export default function App() {
  const [currentTab, setCurrentTab] = useState<PortalTab>('dashboard');
  const [visitedTabs, setVisitedTabs] = useState<Set<PortalTab>>(() => new Set(['dashboard']));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigateTab = useCallback((tab: PortalTab) => {
    setVisitedTabs(prev => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
    setCurrentTab(tab);
  }, []);
  const [showGatewayAbout, setShowGatewayAbout] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('neoaegis_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('neoaegis_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // Auth & Per-User Isolation State
  const [currentUser, setCurrentUser] = useState<EnclaveUser | null>(null);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [authMenuOpen, setAuthMenuOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [headerEmail, setHeaderEmail] = useState('');
  const [headerCountryCode, setHeaderCountryCode] = useState('IN');
  const [headerPhone, setHeaderPhone] = useState('');
  const [headerDob, setHeaderDob] = useState('');
  const [headerPassword, setHeaderPassword] = useState('');
  const [headerDisplayName, setHeaderDisplayName] = useState('');
  const [headerAuthError, setHeaderAuthError] = useState('');
  const [headerAuthBusy, setHeaderAuthBusy] = useState(false);
  const [evalPdfBusy, setEvalPdfBusy] = useState(false);
  const authDropdownRef = useRef<HTMLDivElement>(null);

  const handleDownloadEvaluationPdf = useCallback(async () => {
    if (evalPdfBusy) return;
    setEvalPdfBusy(true);
    try {
      const mod = await import('./src/lib/evaluationPdf');
      mod.downloadEvaluationDocumentPdf();
    } catch (err) {
      console.error('Failed to generate Evaluation Document PDF:', err);
    } finally {
      setEvalPdfBusy(false);
    }
  }, [evalPdfBusy]);

  const selectedHeaderCountry =
    COUNTRY_DIAL_CODES.find(c => c.code === headerCountryCode) || COUNTRY_DIAL_CODES[0];

  // Per-User Isolated Emails, Local ML Model & Telemetry State
  const [emails, setEmails] = useState<EmailRecord[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<EmailRecord | null>(null);
  const [savedDataCount, setSavedDataCount] = useState<number>(0);
  const [emailsParsedCount, setEmailsParsedCount] = useState<number>(0);
  const [activeModel, setActiveModel] = useState<TrainedModelArtifact | null>(null);
  const [collectiveStats, setCollectiveStats] = useState<CollectiveBackendStats | null>(null);
  const [modelVersion, setModelVersion] = useState<number>(0);
  const [incomingEmailSamples, setIncomingEmailSamples] = useState<TrainingSample[]>([]);
  const [incomingImageSamples, setIncomingImageSamples] = useState<ImageTrainingSample[]>([]);
  const [preferredTrainerUnit, setPreferredTrainerUnit] = useState<'text' | 'image'>('text');
  const [vaultSyncTick, setVaultSyncTick] = useState<number>(0);

  const currentUserRef = useRef<EnclaveUser | null>(currentUser);
  currentUserRef.current = currentUser;
  const activeModelRef = useRef<TrainedModelArtifact | null>(activeModel);
  activeModelRef.current = activeModel;
  const emailsLengthRef = useRef<number>(emails.length);
  emailsLengthRef.current = emails.length;

  // Load strict per-user isolated records, private uploaded datasets & collective backend model
  const syncUserIsolatedVault = useCallback(async (uid: string) => {
    const stats = getUserPortalStats(uid);
    setWorkingDurationUid(uid);

    // 1. Hydrate large local IndexedDB datasets + fetch collective model + backend private workspace
    await hydrateUserLargeDatasetsFromIdb(uid);
    const idToken = await getFirebaseIdTokenSafely();
    const [{ stats: backendStats }, remoteWorkspace] = await Promise.all([
      fetchCollectiveModelFromBackend(uid, idToken),
      fetchUserWorkspaceFromBackend(uid, idToken)
    ]);
    if (backendStats) {
      setCollectiveStats(backendStats);
    }

    if (remoteWorkspace) {
      if (Array.isArray(remoteWorkspace.trainerSamples) && remoteWorkspace.trainerSamples.length > 0) {
        const mergedSamples = mergeSamplesByKey(loadUserTrainerSamples(uid), remoteWorkspace.trainerSamples);
        saveUserTrainerSamples(uid, mergedSamples);
      }
      if (Array.isArray(remoteWorkspace.trainerImages) && remoteWorkspace.trainerImages.length > 0) {
        const mergedImgs = mergeImagesByKey(loadUserTrainerImages(uid) || [], remoteWorkspace.trainerImages);
        saveUserTrainerImages(uid, mergedImgs);
      }
      if (Array.isArray(remoteWorkspace.batchRows) && remoteWorkspace.batchRows.length > 0) {
        const mergedBatch = mergeBatchRowsByKey(loadUserBatchRows(uid), remoteWorkspace.batchRows);
        saveUserBatchRows(uid, mergedBatch);
      }
      if (remoteWorkspace.batchMeta && !loadUserBatchReportMeta(uid)) {
        saveUserBatchReportMeta(uid, remoteWorkspace.batchMeta);
      }
      if (Array.isArray(remoteWorkspace.imageAssessments) && remoteWorkspace.imageAssessments.length > 0) {
        for (const a of remoteWorkspace.imageAssessments) {
          saveUserImageAssessment(uid, a);
        }
      }
      if (remoteWorkspace.activeInspectorImage && !loadUserActiveInspectorImage(uid)) {
        saveUserActiveInspectorImage(uid, remoteWorkspace.activeInspectorImage);
      }
    }

    // 2. Hydrate this user's private persisted dataset emails from Firestore strictly matching ownerId == uid
    const cloudDatasetDocs = await fetchUserDatasetEmails(uid);
    if (cloudDatasetDocs.length > 0) {
      const existingTrainer = loadUserTrainerSamples(uid);
      const trainerKeySet = new Set<string>();
      for (const s of existingTrainer) {
        if (s.id) trainerKeySet.add(`id:${s.id}`);
        trainerKeySet.add(`${String(s.subject).trim().toLowerCase()}::${String(s.sender).trim().toLowerCase()}::${String(s.body).trim().toLowerCase()}`);
      }
      const hydratedTrainerAdditions: TrainingSample[] = [];
      for (const doc of cloudDatasetDocs) {
        const contentKey = `${String(doc.subject).trim().toLowerCase()}::${String(doc.sender).trim().toLowerCase()}::${String(doc.body).trim().toLowerCase()}`;
        if ((!doc.id || !trainerKeySet.has(`id:${doc.id}`)) && !trainerKeySet.has(contentKey)) {
          if (doc.id) trainerKeySet.add(`id:${doc.id}`);
          trainerKeySet.add(contentKey);
          hydratedTrainerAdditions.push({
            id: doc.id,
            subject: doc.subject,
            sender: doc.sender,
            body: doc.body,
            rawHeaders: doc.rawHeaders,
            label: doc.label,
            granularTier: doc.granularTier,
            source: doc.source === 'audit_stream' ? 'audit_stream' : doc.source === 'manual' ? 'manual' : 'upload'
          });
        }
      }
      if (hydratedTrainerAdditions.length > 0) {
        saveUserTrainerSamples(uid, [...hydratedTrainerAdditions, ...existingTrainer]);
      }

      const existingBatch = loadUserBatchRows(uid) || [];
      const batchKeySet = new Set<string>();
      for (const b of existingBatch) {
        if (b.id) batchKeySet.add(`id:${b.id}`);
        batchKeySet.add(`${String(b.subject).trim().toLowerCase()}::${String(b.sender).trim().toLowerCase()}::${String(b.body || '').trim().toLowerCase()}`);
      }
      const hydratedBatchAdditions: any[] = [];
      for (const doc of cloudDatasetDocs) {
        const contentKey = `${String(doc.subject).trim().toLowerCase()}::${String(doc.sender).trim().toLowerCase()}::${String(doc.body).trim().toLowerCase()}`;
        if ((!doc.id || !batchKeySet.has(`id:${doc.id}`)) && !batchKeySet.has(contentKey)) {
          if (doc.id) batchKeySet.add(`id:${doc.id}`);
          batchKeySet.add(contentKey);
          hydratedBatchAdditions.push({
            id: doc.id,
            subject: doc.subject,
            sender: doc.sender,
            body: doc.body,
            rawHeaders: doc.rawHeaders,
            actualLabel: doc.label,
            actual: doc.label === 'legitimate' ? 'ham' : 'spam',
            granularTier: doc.granularTier,
            source: doc.source
          });
        }
      }
      if (hydratedBatchAdditions.length > 0) {
        saveUserBatchRows(uid, [...hydratedBatchAdditions, ...existingBatch]);
      }

      // If collective backend corpus is empty (e.g. cold restart), backfill this user's saved samples automatically
      if (!backendStats || backendStats.totalCombinedEmails === 0) {
        const backfillSamples: TrainingSample[] = cloudDatasetDocs.map(doc => ({
          id: doc.id,
          subject: doc.subject,
          sender: doc.sender,
          body: doc.body,
          rawHeaders: doc.rawHeaders,
          label: doc.label,
          granularTier: doc.granularTier,
          source: 'upload'
        }));
        const synced = await contributeSamplesToBackend(uid, idToken, backfillSamples, undefined, true);
        if (synced.stats) setCollectiveStats(synced.stats);
      }
    }

    const resolvedModel = loadUserTrainedModel(uid);
    setActiveModel(resolvedModel);
    setModelVersion(v => v + 1);

    // 3. Hydrate Personal Assessments & Exports strictly for this uid
    const datasetLabelLookup = new Map<string, TrainingSample['label']>();
    for (const s of loadUserTrainerSamples(uid)) {
      datasetLabelLookup.set(`${String(s.subject).trim().toLowerCase()}::${String(s.sender).trim().toLowerCase()}`, s.label);
    }
    for (const doc of cloudDatasetDocs) {
      datasetLabelLookup.set(`${String(doc.subject).trim().toLowerCase()}::${String(doc.sender).trim().toLowerCase()}`, doc.label);
    }

    const { emails: savedEmails, exports: savedExports } = await fetchEnclaveUserData(uid);
    const vocabCacheForHydrate = prepareModelVocabCache(resolvedModel);
    const reconstructedRecords: EmailRecord[] = savedEmails.map((item: any) => {
      if (item.fullRecord && item.fullRecord.metrics) {
        const rec = item.fullRecord as EmailRecord;
        const fresh = analyzeEmailWithModel(rec.subject, rec.body, rec.rawHeaders, rec.sender, resolvedModel, vocabCacheForHydrate);
        const key = `${String(rec.subject).trim().toLowerCase()}::${String(rec.sender).trim().toLowerCase()}`;
        const inferredTruth = rec.groundTruthLabel || datasetLabelLookup.get(key);
        return {
          ...rec,
          ...(inferredTruth ? { groundTruthLabel: inferredTruth } : {}),
          isSpam: fresh.metrics.spamScore > 50 || fresh.metrics.phishingLikelihood > 45,
          metrics: fresh.metrics
        };
      }
      const fallbackBody = item.body || item.bodySnippet || item.subject || '';
      const senderAddr = item.sender || 'unknown@sender.org';
      const rawHeaders = item.rawHeaders || `From: ${senderAddr}\nReceived: by neoaegis.local; SPF=pass; DKIM=pass`;
      const analyzed = analyzeEmailWithModel(item.subject || '', fallbackBody, rawHeaders, senderAddr, resolvedModel, vocabCacheForHydrate).metrics;
      const key = `${String(item.subject || '').trim().toLowerCase()}::${String(senderAddr).trim().toLowerCase()}`;
      const inferredTruth = datasetLabelLookup.get(key);
      return {
        id: item.id || item.docId || `mail-${Date.now()}`,
        subject: item.subject || 'Untitled Message',
        sender: senderAddr,
        recipient: item.recipient || 'analyst@neoaegis.local',
        timestamp: item.date || item.createdAt || new Date().toISOString(),
        body: fallbackBody,
        rawHeaders,
        ...(inferredTruth ? { groundTruthLabel: inferredTruth } : {}),
        isSpam: analyzed.spamScore > 50 || analyzed.phishingLikelihood > 45,
        metrics: analyzed
      };
    });

    setEmails(prev => {
      const existingIds = new Set(reconstructedRecords.map(r => `${r.subject.toLowerCase()}::${r.sender.toLowerCase()}`));
      const extraInMemory = prev.filter(p => !existingIds.has(`${p.subject.toLowerCase()}::${p.sender.toLowerCase()}`));
      return [...extraInMemory, ...reconstructedRecords];
    });
    setSelectedEmail(prev => {
      if (prev) return prev;
      return reconstructedRecords[0] || null;
    });

    const uniqueImgCount = mergeImagesByKey(
      loadUserTrainerImages(uid) || [],
      loadUserImageAssessments(uid)
    ).length;
    const localTrainerCount = loadUserTrainerSamples(uid).length;
    const localBatchCount = loadUserBatchRows(uid).length;
    const totalSaved =
      savedEmails.length +
      savedExports.length +
      Math.max(cloudDatasetDocs.length, localTrainerCount) +
      localBatchCount +
      uniqueImgCount;
    setSavedDataCount(totalSaved);
    setEmailsParsedCount(
      Math.max(stats.emailsParsedCount, reconstructedRecords.length + uniqueImgCount)
    );
    setVaultSyncTick(t => t + 1);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToAuthSession((u) => {
      setCurrentUser(u);
      setAuthInitialized(true);
      if (u) {
        setAuthMenuOpen(false);
        setHeaderAuthError('');
        setActiveMlUserUid(u.uid);
        setWorkingDurationUid(u.uid);
        setActiveModel(loadUserTrainedModel(u.uid));
        setModelVersion(v => v + 1);
        setVisitedTabs(new Set(['dashboard']));
        setCurrentTab('dashboard');
        syncUserIsolatedVault(u.uid);
      } else {
        // Strict isolation: clear all user data, mounted tabs, auth inputs, and active model immediately on sign-out
        setActiveMlUserUid(null);
        setWorkingDurationUid(null);
        setActiveModel(null);
        setCollectiveStats(null);
        setModelVersion(v => v + 1);
        setEmails([]);
        setSelectedEmail(null);
        setSavedDataCount(0);
        setEmailsParsedCount(0);
        setIncomingEmailSamples([]);
        setIncomingImageSamples([]);
        setVaultSyncTick(0);
        setHeaderEmail('');
        setHeaderPhone('');
        setHeaderDob('');
        setHeaderPassword('');
        setHeaderDisplayName('');
        setHeaderAuthError('');
        setVisitedTabs(new Set(['dashboard']));
        setCurrentTab('dashboard');
      }
    });
    return () => {
      unsubscribe();
      setWorkingDurationUid(null);
    };
  }, [syncUserIsolatedVault]);

  // Re-score vault emails cleanly (cooperative chunks if > 500 emails so UI stays at 60fps)
  const handleModelUpdated = useCallback((nextModel: TrainedModelArtifact | null) => {
    setActiveModel(nextModel);
    setModelVersion(v => v + 1);
    const vocabCache = prepareModelVocabCache(nextModel);

    setEmails(prev => {
      if (prev.length === 0) return prev;
      if (prev.length <= 600) {
        const updated = prev.map(mail => {
          const reMetrics = analyzeEmailWithModel(mail.subject, mail.body, mail.rawHeaders, mail.sender, nextModel, vocabCache).metrics;
          return {
            ...mail,
            isSpam: reMetrics.spamScore > 50 || reMetrics.phishingLikelihood > 45,
            metrics: reMetrics
          };
        });
        setSelectedEmail(curr => {
          if (!curr) return updated[0] || null;
          return updated.find(u => u.id === curr.id) || updated[0] || null;
        });
        return updated;
      }

      const snapshot = prev;
      setTimeout(async () => {
        const updated: EmailRecord[] = new Array(snapshot.length);
        const CHUNK = 1200;
        for (let i = 0; i < snapshot.length; i++) {
          const mail = snapshot[i];
          const reMetrics = analyzeEmailWithModel(mail.subject, mail.body, mail.rawHeaders, mail.sender, nextModel, vocabCache).metrics;
          updated[i] = {
            ...mail,
            isSpam: reMetrics.spamScore > 50 || reMetrics.phishingLikelihood > 45,
            metrics: reMetrics
          };
          if (i > 0 && i % CHUNK === 0) {
            await new Promise(r => setTimeout(r, 0));
          }
        }
        setEmails(updated);
        setSelectedEmail(curr => {
          if (!curr) return updated[0] || null;
          return updated.find(u => u.id === curr.id) || updated[0] || null;
        });
      }, 0);
      return prev;
    });
  }, []);

  const handleCollectiveModelSynced = useCallback((
    collectiveModel: TrainedModelArtifact | null,
    stats: CollectiveBackendStats | null
  ) => {
    if (stats) {
      setCollectiveStats(stats);
    }
    const resolved = loadUserTrainedModel(currentUserRef.current?.uid) || collectiveModel;
    handleModelUpdated(resolved);
  }, [handleModelUpdated]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (authDropdownRef.current && !authDropdownRef.current.contains(event.target as Node)) {
        setAuthMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleHeaderEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setHeaderAuthError('');

    const emailErr = validateEmailRules(headerEmail);
    if (emailErr) {
      setHeaderAuthError(emailErr);
      return;
    }

    const phoneErr = validatePhoneRules(headerPhone, selectedHeaderCountry);
    if (phoneErr) {
      setHeaderAuthError(phoneErr);
      return;
    }

    if (authMode === 'signup') {
      const dobErr = validateDobRules(headerDob);
      if (dobErr) {
        setHeaderAuthError(dobErr);
        return;
      }

      const passErr = validatePasswordRules(headerPassword);
      if (passErr) {
        setHeaderAuthError(passErr);
        return;
      }
    } else if (!headerPassword || headerPassword.length < 6) {
      setHeaderAuthError('Please enter your password.');
      return;
    }

    const formattedPhoneWithCode = `${selectedHeaderCountry.dial} ${headerPhone.replace(/\D/g, '')}`;

    setHeaderAuthBusy(true);
    try {
      if (authMode === 'signup') {
        await signUpWithEnclaveEmail(
          headerEmail,
          headerPassword,
          headerDisplayName,
          formattedPhoneWithCode,
          headerDob
        );
      } else {
        await signInWithEnclaveEmail(headerEmail, headerPassword, formattedPhoneWithCode);
      }
      setHeaderEmail('');
      setHeaderPhone('');
      setHeaderDob('');
      setHeaderPassword('');
      setHeaderDisplayName('');
      setAuthMenuOpen(false);
    } catch (err: any) {
      setHeaderAuthError(err.message || 'Authentication failed.');
    } finally {
      setHeaderAuthBusy(false);
    }
  };

  const handleHeaderGoogleSignIn = async () => {
    setHeaderAuthError('');
    setHeaderAuthBusy(true);
    try {
      const digits = headerPhone.replace(/\D/g, '');
      const formattedPhone = digits ? `${selectedHeaderCountry.dial} ${digits}` : undefined;
      await signInWithEnclaveGoogle(formattedPhone);
      setAuthMenuOpen(false);
    } catch (err: any) {
      setHeaderAuthError(err.message || 'Google sign-in failed.');
    } finally {
      setHeaderAuthBusy(false);
    }
  };

  const handleHeaderLogout = async () => {
    await signOutEnclaveSession();
    setHeaderEmail('');
    setHeaderPhone('');
    setHeaderDob('');
    setHeaderPassword('');
    setHeaderDisplayName('');
    setHeaderAuthError('');
    setAuthMenuOpen(false);
    setMobileMenuOpen(false);
  };

  // Add dynamically parsed emails from batch uploads using O(N) Set dedup + batched persistence (no 50k Firestore loop!)
  const handleAddNewEmails = useCallback(async (newRecords: EmailRecord[]) => {
    if (newRecords.length === 0) return;
    setEmails(prev => {
      const newKeys = new Set(newRecords.map(nr => `${nr.subject}::${nr.sender}`));
      const filtered = prev.filter(p => !newKeys.has(`${p.subject}::${p.sender}`));
      return [...newRecords, ...filtered];
    });
    setSelectedEmail(newRecords[0]);

    const user = currentUserRef.current;
    if (user) {
      const updatedStats = incrementUserEmailsParsed(user.uid, newRecords.length);
      setEmailsParsedCount(updatedStats.emailsParsedCount);
      await saveEnclaveEmailsBatch(user.uid, newRecords);
      setSavedDataCount(prev => Math.max(prev, newRecords.length));
      setVaultSyncTick(t => t + 1);
    }
  }, []);

  // Sync confirmed CSV dataset rows from Trainer into both Personal Audit Vault & Batch CSV Auditor (chunk-safe for 50k rows)
  const handleArchiveTrainerCsvEmails = useCallback(async (samples: TrainingSample[]) => {
    const user = currentUserRef.current;
    if (!user || samples.length === 0) return;

    const modelForEval = activeModelRef.current || loadUserTrainedModel(user.uid);
    const vocabCache = prepareModelVocabCache(modelForEval);
    const evaluatedRecords: EmailRecord[] = new Array(samples.length);
    const CHUNK = 1200;

    for (let idx = 0; idx < samples.length; idx++) {
      const s = samples[idx];
      const headers = s.rawHeaders || `From: ${s.sender}\nDKIM: Pass\nSPF: Pass`;
      const res = analyzeEmailWithModel(s.subject, s.body, headers, s.sender, modelForEval, vocabCache);
      const tierInfo = classifyGranularEmailTier(
        s.subject,
        s.body,
        s.sender,
        headers,
        s.granularTier || s.label,
        res.metrics.spamScore,
        res.metrics.phishingLikelihood
      );
      evaluatedRecords[idx] = {
        id: s.id || `trncsv-${Date.now()}-${idx}`,
        subject: s.subject,
        sender: s.sender,
        recipient: user.email || 'analyst@neoaegis.local',
        body: s.body,
        rawHeaders: headers,
        timestamp: new Date().toISOString(),
        isSpam: res.metrics.spamScore >= 50 || res.metrics.phishingLikelihood >= 55,
        groundTruthLabel: s.label,
        granularTier: s.granularTier || tierInfo.granularTier,
        metrics: res.metrics
      };
      if (idx > 0 && idx % CHUNK === 0) {
        await new Promise(r => setTimeout(r, 0));
      }
    }

    const existingBatch = loadUserBatchRows(user.uid) || [];
    const existingKeys = new Set(existingBatch.map((b: any) => `${String(b.subject).toLowerCase()}::${String(b.sender).toLowerCase()}`));
    const newBatchRows = evaluatedRecords
      .filter(r => !existingKeys.has(`${r.subject.toLowerCase()}::${r.sender.toLowerCase()}`))
      .map(r => ({
        id: r.id,
        subject: r.subject,
        sender: r.sender,
        body: r.body,
        rawHeaders: r.rawHeaders,
        actualLabel: r.groundTruthLabel || 'spam',
        actual: (r.groundTruthLabel || 'spam') === 'legitimate' ? 'ham' : 'spam',
        granularTier: r.granularTier,
        source: 'trainer_sync'
      }));

    if (newBatchRows.length > 0) {
      const mergedBatch = [...newBatchRows, ...existingBatch];
      saveUserBatchRows(user.uid, mergedBatch);
      const idToken = await getFirebaseIdTokenSafely();
      await syncUserWorkspaceToBackend(user.uid, idToken, {
        batchRows: mergedBatch
      });
    }

    await handleAddNewEmails(evaluatedRecords);
  }, [handleAddNewEmails]);

  // Single email analyzed: save strictly to current user's profile and increment parsed counter
  const handleSingleEmailAnalyzed = useCallback(async (record: EmailRecord) => {
    setEmails(prev => {
      const exists = prev.some(p => p.id === record.id);
      if (exists) {
        return prev.map(p => p.id === record.id ? record : p);
      }
      return [record, ...prev];
    });
    setSelectedEmail(record);

    const user = currentUserRef.current;
    if (user) {
      const updatedStats = incrementUserEmailsParsed(user.uid, 1);
      setEmailsParsedCount(updatedStats.emailsParsedCount);
      await saveEmailToEnclaveProfile(user.uid, record);
      await syncUserIsolatedVault(user.uid);
    }
  }, [syncUserIsolatedVault]);

  // Stable memoized callbacks for child tabs so React.memo never invalidates on parent state changes
  const handleExportLogged = useCallback(() => {
    if (currentUserRef.current) {
      syncUserIsolatedVault(currentUserRef.current.uid);
    }
  }, [syncUserIsolatedVault]);

  const handleSendEmailToTrainer = useCallback(async (sample: TrainingSample) => {
    setIncomingEmailSamples(prev => [sample, ...prev]);
    const user = currentUserRef.current;
    if (user) {
      const current = loadUserTrainerSamples(user.uid);
      if (!current.some(s => s.id === sample.id)) {
        saveUserTrainerSamples(user.uid, [sample, ...current]);
      }
      const tierInfo = classifyGranularEmailTier(
        sample.subject,
        sample.body,
        sample.sender,
        sample.rawHeaders || '',
        sample.granularTier || sample.label
      );
      await saveUserDatasetEmailsBatch(user.uid, [
        {
          id: sample.id,
          subject: sample.subject,
          sender: sample.sender,
          body: sample.body,
          rawHeaders: sample.rawHeaders || `From: ${sample.sender}`,
          label: sample.label,
          granularTier: sample.granularTier || tierInfo.granularTier,
          spamScore: 0,
          phishingLikelihood: 0,
          source: 'manual'
        }
      ]);
      const idToken = await getFirebaseIdTokenSafely();
      const synced = await contributeSamplesToBackend(
        user.uid,
        idToken,
        [sample],
        undefined,
        true
      );
      handleCollectiveModelSynced(synced.model, synced.stats);
    }
    setPreferredTrainerUnit('text');
  }, [handleCollectiveModelSynced]);

  const handleSendImageToTrainer = useCallback(async (imgSample: ImageTrainingSample) => {
    setIncomingImageSamples(prev => mergeImagesByKey([imgSample], prev));
    const user = currentUserRef.current;
    if (user) {
      const existingImgs = loadUserTrainerImages(user.uid) || [];
      const mergedImgs = mergeImagesByKey([imgSample], existingImgs);
      saveUserTrainerImages(user.uid, mergedImgs);
      saveUserImageAssessment(user.uid, imgSample);
      const updatedAssessments = loadUserImageAssessments(user.uid);
      const uniqueImgTotal = mergeImagesByKey(mergedImgs, updatedAssessments).length;
      setSavedDataCount(prev => Math.max(prev, emailsLengthRef.current + uniqueImgTotal));
      setVaultSyncTick(t => t + 1);
      const idToken = await getFirebaseIdTokenSafely();
      await syncUserWorkspaceToBackend(user.uid, idToken, {
        trainerImages: mergedImgs,
        imageAssessments: updatedAssessments
      });
      const synced = await contributeImagesToBackend(
        user.uid,
        idToken,
        [imgSample],
        undefined,
        true
      );
      if (synced.ok) {
        handleCollectiveModelSynced(null, synced.stats);
        setVaultSyncTick(t => t + 1);
      }
    }
    setPreferredTrainerUnit('image');
  }, [handleCollectiveModelSynced]);

  const handleRecordImageAssessment = useCallback(async (imgSample: ImageTrainingSample, options?: { isNewUpload?: boolean }) => {
    const user = currentUserRef.current;
    if (user) {
      const existingImgs = loadUserTrainerImages(user.uid) || [];
      const mergedImgs = mergeImagesByKey([imgSample], existingImgs);
      saveUserTrainerImages(user.uid, mergedImgs);
      saveUserImageAssessment(user.uid, imgSample);
      const updatedAssessments = loadUserImageAssessments(user.uid);
      setIncomingImageSamples(prev => mergeImagesByKey([imgSample], prev));

      const uniqueImgTotal = mergeImagesByKey(mergedImgs, updatedAssessments).length;
      if (options?.isNewUpload) {
        const updatedStats = incrementUserEmailsParsed(user.uid, 1);
        setEmailsParsedCount(updatedStats.emailsParsedCount);
      }
      setSavedDataCount(prev => Math.max(prev, emailsLengthRef.current + uniqueImgTotal));
      setVaultSyncTick(t => t + 1);

      const idToken = await getFirebaseIdTokenSafely();
      await syncUserWorkspaceToBackend(user.uid, idToken, {
        trainerImages: mergedImgs,
        imageAssessments: updatedAssessments
      });
      const synced = await contributeImagesToBackend(
        user.uid,
        idToken,
        [imgSample],
        undefined,
        true
      );
      if (synced.ok) {
        handleCollectiveModelSynced(null, synced.stats);
        setVaultSyncTick(t => t + 1);
      }
    }
  }, [handleCollectiveModelSynced]);

  const handleStageCsvToTrainer = useCallback((batchSamples: TrainingSample[]) => {
    setIncomingEmailSamples(prev => mergeSamplesByKey(batchSamples, prev));
    setPreferredTrainerUnit('text');
  }, []);

  const handleSendBatchToTrainer = useCallback(async (batchSamples: TrainingSample[]) => {
    setIncomingEmailSamples(prev => mergeSamplesByKey(batchSamples, prev));
    const user = currentUserRef.current;
    if (user) {
      const merged = mergeSamplesByKey(batchSamples, loadUserTrainerSamples(user.uid));
      saveUserTrainerSamples(user.uid, merged);
      const idToken = await getFirebaseIdTokenSafely();
      const synced = await contributeSamplesToBackend(
        user.uid,
        idToken,
        batchSamples,
        undefined,
        true
      );
      handleCollectiveModelSynced(synced.model, synced.stats);
    }
    setPreferredTrainerUnit('text');
    navigateTab('trainer');
  }, [handleCollectiveModelSynced, navigateTab]);

  const handleImagesDatasetChanged = useCallback((updatedImgs: ImageTrainingSample[], options?: { addedCount?: number }) => {
    setIncomingImageSamples(updatedImgs);
    const user = currentUserRef.current;
    if (user) {
      if (updatedImgs.length === 0) {
        saveUserImageAssessmentsList(user.uid, []);
        getFirebaseIdTokenSafely().then(tok =>
          syncUserWorkspaceToBackend(user.uid, tok, {
            trainerImages: [],
            imageAssessments: []
          })
        );
      } else {
        const currentAssessments = loadUserImageAssessments(user.uid);
        const validIds = new Set(updatedImgs.map(i => i.id));
        const pruned = currentAssessments.filter(a => validIds.has(a.id));
        const mergedAssessments = mergeImagesByKey(updatedImgs, pruned);
        saveUserImageAssessmentsList(user.uid, mergedAssessments);
        if (options?.addedCount && options.addedCount > 0) {
          const updatedStats = incrementUserEmailsParsed(user.uid, options.addedCount);
          setEmailsParsedCount(updatedStats.emailsParsedCount);
        }
        setSavedDataCount(prev => Math.max(prev, emailsLengthRef.current + updatedImgs.length));
        getFirebaseIdTokenSafely().then(tok =>
          syncUserWorkspaceToBackend(user.uid, tok, {
            imageAssessments: mergedAssessments
          })
        );
      }
    }
    setVaultSyncTick(t => t + 1);
  }, []);

  const handleTextDatasetChanged = useCallback((updatedSamples: TrainingSample[]) => {
    setIncomingEmailSamples(updatedSamples);
    setVaultSyncTick(t => t + 1);
  }, []);

  const handleTriggerProfileRefresh = useCallback(async () => {
    if (currentUserRef.current) {
      await syncUserIsolatedVault(currentUserRef.current.uid);
    }
  }, [syncUserIsolatedVault]);

  const navItems = useMemo<{ id: PortalTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[]>(() => [
    { id: 'dashboard', label: 'Overview Dashboard', icon: LayoutDashboard },
    { id: 'email', label: 'Mail Body Scanner', icon: Mail },
    { id: 'image', label: 'Image OCR Inspector', icon: Image },
    { id: 'batch', label: 'Batch CSV Auditor', icon: FileSpreadsheet },
    { id: 'rag', label: 'SecOps RAG Assistant', icon: Bot },
    { id: 'metrics', label: 'Accuracy & F1 Matrix', icon: Gauge },
    { id: 'trainer', label: 'Trainer', icon: BrainCircuit },
    { id: 'profile', label: 'Profile Enclave', icon: User },
    { id: 'about', label: 'About NeoAegis', icon: Info }
  ], []);

  // ============================================================================
  // MANDATORY INITIAL SIGN UP / LOGIN GATEWAY BEFORE PORTAL OPENS
  // ============================================================================
  if (authInitialized && !currentUser) {
    return (
      <div className="min-h-screen bg-[#f8f9fa] text-[#202124] font-sans antialiased flex flex-col justify-between" id="auth-gateway-screen">
        {/* Google 4-color signature top bar */}
        <div className="w-full h-1.5 flex shrink-0">
          <div className="w-1/4 bg-[#4285F4]"></div>
          <div className="w-1/4 bg-[#EA4335]"></div>
          <div className="w-1/4 bg-[#FBBC05]"></div>
          <div className="w-1/4 bg-[#34A853]"></div>
        </div>

        {/* Gateway Top Brand Bar */}
        <header className="w-full bg-white border-b border-[#dadce0] px-4 sm:px-8 py-4">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <NeoAegisSymbol size="md" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-lg sm:text-xl font-medium text-[#202124] tracking-tight">NeoAegis</span>
                  <span className="px-2.5 py-0.5 bg-[#e8f0fe] text-[#1967d2] text-[11px] font-medium rounded-full">
                    Zero-Trust Portal
                  </span>
                </div>
                <p className="text-xs text-[#5f6368]">
                  Advanced Mail Assessment, Decision and Sandbox Apparatus
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDarkMode(prev => !prev)}
                className="px-3.5 py-2 bg-[#f8f9fa] hover:bg-[#e8f0fe] text-[#3c4043] border border-[#dadce0] rounded-full text-xs font-medium transition flex items-center gap-1.5 cursor-pointer"
                title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-label="Toggle dark mode"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5 text-[#fbbc04]" /> : <Moon className="w-3.5 h-3.5 text-[#1a73e8]" />}
                <span className="hidden sm:inline">{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadEvaluationPdf}
                disabled={evalPdfBusy}
                id="gateway-eval-pdf-btn"
                className="px-3.5 sm:px-4 py-2 bg-[#1a73e8] hover:bg-[#1557b0] disabled:opacity-60 text-white border border-[#1a73e8] rounded-full text-xs font-medium transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                title="Download Fixed Overall Performance Evaluation PDF (8 Pages)"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{evalPdfBusy ? 'Generating PDF...' : 'Evaluation Document'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowGatewayAbout(prev => !prev)}
                className="px-4 py-2 bg-[#f8f9fa] hover:bg-[#e8f0fe] text-[#1a73e8] border border-[#dadce0] rounded-full text-xs font-medium transition flex items-center gap-1.5 cursor-pointer"
              >
                <Info className="w-3.5 h-3.5" />
                <span>{showGatewayAbout ? 'Back to Sign In' : 'About NeoAegis'}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Gateway Body */}
        <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 md:py-12 flex-1 flex items-center">
          {showGatewayAbout ? (
            <div className="w-full bg-white border border-[#dadce0] rounded-3xl p-6 sm:p-8 shadow-xs space-y-6">
              <div className="flex items-center justify-between border-b border-[#dadce0] pb-4">
                <span className="text-xs font-medium text-[#1967d2] uppercase tracking-wider">
                  Software Overview & Mission
                </span>
                <button
                  type="button"
                  onClick={() => setShowGatewayAbout(false)}
                  className="px-4 py-1.5 bg-[#1a73e8] hover:bg-[#1557b0] text-white text-xs font-medium rounded-full transition cursor-pointer"
                >
                  Proceed to Login / Sign Up &rarr;
                </button>
              </div>
              <AboutSection />
            </div>
          ) : (
            <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              
              {/* Left Column: Dedicated Project Identity, Per-User Isolation Guarantee & Aim */}
              <div className="lg:col-span-7 space-y-6 text-left">
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#e8f0fe] text-[#1967d2] rounded-full text-xs font-medium">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Analyst Authentication Gateway</span>
                </div>

                <div className="flex items-start gap-4">
                  <NeoAegisSymbol size="lg" />
                  <div>
                    <div className="flex items-center gap-2">
                      <h1 className="text-2xl sm:text-3xl font-medium text-[#202124] tracking-tight">
                        NeoAegis Security Enclave
                      </h1>
                      <InfoButton
                        title="About NeoAegis Enclave"
                        description="Sign in or create a personal analyst account to access the portal. Every user operates in an isolated UID-keyed vault so saved emails, threat scores, and session hours remain private."
                        align="left"
                      />
                    </div>
                    <p className="text-sm text-[#1a73e8] font-medium mt-1">
                      Advanced Mail Assessment, Decision and Sandbox Apparatus
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
                  <div className="bg-white border border-[#dadce0] rounded-2xl p-4 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#e8f0fe] text-[#1a73e8] flex items-center justify-center shrink-0">
                        <Lock className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-medium text-[#202124] truncate">Strict Data Isolation</h3>
                    </div>
                    <InfoButton
                      title="Strict Data Isolation"
                      description="Other users' emails and exports are never shown. Your data is keyed exclusively to your authenticated UID."
                      align="left"
                    />
                  </div>

                  <div className="bg-white border border-[#dadce0] rounded-2xl p-4 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#e6f4ea] text-[#137333] flex items-center justify-center shrink-0">
                        <Clock className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-medium text-[#202124] truncate">Live Telemetry</h3>
                    </div>
                    <InfoButton
                      title="Live Telemetry"
                      description="Automatically tracks your personal Saved Data, Working Hours Duration, and Emails Parsed."
                      align="left"
                    />
                  </div>

                  <div className="bg-white border border-[#dadce0] rounded-2xl p-4 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#fef7e0] text-[#b06000] flex items-center justify-center shrink-0">
                        <Shield className="w-4 h-4" />
                      </div>
                      <h3 className="text-xs font-medium text-[#202124] truncate">34-Vector Sandbox</h3>
                    </div>
                    <InfoButton
                      title="34-Vector Sandbox"
                      description="Client-side email analysis, OCR inspection, local ML model trainer, and 8-D semantic clustering."
                      align="right"
                    />
                  </div>
                </div>

                {/* Fixed Overall Performance Evaluation PDF Card */}
                <div className="bg-white border border-[#dadce0] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#e8f0fe] text-[#1a73e8] flex items-center justify-center shrink-0">
                      <FileDown className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-medium text-[#202124]">
                        Evaluation Document
                      </h3>
                      <p className="text-xs text-[#5f6368] mt-0.5 leading-relaxed">
                        Fixed 8-page overall benchmark PDF featuring confusion matrices, ROC/PR curves, 20 test cases, tables, scalability charts &amp; security audit.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadEvaluationPdf}
                    disabled={evalPdfBusy}
                    className="px-4 py-2.5 bg-[#1a73e8] hover:bg-[#1557b0] disabled:opacity-60 text-white text-xs font-medium rounded-full transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>{evalPdfBusy ? 'Generating...' : 'Download PDF'}</span>
                  </button>
                </div>
              </div>

              {/* Right Column: Google Account Style Login / Sign Up Card */}
              <div className="lg:col-span-5 bg-white border border-[#dadce0] rounded-3xl p-6 sm:p-8 shadow-sm text-left">
                <div className="flex items-center justify-between pb-4 mb-5 border-b border-[#dadce0]">
                  <div className="flex items-center gap-1 p-1 bg-[#f1f3f4] rounded-full w-full">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('login');
                        setHeaderEmail('');
                        setHeaderPhone('');
                        setHeaderDob('');
                        setHeaderPassword('');
                        setHeaderDisplayName('');
                        setHeaderAuthError('');
                      }}
                      className={`flex-1 py-2 text-xs font-medium rounded-full transition cursor-pointer ${
                        authMode === 'login'
                          ? 'bg-white text-[#1a73e8] shadow-2xs'
                          : 'text-[#5f6368] hover:text-[#202124]'
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('signup');
                        setHeaderEmail('');
                        setHeaderPhone('');
                        setHeaderDob('');
                        setHeaderPassword('');
                        setHeaderDisplayName('');
                        setHeaderAuthError('');
                      }}
                      className={`flex-1 py-2 text-xs font-medium rounded-full transition cursor-pointer ${
                        authMode === 'signup'
                          ? 'bg-white text-[#1a73e8] shadow-2xs'
                          : 'text-[#5f6368] hover:text-[#202124]'
                      }`}
                    >
                      Sign up
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 mb-5">
                  <NeoAegisSymbol size="sm" />
                  <h2 className="text-lg font-medium text-[#202124]">
                    {authMode === 'signup' ? 'Create your NeoAegis Account' : 'Sign in to NeoAegis'}
                  </h2>
                </div>

                {headerAuthError && (
                  <div className="mb-4 p-3 bg-[#fce8e6] border border-[#fad2cf] rounded-xl text-[#c5221f] text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#d93025] shrink-0 mt-0.5" />
                    <span>{headerAuthError}</span>
                  </div>
                )}

                <form key={authMode} onSubmit={handleHeaderEmailAuth} autoComplete="off" className="space-y-4">
                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-[#5f6368] mb-1">
                        Analyst Full Name
                      </label>
                      <input
                        type="text"
                        name="neoaegis_signup_fullname"
                        autoComplete="off"
                        value={headerDisplayName}
                        onChange={e => setHeaderDisplayName(e.target.value)}
                        placeholder="e.g. Alex Mercer"
                        className="w-full text-sm bg-white border border-[#dadce0] px-3.5 py-2.5 rounded-xl focus:outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#e8f0fe] text-[#202124]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[#5f6368] mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      name={`neoaegis_${authMode}_email`}
                      autoComplete="off"
                      required
                      value={headerEmail}
                      onChange={e => setHeaderEmail(e.target.value)}
                      placeholder="analyst@organization.com"
                      className="w-full text-sm bg-white border border-[#dadce0] px-3.5 py-2.5 rounded-xl focus:outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#e8f0fe] text-[#202124]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-[#5f6368]">
                        Phone Number (with Country Code)
                      </label>
                      <span className="text-[10px] font-mono text-[#1a73e8]">
                        Requires {selectedHeaderCountry.minDigits === selectedHeaderCountry.maxDigits
                          ? `${selectedHeaderCountry.minDigits} digits`
                          : `${selectedHeaderCountry.minDigits}-${selectedHeaderCountry.maxDigits} digits`}
                      </span>
                    </div>
                    <div className="flex items-stretch gap-2">
                      <select
                        value={headerCountryCode}
                        onChange={e => setHeaderCountryCode(e.target.value)}
                        aria-label="Country code selector"
                        className="text-xs font-medium bg-[#f8f9fa] border border-[#dadce0] px-2.5 py-2.5 rounded-xl focus:outline-none focus:border-[#1a73e8] text-[#202124] cursor-pointer shrink-0"
                      >
                        {COUNTRY_DIAL_CODES.map(c => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.dial} ({c.code})
                          </option>
                        ))}
                      </select>

                      <div className="relative flex-1">
                        <Phone className="w-4 h-4 text-[#5f6368] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="tel"
                          name={`neoaegis_${authMode}_phone`}
                          autoComplete="off"
                          required
                          value={headerPhone}
                          onChange={e => setHeaderPhone(e.target.value.replace(/[^\d\s-]/g, ''))}
                          placeholder={`${'9'.repeat(selectedHeaderCountry.minDigits)}`}
                          maxLength={selectedHeaderCountry.maxDigits + 3}
                          className="w-full text-sm font-mono bg-white border border-[#dadce0] pl-9 pr-3 py-2.5 rounded-xl focus:outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#e8f0fe] text-[#202124]"
                        />
                      </div>
                    </div>
                  </div>

                  {authMode === 'signup' && (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-medium text-[#5f6368]">
                          Date of Birth (Minimum Age: 15+ Years)
                        </label>
                        {headerDob && (
                          <span
                            className={`text-[10px] font-mono font-medium ${
                              calculateAgeFromDob(headerDob) >= 15
                                ? 'text-[#137333]'
                                : 'text-[#d93025]'
                            }`}
                          >
                            Age: {Math.max(0, calculateAgeFromDob(headerDob))} yrs
                            {calculateAgeFromDob(headerDob) < 15 ? ' (Restricted < 15)' : ' (Eligible)'}
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <Calendar className="w-4 h-4 text-[#5f6368] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="date"
                          name="neoaegis_signup_dob"
                          autoComplete="off"
                          required
                          value={headerDob}
                          max={new Date().toISOString().split('T')[0]}
                          onChange={e => setHeaderDob(e.target.value)}
                          className="w-full text-sm bg-white border border-[#dadce0] pl-10 pr-3.5 py-2.5 rounded-xl focus:outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#e8f0fe] text-[#202124]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[#5f6368] mb-1">
                      {authMode === 'signup'
                        ? 'Password (8+ chars, Uppercase, Lowercase, Digit & Symbol)'
                        : 'Password'}
                    </label>
                    <input
                      type="password"
                      name={`neoaegis_${authMode}_password`}
                      autoComplete="new-password"
                      required
                      value={headerPassword}
                      onChange={e => setHeaderPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full text-sm bg-white border border-[#dadce0] px-3.5 py-2.5 rounded-xl focus:outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#e8f0fe] text-[#202124]"
                    />
                    {authMode === 'signup' && headerPassword && (
                      <div className="grid grid-cols-2 gap-1 mt-2 text-[10px]">
                        <span className={headerPassword.length >= 8 ? 'text-[#137333]' : 'text-[#5f6368]'}>
                          {headerPassword.length >= 8 ? '✓' : '○'} 8+ Characters
                        </span>
                        <span className={/[A-Z]/.test(headerPassword) && /[a-z]/.test(headerPassword) ? 'text-[#137333]' : 'text-[#5f6368]'}>
                          {/[A-Z]/.test(headerPassword) && /[a-z]/.test(headerPassword) ? '✓' : '○'} Upper &amp; Lowercase
                        </span>
                        <span className={/[0-9]/.test(headerPassword) ? 'text-[#137333]' : 'text-[#5f6368]'}>
                          {/[0-9]/.test(headerPassword) ? '✓' : '○'} At least 1 Number
                        </span>
                        <span className={/[^A-Za-z0-9]/.test(headerPassword) ? 'text-[#137333]' : 'text-[#5f6368]'}>
                          {/[^A-Za-z0-9]/.test(headerPassword) ? '✓' : '○'} Special Symbol (!@#$)
                        </span>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={headerAuthBusy}
                    className="w-full py-3 bg-[#1a73e8] hover:bg-[#1557b0] disabled:opacity-50 text-white text-xs font-medium rounded-full transition cursor-pointer shadow-2xs"
                  >
                    {headerAuthBusy
                      ? 'Authorizing Session...'
                      : authMode === 'signup'
                      ? 'Create Account & Open Portal'
                      : 'Sign In & Open Portal'}
                  </button>
                </form>

                <div className="my-4 flex items-center gap-3">
                  <div className="h-[1px] flex-1 bg-[#dadce0]"></div>
                  <span className="text-xs text-[#5f6368]">or</span>
                  <div className="h-[1px] flex-1 bg-[#dadce0]"></div>
                </div>

                <button
                  type="button"
                  disabled={headerAuthBusy}
                  onClick={handleHeaderGoogleSignIn}
                  className="w-full py-2.5 bg-white hover:bg-[#f8f9fa] border border-[#dadce0] text-[#3c4043] text-xs font-medium rounded-full transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                  </svg>
                  <span>Continue with Google</span>
                </button>
              </div>

            </div>
          )}
        </main>

        <footer className="w-full bg-white border-t border-[#dadce0] py-4 px-4 sm:px-8 text-xs text-[#5f6368]">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
            <p>&copy; 2026 NeoAegis &bull; Advanced Mail Assessment, Decision and Sandbox Apparatus</p>
            <p className="text-[#80868b]">Per-User Isolated Enclave &bull; Zero-Trust Verification</p>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f9fa] text-[#202124] font-sans antialiased relative overflow-x-hidden flex flex-col">
      
      {/* Google 4-color signature top bar */}
      <div className="w-full h-1 flex shrink-0">
        <div className="w-1/4 bg-[#4285F4]"></div>
        <div className="w-1/4 bg-[#EA4335]"></div>
        <div className="w-1/4 bg-[#FBBC05]"></div>
        <div className="w-1/4 bg-[#34A853]"></div>
      </div>

      {/* ============================================================================ */}
      {/* MOBILE VERTICAL SLIDING MENU BAR (DRAWER)                                    */}
      {/* ============================================================================ */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" id="mobile-sliding-menu">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/40 transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
          />

          {/* Sliding Left Vertical Drawer */}
          <div className="relative w-76 max-w-[85vw] bg-white h-full shadow-2xl border-r border-[#dadce0] flex flex-col justify-between z-10 overflow-y-auto">
            <div>
              {/* Drawer Top Brand Header */}
              <div className="p-4 border-b border-[#dadce0] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <NeoAegisSymbol size="sm" />
                  <div className="min-w-0">
                    <h2 className="text-base font-medium text-[#202124] truncate">NeoAegis</h2>
                    <p className="text-[10px] text-[#5f6368] truncate">Security Sandbox Portal</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 text-[#5f6368] hover:text-[#202124] hover:bg-[#f1f3f4] rounded-full transition cursor-pointer"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Per-User Telemetry Summary inside Mobile Drawer */}
              <div className="p-3.5 bg-[#f8f9fa] border-b border-[#dadce0] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#5f6368] flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-[#1a73e8]" />
                    <span>Saved Data</span>
                  </span>
                  <span className="font-medium text-[#1a73e8]">{savedDataCount} items</span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#5f6368] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#137333]" />
                    <span>Working Hours</span>
                  </span>
                  <WorkingDurationLabel uid={currentUser?.uid} className="font-mono font-medium text-[#137333]" />
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#5f6368] flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[#b06000]" />
                    <span>Emails Parsed</span>
                  </span>
                  <span className="font-medium text-[#202124]">{emailsParsedCount}</span>
                </div>
                <div className="pt-1 border-t border-[#dadce0] flex items-center justify-between text-[11px]">
                  <span className="text-[#5f6368] flex items-center gap-1.5">
                    {darkMode ? <Sun className="w-3.5 h-3.5 text-[#fbbc04]" /> : <Moon className="w-3.5 h-3.5 text-[#1a73e8]" />}
                    <span>Appearance</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDarkMode(prev => !prev)}
                    className="px-2.5 py-1 bg-white border border-[#dadce0] rounded-full text-[10px] font-medium text-[#1a73e8] cursor-pointer"
                  >
                    {darkMode ? 'Switch to Light' : 'Switch to Dark'}
                  </button>
                </div>
              </div>

              {/* Vertical Feature List */}
              <nav className="p-3 flex flex-col space-y-1" aria-label="Mobile vertical features navigation">
                <span className="px-3 py-1 text-[10px] font-medium text-[#5f6368] uppercase tracking-wider">
                  Portal Features
                </span>
                {navItems.map(item => {
                  const IconComponent = item.icon;
                  const active = currentTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        navigateTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-medium transition flex items-center justify-between cursor-pointer ${
                        active
                          ? 'bg-[#e8f0fe] text-[#1967d2]'
                          : 'text-[#3c4043] hover:bg-[#f1f3f4]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <IconComponent className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span className="px-2 py-0.5 text-[10px] bg-[#fce8e6] text-[#c5221f] rounded-full font-medium">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Drawer Footer: User Info & Sign Out */}
            {currentUser && (
              <div className="p-4 border-t border-[#dadce0] bg-[#f8f9fa] space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#1a73e8] text-white flex items-center justify-center font-medium text-xs uppercase shrink-0">
                    {(currentUser.displayName || currentUser.email || 'A').charAt(0)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-[#202124] truncate">
                      {currentUser.displayName || currentUser.email?.split('@')[0]}
                    </p>
                    <p className="text-[11px] text-[#5f6368] truncate">{currentUser.email}</p>
                    {currentUser.phoneNumber && (
                      <p className="text-[10px] text-[#1a73e8] font-mono truncate">{currentUser.phoneNumber}</p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleHeaderLogout}
                  className="w-full py-2 bg-white hover:bg-[#fce8e6] text-[#d93025] border border-[#dadce0] rounded-full text-xs font-medium transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out of Portal</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Google Sites / Workspace Sticky Top Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-[#dadce0]" id="main-header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Left: Hamburger Sliding Menu Button (Mobile/Phone) + Dedicated NeoAegis Symbol & Brand Name */}
          <div className="flex items-center space-x-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 text-[#5f6368] hover:text-[#202124] hover:bg-[#f1f3f4] rounded-full transition cursor-pointer shrink-0"
              aria-label="Open vertical features menu"
              id="mobile-menu-trigger"
            >
              <Menu className="w-5 h-5" />
            </button>

            <NeoAegisSymbol size="md" />

            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <h1 className="text-lg sm:text-xl font-medium text-[#202124] tracking-tight leading-none truncate">
                  NeoAegis
                </h1>
                <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 bg-[#e8f0fe] text-[#1967d2] text-[11px] font-medium rounded-full">
                  Workspace Security
                </span>
              </div>
              <p className="text-xs text-[#5f6368] font-normal mt-0.5 truncate">
                Advanced Mail Assessment, Decision and Sandbox Apparatus
              </p>
            </div>
          </div>

          {/* Right Corner Header: Overall Per-User Telemetry Pills + User Session Controls */}
          <div className="flex items-center justify-end gap-2.5 text-xs relative shrink-0" ref={authDropdownRef}>
            {/* Overall Project Telemetry Strip (Saved Data, Working Hours, Emails Parsed) */}
            <div className="hidden xl:flex items-center gap-3 px-3.5 py-1.5 bg-[#f8f9fa] border border-[#dadce0] rounded-full text-[#5f6368]">
              <span className="flex items-center gap-1.5" title="Total Saved Data in your personal vault">
                <Database className="w-3.5 h-3.5 text-[#1a73e8]" />
                <span>Saved Data: <strong className="text-[#202124] font-medium">{savedDataCount}</strong></span>
              </span>
              <span className="text-[#dadce0]">|</span>
              <span className="flex items-center gap-1.5" title="Your cumulative Working Hours Duration">
                <Clock className="w-3.5 h-3.5 text-[#137333]" />
                <span>Working Hours: <WorkingDurationLabel uid={currentUser?.uid} className="text-[#137333] font-mono font-medium" /></span>
              </span>
              <span className="text-[#dadce0]">|</span>
              <span className="flex items-center gap-1.5" title="Total Emails Parsed under your profile">
                <Mail className="w-3.5 h-3.5 text-[#b06000]" />
                <span>Emails Parsed: <strong className="text-[#202124] font-medium">{emailsParsedCount}</strong></span>
              </span>
            </div>

            {/* Dark Mode Toggle Button in Header */}
            <button
              type="button"
              onClick={() => setDarkMode(prev => !prev)}
              className="px-3 py-1.5 bg-[#f8f9fa] hover:bg-[#e8f0fe] text-[#3c4043] border border-[#dadce0] rounded-full text-xs font-medium transition flex items-center gap-1.5 cursor-pointer"
              title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label="Toggle dark mode"
              id="header-dark-mode-toggle"
            >
              {darkMode ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-[#fbbc04]" />
                  <span className="hidden md:inline">Light Mode</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#1a73e8]" />
                  <span className="hidden md:inline">Dark Mode</span>
                </>
              )}
            </button>

            {currentUser && (
              <div className="flex items-center gap-2" id="header-user-session">
                <button
                  type="button"
                  onClick={() => navigateTab('profile')}
                  className="flex items-center gap-2.5 pl-1.5 pr-3 py-1 bg-white hover:bg-[#f8f9fa] border border-[#dadce0] rounded-full transition cursor-pointer text-left"
                  title="Open Secure Profile Enclave"
                >
                  <div className="w-7 h-7 rounded-full bg-[#1a73e8] text-white flex items-center justify-center font-medium text-xs uppercase shrink-0">
                    {(currentUser.displayName || currentUser.email || 'A').charAt(0)}
                  </div>
                  <div className="hidden sm:block max-w-[155px]">
                    <p className="text-xs font-medium text-[#202124] truncate leading-tight">
                      {currentUser.displayName || currentUser.email?.split('@')[0] || 'Analyst'}
                    </p>
                    <p className="text-[10px] text-[#1e8e3e] truncate leading-tight font-medium">
                      {currentUser.phoneNumber ? currentUser.phoneNumber : 'Isolated Vault'}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={handleHeaderLogout}
                  className="px-3 py-2 bg-white hover:bg-[#fce8e6] text-[#5f6368] hover:text-[#d93025] border border-[#dadce0] hover:border-[#fad2cf] rounded-full text-xs font-medium transition flex items-center gap-1.5 cursor-pointer"
                  title="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Compact Overall Telemetry Bar for Mobile / Tablet / Medium Desktop */}
        <div className="xl:hidden bg-[#f8f9fa] border-t border-[#dadce0] px-4 py-1.5">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 text-[11px] text-[#5f6368] overflow-x-auto no-scrollbar whitespace-nowrap">
            <span className="flex items-center gap-1">
              <Database className="w-3 h-3 text-[#1a73e8]" />
              <span>Saved Data: <strong className="text-[#202124] font-medium">{savedDataCount}</strong></span>
            </span>
            <span className="text-[#dadce0]">&bull;</span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3 text-[#137333]" />
              <span>Working Hours: <WorkingDurationLabel uid={currentUser?.uid} className="text-[#137333] font-mono font-medium" /></span>
            </span>
            <span className="text-[#dadce0]">&bull;</span>
            <span className="flex items-center gap-1">
              <Mail className="w-3 h-3 text-[#b06000]" />
              <span>Emails Parsed: <strong className="text-[#202124] font-medium">{emailsParsedCount}</strong></span>
            </span>
          </div>
        </div>

        {/* Desktop Horizontal Navigation Bar (Hidden on Phone where Vertical Sliding Menu is used) */}
        <div className="hidden lg:block bg-white border-t border-[#f1f3f4]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center overflow-x-auto no-scrollbar gap-1 py-1.5" id="tab-controls-root">
            {navItems.map(item => {
              const IconComponent = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => navigateTab(item.id)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-full transition duration-150 flex items-center space-x-2 relative shrink-0 cursor-pointer ${
                    currentTab === item.id 
                      ? 'bg-[#e8f0fe] text-[#1967d2]' 
                      : 'text-[#5f6368] hover:text-[#202124] hover:bg-[#f1f3f4]'
                  }`}
                >
                  <IconComponent className="h-4 w-4" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="w-2 h-2 rounded-full bg-[#ea4335] ml-1"></span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Container Layout */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 md:py-8 flex-1">
        
        {/* Full-Width Main Workspace Container */}
        <div className="w-full">
          
          {/* Main workspace container — lazily mounts each tab on first visit and keeps visited tabs mounted via CSS for instant navigation */}
          <div className="w-full bg-white border border-[#dadce0] p-5 md:p-6 rounded-2xl min-h-[500px]">
            {visitedTabs.has('dashboard') && (
              <div className={currentTab === 'dashboard' ? 'block' : 'hidden'}>
                <Dashboard 
                  records={emails} 
                  selectedEmail={selectedEmail} 
                  onSelectEmail={setSelectedEmail}
                  savedDataCount={savedDataCount}
                  emailsParsedCount={emailsParsedCount}
                  currentUserUid={currentUser?.uid}
                  activeModel={activeModel}
                  onExportLogged={handleExportLogged}
                />
              </div>
            )}

            {visitedTabs.has('email') && (
              <div className={currentTab === 'email' ? 'block' : 'hidden'}>
                <EmailAnalyzer 
                  selectedEmail={selectedEmail} 
                  onAnalyzeFinished={handleSingleEmailAnalyzed}
                  activeModel={activeModel}
                  modelVersion={modelVersion}
                  onSendToTrainer={handleSendEmailToTrainer}
                />
              </div>
            )}

            {visitedTabs.has('image') && (
              <div className={currentTab === 'image' ? 'block' : 'hidden'}>
                <ImageAnalyzer
                  currentUserUid={currentUser?.uid}
                  syncTick={vaultSyncTick}
                  activeModel={activeModel}
                  modelVersion={modelVersion}
                  onSendToTrainer={handleSendImageToTrainer}
                  onRecordImageAssessment={handleRecordImageAssessment}
                  onSaveScanToVault={handleSingleEmailAnalyzed}
                />
              </div>
            )}

            {visitedTabs.has('batch') && (
              <div className={currentTab === 'batch' ? 'block' : 'hidden'}>
                <BatchAnalyzer 
                  currentUserUid={currentUser?.uid}
                  onAddEmailRecords={handleAddNewEmails}
                  onCollectiveModelSynced={handleCollectiveModelSynced}
                  onStageCsvToTrainer={handleStageCsvToTrainer}
                  onSendBatchToTrainer={handleSendBatchToTrainer}
                  activeModel={activeModel}
                  modelVersion={modelVersion}
                  syncTick={vaultSyncTick}
                />
              </div>
            )}

            {visitedTabs.has('rag') && (
              <div className={currentTab === 'rag' ? 'block' : 'hidden'}>
                <ChatAssistant />
              </div>
            )}

            {visitedTabs.has('metrics') && (
              <div className={currentTab === 'metrics' ? 'block' : 'hidden'}>
                <PerformanceMetrics 
                  records={emails}
                  activeModel={activeModel}
                  currentUserUid={currentUser?.uid}
                  collectiveStats={collectiveStats}
                  syncTick={vaultSyncTick}
                />
              </div>
            )}

            {visitedTabs.has('trainer') && currentUser && (
              <div className={currentTab === 'trainer' ? 'block' : 'hidden'}>
                <TrainerLab
                  currentUserUid={currentUser.uid}
                  activeModel={activeModel}
                  onModelUpdated={handleModelUpdated}
                  incomingEmailSamples={incomingEmailSamples}
                  incomingImageSamples={incomingImageSamples}
                  preferredUnit={preferredTrainerUnit}
                  onArchiveUploadedCsvEmails={handleArchiveTrainerCsvEmails}
                  collectiveStats={collectiveStats}
                  onCollectiveModelSynced={handleCollectiveModelSynced}
                  onImagesDatasetChanged={handleImagesDatasetChanged}
                  onTextDatasetChanged={handleTextDatasetChanged}
                  syncTick={vaultSyncTick}
                />
              </div>
            )}

            {visitedTabs.has('profile') && (
              <div className={currentTab === 'profile' ? 'block' : 'hidden'}>
                <UserProfile 
                  selectedEmail={selectedEmail} 
                  scannedEmailsList={emails}
                  initialAuthMode={authMode}
                  emailsParsedCount={emailsParsedCount}
                  onTriggerRefresh={handleTriggerProfileRefresh}
                />
              </div>
            )}

            {visitedTabs.has('about') && (
              <div className={currentTab === 'about' ? 'block' : 'hidden'}>
                <AboutSection
                  savedDataCount={savedDataCount}
                  currentUserUid={currentUser?.uid}
                  emailsParsedCount={emailsParsedCount}
                  userEmail={currentUser?.email}
                />
              </div>
            )}
          </div>

        </div>

      </main>

      {/* Google Sites Style Clean Footer & Live Status Bar */}
      <div className="w-full bg-white border-t border-[#dadce0] mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 border-b border-[#f1f3f4] text-xs">
          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar w-full sm:w-auto whitespace-nowrap">
            <span className="px-2.5 py-0.5 bg-[#e8f0fe] text-[#1967d2] text-[11px] rounded-full font-medium">
              Personal Telemetry
            </span>
            <span className="text-[#5f6368] text-xs truncate">
              Saved Data: <strong className="text-[#1a73e8] font-medium">{savedDataCount} items</strong> &middot; 
              Working Duration: <WorkingDurationLabel uid={currentUser?.uid} className="text-[#137333] font-mono font-medium" /> &middot; 
              Emails Parsed: <strong className="text-[#202124] font-medium">{emailsParsedCount}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigateTab('about')}
            className="text-xs text-[#1a73e8] hover:underline font-medium shrink-0 cursor-pointer"
          >
            About NeoAegis &amp; Software Aim &rarr;
          </button>
        </div>

        <footer className="max-w-7xl mx-auto py-6 px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#5f6368]">
          <div className="flex items-center gap-2">
            <NeoAegisSymbol size="sm" />
            <p>&copy; 2026 NeoAegis &bull; Advanced Mail Assessment, Decision and Sandbox Apparatus</p>
          </div>
          <p className="text-[#80868b]">Google Workspace Security Design &bull; Per-User Isolated Sandbox</p>
        </footer>
      </div>

    </div>
  );
}
