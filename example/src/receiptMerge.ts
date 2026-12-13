import type { ReceiptImage, ScanReceiptResult } from "react-native-receipt-scanner";

/** Evidence basis for an adjacent-page seam decision. */
export type AppMergeOverlapEvidence = "none" | "text-only" | "verified";

/** Per-boundary diagnostic for an adjacent page seam. */
export type AppMergeBoundaryDiagnostic = {
  boundaryIndex: number;
  evidence: AppMergeOverlapEvidence;
  matchedLineCount: number;
  removedLineCount: number;
};

/** Policy for handling text-only overlap matches without independent proof. */
export type AppMergeOcrOverlapPolicy = "dedupe-text-only" | "preserve-unverified";

/** Options for app-owned OCR page merging. */
export type AppMergeOcrPagesOptions = {
  overlapPolicy?: AppMergeOcrOverlapPolicy;
  discardedPageCount?: number;
};

/** App-owned assembly result; completeness accounts for native discarded pages too. */
export type AppMergedOcrResult = {
  text: string;
  isComplete: boolean;
  pageUris: string[];
  unmatchedBoundaryIndexes: number[];
  rejectedPageIndexes: number[];
  discardedPageCount?: number;
  textOnlyMatchedBoundaryIndexes?: number[];
  boundaryDiagnostics?: AppMergeBoundaryDiagnostic[];
};

/** The app owns mergedOcr even after the library's legacy field is removed. */
export type AppScanReceiptResult = Omit<ScanReceiptResult, "mergedOcr"> & {
  mergedOcr?: AppMergedOcrResult;
};

/** An overlap must reach this many characters to prove a seam. */
const MIN_WINDOW_CHARACTERS = 12;
/**
 * An overlap must contain this many *distinct* lines.
 *
 * A single repeated row is not evidence of a seam: buying two of one item
 * prints the identical row twice, so a page ending with that row and the next
 * page beginning with it match exactly without overlapping at all. Merging on
 * that deletes a real purchase. Requiring two distinct lines also rejects a
 * degenerate run of one line repeated N times, which fails the same way at
 * greater depth.
 */
const MIN_DISTINCT_LINES = 2;

const VALID_OVERLAP_POLICIES: readonly AppMergeOcrOverlapPolicy[] = [
  "dedupe-text-only",
  "preserve-unverified",
];

/**
 * Assembles the OCR text of one logical receipt from its pages, removing or
 * flagging text duplicated where two adjacent captures overlap.
 *
 * Pages are consumed in the order given and never reordered — deciding which
 * captures belong together is the caller's business, not this app's. Only
 * adjacent pages are compared, and repeated lines away from a seam (totals,
 * headers) are always preserved.
 *
 * A seam whose overlap cannot be proven contributes both pages' lines in full
 * and records its boundary index.
 *
 * Because this merger inspects only OCR text, every matched seam carries
 * `evidence: "text-only"` (never `"verified"`) in `boundaryDiagnostics` and is
 * recorded in `textOnlyMatchedBoundaryIndexes`. Use
 * `overlapPolicy: "preserve-unverified"` to keep all lines in full when no
 * independent non-text verification is available.
 *
 * @param pages - Pages in native capture order.
 * @param rejectedPageIndexes - Pages the `ocrFloor` gate rejected. Pages with
 *                              no usable text are added automatically.
 * @param options - Optional overlap handling policy.
 * @returns The merged text and its completeness and boundary-evidence diagnostics.
 * @throws RangeError when an index falls outside `pages` or `overlapPolicy` is invalid.
 * @see `docs/specs/long-receipt-ocr-merge.md` for the normative contract.
 */
export function mergeOcrPagesInApp(
  pages: readonly ReceiptImage[],
  rejectedPageIndexes: readonly number[] = [],
  options?: AppMergeOcrPagesOptions
): AppMergedOcrResult {
  validateRejectedIndexes(rejectedPageIndexes, pages.length);
  const { overlapPolicy, discardedPageCount } = resolveAppMergeInputs(options);

  const linesByPage = pages.map((page) => nonEmptyLines(page.ocrText));
  const rejected = new Set(rejectedPageIndexes);
  for (const [index, lines] of linesByPage.entries()) {
    if (lines.length === 0) rejected.add(index);
  }

  const firstPageLines = linesByPage[0];
  const mergedLines: string[] = firstPageLines ? [...firstPageLines] : [];
  const unmatchedBoundaries: number[] = [];
  const textOnlyMatchedBoundaries: number[] = [];
  const boundaryDiagnostics: AppMergeBoundaryDiagnostic[] = [];

  for (let pageIndex = 1; pageIndex < linesByPage.length; pageIndex++) {
    const boundaryIndex = pageIndex - 1;
    // Both reads are in range by the loop bounds; the fallback only satisfies
    // noUncheckedIndexedAccess.
    const previousLines = linesByPage[boundaryIndex] ?? [];
    const currentLines = linesByPage[pageIndex] ?? [];
    // A page with no text cannot prove a seam, so its boundary is unmatched.
    const overlapLines =
      previousLines.length > 0 && currentLines.length > 0
        ? findOverlap(previousLines, currentLines)
        : null;

    if (overlapLines === null) {
      unmatchedBoundaries.push(boundaryIndex);
      boundaryDiagnostics.push({
        boundaryIndex,
        evidence: "none",
        matchedLineCount: 0,
        removedLineCount: 0,
      });
      mergedLines.push(...currentLines);
      continue;
    }

    textOnlyMatchedBoundaries.push(boundaryIndex);
    if (overlapPolicy === "preserve-unverified") {
      unmatchedBoundaries.push(boundaryIndex);
      boundaryDiagnostics.push({
        boundaryIndex,
        evidence: "text-only",
        matchedLineCount: overlapLines,
        removedLineCount: 0,
      });
      mergedLines.push(...currentLines);
      continue;
    }

    boundaryDiagnostics.push({
      boundaryIndex,
      evidence: "text-only",
      matchedLineCount: overlapLines,
      removedLineCount: overlapLines,
    });
    mergedLines.push(...currentLines.slice(overlapLines));
  }

  const sortedRejected = [...rejected].sort((a, b) => a - b);
  return {
    text: mergedLines.join("\n"),
    isComplete:
      pages.length > 0 &&
      sortedRejected.length === 0 &&
      unmatchedBoundaries.length === 0 &&
      discardedPageCount === 0,
    pageUris: pages.map((page) => page.uri),
    unmatchedBoundaryIndexes: unmatchedBoundaries,
    rejectedPageIndexes: sortedRejected,
    discardedPageCount,
    textOnlyMatchedBoundaryIndexes: textOnlyMatchedBoundaries,
    boundaryDiagnostics,
  };
}

function resolveAppMergeInputs(options: AppMergeOcrPagesOptions | undefined): {
  overlapPolicy: AppMergeOcrOverlapPolicy;
  discardedPageCount: number;
} {
  if (options === undefined) {
    return { overlapPolicy: "dedupe-text-only", discardedPageCount: 0 };
  }
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new RangeError("mergeOcrPagesInApp options must be an object with overlapPolicy.");
  }
  const policy = options.overlapPolicy;
  let overlapPolicy: AppMergeOcrOverlapPolicy;
  if (policy === undefined) {
    overlapPolicy = "dedupe-text-only";
  } else if (VALID_OVERLAP_POLICIES.includes(policy)) {
    overlapPolicy = policy;
  } else {
    throw new RangeError(`Unsupported merge overlapPolicy: ${String(policy)}`);
  }
  const discarded = options.discardedPageCount;
  if (discarded === undefined) {
    return { overlapPolicy, discardedPageCount: 0 };
  }
  if (typeof discarded === "number" && Number.isInteger(discarded) && discarded >= 0) {
    return { overlapPolicy, discardedPageCount: discarded };
  }
  throw new RangeError(`Invalid discardedPageCount: ${String(discarded)}`);
}

/** Rejects indexes that do not address a page, rather than silently ignoring them. */
function validateRejectedIndexes(indexes: readonly number[], pageCount: number): void {
  for (const index of indexes) {
    if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
      throw new RangeError(`rejectedPageIndexes contains an out-of-range page index: ${index}`);
    }
  }
}

/** Splits OCR text into trimmed, non-empty lines. Absent text yields no lines. */
function nonEmptyLines(text: string | undefined): string[] {
  if (typeof text !== "string") return [];
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length > 0) lines.push(trimmed);
  }
  return lines;
}

/**
 * Returns how many leading lines of the later page repeat the earlier page's
 * trailing lines, or `null` when no overlap is provable.
 *
 * Equality is the only evidence accepted. Approximate matching was implemented,
 * measured, and removed: on receipt text an edit-distance threshold cannot tell
 * "the same line, misread" from "a different purchase". Two rows for one product
 * at quantities 1 and 2 differ only in digits, which carry all the meaning and
 * almost none of the edit distance — measured at 0.9200 similarity for a lone
 * 25-character row and 0.8974 for a 39-character two-line window, both above any
 * floor that still merges anything, and both deleting real rows while reporting
 * the seam proven.
 *
 * ponytail: exact-only trades merges for safety — a genuine seam whose OCR
 * differs by one character is reported unproven instead of merged, which is
 * visible to the consumer where a deleted row is not. If device data shows too
 * many unproven seams, the upgrade path is a digit-aware comparison (equal digit
 * runs, fuzzy elsewhere), never a looser similarity floor.
 */
function findOverlap(leftLines: readonly string[], rightLines: readonly string[]): number | null {
  const left = leftLines.map(normalizeLine);
  const right = rightLines.map(normalizeLine);

  // Deepest first. A shorter suffix/prefix pair can coincide *inside* a deeper
  // true overlap — a receipt that repeats a separator and a section header at
  // both ends of the overlapped region matches at two lines as readily as at
  // nine — and merging on that shallow match leaves the rest duplicated while
  // reporting the seam proven. Taking the deepest match removes that class
  // outright, so there is no window ceiling to exceed.
  for (let lineCount = Math.min(left.length, right.length); lineCount >= 1; lineCount--) {
    if (!suffixEqualsPrefix(left, right, lineCount)) continue;

    // Guard against text that repeats by coincidence rather than by overlap.
    const matchedLines = right.slice(0, lineCount);
    if (new Set(matchedLines).size < MIN_DISTINCT_LINES) continue;
    if (matchedLines.join(" ").length < MIN_WINDOW_CHARACTERS) continue;

    return lineCount;
  }
  return null;
}

/** Whether `left`'s last `lineCount` lines equal `right`'s first `lineCount`. */
function suffixEqualsPrefix(
  left: readonly string[],
  right: readonly string[],
  lineCount: number
): boolean {
  const offset = left.length - lineCount;
  for (let index = 0; index < lineCount; index++) {
    if (left[offset + index] !== right[index]) return false;
  }
  return true;
}

/**
 * Normalizes one line for comparison only — lowercased, whitespace runs
 * collapsed. Emitted text always uses the original trimmed lines.
 */
function normalizeLine(line: string): string {
  return line.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Restores every returned page, including floor rejects, using scan's original
 * order metadata. Never infer order from the accepted/rejected partitions.
 * Propagates native `discardedPageCount` so dropped pages mark `isComplete: false`.
 * `options.discardedPageCount` applies only when the result carries no native count.
 */
export function mergeScanResultInApp(
  result: ScanReceiptResult,
  options?: AppMergeOcrPagesOptions
): AppMergedOcrResult | undefined {
  if (result.status === "cancelled") return undefined;
  if (!result.pageUris) throw new Error("Original receipt page order metadata is missing.");

  const byUri = new Map<string, ReceiptImage>();
  for (const image of [...result.images, ...result.rejectedImages]) {
    if (byUri.has(image.uri)) throw new Error(`Duplicate receipt page URI: ${image.uri}`);
    byUri.set(image.uri, image);
  }
  const rejectedUris = new Set(result.rejectedImages.map((image) => image.uri));
  const seen = new Set<string>();
  const orderedPages: ReceiptImage[] = [];
  const rejectedPageIndexes: number[] = [];
  for (const uri of result.pageUris) {
    if (seen.has(uri)) throw new Error(`Duplicate receipt page URI in original order: ${uri}`);
    seen.add(uri);
    const image = byUri.get(uri);
    if (!image) throw new Error(`Original order is missing receipt page URI: ${uri}`);
    if (rejectedUris.has(uri)) rejectedPageIndexes.push(orderedPages.length);
    orderedPages.push(image);
  }
  for (const uri of byUri.keys()) {
    if (!seen.has(uri)) throw new Error(`Receipt page URI is not listed in original order: ${uri}`);
  }
  const resolved = resolveAppMergeInputs(options);
  // A native count always wins: an option may only fill in for older results
  // that carry none, never hide pages the native layer reported as dropped.
  const discardedPageCount = result.discardedPageCount ?? resolved.discardedPageCount;
  return mergeOcrPagesInApp(orderedPages, rejectedPageIndexes, {
    overlapPolicy: resolved.overlapPolicy,
    discardedPageCount,
  });
}

class InvalidMergeOptionError extends Error {
  readonly code = "INVALID_MERGE_OPTION";

  constructor(message: string) {
    super(message);
    this.name = "InvalidMergeOptionError";
  }
}

/** Keeps invalid demo requests from opening acquisition before app-side merging. */
export function validateAppMergeOptions(ocr: boolean, maxPages: number): void {
  if (!ocr) {
    throw new InvalidMergeOptionError(
      "mergeOcrPages requires ocr: true — there is no recognized text to merge."
    );
  }
  if (!Number.isInteger(maxPages) || maxPages < 2) {
    throw new InvalidMergeOptionError(
      "mergeOcrPages requires maxPages to be an integer >= 2 — a merge needs at least one page boundary."
    );
  }
}
