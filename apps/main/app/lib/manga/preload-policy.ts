export interface NetworkConnectionHint {
  saveData?: boolean;
  effectiveType?: string;
}

export interface MangaPreloadPolicy {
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

interface NavigatorWithConnection extends Navigator {
  connection?: {
    saveData?: boolean;
    effectiveType?: string;
    addEventListener?: (type: 'change', listener: () => void) => void;
    removeEventListener?: (type: 'change', listener: () => void) => void;
  };
}

export const getBrowserNetworkConnection = () => {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as NavigatorWithConnection).connection;
};

export const readBrowserNetworkHint = (): NetworkConnectionHint => {
  const connection = getBrowserNetworkConnection();
  if (!connection) return {};
  return {
    saveData: connection.saveData === true,
    effectiveType:
      typeof connection.effectiveType === 'string' ? connection.effectiveType : undefined,
  };
};

const isConstrainedNetwork = (hint: NetworkConnectionHint): boolean =>
  hint.saveData === true ||
  (hint.effectiveType !== undefined && CONSTRAINED_NETWORK_TYPES.has(hint.effectiveType));

export const resolvePreloadPolicy = (
  isMobile: boolean,
  network: NetworkConnectionHint = {},
): MangaPreloadPolicy => {
  if (isConstrainedNetwork(network)) {
    return {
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
    };
  }

  if (isMobile || network.effectiveType === '3g') {
    return {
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
    };
  }

  return {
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
  };
};

const clampAspectRatio = (ratio: number): number =>
  Math.min(MAX_ESTIMATED_ASPECT_RATIO, Math.max(MIN_ESTIMATED_ASPECT_RATIO, ratio));

export const computeMedianAspectRatio = (ratios: Array<number>): number => {
  const valid = ratios.filter((ratio) => Number.isFinite(ratio) && ratio > 0);
  if (valid.length === 0) {
    return DEFAULT_MANGA_ASPECT_RATIO;
  }
  const sorted = valid.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? DEFAULT_MANGA_ASPECT_RATIO)
      : ((sorted[middle - 1] ?? DEFAULT_MANGA_ASPECT_RATIO) +
          (sorted[middle] ?? DEFAULT_MANGA_ASPECT_RATIO)) /
        2;
  return clampAspectRatio(median);
};
