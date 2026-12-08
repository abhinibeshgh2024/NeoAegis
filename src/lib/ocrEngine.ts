/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface OcrCleaningResult {
  cleanedText: string;
  correctionsApplied: string[];
}

export interface OcrReadabilityAssessment {
  isReadable: boolean;
  clarityScore: number;
  unclearReason: string | null;
}

export interface LocalOcrExtractionResult {
  rawText: string;
  cleanedText: string;
  ocrConfidence: number;
  isReadable: boolean;
  clarityScore: number;
  unclearReason: string | null;
  correctionsApplied: string[];
  ocrFailed: boolean;
}

const OCR_LEXICON_REPAIRS: [RegExp, string][] = [
  [/\bp[@a4]ssw[o0]rd\b/gi, 'password'],
  [/\bp[@a4]ss?c[o0]d[e3]\b/gi, 'passcode'],
  [/\bv[e3]r[i1l]fy\b/gi, 'verify'],
  [/\b[a4]cc[o0]unt\b/gi, 'account'],
  [/\bl[o0]g[i1l]n\b/gi, 'login'],
  [/\bs[i1l]gn[\s-]*[i1l]n\b/gi, 'sign in'],
  [/\b[0o]tp\b/gi, 'otp'],
  [/\bcl[i1l][c]k\b/gi, 'click'],
  [/\bcllck\b/gi, 'click'],
  [/\burg[e3]nt\b/gi, 'urgent'],
  [/\b[i1l]mm[e3]d[i1l][a4]t[e3]ly\b/gi, 'immediately'],
  [/\bsusp[e3]nd[e3]d\b/gi, 'suspended'],
  [/\bun[a4]uth[o0]r[i1l]z[e3]d\b/gi, 'unauthorized'],
  [/\bc[o0]nf[i1l]rm\b/gi, 'confirm'],
  [/\bupd[@a4]t[e3]\b/gi, 'update'],
  [/\bs[e3]cur[i1l]ty\b/gi, 'security'],
  [/\bb[a4]nk\b/gi, 'bank'],
  [/\bp[@a4]ym[e3]nt\b/gi, 'payment'],
  [/\b[i1l]nv[o0][i1l]c[e3]\b/gi, 'invoice'],
  [/\btr[a4]nsf[e3]r\b/gi, 'transfer'],
  [/\br[e3]c[e3][i1l]pt\b/gi, 'receipt'],
  [/\bd[i1l]sc[o0]unt\b/gi, 'discount'],
  [/\bc[o0]up[o0]n\b/gi, 'coupon'],
  [/\bpr[i1l]z[e3]\b/gi, 'prize'],
  [/\bw[i1l]nn[e3]r\b/gi, 'winner'],
  [/\bg[i1l]ft\b/gi, 'gift'],
  [/\bfr[e3][e3]\b/gi, 'free'],
  [/\b[o0]ff[e3]r\b/gi, 'offer'],
  [/\bv[o0]uch[e3]r\b/gi, 'voucher'],
  [/\bcl[a4][i1l]m\b/gi, 'claim'],
  [/\bp[a4]yp[a4][1l]\b/gi, 'paypal'],
  [/\bm[i1l]cr[o0]s[o0]ft\b/gi, 'microsoft'],
  [/\b[a4]rn[a4]z[o0]n\b/gi, 'amazon'],
  [/\b[a4]pp[1l][e3]\b/gi, 'apple'],
  [/\bg[o0][o0]gl[e3]\b/gi, 'google']
];

const SPACED_WORD_TARGETS = [
  'verify',
  'password',
  'passcode',
  'account',
  'urgent',
  'login',
  'click',
  'confirm',
  'bank',
  'payment',
  'transfer',
  'suspended',
  'locked',
  'security',
  'winner',
  'prize',
  'coupon',
  'discount',
  'offer',
  'free',
  'gift',
  'claim',
  'invoice',
  'receipt',
  'order',
  'otp',
  'ssn',
  'irs',
  'paypal',
  'amazon',
  'apple',
  'microsoft',
  'google'
];

/**
 * Cleans common OCR artifacts: stray pipes/newlines, broken spaced letters ("v e r i f y" -> "verify"),
 * and confused OCR glyph substitutions ("p@ssw0rd", "ver1fy", "cllck", "0tp").
 */
export function cleanOcrText(rawText: string): OcrCleaningResult {
  const input = String(rawText || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!input) {
    return { cleanedText: '', correctionsApplied: [] };
  }

  let text = input;
  const corrections: string[] = [];

  // 1. Rejoin broken spaced-out letters (e.g. "p a s s w o r d" -> "password", "v e r i f y" -> "verify")
  const rejoined = text.replace(/\b(?:[a-zA-Z0-9@$]\s+){2,}[a-zA-Z0-9@$]\b/g, (segment) => {
    const collapsed = segment.replace(/\s+/g, '');
    const lowCollapsed = collapsed.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i').replace(/@/g, 'a').replace(/\$/g, 's').replace(/3/g, 'e').replace(/5/g, 's');
    if (SPACED_WORD_TARGETS.includes(lowCollapsed)) {
      corrections.push(`"${segment}" -> "${lowCollapsed}"`);
      return lowCollapsed;
    }
    return segment;
  });
  text = rejoined;

  // 2. Normalize common OCR character swaps inside mixed alpha-numeric/symbol words
  text = text.replace(/\b[a-zA-Z0-9@$|]{3,28}\b/g, (token) => {
    // Skip pure numbers or valid-looking hex/short IDs with no letters
    if (!/[a-zA-Z]/.test(token)) return token;
    // Only normalize tokens that contain a mix of letters and OCR digit/symbol artifacts
    if (!/[013457@$|]/.test(token)) return token;
    const candidate = token
      .replace(/0/g, 'o')
      .replace(/1/g, 'i')
      .replace(/3/g, 'e')
      .replace(/4/g, 'a')
      .replace(/5/g, 's')
      .replace(/7/g, 't')
      .replace(/@/g, 'a')
      .replace(/\$/g, 's')
      .replace(/\|/g, 'l');

    for (const [pattern, replacement] of OCR_LEXICON_REPAIRS) {
      if (pattern.test(token) || pattern.test(candidate)) {
        pattern.lastIndex = 0;
        if (token.toLowerCase() !== replacement) {
          corrections.push(`"${token}" -> "${replacement}"`);
        }
        return replacement;
      }
    }
    return token;
  });

  // 3. Apply explicit regex repairs across the full string (e.g. "cllck", "s1gn-in")
  for (const [pattern, replacement] of OCR_LEXICON_REPAIRS) {
    text = text.replace(pattern, (matched) => {
      if (matched.toLowerCase() !== replacement) {
        corrections.push(`"${matched}" -> "${replacement}"`);
      }
      return replacement;
    });
  }

  // 4. Strip isolated OCR border noise characters (e.g. lone "|" or "~" or "_")
  text = text
    .replace(/(?:^|\s)[|~_^`]+(?=\s|$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    cleanedText: text,
    correctionsApplied: Array.from(new Set(corrections)).slice(0, 8)
  };
}

/**
 * Checks whether OCR text is empty or too messy/garbled to classify reliably.
 * When isReadable is false, classifiers must report unclear text instead of guessing.
 */
export function assessOcrReadability(
  rawText: string,
  cleanedText: string,
  ocrConfidence?: number
): OcrReadabilityAssessment {
  const trimmed = (cleanedText || '').trim();
  if (!trimmed) {
    return {
      isReadable: false,
      clarityScore: 0,
      unclearReason: 'OCR extracted no readable text from the image. Provide a clearer image or enter the visible text manually.'
    };
  }

  const nonSpace = trimmed.replace(/\s+/g, '');
  const alphaChars = (trimmed.match(/[a-zA-Z]/g) || []).length;
  const alphaRatio = nonSpace.length > 0 ? alphaChars / nonSpace.length : 0;

  const rawTokens = trimmed.split(/\s+/).filter(Boolean);
  const meaningfulWords = rawTokens.filter(t => {
    const cleanTok = t.replace(/[^a-zA-Z]/g, '');
    return cleanTok.length >= 2 && /[aeiouyAEIOUY]/.test(cleanTok);
  });
  const singleCharTokens = rawTokens.filter(t => t.replace(/[^a-zA-Z0-9]/g, '').length <= 1);
  const singleRatio = rawTokens.length > 0 ? singleCharTokens.length / rawTokens.length : 1;

  // Reject symbol soup / tiny garbage fragments
  if (alphaChars < 5 || meaningfulWords.length === 0) {
    return {
      isReadable: false,
      clarityScore: Math.round(alphaRatio * 30),
      unclearReason: 'Text in the image is too short or fragmented to read reliably.'
    };
  }

  if (alphaRatio < 0.38 && meaningfulWords.length < 3) {
    return {
      isReadable: false,
      clarityScore: Math.round(alphaRatio * 45),
      unclearReason: 'Extracted OCR text contains too many broken symbols/characters to classify reliably.'
    };
  }

  if (rawTokens.length >= 4 && singleRatio > 0.65 && meaningfulWords.length < 2) {
    return {
      isReadable: false,
      clarityScore: 22,
      unclearReason: 'OCR text consists mostly of disconnected single characters and cannot be read clearly.'
    };
  }

  if (
    ocrConfidence !== undefined &&
    Number.isFinite(ocrConfidence) &&
    ocrConfidence > 0 &&
    ocrConfidence < 26 &&
    meaningfulWords.length < 4
  ) {
    return {
      isReadable: false,
      clarityScore: Math.round(ocrConfidence),
      unclearReason: `OCR recognition confidence is too low (${Math.round(ocrConfidence)}%) to read the message accurately.`
    };
  }

  const wordQuality = Math.min(1, meaningfulWords.length / Math.max(1, rawTokens.length));
  const confFactor = ocrConfidence !== undefined && ocrConfidence > 0 ? ocrConfidence / 100 : 0.85;
  const clarityScore = Math.min(
    100,
    Math.max(35, Math.round((alphaRatio * 0.4 + wordQuality * 0.35 + confFactor * 0.25) * 100))
  );

  return {
    isReadable: true,
    clarityScore,
    unclearReason: null
  };
}

/**
 * Upscales & grayscales/contrast-stretches an image onto an offscreen canvas
 * to improve local Tesseract OCR recognition on screenshots and flyers.
 */
function preprocessImageForOcr(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined' || !dataUrl) {
      resolve(dataUrl);
      return;
    }
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width || 480;
        const natH = img.naturalHeight || img.height || 270;
        const scale = natW < 700 ? Math.min(2.2, 960 / Math.max(1, natW)) : 1;
        const w = Math.max(64, Math.min(1800, Math.round(natW * scale)));
        const h = Math.max(64, Math.min(1800, Math.round(natH * scale)));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          // Mild contrast stretch for sharper typography edges
          const stretched = Math.max(0, Math.min(255, Math.round((gray - 128) * 1.25 + 128)));
          d[i] = stretched;
          d[i + 1] = stretched;
          d[i + 2] = stretched;
        }
        ctx.putImageData(imgData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Runs 100% local/offline-capable Tesseract.js OCR in the browser (no external paid APIs),
 * cleans up minor OCR typos/broken letters, and evaluates text clarity.
 */
export async function extractTextWithLocalOcr(dataUrl: string): Promise<LocalOcrExtractionResult> {
  if (!dataUrl || typeof window === 'undefined') {
    return {
      rawText: '',
      cleanedText: '',
      ocrConfidence: 0,
      isReadable: false,
      clarityScore: 0,
      unclearReason: 'No image data available for OCR extraction.',
      correctionsApplied: [],
      ocrFailed: false
    };
  }

  let worker: any = null;
  try {
    const preparedUrl = await preprocessImageForOcr(dataUrl);
    const { createWorker } = await import('tesseract.js');

    const runOcrPromise = (async () => {
      worker = await createWorker('eng');
      const result = await worker.recognize(preparedUrl);
      const rawText = String(result?.data?.text || '').trim();
      const ocrConfidence = Number(result?.data?.confidence) || 0;
      return { rawText, ocrConfidence };
    })();

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Local OCR timed out.')), 14000)
    );

    const { rawText, ocrConfidence } = await Promise.race([runOcrPromise, timeoutPromise]);
    const cleaned = cleanOcrText(rawText);
    const readability = assessOcrReadability(rawText, cleaned.cleanedText, ocrConfidence);

    return {
      rawText,
      cleanedText: cleaned.cleanedText,
      ocrConfidence: Math.round(ocrConfidence),
      isReadable: readability.isReadable,
      clarityScore: readability.clarityScore,
      unclearReason: readability.unclearReason,
      correctionsApplied: cleaned.correctionsApplied,
      ocrFailed: false
    };
  } catch {
    return {
      rawText: '',
      cleanedText: '',
      ocrConfidence: 0,
      isReadable: false,
      clarityScore: 0,
      unclearReason: 'Local OCR could not extract clear text from this image. You can type or paste visible text below to classify it.',
      correctionsApplied: [],
      ocrFailed: true
    };
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // ignore termination cleanup error
      }
    }
  }
}
