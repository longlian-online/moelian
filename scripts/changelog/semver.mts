export const MAIN_TAG_PREFIX = 'main/v';

interface ParsedSemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string>;
}

interface MainTagEntry {
  tag: string;
  version: string;
  isStable: boolean;
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?$/i;
const NUMERIC_ID_RE = /^\d+$/;

export const parseSemVer = (version: string): ParsedSemVer | null => {
  const [, majorStr, minorStr, patchStr, preStr] = SEMVER_RE.exec(version.trim()) ?? [];
  if (majorStr === undefined || minorStr === undefined || patchStr === undefined) return null;

  const prerelease = preStr !== undefined && preStr.length > 0 ? preStr.split('.') : [];
  if (prerelease.some((part) => part.length === 0)) return null;

  return {
    major: Number(majorStr),
    minor: Number(minorStr),
    patch: Number(patchStr),
    prerelease,
  };
};

export const compareSemVer = (left: string, right: string): number => {
  const a = parseSemVer(left);
  const b = parseSemVer(right);
  if (a === null || b === null) throw new Error(`无法比较非法 SemVer 版本: ${left} vs ${right}`);

  const coreDiff = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  if (coreDiff !== 0) return coreDiff;

  const [aPre, bPre] = [a.prerelease, b.prerelease];
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0 || bPre.length === 0) return aPre.length === 0 ? 1 : -1;

  for (let i = 0; i < Math.max(aPre.length, bPre.length); i += 1) {
    const partA = aPre[i];
    const partB = bPre[i];
    if (partA === undefined || partB === undefined) return partA === undefined ? -1 : 1;
    if (partA === partB) continue;

    const aNum = NUMERIC_ID_RE.test(partA);
    const bNum = NUMERIC_ID_RE.test(partB);
    if (aNum && bNum) return Number(partA) - Number(partB);
    if (aNum || bNum) return aNum ? -1 : 1;
    return partA < partB ? -1 : 1;
  }

  return 0;
};

const parseMainTag = (tag: string): MainTagEntry | null => {
  if (!tag.startsWith(MAIN_TAG_PREFIX)) return null;
  const version = tag.slice(MAIN_TAG_PREFIX.length);
  const parsed = parseSemVer(version);
  return parsed === null ? null : { tag, version, isStable: parsed.prerelease.length === 0 };
};

const pickHighestTag = (entries: ReadonlyArray<MainTagEntry>): string | null =>
  entries.toSorted((left, right) => compareSemVer(right.version, left.version))[0]?.tag ?? null;

export const findLatestMainTag = (tags: ReadonlyArray<string>): string | null =>
  pickHighestTag(tags.flatMap((tag) => parseMainTag(tag) ?? []));

export const findPreviousMainTag = (
  tags: ReadonlyArray<string>,
  currentTag: string,
): string | null => {
  const current = parseMainTag(currentTag);
  if (current === null) return null;

  const lower = tags
    .flatMap((tag) => parseMainTag(tag) ?? [])
    .filter((entry) => compareSemVer(entry.version, current.version) < 0);

  if (current.isStable) {
    const stableLower = lower.filter((entry) => entry.isStable);
    if (stableLower.length > 0) return pickHighestTag(stableLower);
  }

  return pickHighestTag(lower);
};
