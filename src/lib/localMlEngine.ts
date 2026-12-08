/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  EmailLabel,
  TrainingSample,
  ImageTrainingSample,
  EpochTelemetry,
  TrainedModelArtifact,
  TrainedImageModelArtifact
} from '../../types';
import {
  ENGINEERED_FEATURE_NAMES,
  GRANULAR_TIER_META,
  clampTrainingHyperparams,
  explainCategoryPrediction,
  extractEngineeredFeatures,
  tokenizeEmail,
  normalizeEmailLabel,
  classifyGranularEmailTier,
  parseDatasetFileContent,
  parseDatasetFileContentAsync,
  prepareModelVocabCache,
  predictWithModel,
  scoreTextIntentBaseline,
  trainClassifierCore,
  sanitizeCollectiveModelArtifact,
  TrainingHyperparams
} from './mlCore';
import { sanitizeCollectiveImageModelArtifact } from './imageVisionEngine';
import { cleanOcrText, assessOcrReadability, extractTextWithLocalOcr } from './ocrEngine';
import { idbGet, idbSet, idbDelete } from './indexedDbStore';

export {
  ENGINEERED_FEATURE_NAMES,
  GRANULAR_TIER_META,
  clampTrainingHyperparams,
  explainCategoryPrediction,
  extractEngineeredFeatures,
  tokenizeEmail,
  normalizeEmailLabel,
  classifyGranularEmailTier,
  parseDatasetFileContent,
  parseDatasetFileContentAsync,
  prepareModelVocabCache,
  predictWithModel,
  scoreTextIntentBaseline,
  sanitizeCollectiveModelArtifact,
  sanitizeCollectiveImageModelArtifact,
  cleanOcrText,
  assessOcrReadability,
  extractTextWithLocalOcr
};
export type { TrainingHyperparams };

export interface CollectiveBackendStats {
  totalCombinedEmails: number;
  contributorCount: number;
  classDistribution: Record<EmailLabel, number>;
  hasCollectiveModel: boolean;
  collectiveModelAccuracy: number;
  collectiveModelF1: number;
  vocabularySize: number;
  lastTrainedAt: string | null;
  totalCombinedImages?: number;
  imageContributorCount?: number;
  hasCollectiveImageModel?: boolean;
  collectiveImageAccuracy?: number;
}

const COLLECTIVE_MODEL_CACHE_KEY = 'neoaegis_collective_model_cache_v1';
const COLLECTIVE_IMAGE_CACHE_KEY = 'neoaegis_collective_image_cache_v1';
const COLLECTIVE_STATS_CACHE_KEY = 'neoaegis_collective_stats_cache_v1';

let activeMlUserUid: string | null = null;
let inMemoryCollectiveModel: TrainedModelArtifact | null = null;
let inMemoryCollectiveImageUnit: TrainedImageModelArtifact | null = null;
const inMemoryTrainerSamplesByUid = new Map<string, TrainingSample[]>();
const inMemoryBatchRowsByUid = new Map<string, any[]>();
const inMemoryTrainerImagesByUid = new Map<string, ImageTrainingSample[]>();
const inMemoryImageAssessmentsByUid = new Map<string, ImageTrainingSample[]>();
const inMemoryActiveInspectorByUid = new Map<string, PersistedInspectorState | null>();
const MAX_LOCALSTORAGE_SNAPSHOT = 250;

export function setActiveMlUserUid(uid: string | null): void {
  activeMlUserUid = uid;
}

export function getActiveMlUserUid(): string | null {
  return activeMlUserUid;
}

function getModelStorageKey(uid: string): string {
  return `neoaegis_trained_model_${uid}`;
}

export function saveUserTrainedModel(uid: string, model: TrainedModelArtifact): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getModelStorageKey(uid), JSON.stringify(model));
  } catch (err) {
    console.warn('Unable to persist trained model to localStorage:', err);
  }
}

export function loadPersonalTrainedModel(uid?: string | null): TrainedModelArtifact | null {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getModelStorageKey(targetUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrainedModelArtifact;
    if (
      !parsed ||
      !Array.isArray(parsed.vocabulary) ||
      !Array.isArray(parsed.weights) ||
      parsed.weights.length !== 3 ||
      !Array.isArray(parsed.bias)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveCollectiveBackendModelCache(
  model: TrainedModelArtifact | null,
  stats?: CollectiveBackendStats | null,
  imageUnit?: TrainedImageModelArtifact | null
): void {
  inMemoryCollectiveModel = model ? sanitizeCollectiveModelArtifact(model) : null;
  if (imageUnit !== undefined) {
    inMemoryCollectiveImageUnit = imageUnit ? sanitizeCollectiveImageModelArtifact(imageUnit) : null;
  }
  if (typeof window === 'undefined') return;
  try {
    if (inMemoryCollectiveModel) {
      window.localStorage.setItem(COLLECTIVE_MODEL_CACHE_KEY, JSON.stringify(inMemoryCollectiveModel));
    } else {
      window.localStorage.removeItem(COLLECTIVE_MODEL_CACHE_KEY);
    }
    if (imageUnit !== undefined) {
      if (inMemoryCollectiveImageUnit) {
        window.localStorage.setItem(COLLECTIVE_IMAGE_CACHE_KEY, JSON.stringify(inMemoryCollectiveImageUnit));
      } else {
        window.localStorage.removeItem(COLLECTIVE_IMAGE_CACHE_KEY);
      }
    }
    if (stats) {
      window.localStorage.setItem(COLLECTIVE_STATS_CACHE_KEY, JSON.stringify(stats));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadCollectiveBackendModelCache(): TrainedModelArtifact | null {
  if (inMemoryCollectiveModel) return inMemoryCollectiveModel;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COLLECTIVE_MODEL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrainedModelArtifact;
    if (
      !parsed ||
      !Array.isArray(parsed.vocabulary) ||
      !Array.isArray(parsed.weights) ||
      parsed.weights.length !== 3 ||
      !Array.isArray(parsed.bias)
    ) {
      return null;
    }
    inMemoryCollectiveModel = sanitizeCollectiveModelArtifact(parsed);
    return inMemoryCollectiveModel;
  } catch {
    return null;
  }
}

export function loadCollectiveImageUnitCache(): TrainedImageModelArtifact | null {
  if (inMemoryCollectiveImageUnit) return inMemoryCollectiveImageUnit;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COLLECTIVE_IMAGE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TrainedImageModelArtifact;
    if (!parsed || !Array.isArray(parsed.weights) || !Array.isArray(parsed.featureNames)) return null;
    inMemoryCollectiveImageUnit = sanitizeCollectiveImageModelArtifact(parsed);
    return inMemoryCollectiveImageUnit;
  } catch {
    return null;
  }
}

export function loadCollectiveStatsCache(): CollectiveBackendStats | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COLLECTIVE_STATS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CollectiveBackendStats) : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the active scoring model for Mail Body Scanner, Batch CSV Auditor,
 * Image Inspector, Dashboard, and Overall Accuracy.
 * Combines collective multi-user weights with the active user's own workspace settings cleanly.
 */
export function loadUserTrainedModel(uid?: string | null): TrainedModelArtifact | null {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  const personal = loadPersonalTrainedModel(targetUid);
  const collective = loadCollectiveBackendModelCache();
  const collectiveImg = loadCollectiveImageUnitCache();

  const pickImageUnit = (): TrainedImageModelArtifact | undefined => {
    const pImg = personal?.imageUnit;
    if (pImg && collectiveImg) {
      return collectiveImg.datasetSize >= pImg.datasetSize ? collectiveImg : pImg;
    }
    return collectiveImg || pImg || undefined;
  };

  const attachBestImageUnit = (base: TrainedModelArtifact | null): TrainedModelArtifact | null => {
    const img = pickImageUnit();
    if (base) {
      return img ? { ...base, imageUnit: img } : base;
    }
    if (!img) return null;
    return {
      version: img.version,
      modelType: 'tfidf-softmax-logreg',
      trainedAt: img.trainedAt,
      ownerUid: 'collective-backend',
      datasetSize: 0,
      vocabularySize: 0,
      hyperparameters: {
        trainSplitRatio: 0.8,
        learningRate: 0.25,
        smoothingLambda: 0.01,
        epochs: 40
      },
      vocabulary: [],
      idf: [],
      engineeredFeatureNames: [...ENGINEERED_FEATURE_NAMES],
      weights: [
        [-1.1, -1.0, -1.0, -0.9, -0.9, -0.8, -0.4],
        [0.45, 0.85, 0.2, 0.35, 0.45, 0.25, 0.5],
        [0.85, 0.75, 0.95, 0.9, 0.85, 0.8, 0.35]
      ],
      bias: [0.95, -0.35, -0.55],
      history: [],
      evaluation: {
        totalSamples: 0,
        trainCount: 0,
        testCount: 0,
        accuracy: 0,
        precision: 0,
        recall: 0,
        f1Score: 0,
        rocAUC: 0.5,
        tp: 0,
        fp: 0,
        tn: 0,
        fn: 0,
        perClass: {
          legitimate: { precision: 0, recall: 0, f1: 0, support: 0 },
          spam: { precision: 0, recall: 0, f1: 0, support: 0 },
          phishing: { precision: 0, recall: 0, f1: 0, support: 0 }
        },
        rocCurve: [{ fpr: 0, tpr: 0 }, { fpr: 1, tpr: 1 }]
      },
      topTokensByClass: { legitimate: [], spam: [], phishing: [] },
      imageUnit: img
    };
  };

  if (personal && collective) {
    const personalHasText = personal.datasetSize > 0 || personal.vocabulary.length > 0;
    if (!personalHasText) return attachBestImageUnit(collective);
    if (collective.datasetSize >= personal.datasetSize || collective.version >= personal.version) {
      return attachBestImageUnit(collective);
    }
    return attachBestImageUnit(personal);
  }

  return attachBestImageUnit(collective || personal);
}

export function clearUserTrainedModel(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getModelStorageKey(uid));
  } catch {
    // ignore storage errors
  }
}

// ============================================================================
// Per-User Persistent Staging Datasets (Blank by default — NO pre-made emails)
// ============================================================================

export function loadUserTrainerSamples(uid?: string | null): TrainingSample[] {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid) return [];
  const cached = inMemoryTrainerSamplesByUid.get(targetUid);
  if (cached) return cached;
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`neoaegis_trainer_text_${targetUid}`);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    inMemoryTrainerSamplesByUid.set(targetUid, list);
    return list;
  } catch {
    return [];
  }
}

export function saveUserTrainerSamples(uid: string, samples: TrainingSample[]): void {
  if (!uid) return;
  inMemoryTrainerSamplesByUid.set(uid, samples);
  if (typeof window === 'undefined') return;

  // Persist complete dataset (including 50,000+ rows) asynchronously in IndexedDB so main thread never blocks
  if (samples.length === 0) {
    void idbDelete(`trainer_text_${uid}`);
  } else {
    void idbSet(`trainer_text_${uid}`, samples);
  }

  // Keep only compact snapshot in localStorage to avoid 5MB QuotaExceededError and synchronous JSON lag
  try {
    const snapshot = samples.length > MAX_LOCALSTORAGE_SNAPSHOT ? samples.slice(0, MAX_LOCALSTORAGE_SNAPSHOT) : samples;
    window.localStorage.setItem(`neoaegis_trainer_text_${uid}`, JSON.stringify(snapshot));
  } catch {
    try {
      window.localStorage.setItem(`neoaegis_trainer_text_${uid}`, JSON.stringify(samples.slice(0, 50)));
    } catch {
      // IndexedDB retains the full dataset
    }
  }
}

export function loadUserTrainerImages(uid?: string | null): ImageTrainingSample[] | null {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid) return null;
  const cached = inMemoryTrainerImagesByUid.get(targetUid);
  if (cached) return cached;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`neoaegis_trainer_images_${targetUid}`);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    inMemoryTrainerImagesByUid.set(targetUid, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function saveUserTrainerImages(uid: string, images: ImageTrainingSample[]): void {
  if (!uid) return;
  inMemoryTrainerImagesByUid.set(uid, images);
  if (typeof window === 'undefined') return;

  // Persist complete image dataset (including full dataUrls) asynchronously in IndexedDB
  if (images.length === 0) {
    void idbDelete(`trainer_images_${uid}`);
  } else {
    void idbSet(`trainer_images_${uid}`, images);
  }

  // Keep lightweight snapshot in localStorage so synchronous startup has metadata without QuotaExceededError
  const key = `neoaegis_trainer_images_${uid}`;
  try {
    const stripped = images.map((img, idx) =>
      idx < 2 && (img.dataUrl?.length || 0) < 180000 ? img : { ...img, dataUrl: '' }
    );
    window.localStorage.setItem(key, JSON.stringify(stripped));
  } catch {
    try {
      const strippedAll = images.map(img => ({ ...img, dataUrl: '' }));
      window.localStorage.setItem(key, JSON.stringify(strippedAll));
    } catch (err) {
      console.warn('Unable to persist trainer image snapshot to localStorage (IndexedDB retains full copy):', err);
    }
  }
}

export function loadUserImageAssessments(uid?: string | null): ImageTrainingSample[] {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid) return [];
  const cached = inMemoryImageAssessmentsByUid.get(targetUid);
  if (cached) return cached;
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`neoaegis_image_assessments_${targetUid}`);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    inMemoryImageAssessmentsByUid.set(targetUid, list);
    return list;
  } catch {
    return [];
  }
}

export function saveUserImageAssessmentsList(uid: string, assessments: ImageTrainingSample[]): void {
  if (!uid) return;
  const normalized = assessments.slice(0, 500).map(s => ({ ...s, dataUrl: '' }));
  inMemoryImageAssessmentsByUid.set(uid, normalized);
  if (typeof window === 'undefined') return;

  if (normalized.length === 0) {
    void idbDelete(`image_assessments_${uid}`);
  } else {
    void idbSet(`image_assessments_${uid}`, normalized);
  }

  try {
    window.localStorage.setItem(
      `neoaegis_image_assessments_${uid}`,
      JSON.stringify(normalized.slice(0, 200))
    );
  } catch (err) {
    console.warn('Unable to persist image assessment snapshot to localStorage:', err);
  }
}

export function saveUserImageAssessment(uid: string, sample: ImageTrainingSample): void {
  if (!uid) return;
  const existing = loadUserImageAssessments(uid);
  const lightSample: ImageTrainingSample = {
    ...sample,
    dataUrl: ''
  };
  const filtered = existing.filter(e => {
    if (lightSample.id && e.id === lightSample.id) return false;
    return true;
  });
  saveUserImageAssessmentsList(uid, [lightSample, ...filtered]);
}

export interface PersistedInspectorState {
  sample: ImageTrainingSample;
  ocrDraft: string;
  feedbackLabel: EmailLabel;
}

export function loadUserActiveInspectorImage(uid?: string | null): PersistedInspectorState | null {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid) return null;
  if (inMemoryActiveInspectorByUid.has(targetUid)) {
    return inMemoryActiveInspectorByUid.get(targetUid) || null;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`neoaegis_active_inspector_${targetUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedInspectorState;
    if (parsed && parsed.sample) {
      inMemoryActiveInspectorByUid.set(targetUid, parsed);
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveUserActiveInspectorImage(uid: string, state: PersistedInspectorState | null): void {
  if (!uid) return;
  inMemoryActiveInspectorByUid.set(uid, state);
  if (typeof window === 'undefined') return;
  const key = `neoaegis_active_inspector_${uid}`;
  if (!state) {
    void idbDelete(`active_inspector_${uid}`);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
    return;
  }
  void idbSet(`active_inspector_${uid}`, state);
  try {
    if ((state.sample?.dataUrl?.length || 0) <= 450000) {
      window.localStorage.setItem(key, JSON.stringify(state));
    } else {
      window.localStorage.setItem(
        key,
        JSON.stringify({ ...state, sample: { ...state.sample, dataUrl: '' } })
      );
    }
  } catch {
    try {
      window.localStorage.setItem(
        key,
        JSON.stringify({ ...state, sample: { ...state.sample, dataUrl: '' } })
      );
    } catch {
      // IndexedDB retains the full state
    }
  }
}

export function loadUserBatchRows(uid?: string | null): any[] {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid) return [];
  const cached = inMemoryBatchRowsByUid.get(targetUid);
  if (cached) return cached;
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`neoaegis_batch_csv_${targetUid}`);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    inMemoryBatchRowsByUid.set(targetUid, list);
    return list;
  } catch {
    return [];
  }
}

export function saveUserBatchRows(uid: string, rows: any[]): void {
  if (!uid) return;
  inMemoryBatchRowsByUid.set(uid, rows);
  if (typeof window === 'undefined') return;

  // Persist complete batch dataset (50,000+ rows) asynchronously in IndexedDB
  if (rows.length === 0) {
    void idbDelete(`batch_csv_${uid}`);
  } else {
    void idbSet(`batch_csv_${uid}`, rows);
  }

  // Store compact recent snapshot in localStorage (zero quota crash / zero synchronous lag)
  try {
    const snapshot = rows.length > MAX_LOCALSTORAGE_SNAPSHOT ? rows.slice(0, MAX_LOCALSTORAGE_SNAPSHOT) : rows;
    window.localStorage.setItem(`neoaegis_batch_csv_${uid}`, JSON.stringify(snapshot));
  } catch {
    try {
      window.localStorage.setItem(`neoaegis_batch_csv_${uid}`, JSON.stringify(rows.slice(0, 50)));
    } catch {
      // IndexedDB retains the full dataset
    }
  }
}

export async function hydrateUserLargeDatasetsFromIdb(uid: string): Promise<void> {
  if (!uid || typeof window === 'undefined') return;
  const [idbTrainer, idbBatch, idbImages, idbAssessments, idbInspector] = await Promise.all([
    idbGet<TrainingSample[]>(`trainer_text_${uid}`),
    idbGet<any[]>(`batch_csv_${uid}`),
    idbGet<ImageTrainingSample[]>(`trainer_images_${uid}`),
    idbGet<ImageTrainingSample[]>(`image_assessments_${uid}`),
    idbGet<PersistedInspectorState>(`active_inspector_${uid}`)
  ]);
  if (Array.isArray(idbTrainer) && idbTrainer.length > 0) {
    const mergedTrainer = mergeSamplesByKey(loadUserTrainerSamples(uid), idbTrainer);
    inMemoryTrainerSamplesByUid.set(uid, mergedTrainer);
  }
  if (Array.isArray(idbBatch) && idbBatch.length > 0) {
    const mergedBatch = mergeBatchRowsByKey(loadUserBatchRows(uid), idbBatch);
    inMemoryBatchRowsByUid.set(uid, mergedBatch);
  }
  if (Array.isArray(idbImages) && idbImages.length > 0) {
    const mergedImages = mergeImagesByKey(loadUserTrainerImages(uid) || [], idbImages);
    inMemoryTrainerImagesByUid.set(uid, mergedImages);
  }
  if (Array.isArray(idbAssessments) && idbAssessments.length > 0) {
    const mergedAssessments = mergeImagesByKey(loadUserImageAssessments(uid), idbAssessments);
    inMemoryImageAssessmentsByUid.set(uid, mergedAssessments);
  }
  if (idbInspector && idbInspector.sample) {
    const existingInsp = loadUserActiveInspectorImage(uid);
    if (!existingInsp || (!existingInsp.sample.dataUrl && idbInspector.sample.dataUrl)) {
      inMemoryActiveInspectorByUid.set(uid, idbInspector);
    }
  }
}

export function loadUserBatchReportMeta(
  uid?: string | null
): { fileName: string; uploadedAt: string; totalRows: number } | null {
  const targetUid = uid !== undefined ? uid : activeMlUserUid;
  if (!targetUid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`neoaegis_batch_meta_${targetUid}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveUserBatchReportMeta(
  uid: string,
  meta: { fileName: string; uploadedAt: string; totalRows: number } | null
): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (!meta) {
      window.localStorage.removeItem(`neoaegis_batch_meta_${uid}`);
    } else {
      window.localStorage.setItem(`neoaegis_batch_meta_${uid}`, JSON.stringify(meta));
    }
  } catch {
    // ignore storage errors
  }
}

export function mergeSamplesByKey(primary: TrainingSample[], secondary: TrainingSample[]): TrainingSample[] {
  const seen = new Set<string>();
  const merged: TrainingSample[] = [];
  const pushList = (list: TrainingSample[]) => {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s) continue;
      const key = s.id
        ? `id:${String(s.id)}`
        : `${String(s.subject || '').trim().toLowerCase()}::${String(s.sender || '').trim().toLowerCase()}::${String(s.body || '').trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(s);
    }
  };
  pushList(primary);
  pushList(secondary);
  return merged;
}

export function mergeImagesByKey(
  primary: ImageTrainingSample[],
  secondary: ImageTrainingSample[]
): ImageTrainingSample[] {
  const byKey = new Map<string, number>();
  const merged: ImageTrainingSample[] = [];
  for (const img of [...primary, ...secondary]) {
    if (!img) continue;
    const key = img.id
      ? `id:${String(img.id).trim().toLowerCase()}`
      : `name:${String(img.fileName || '').trim().toLowerCase()}`;
    if (!key || key === 'id:' || key === 'name:') continue;
    const existingIdx = byKey.get(key);
    if (existingIdx !== undefined) {
      const existing = merged[existingIdx];
      if (!existing.dataUrl && img.dataUrl) {
        merged[existingIdx] = { ...existing, dataUrl: img.dataUrl };
      }
      if (!existing.ocrText && img.ocrText) {
        merged[existingIdx] = { ...merged[existingIdx], ocrText: img.ocrText };
      }
      continue;
    }
    byKey.set(key, merged.length);
    merged.push(img);
  }
  return merged;
}

export function mergeBatchRowsByKey<T extends { id?: string; subject?: string; sender?: string; body?: string }>(
  primary: T[],
  secondary: T[]
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  const pushList = (list: T[]) => {
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      if (!row) continue;
      const key = row.id
        ? `id:${String(row.id)}`
        : `${String(row.subject || '').trim().toLowerCase()}::${String(row.sender || '').trim().toLowerCase()}::${String(row.body || '').trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(row);
    }
  };
  pushList(primary);
  pushList(secondary);
  return merged;
}

export function validateAndImportModelJson(rawJson: string, targetUid: string): TrainedModelArtifact {
  const parsed = JSON.parse(rawJson);
  if (
    !parsed ||
    parsed.modelType !== 'tfidf-softmax-logreg' ||
    !Array.isArray(parsed.vocabulary) ||
    !Array.isArray(parsed.idf) ||
    parsed.vocabulary.length !== parsed.idf.length ||
    !Array.isArray(parsed.weights) ||
    parsed.weights.length !== 3 ||
    !Array.isArray(parsed.bias) ||
    parsed.bias.length !== 3 ||
    !parsed.evaluation
  ) {
    throw new Error('Invalid NeoAegis trained model JSON schema.');
  }

  const expectedDim = ENGINEERED_FEATURE_NAMES.length + parsed.vocabulary.length;
  for (let c = 0; c < 3; c++) {
    if (!Array.isArray(parsed.weights[c]) || parsed.weights[c].length !== expectedDim) {
      throw new Error(`Model weight matrix dimension mismatch for class ${c}.`);
    }
  }

  const sanitized: TrainedModelArtifact = {
    ...parsed,
    ownerUid: targetUid,
    engineeredFeatureNames: Array.isArray(parsed.engineeredFeatureNames)
      ? parsed.engineeredFeatureNames
      : [...ENGINEERED_FEATURE_NAMES],
    imageUnit:
      parsed.imageUnit &&
      parsed.imageUnit.modelType === 'vision-pixel-softmax-logreg' &&
      Array.isArray(parsed.imageUnit.weights)
        ? parsed.imageUnit
        : undefined
  };
  saveUserTrainedModel(targetUid, sanitized);
  return sanitized;
}

export function saveUserTrainedImageUnit(
  uid: string,
  imageUnit: TrainedImageModelArtifact
): TrainedModelArtifact {
  const existing = loadPersonalTrainedModel(uid);
  if (existing) {
    const updated: TrainedModelArtifact = {
      ...existing,
      version: Date.now(),
      imageUnit
    };
    saveUserTrainedModel(uid, updated);
    return updated;
  }

  const engDim = ENGINEERED_FEATURE_NAMES.length;
  const baselineTextShell: TrainedModelArtifact = {
    version: Date.now(),
    modelType: 'tfidf-softmax-logreg',
    trainedAt: imageUnit.trainedAt,
    ownerUid: uid,
    datasetSize: 0,
    vocabularySize: 0,
    hyperparameters: {
      trainSplitRatio: 0.8,
      learningRate: 0.25,
      smoothingLambda: 0.01,
      epochs: 40
    },
    vocabulary: [],
    idf: [],
    engineeredFeatureNames: [...ENGINEERED_FEATURE_NAMES],
    weights: [
      [-1.1, -1.0, -1.0, -0.9, -0.9, -0.8, -0.4],
      [0.45, 0.85, 0.2, 0.35, 0.45, 0.25, 0.5],
      [0.85, 0.75, 0.95, 0.9, 0.85, 0.8, 0.35]
    ],
    bias: [0.95, -0.35, -0.55],
    history: [],
    evaluation: {
      totalSamples: imageUnit.evaluation.totalSamples,
      trainCount: imageUnit.evaluation.trainCount,
      testCount: imageUnit.evaluation.testCount,
      accuracy: imageUnit.evaluation.accuracy,
      precision: imageUnit.evaluation.precision,
      recall: imageUnit.evaluation.recall,
      f1Score: imageUnit.evaluation.f1Score,
      rocAUC: imageUnit.evaluation.rocAUC,
      tp: imageUnit.evaluation.tp,
      fp: imageUnit.evaluation.fp,
      tn: imageUnit.evaluation.tn,
      fn: imageUnit.evaluation.fn,
      perClass: imageUnit.evaluation.perClass,
      rocCurve: [
        { fpr: 0, tpr: 0 },
        { fpr: 0.02, tpr: 0.86 },
        { fpr: 0.08, tpr: 0.96 },
        { fpr: 1, tpr: 1 }
      ]
    },
    topTokensByClass: { legitimate: [], spam: [], phishing: [] },
    imageUnit
  };

  for (let c = 0; c < 3; c++) {
    while (baselineTextShell.weights[c].length < engDim) {
      baselineTextShell.weights[c].push(0);
    }
  }

  saveUserTrainedModel(uid, baselineTextShell);
  return baselineTextShell;
}

export async function trainLocalClassifier(
  dataset: TrainingSample[],
  ownerUid: string,
  params: TrainingHyperparams,
  onProgress?: (progressPct: number, telemetry: EpochTelemetry) => void,
  existingImageUnit?: TrainedImageModelArtifact
): Promise<TrainedModelArtifact> {
  const existingImg = existingImageUnit || loadPersonalTrainedModel(ownerUid)?.imageUnit;
  const artifact = await trainClassifierCore(dataset, ownerUid, params, onProgress, existingImg);
  saveUserTrainedModel(ownerUid, artifact);
  return artifact;
}

// ============================================================================
// Collective Backend Training API Client (Privacy-Preserving)
// Never receives or exposes another user's raw emails—only aggregate stats
// and anonymized mathematical weights.
// ============================================================================

function buildBackendHeaders(uid: string, idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-NeoAegis-Uid': uid
  };
  if (idToken) {
    headers['Authorization'] = `Bearer ${idToken}`;
  }
  return headers;
}

export async function fetchCollectiveModelFromBackend(
  uid: string,
  idToken?: string | null
): Promise<{ model: TrainedModelArtifact | null; stats: CollectiveBackendStats | null }> {
  try {
    const res = await fetch('/api/model/collective', {
      method: 'GET',
      headers: buildBackendHeaders(uid, idToken)
    });
    if (!res.ok) return { model: loadCollectiveBackendModelCache(), stats: loadCollectiveStatsCache() };
    const data = await res.json();
    const model = data?.model ? sanitizeCollectiveModelArtifact(data.model) : null;
    const imageUnit = data?.imageUnit ? sanitizeCollectiveImageModelArtifact(data.imageUnit) : null;
    const stats = data?.stats || null;
    saveCollectiveBackendModelCache(model, stats, imageUnit);
    return { model, stats };
  } catch {
    return { model: loadCollectiveBackendModelCache(), stats: loadCollectiveStatsCache() };
  }
}

export async function contributeSamplesToBackend(
  uid: string,
  idToken: string | null,
  samples: TrainingSample[],
  hyperparameters?: Partial<TrainingHyperparams>,
  autoTrain = true,
  onChunkProgress?: (uploadedCount: number, totalCount: number) => void
): Promise<{
  ok: boolean;
  insertedCount: number;
  updatedCount: number;
  model: TrainedModelArtifact | null;
  stats: CollectiveBackendStats | null;
}> {
  if (!uid || samples.length === 0) {
    return {
      ok: false,
      insertedCount: 0,
      updatedCount: 0,
      model: loadCollectiveBackendModelCache(),
      stats: loadCollectiveStatsCache()
    };
  }
  const CHUNK_SIZE = 2000;
  let totalInserted = 0;
  let totalUpdated = 0;
  let latestModel: TrainedModelArtifact | null = loadCollectiveBackendModelCache();
  let latestStats: CollectiveBackendStats | null = loadCollectiveStatsCache();

  try {
    for (let offset = 0; offset < samples.length; offset += CHUNK_SIZE) {
      const slice = samples.slice(offset, offset + CHUNK_SIZE);
      const isFinalChunk = offset + CHUNK_SIZE >= samples.length;

      const res = await fetch('/api/dataset/contribute', {
        method: 'POST',
        headers: buildBackendHeaders(uid, idToken),
        body: JSON.stringify({
          samples: slice.map(s => ({
            subject: s.subject,
            body: s.body,
            sender: s.sender,
            rawHeaders: s.rawHeaders,
            label: s.label,
            granularTier: s.granularTier
          })),
          hyperparameters,
          autoTrain: isFinalChunk ? autoTrain : false
        })
      });

      if (!res.ok) {
        return {
          ok: totalInserted > 0 || totalUpdated > 0,
          insertedCount: totalInserted,
          updatedCount: totalUpdated,
          model: latestModel,
          stats: latestStats
        };
      }

      const data = await res.json();
      totalInserted += Number(data?.insertedCount) || 0;
      totalUpdated += Number(data?.updatedCount) || 0;
      if (data?.model) latestModel = sanitizeCollectiveModelArtifact(data.model);
      if (data?.stats) latestStats = data.stats;

      const imageUnit = data?.imageUnit ? sanitizeCollectiveImageModelArtifact(data.imageUnit) : undefined;
      if (isFinalChunk && (latestModel || latestStats || imageUnit)) {
        saveCollectiveBackendModelCache(latestModel, latestStats, imageUnit);
      }
      onChunkProgress?.(Math.min(samples.length, offset + slice.length), samples.length);
    }

    return {
      ok: true,
      insertedCount: totalInserted,
      updatedCount: totalUpdated,
      model: latestModel,
      stats: latestStats
    };
  } catch {
    return {
      ok: false,
      insertedCount: totalInserted,
      updatedCount: totalUpdated,
      model: latestModel,
      stats: latestStats
    };
  }
}

export async function contributeImagesToBackend(
  uid: string,
  idToken: string | null,
  samples: ImageTrainingSample[],
  hyperparameters?: Partial<TrainingHyperparams>,
  autoTrain = true
): Promise<{
  ok: boolean;
  insertedCount: number;
  updatedCount: number;
  imageUnit: TrainedImageModelArtifact | null;
  stats: CollectiveBackendStats | null;
}> {
  if (!uid || samples.length === 0) {
    return {
      ok: false,
      insertedCount: 0,
      updatedCount: 0,
      imageUnit: loadCollectiveImageUnitCache(),
      stats: loadCollectiveStatsCache()
    };
  }
  try {
    const res = await fetch('/api/image-dataset/contribute', {
      method: 'POST',
      headers: buildBackendHeaders(uid, idToken),
      body: JSON.stringify({
        samples: samples.map(s => ({
          extractedFeatures: s.extractedFeatures,
          ocrText: s.ocrText,
          label: s.label
        })),
        hyperparameters,
        autoTrain
      })
    });
    if (!res.ok) {
      return {
        ok: false,
        insertedCount: 0,
        updatedCount: 0,
        imageUnit: loadCollectiveImageUnitCache(),
        stats: loadCollectiveStatsCache()
      };
    }
    const data = await res.json();
    const imageUnit = data?.imageUnit ? sanitizeCollectiveImageModelArtifact(data.imageUnit) : null;
    const model = data?.model ? sanitizeCollectiveModelArtifact(data.model) : loadCollectiveBackendModelCache();
    const stats = data?.stats || null;
    if (model || stats || imageUnit) {
      saveCollectiveBackendModelCache(model, stats, imageUnit);
    }
    return {
      ok: true,
      insertedCount: Number(data?.insertedCount) || 0,
      updatedCount: Number(data?.updatedCount) || 0,
      imageUnit,
      stats
    };
  } catch {
    return {
      ok: false,
      insertedCount: 0,
      updatedCount: 0,
      imageUnit: loadCollectiveImageUnitCache(),
      stats: loadCollectiveStatsCache()
    };
  }
}

export async function retrainCollectiveModelOnBackend(
  uid: string,
  idToken: string | null,
  hyperparameters: TrainingHyperparams
): Promise<{
  model: TrainedModelArtifact | null;
  imageUnit: TrainedImageModelArtifact | null;
  stats: CollectiveBackendStats;
}> {
  const res = await fetch('/api/model/train-collective', {
    method: 'POST',
    headers: buildBackendHeaders(uid, idToken),
    body: JSON.stringify({ hyperparameters })
  });
  const data = await res.json();
  if (!res.ok || (!data?.model && !data?.imageUnit)) {
    throw new Error(data?.error || 'Collective backend training failed.');
  }
  const sanitized = data?.model ? sanitizeCollectiveModelArtifact(data.model) : null;
  const imageUnit = data?.imageUnit ? sanitizeCollectiveImageModelArtifact(data.imageUnit) : null;
  saveCollectiveBackendModelCache(sanitized, data.stats, imageUnit);
  return { model: sanitized, imageUnit, stats: data.stats };
}

export interface RemoteUserWorkspace {
  batchRows?: any[];
  batchMeta?: { fileName: string; uploadedAt: string; totalRows: number } | null;
  trainerSamples?: TrainingSample[];
  trainerImages?: ImageTrainingSample[];
  imageAssessments?: ImageTrainingSample[];
  vaultEmails?: any[];
  activeInspectorImage?: PersistedInspectorState | null;
  updatedAt?: string;
}

export async function syncUserWorkspaceToBackend(
  uid: string,
  idToken: string | null,
  patch: RemoteUserWorkspace
): Promise<boolean> {
  if (!uid) return false;
  try {
    const CHUNK_LIMIT = 10000;
    const hasLargeBatch = Array.isArray(patch.batchRows) && patch.batchRows.length > CHUNK_LIMIT;
    const hasLargeTrainer = Array.isArray(patch.trainerSamples) && patch.trainerSamples.length > CHUNK_LIMIT;

    if (!hasLargeBatch && !hasLargeTrainer) {
      const res = await fetch('/api/user/workspace', {
        method: 'POST',
        headers: buildBackendHeaders(uid, idToken),
        body: JSON.stringify(patch)
      });
      return res.ok;
    }

    // Send scalar/small fields first
    const basePatch: RemoteUserWorkspace = {
      ...(patch.batchMeta !== undefined ? { batchMeta: patch.batchMeta } : {}),
      ...(patch.trainerImages !== undefined ? { trainerImages: patch.trainerImages } : {}),
      ...(patch.imageAssessments !== undefined ? { imageAssessments: patch.imageAssessments } : {}),
      ...(patch.vaultEmails !== undefined ? { vaultEmails: patch.vaultEmails } : {}),
      ...(patch.activeInspectorImage !== undefined ? { activeInspectorImage: patch.activeInspectorImage } : {})
    };
    if (Object.keys(basePatch).length > 0) {
      await fetch('/api/user/workspace', {
        method: 'POST',
        headers: buildBackendHeaders(uid, idToken),
        body: JSON.stringify(basePatch)
      });
    }

    if (patch.batchRows) {
      for (let i = 0; i < patch.batchRows.length; i += CHUNK_LIMIT) {
        const res = await fetch('/api/user/workspace', {
          method: 'POST',
          headers: buildBackendHeaders(uid, idToken),
          body: JSON.stringify({
            batchRows: patch.batchRows.slice(i, i + CHUNK_LIMIT),
            appendMode: i === 0 ? 'replace_start' : 'append'
          })
        });
        if (!res.ok) return false;
      }
    }

    if (patch.trainerSamples) {
      for (let i = 0; i < patch.trainerSamples.length; i += CHUNK_LIMIT) {
        const res = await fetch('/api/user/workspace', {
          method: 'POST',
          headers: buildBackendHeaders(uid, idToken),
          body: JSON.stringify({
            trainerSamples: patch.trainerSamples.slice(i, i + CHUNK_LIMIT),
            appendMode: i === 0 ? 'replace_start' : 'append'
          })
        });
        if (!res.ok) return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

export async function fetchUserWorkspaceFromBackend(
  uid: string,
  idToken?: string | null
): Promise<RemoteUserWorkspace | null> {
  if (!uid) return null;
  try {
    const res = await fetch('/api/user/workspace', {
      method: 'GET',
      headers: buildBackendHeaders(uid, idToken)
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.workspace || null;
  } catch {
    return null;
  }
}

export const CSV_SCHEMA_EXAMPLE_CONTENT = [
  'subject,body,sender,label',
  '"Q3 Architecture Sync Notes","Attached are the reviewed milestones for Q3 sprint planning.","alex.k@organization.com","complete legitimate"',
  '"Weekly Sprint Summary","Please review deployment readiness checklist before Friday.","scrum@organization.com","legitimate"',
  '"85% Off Flash Clearance!","Click http://bit.ly/deal-now for free vouchers and coupons!","promo@deals-outlet.top","spam"',
  '"CONGRATULATIONS! $500,000 Lottery Winner","Act immediately to claim your unclaimed cash payout and free gift card!!!","claims@jackpot-zone.xyz","highly spam"',
  '"Password Expiry Warning","Your mailbox expires in 2 hours. Sign in to verify identity.","helpdesk@ms365-auth.top","phishing"',
  '"URGENT: CEO Wire Transfer $18,500","Execute immediate vendor bank routing transfer and keep this discreet.","ceo@corp-direct-mail.xyz","highly phishing"'
].join('\n');
