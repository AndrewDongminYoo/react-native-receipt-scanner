# API Contract

Public interface for `react-native-receipt-scanner`. This is what app developers read.

## Platform requirements

| Platform | Minimum                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------- |
| iOS      | **16.0+** (Korean OCR via `VNRecognizeTextRequest` requires iOS 16; no Latin-only fallback ships) |
| Android  | minSdk 24, compileSdk 36, Google Play Services (ML Kit Document Scanner)                          |

## `scan(options?)`

```ts
function scan(options?: ScanReceiptOptions): Promise<ScanReceiptResult>;
```

Launches the receipt scan flow (camera or gallery picker). Resolves when the user
completes or cancels. Rejects only on unrecoverable errors (e.g. permissions denied
and the system cannot show the rationale dialog).

## `ScanReceiptOptions`

| Field               | Type                              | Default              | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | --------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source`            | `'camera' \| 'gallery'`           | `'camera'`           | Whether to open the document scanner camera or the image picker.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `maxPages`          | `number`                          | `1`                  | Maximum pages per scan session.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `quality`           | `number` (0.0–1.0)                | `0.82`               | JPEG compression quality applied after crop.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `includeExif`       | `boolean`                         | `true`               | Attach EXIF metadata to each image result.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `includeGpsExif`    | `boolean`                         | `false`              | Include GPS coordinates in EXIF. **Leave false** — GPS is a privacy risk and irrelevant to OCR quality.                                                                                                                                                                                                                                                                                                                                                            |
| `ocr`               | `boolean`                         | `true`               | Run on-device OCR and return `ocrText`.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ocrLanguages`      | `readonly string[]`               | `["ko-KR", "en-US"]` | Ordered BCP 47 hints that select native OCR. Empty arrays or entries reject while OCR is enabled. These hints do not infer a receipt country or parse receipt / invoice fields.                                                                                                                                                                                                                                                                                    |
| `cropAutoConfirm`   | `boolean`                         | `false`              | (iOS gallery only) Skip the crop editor when detection confidence is high (≥ 0.85).                                                                                                                                                                                                                                                                                                                                                                                |
| `ocrFloor`          | `OcrFloor \| false`               | conservative default | Reject images whose OCR result falls below the floor (see "OCR floor" below). Pass `false` to disable. Only applies when `ocr === true`.                                                                                                                                                                                                                                                                                                                           |
| `autoRotate`        | `boolean`                         | `true`               | Detect 90° / 180° / 270° content rotation via OCR confidence and rotate the output JPEG to the upright orientation (see "Auto-rotate" below). Effective only when `ocr === true`.                                                                                                                                                                                                                                                                                  |
| `includeRawExif`    | `boolean`                         | `false`              | Include the full raw EXIF / TIFF / GPS dictionary on `exif.raw`. Off by default to keep IPC payloads small (raw maps are typically 30–60 fields). Effective only when `includeExif === true`. GPS keys are excluded from `raw` whenever `includeGpsExif === false`.                                                                                                                                                                                                |
| `minimumTextHeight` | `number` (0.0–1.0)                | `0`                  | **iOS only.** Vision `minimumTextHeight` as a fraction of image height; text shorter than this is skipped during recognition. Lowering it (e.g. `0.02`) can recover small receipt line items at the cost of more noise. `0` uses the package default (≈ 1/32). Android (ML Kit) has no equivalent and ignores this field.                                                                                                                                          |
| `ocrGeometry`       | `boolean`                         | `false`              | Attach per-line OCR boxes to `ReceiptImage.ocrLines` (see "OCR line geometry" below). Effective only when `ocr === true`.                                                                                                                                                                                                                                                                                                                                          |
| `mergeOcrPages`     | `boolean \| MergeOcrPagesOptions` | `false`              | **Deprecated:** prefer app-owned assembly using `pageUris`. Assemble the pages' OCR text into one ordered string on `ScanReceiptResult.mergedOcr` (see "Long receipt OCR merge" below). Pass `true` for backward-compatible text-only deduplication (`"dedupe-text-only"`) or `{ overlapPolicy: "preserve-unverified" }` to preserve all lines without independent seam proof. Requires `ocr: true` and an integer `maxPages >= 2`; page JPEGs are never combined. |

### Multilingual OCR and capabilities

Use BCP 47 hints to select the native OCR configuration, then query the active platform without opening scanner UI:

```ts
const capabilities = await getOcrCapabilities();
const result = await scan({
  ocrLanguages: ["es-ES", "en-US"],
  ocrFloor: false,
});
```

`ocrLanguages` defaults to `["ko-KR", "en-US"]`. The hints select native OCR only. They do not infer a receipt country and do not parse receipt or invoice fields.

```ts
type OcrCapabilities =
  | {
      platform: "ios";
      defaultLanguages: ["ko-KR", "en-US"];
      supportedLanguages: string[];
    }
  | {
      platform: "android";
      defaultLanguages: ["ko-KR", "en-US"];
      models: Array<{ script: string; status: "ready" | "download-required" }>;
    }
  | {
      platform: "web";
      defaultLanguages: ["ko-KR", "en-US"];
      supported: false;
    };
```

The web fallback always returns the `platform: "web"` shape above and does not provide native OCR. Android capability discovery reports state without installing a model. Provider-supported non-Korean and non-English scripts remain uncalibrated until fixture coverage exists.

### Multilingual OCR errors

| Code                                     | Trigger                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `INVALID_OCR_LANGUAGE`                   | OCR is enabled and a hint is empty or not a valid BCP 47 tag.                  |
| `OCR_LANGUAGE_NOT_SUPPORTED`             | A requested language or script is not supported by the active native provider. |
| `OCR_LANGUAGE_COMBINATION_NOT_SUPPORTED` | Android receives more than one non-Latin script.                               |
| `OCR_MODEL_INSTALL_FAILED`               | Android cannot prepare the selected OCR model before scanner UI is presented.  |

### OCR line geometry

With `ocrGeometry: true`, each image carries `ocrLines` — one entry per recognized line that the platform could place:

```ts
type OcrLine = {
  text: string;
  frame: { x: number; y: number; width: number; height: number };
  confidence?: number; // 0–1
};
```

`frame` is in the **output JPEG's pixel space** — the same space as `ReceiptImage.width` / `height` — with a top-left origin, and is clamped to the image bounds. A consumer drawing an overlay only needs the displayed-to-actual scale factor.

Lines the platform could not place are omitted: Android's ML Kit `boundingBox` is nullable, and any box that clamps to zero area is dropped. `ocrLines` therefore does **not** correspond index-wise with the newline-joined `ocrText` — read `OcrLine.text` per box instead.

Coordinates are integers on Android (ML Kit reports a pixel `Rect`) and fractional on iOS (Vision reports normalized values scaled by the pixel size). Both satisfy the `number` contract. See `docs/specs/ocr-line-geometry.md` for the coordinate derivation and `docs/notes/platform-asymmetries.md` §2.3 / §3.1 for the underlying platform differences.

### OCR floor

The package gates obviously bad captures (blank pages, landscape photos, text-free images) before returning them, per the "gate obviously bad images" responsibility in ADR-003. The floor runs in JS after the native OCR pass and uses `ocrText` to derive `OcrQuality`.

```ts
type OcrFloor = {
  minTextLength?: number; // default 12
  minLines?: number; // default 2
  minConfidence?: number; // default 0 — compared when available
  missingConfidence?: "accept" | "reject"; // default "accept"; applies when minConfidence > 0
};

type OcrQuality = {
  textLength: number; // trimmed character count of ocrText
  lineCount: number; // non-empty line count
  confidence?: number; // mean usable recognition confidence, when available
};
```

The default — `{ minTextLength: 12, minLines: 2, minConfidence: 0, missingConfidence: "accept" }` — is calibrated for Korean retail receipts: store name + total = at least two lines and roughly twelve characters of trimmed content. Override with `ocrFloor: { minLines: 3 }` to tighten or `ocrFloor: false` to disable.

Floor evaluation rules:

- When `ocr: false` the floor is a no-op (there is nothing to measure). Result `status` is `"success"` with `ocrQuality` absent.
- When `ocr: true` and `ocrFloor: false` the floor is a no-op but `ocrQuality` is still derived and exposed for the consumer to inspect.
- When the floor is active, every image has `ocrQuality` populated. Images that fail the thresholds are moved to `rejectedImages`. If no image passes, `status` becomes `"rejected"`.

Missing confidence is accepted by default for compatibility.
To require a measured score, use `ocrFloor: { minConfidence: 0.9, missingConfidence: "reject" }`; images with unavailable confidence then move to `rejectedImages`, with `ocrQuality.confidence` still absent.
A measured zero is compared normally; values equal to the threshold pass.
The missing-value policy has no effect when `minConfidence` is zero, `ocr` is false, or `ocrFloor` is false.
Text-length and line-count thresholds still apply independently.

Android uses one filter for per-line and aggregate confidence: bundled Korean retains real zeros, while Play-services Latin/Japanese/Chinese/Devanagari exact-zero values are omitted as potential provider sentinels; aggregate confidence averages only remaining usable lines and is absent when none remain.
This is a provider-based heuristic, not a Play Services version probe: a genuine zero from those dynamic models is indistinguishable from a sentinel and is also omitted.
iOS uses Vision observation confidence.
Confidence distributions have not been validated comparable across providers; calibrate thresholds for the chosen provider.
Old/new Play Services device behavior was not measured for this JS policy change.

### Long receipt OCR merge

The legacy option is deprecated after app-owned fixture/orchestration verification; it remains supported until a separately announced breaking release, with no removal version or date set.
See the [app-owned migration guidance](long-receipt-ocr-merge.md#app-owned-migration).

A receipt too long for one frame is captured across several overlapping pages — by camera, or as a set of screenshots picked from the gallery. With `mergeOcrPages: true`, the JS layer assembles those pages' OCR text into one ordered string and removes the text duplicated at each seam.

Page JPEGs are never combined. A single tall image would lose text resolution on both platforms — see [`../notes/adr-008-long-receipt-merge-boundary.md`](../notes/adr-008-long-receipt-merge-boundary.md) for the measurements.

```ts
type MergeOverlapEvidence = "none" | "text-only" | "verified";

type MergeBoundaryDiagnostic = {
  boundaryIndex: number; // i = seam between pageUris[i] and pageUris[i + 1]
  evidence: MergeOverlapEvidence; // current text-only merger emits "none" or "text-only" (never "verified")
  matchedLineCount: number; // matched leading lines on pageUris[i + 1]
  removedLineCount: number; // 0 when unmatched or under overlapPolicy: "preserve-unverified"
};

type MergedOcrResult = {
  text: string; // merged text, deduplicated or preserved according to overlapPolicy
  isComplete: boolean; // false when any seam is unmatched, any page rejected, or discardedPageCount > 0
  pageUris: string[]; // native capture order; the index space below
  unmatchedBoundaryIndexes: number[]; // i = the seam between pageUris[i] and pageUris[i + 1]
  rejectedPageIndexes: number[]; // no usable text, or rejected by the floor
  discardedPageCount?: number; // native dropped-page count carried from ScanReceiptResult
  textOnlyMatchedBoundaryIndexes?: number[]; // seams inferred from OCR text alone (no independent proof)
  boundaryDiagnostics?: MergeBoundaryDiagnostic[]; // per-seam evidence and removal counts
};
```

Rules:

- Requires `ocr: true` and `maxPages` set to an integer of at least 2. Anything else (including an unsupported `overlapPolicy`) throws `INVALID_MERGE_OPTION` before any scanner UI opens — `NaN`, `Infinity`, and `2.5` are all rejected.
- `mergedOcr` is attached whenever the native scan captured something — including a `"rejected"` result, where the diagnostics are what tell a consumer to prompt for a re-shoot. A `"cancelled"` scan has no `mergedOcr`.
- Pages are merged in native capture order and never reordered. Only adjacent pages are compared, and repeated lines away from a seam (totals, headers) are always preserved.
- Every matched seam from OCR text alone is tagged `evidence: "text-only"` (never `"verified"`) in `boundaryDiagnostics` and listed in `textOnlyMatchedBoundaryIndexes`. The default `"dedupe-text-only"` policy removes matched lines for backward compatibility; `{ overlapPolicy: "preserve-unverified" }` keeps both pages' lines in full (`removedLineCount: 0`, seam added to `unmatchedBoundaryIndexes`, `isComplete: false`) so repeated blocks at a page boundary are never silently deleted. See the spec's "Known false positive".
- Per-page `ocrLines` geometry is **not** merged. Boxes from different pages live in different pixel spaces, so `mergedOcr.text` has no corresponding geometry.
- `isComplete` accounts for native-dropped pages via `discardedPageCount`. On iOS, failed camera pages, camera pages captured beyond `maxPages`, and failed or dismissed gallery items increment `discardedPageCount`, forcing `isComplete: false`. Android rejects the entire scan on per-page failure and always reports `discardedPageCount: 0`.

The algorithm and its thresholds are normative in [`long-receipt-ocr-merge.md`](./long-receipt-ocr-merge.md).

### Auto-rotate

When `ocr: true` and `autoRotate: true` (default), the package detects 90° / 180° / 270° content rotation during OCR and rotates the output JPEG pixels to the upright orientation. The OCR text is also returned in upright form. `exif.orientation` remains `1` regardless — the rotation is baked into the pixels, not the metadata.

The detector is gated on the input aspect ratio:

- Portrait inputs (`width <= height`): only a 180° probe runs. Cost ≈ 0 ms when OCR confidence is high.
- Landscape inputs (`width > height`): 90°, 180°, and 270° probes run. Cost ≈ 300–450 ms when probes are needed; near-zero when the input is a genuine landscape receipt (high OCR confidence + ≥ 5 lines + aspect ≤ 1.5).

Disable with `autoRotate: false` to keep the v1.0 behaviour (180° text correction in OCR but no pixel rotation). See `docs/specs/ocr-orientation-correction.md` for the full algorithm.

## Localization

The gallery crop editor (`source: "gallery"`) displays an instruction and two
buttons whose labels can be translated by the host app.

For iOS, add the following keys to each `Localizable.strings` file:

```plaintext
/* ios/en.lproj/Localizable.strings */
"RNReceiptScanner_cropInstruction" = "Drag the corners to frame the document";
"RNReceiptScanner_cancelButton"    = "Cancel";
"RNReceiptScanner_confirmButton"   = "Use Photo";

/* ios/ko.lproj/Localizable.strings */
"RNReceiptScanner_cropInstruction" = "문서의 네 모서리를 맞춰 주세요";
"RNReceiptScanner_cancelButton"    = "취소";
"RNReceiptScanner_confirmButton"   = "사진 사용";
```

For Android, override the same resource names in the host app's `strings.xml` files.

The iOS library uses `NSLocalizedStringWithDefaultValue` against `[NSBundle mainBundle]`, so the host app's strings file is picked up automatically when the device language matches.
If a key is absent, the English defaults (`"Drag the corners to frame the document"` /
`"Cancel"` / `"Use Photo"`) are used.
Android ships English defaults in `values/strings.xml` and Korean translations in
`values-ko/strings.xml`; unsupported locales fall back to English.
Host app resources with the same names and locale qualifiers override the library strings.

This has no effect on the camera scanner.

## `ScanReceiptResult`

```ts
type ScanReceiptResult = {
  status: "success" | "cancelled" | "rejected";
  images: ReceiptImage[];
  rejectedImages: ReceiptImage[];
  pageUris?: string[]; // updated runtimes: original returned-page order, including rejects
  discardedPageCount?: number; // updated runtimes: pages dropped natively before reaching JS
  mergedOcr?: MergedOcrResult; // legacy mergeOcrPages enabled
};
```

`pageUris` snapshots every native-returned page before OCR-floor partitioning, independently of OCR or the legacy merge option.
`discardedPageCount` reports how many captured or selected pages the native layer dropped before returning to JS (`0` on Android, cancellation, and web fallback; positive on iOS when a camera page fails processing or is captured beyond `maxPages`, or a gallery item fails/is dismissed in a multi-page batch).
Updated runtimes always populate both fields; their optional types preserve compatibility with older result objects.
The [app-owned reference](../../example/src/receiptMerge.ts) validates one-to-one coverage and propagates `discardedPageCount` into `isComplete`.

`images` and `rejectedImages` are **always arrays** — empty when there are no items. Consumers can read `.length` on both without a null-check.

| `status`      | `images`                            | `rejectedImages`                                             | `mergedOcr`                        |
| ------------- | ----------------------------------- | ------------------------------------------------------------ | ---------------------------------- |
| `"success"`   | At least one image passed the floor | Empty when nothing was rejected; populated on partial reject | Present with `mergeOcrPages: true` |
| `"cancelled"` | `[]` (user dismissed the scanner)   | `[]`                                                         | Absent — nothing was captured      |
| `"rejected"`  | `[]` (every image failed the floor) | All captured images so the consumer can prompt for a re-take | Present with `mergeOcrPages: true` |

## `ReceiptImage`

```ts
type ReceiptImage = {
  uri: string;
  width: number;
  height: number;
  fileName: string;
  mimeType: "image/jpeg";
  fileSize: number;
  ocrText?: string;
  ocrQuality?: OcrQuality;
  ocrLines?: OcrLine[];
  exif?: ReceiptExif;
  imageOrigin: "camera" | "screenshot" | "download" | "unknown";
};
```

| Field         | Present when                                                                 |
| ------------- | ---------------------------------------------------------------------------- |
| `ocrText`     | `options.ocr === true`                                                       |
| `ocrQuality`  | `options.ocr === true` (derived in JS from `ocrText`; see "OCR floor" above) |
| `exif`        | `options.includeExif === true`                                               |
| `imageOrigin` | Always present (see platform notes below)                                    |

`uri` is a `file://` path. Never a `data:` URI — base64 is disabled to prevent OOM on low-end devices.
The JPEG is a temporary cache file: scan processing attempts to remove previous session files, and the OS may reclaim cached files.
App restart guarantees neither deletion nor retention.
Copy files needed for lasting storage, and explicitly delete sensitive files after use through the consuming app's file API when prompt cleanup is required.
See [Temp File Policy](scan-pipeline.md#temp-file-policy) for platform cleanup timing; the library exposes no public file-deletion API.

### `imageOrigin` platform behavior

| Source            | iOS                                                  | Android                                                                           |
| ----------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| `source: camera`  | `"camera"` (always)                                  | `"camera"` (always)                                                               |
| `source: gallery` | EXIF-based: `"camera"`, `"download"`, or `"unknown"` | MediaStore bucket-based: `"screenshot"`, `"camera"`, `"download"`, or `"unknown"` |

**iOS gallery detection logic (in priority order):**

1. EXIF has `dateTimeOriginal`, or both `make` + `model` → `"camera"`
2. EXIF has none of those fields → `"download"`
3. Partial EXIF → `"unknown"`

The gallery picker does not request Photos library authorization. In particular, iOS screenshots
without camera EXIF are classified as `"download"` rather than `"screenshot"`.

**Android gallery detection logic (in priority order):**

1. `MediaStore.Images.Media.BUCKET_DISPLAY_NAME` matches `"Screenshots"` → `"screenshot"`
2. Bucket matches `"Download"` / `"Downloads"` → `"download"`
3. Bucket matches `"Camera"` / `"DCIM"`, **or** EXIF has `dateTimeOriginal`, **or** EXIF has both `make` and `model` → `"camera"`
4. Anything else (custom folders, cloud-synced files, files without identifiable bucket) → `"unknown"`

### Note for fraud filters

`"unknown"` is a permissive bucket — it covers any image whose origin the OS cannot attribute.
A consumer that rejects only `"screenshot"` and `"download"` will let sideloaded images through.
Either widen the reject set to include `"unknown"` (strict) or supplement with `exif.software`, `exif.dateTimeOriginal`, and `exif.make/model` heuristics (lenient with stronger evidence).

#### Software tag patterns

`exif.software` is a high-signal field but only when interpreted by **value pattern**, not by presence:

| Pattern                                                                      | Likely origin                | Risk      |
| ---------------------------------------------------------------------------- | ---------------------------- | --------- |
| `/^\d+(\.\d+)+$/` (pure version, e.g. `17.0`, `26.4.2`) and `make = "Apple"` | Native iOS camera capture    | low       |
| Empty / absent and `make/model` set                                          | Most Android cameras         | low       |
| Empty / absent and `make/model` also empty                                   | Screenshot or stripped image | medium    |
| Known editor name (e.g. `"Adobe Photoshop"`, `"GIMP"`)                       | Manually edited image        | high      |
| ML / generator name (e.g. `"Stable Diffusion"`, `"Midjourney"`)              | Synthetic image              | very high |
| Vendor camera-app identifier (e.g. `"MIUI Camera"`)                          | Android OEM camera app       | low       |

The library does not interpret `software` itself — it forwards the raw value. Consumers should write a small allowlist / denylist that fits their tolerance.

## `ReceiptExif`

```ts
type ReceiptExif = {
  // Image metadata
  orientation?: number;
  colorSpace?: number;
  lightSource?: number;
  exifVersion?: string;

  // Device + software
  make?: string;
  model?: string;
  software?: string;

  // Timestamps
  dateTime?: string;
  dateTimeOriginal?: string;
  dateTimeDigitized?: string;

  // Camera settings (numeric, normalized across platforms)
  exposureTime?: number; // seconds, e.g. 0.04
  fNumber?: number; // f-stop, e.g. 1.8
  iso?: number; // single value, not array
  focalLength?: number; // millimeters
  flash?: number;
  whiteBalance?: number;
  exposureMode?: number;
  exposureProgram?: number;
  meteringMode?: number;

  // GPS (when includeGpsExif === true)
  gps?: {
    latitude: number;
    longitude: number;
    altitude?: number; // meters
    timestamp?: string;
    speed?: number;
    heading?: number; // degrees
  };

  // Raw passthrough (when includeRawExif === true)
  raw?: Record<string, string | number | Array<string | number>>;
};
```

| Field                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orientation`                              | Always reported as `1` (kCGImagePropertyOrientationUp / `ORIENTATION_NORMAL`); pixels are normalized at write time. Callers must not re-rotate.                                                                                                                                                                                                                                                                                   |
| `dateTimeOriginal`                         | EXIF `DateTimeOriginal`. Absent in screenshots and most edited / generated images.                                                                                                                                                                                                                                                                                                                                                |
| `make`, `model`                            | TIFF `Make` / `Model`. Absent in screenshots and downloaded images. iOS camera path synthesizes `Apple` / device model when EXIF is missing.                                                                                                                                                                                                                                                                                      |
| `software`                                 | TIFF `Software` tag. iOS camera apps populate it with the OS version (e.g. `"17.0"`, `"26.4.2"`). Android cameras usually leave it empty or write a ROM / app identifier (e.g. `"MIUI Camera"`). Editors / generators write their own name (`"Photoshop 24.0"`, `"Stable Diffusion v1.5"`). Screenshots are usually empty. **Use the value pattern, not mere presence**, for fraud filtering — see "Software tag patterns" below. |
| `gps`                                      | Populated only when `options.includeGpsExif === true`. `latitude` / `longitude` are decimal degrees with sign applied. `altitude` is meters (negative below sea level). `heading` falls back from `GPSImgDirection` to `GPSDestBearing`.                                                                                                                                                                                          |
| Camera settings                            | `exposureTime`, `fNumber`, `iso`, `focalLength`, `flash`, `whiteBalance`, `exposureMode`, `exposureProgram`, `meteringMode`. iOS exposes `ISOSpeedRatings` as an array; the package normalizes to a single number to match Android.                                                                                                                                                                                               |
| `colorSpace`, `lightSource`, `exifVersion` | Image / EXIF metadata. `exifVersion` is reported as a string (e.g. `"0220"`).                                                                                                                                                                                                                                                                                                                                                     |
| `raw`                                      | Populated only when `options.includeRawExif === true`. Flat map keyed by standard EXIF tag name. See "Raw EXIF passthrough" below.                                                                                                                                                                                                                                                                                                |

### Raw EXIF passthrough

Set `includeRawExif: true` to receive the full set of EXIF / TIFF / GPS attributes the platform exposes, flattened into one map:

```ts
exif.raw ===
  {
    Make: "samsung",
    Model: "Galaxy Z Flip6",
    Software: "F741NKSS3CZCS",
    Orientation: "6", // ← original EXIF value, NOT the normalized 1
    DateTimeOriginal: "2026:05:09 17:33:23",
    ExposureTime: "1/30",
    FNumber: "1.8",
    ISOSpeedRatings: "100",
    // ... 30–60 fields total ...
    GPSLatitude: "37/1,30/1,0/1", // ← only when includeGpsExif === true
    GPSLatitudeRef: "N",
  };
```

- Keys are **standard EXIF tag names** so iOS and Android keys match in most cases.
- Values are forwarded **as-is** (typically string or number, occasionally arrays).
- The white-list `orientation` is always `1` because output pixels are normalized; `raw.Orientation` is the **original** EXIF value (1–8) for transparency.
- Binary fields (`Thumbnail*`, `MakerNote`, `UserComment`, `JPEGInterchangeFormat`, etc.) are excluded.
- GPS-prefixed keys are excluded from `raw` whenever `includeGpsExif === false`, matching the white-list `gps` policy.

### Output JPEG metadata policy

- **iOS** rebuilds source EXIF/TIFF from an explicit [allowlist](scan-pipeline.md#ios-output-jpeg-metadata) matching normalized API fields.
  Source GPS is copied only when both `includeExif` and `includeGpsExif` are true.
  `includeExif: false` strips source metadata from the file and omits JS `exif`; ImageIO structural metadata and orientation `1` can remain.
  `includeRawExif` affects only JS `exif.raw`, never file retention.
  Camera metadata synthesized for JS is not written to the file.
- **Android** writes the JPEG via `Bitmap.compress(JPEG, …)`, then `ImageProcessor.writeExifToFile`
  copies the parsed structured tags back onto the output file after the final compression.
  Written tags: `make`, `model`, `software`, `dateTime` / `dateTimeOriginal` /
  `dateTimeDigitized`, GPS `lat` / `lng` / `altitude`, and `orientation = NORMAL`
  (output pixels are upright, matching iOS). Runs only when `includeExif` is true.
  Not written back: the flat `raw` map and GPS speed / heading / timestamp.

Server-side validators that re-read EXIF from the uploaded file now see metadata on
both iOS and Android uploads. The JS-side `exif` field remains the richer source
(it can also carry `raw`, including the original `raw.Orientation` value).

## Package Responsibilities

**In scope:**

- Image acquisition (camera scan, gallery pick)
- Document crop and perspective correction
- Rotation / orientation normalisation (EXIF + 180° content-rotation correction; see [ocr-orientation-correction.md](./ocr-orientation-correction.md))
- JPEG recompression at target quality
- EXIF extraction (read-time) and GPS stripping
- On-device OCR (raw text primitive — used at the consumer layer for store-keyword
  classification, not authoritative transcription)
- Temp file management

**Out of scope** (belongs in app or server):

- Receipt domain parsing (store name, amount, date)
- Mart / convenience-store classification (built on `ocrText` keyword matching at the consumer)
- Upload policy and network transport
- Azure OCR / Document Intelligence response handling
- Fraud detection (consumer combines `imageOrigin`, `exif.software`, `exif.dateTimeOriginal`)
- Duplicate receipt detection
- Point / reward business logic
