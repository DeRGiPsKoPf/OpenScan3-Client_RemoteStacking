/**
 * Run file and calibration record in the storage target (compute-interface.md
 * §5.1/§5.4): what lets a run that was aborted, crashed or lost its tab pick
 * up where it stopped.
 *
 * Resume rules: a position counts as done only if its result file still
 * exists with exactly the recorded length and SHA-256 (re-read from disk).
 * The calibration is reused, never recomputed, so every result of a scan is
 * merged with the same matrices — a fresh calibration from a different set
 * of positions would give subtly different alignments within one scan.
 */

/* global FileSystemDirectoryHandle */

import type { CalibrateResult, CalibrationPolicy, CalibrationRecord, StackResult } from './compute/types'
import { calibrationPath, readFile, readJson, runFilePath, sha256Hex, writeJson } from './storage'

export interface RunFileEntry {
  readonly relativePath: string
  readonly byteLength: number
  readonly sha256: string
  /** ISO 8601. */
  readonly stackedAt: string
  /**
   * ISO 8601; set once the position's originals were deleted on the Pi
   * (spec §5.3). From then on this result can't be stacked again.
   */
  readonly originalsDeletedAt?: string
}

/** stacking_run_scanXX.json */
export interface StackingRunFile {
  readonly formatVersion: 1
  readonly project: string
  readonly scan_index: number
  readonly stackSize: number
  /** Relative path of the calibration record all entries were merged with. */
  readonly calibrationFile: string
  /** Compute backend id, e.g. "mock" — results of different backends shouldn't be mixed silently. */
  readonly backend: string
  /** Key: position (NNN) as a decimal string. */
  readonly positions: Record<string, RunFileEntry>
  readonly updatedAt: string
}

/** OS3 version whose algorithm the calibration follows (see the roadmap's fixed decisions). */
const OS3_ALGORITHM_VERSION = '0.13.0'

export function toCalibrationRecord(
  project: string,
  scanIndex: number,
  calibration: CalibrateResult,
  policy: CalibrationPolicy,
  sourcePositions: readonly number[],
): CalibrationRecord {
  return {
    project,
    scan_index: scanIndex,
    transforms: calibration.transforms,
    formatVersion: 1,
    referenceStep: calibration.referenceStep,
    stackSize: calibration.stackSize,
    imageWidth: calibration.imageWidth,
    imageHeight: calibration.imageHeight,
    policy,
    sourcePositions,
    failures: calibration.failures,
    algorithm: { name: 'os3-ecc-affine', os3Version: OS3_ALGORITHM_VERSION, downscale: 0.25 },
    createdAt: new Date().toISOString(),
  }
}

export function fromCalibrationRecord(record: CalibrationRecord): CalibrateResult {
  return {
    transforms: record.transforms,
    referenceStep: record.referenceStep,
    stackSize: record.stackSize,
    imageWidth: record.imageWidth,
    imageHeight: record.imageHeight,
    perBatchTransforms: [],
    failures: record.failures,
  }
}

export interface ResumeState {
  readonly record: CalibrationRecord | null
  readonly runFile: StackingRunFile | null
  /** Positions whose result file is intact, as results ready for the UI. */
  readonly done: Map<number, StackResult>
  /** Positions listed in the run file whose file is missing or changed — they get stacked again. */
  readonly invalid: number[]
  /** Like `invalid`, but their originals were already deleted: these results are lost. */
  readonly lost: number[]
}

/** Reads and checks what an earlier run left in the folder. */
export async function loadResumeState(
  root: FileSystemDirectoryHandle,
  project: string,
  scanIndex: number,
  stackSize: number,
  backendId: string,
): Promise<ResumeState> {
  const empty: ResumeState = { record: null, runFile: null, done: new Map(), invalid: [], lost: [] }
  const record = await readJson<CalibrationRecord>(root, calibrationPath(project, scanIndex))
  if (!record || record.formatVersion !== 1 || record.stackSize !== stackSize) {
    // No usable calibration means nothing can be continued consistently.
    return empty
  }
  const runFile = await readJson<StackingRunFile>(root, runFilePath(project, scanIndex))
  if (!runFile || runFile.formatVersion !== 1 || runFile.stackSize !== stackSize || runFile.backend !== backendId) {
    return { ...empty, record }
  }

  const done = new Map<number, StackResult>()
  const invalid: number[] = []
  const lost: number[] = []
  for (const [key, entry] of Object.entries(runFile.positions)) {
    const position = Number(key)
    const file = await readFile(root, entry.relativePath)
    if (file && file.size === entry.byteLength && (await sha256Hex(file)) === entry.sha256) {
      done.set(position, {
        position,
        width: record.imageWidth,
        height: record.imageHeight,
        byteLength: entry.byteLength,
        sha256: entry.sha256,
        delivery: { kind: 'verified', relativePath: entry.relativePath },
        timingsMs: { fetch: 0, decode: 0, merge: 0, encode: 0, write: 0 },
      })
    } else if (entry.originalsDeletedAt) {
      lost.push(position)
    } else {
      invalid.push(position)
    }
  }
  return { record, runFile, done, invalid, lost }
}

/** Re-reads a just-written result through the handle and returns its run-file entry. */
export async function entryFor(root: FileSystemDirectoryHandle, relativePath: string): Promise<RunFileEntry> {
  const file = await readFile(root, relativePath)
  if (!file) {
    throw new Error(`Result ${relativePath} is missing right after writing it.`)
  }
  return {
    relativePath,
    byteLength: file.size,
    sha256: await sha256Hex(file),
    stackedAt: new Date().toISOString(),
  }
}

export function writeRunFile(
  root: FileSystemDirectoryHandle,
  runFile: StackingRunFile,
): Promise<void> {
  return writeJson(root, runFilePath(runFile.project, runFile.scan_index), runFile)
}
