export type ReadingDirection = 1 | -1;

export interface NetworkConnectionHint {
  saveData?: boolean;
  effectiveType?: string;
}

export interface ReaderPreloadPolicy {
  concurrency: number;
  verticalAheadScreens: number;
  verticalBehindScreens: number;
  verticalMinAheadPages: number;
  verticalMaxAheadPages: number;
  verticalMaxBehindPages: number;
  singleLookaheadPages: number;
  singleLookbehindPages: number;
  doubleLookaheadSpreads: number;
  doubleLookbehindSpreads: number;
  decodeAheadPages: number;
  decodeAheadSpreads: number;
  recycleThreshold: number;
  recycleRadius: number;
  allowChapterPrefetch: boolean;
}

export const DEFAULT_MANGA_ASPECT_RATIO = 0.7;
const MIN_ESTIMATED_ASPECT_RATIO = 0.2;
const MAX_ESTIMATED_ASPECT_RATIO = 2.0;

const CONSTRAINED_NETWORK_TYPES = new Set(['slow-2g', '2g']);
const MODERATE_NETWORK_TYPE = '3g';

const CONSTRAINED_POLICY = {
  concurrency: 2,
  verticalAheadScreens: 1,
  verticalBehindScreens: 0.5,
  verticalMinAheadPages: 1,
  verticalMaxAheadPages: 3,
  verticalMaxBehindPages: 1,
  singleLookaheadPages: 2,
  singleLookbehindPages: 1,
  doubleLookaheadSpreads: 1,
  doubleLookbehindSpreads: 1,
  decodeAheadPages: 1,
  decodeAheadSpreads: 1,
  recycleThreshold: 36,
  recycleRadius: 8,
  allowChapterPrefetch: false,
} as const satisfies ReaderPreloadPolicy;

const MOBILE_POLICY = {
  concurrency: 3,
  verticalAheadScreens: 2.5,
  verticalBehindScreens: 1,
  verticalMinAheadPages: 2,
  verticalMaxAheadPages: 6,
  verticalMaxBehindPages: 2,
  singleLookaheadPages: 4,
  singleLookbehindPages: 1,
  doubleLookaheadSpreads: 2,
  doubleLookbehindSpreads: 1,
  decodeAheadPages: 2,
  decodeAheadSpreads: 1,
  recycleThreshold: 40,
  recycleRadius: 10,
  allowChapterPrefetch: true,
} as const satisfies ReaderPreloadPolicy;

const DESKTOP_POLICY = {
  concurrency: 4,
  verticalAheadScreens: 3,
  verticalBehindScreens: 1,
  verticalMinAheadPages: 2,
  verticalMaxAheadPages: 8,
  verticalMaxBehindPages: 2,
  singleLookaheadPages: 5,
  singleLookbehindPages: 2,
  doubleLookaheadSpreads: 3,
  doubleLookbehindSpreads: 1,
  decodeAheadPages: 2,
  decodeAheadSpreads: 1,
  recycleThreshold: 60,
  recycleRadius: 14,
  allowChapterPrefetch: true,
} as const satisfies ReaderPreloadPolicy;

interface NetworkChangeSource {
  addEventListener: (type: 'change', listener: () => void) => void;
  removeEventListener: (type: 'change', listener: () => void) => void;
}

const getRawNavigatorConnection = (): unknown => {
  if (typeof navigator === 'undefined' || !('connection' in navigator)) return undefined;
  return navigator.connection;
};

const isNetworkChangeSource = (value: unknown): value is NetworkChangeSource =>
  typeof value === 'object' &&
  value !== null &&
  'addEventListener' in value &&
  typeof value.addEventListener === 'function' &&
  'removeEventListener' in value &&
  typeof value.removeEventListener === 'function';

export const readBrowserNetworkHint = (): NetworkConnectionHint => {
  const raw = getRawNavigatorConnection();
  if (typeof raw !== 'object' || raw === null) return {};
  return {
    saveData: 'saveData' in raw && raw.saveData === true,
    effectiveType:
      'effectiveType' in raw && typeof raw.effectiveType === 'string'
        ? raw.effectiveType
        : undefined,
  };
};

export const subscribeBrowserNetworkChange = (listener: () => void): (() => void) => {
  const raw = getRawNavigatorConnection();
  if (!isNetworkChangeSource(raw)) {
    return () => {};
  }
  raw.addEventListener('change', listener);
  return () => {
    raw.removeEventListener('change', listener);
  };
};

const isConstrainedNetwork = (hint: NetworkConnectionHint): boolean =>
  hint.saveData === true ||
  (hint.effectiveType !== undefined && CONSTRAINED_NETWORK_TYPES.has(hint.effectiveType));

export const resolvePreloadPolicy = (
  isMobile: boolean,
  network: NetworkConnectionHint = {},
): ReaderPreloadPolicy => {
  if (isConstrainedNetwork(network)) {
    return CONSTRAINED_POLICY;
  }
  if (isMobile || network.effectiveType === MODERATE_NETWORK_TYPE) {
    return MOBILE_POLICY;
  }
  return DESKTOP_POLICY;
};

const clampAspectRatio = (ratio: number): number =>
  Math.min(MAX_ESTIMATED_ASPECT_RATIO, Math.max(MIN_ESTIMATED_ASPECT_RATIO, ratio));

export const computeMedianAspectRatio = (
  ratios: Array<number>,
  defaultRatio = DEFAULT_MANGA_ASPECT_RATIO,
): number => {
  const valid = ratios.filter((ratio) => Number.isFinite(ratio) && ratio > 0);
  if (valid.length === 0) {
    return defaultRatio;
  }
  const sorted = valid.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? defaultRatio)
      : ((sorted[middle - 1] ?? defaultRatio) + (sorted[middle] ?? defaultRatio)) / 2;
  return clampAspectRatio(median);
};

export const computeAnchoredScrollDelta = (options: {
  activeTopBefore: number;
  activeTopAfter: number;
  isUserSliding: boolean;
  isRestoring: boolean;
}): number => {
  if (options.isUserSliding || options.isRestoring) return 0;
  const delta = options.activeTopAfter - options.activeTopBefore;
  return Math.abs(delta) >= 1 ? delta : 0;
};
