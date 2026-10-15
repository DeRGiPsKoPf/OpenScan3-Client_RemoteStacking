/**
 * Batch discovery and calibration-batch selection (compute-interface.md
 * §4.1/§4.2), as pure functions over OS3's photo list so the orchestrator
 * can call them again on every refresh of a running scan.
 *
 * Mirrors the Python reference (os3stack/batches.py, itself a port of OS3's
 * find_image_batches) with one deliberate difference: the stack size comes
 * from the scan's settings, never from counting files — while a scan is
 * still capturing, the first position seen may well be incomplete.
 */

import type { Batch, ImageSource } from './compute/types'

/** scan{XX}_{NNN}_fs{SS}.jpg; NNN = OS3's path index (not capture order), SS = 0-based focus step. */
const PHOTO_NAME = /^scan(\d+)_(\d+)_fs(\d+)\.jpg$/

export interface ParsedPhotoName {
  readonly scanIndex: number
  readonly position: number
  readonly focusStep: number
}

export function parsePhotoName(photoPath: string): ParsedPhotoName | null {
  // Stacked results live in a subfolder (stacked/stacked_scanXX_NNN.jpg) and
  // never match, because the pattern is anchored at the start of the path.
  const match = PHOTO_NAME.exec(photoPath)
  if (!match) {
    return null
  }
  return {
    scanIndex: Number(match[1]),
    position: Number(match[2]),
    focusStep: Number(match[3]),
  }
}

export interface DiscoveryResult {
  /** Complete batches, sorted by position. */
  readonly batches: Batch[]
  /** Positions with some, but not all, focus steps listed (still capturing, or broken). */
  readonly incompletePositions: number[]
}

/**
 * Groups `photos` into batches of exactly `stackSize` images with focus steps
 * 0..stackSize-1. Positions with gaps or duplicates are reported as
 * incomplete rather than guessed at (spec §3.1 requires images[i].focusStep === i).
 */
export function discoverBatches(
  projectName: string,
  scanIndex: number,
  photos: readonly string[],
  stackSize: number,
  sourceFor: (photoPath: string) => ImageSource,
): DiscoveryResult {
  const byPosition = new Map<number, Map<number, string>>()
  for (const photoPath of photos) {
    const parsed = parsePhotoName(photoPath)
    if (!parsed || parsed.scanIndex !== scanIndex) {
      continue
    }
    let steps = byPosition.get(parsed.position)
    if (!steps) {
      steps = new Map()
      byPosition.set(parsed.position, steps)
    }
    steps.set(parsed.focusStep, photoPath)
  }

  const batches: Batch[] = []
  const incompletePositions: number[] = []
  for (const [position, steps] of [...byPosition.entries()].sort((a, b) => a[0] - b[0])) {
    const complete = steps.size === stackSize &&
      Array.from({ length: stackSize }, (_, step) => steps.has(step)).every(Boolean)
    if (!complete) {
      incompletePositions.push(position)
      continue
    }
    batches.push({
      projectName,
      scanIndex,
      position,
      images: Array.from({ length: stackSize }, (_, focusStep) => {
        const photoPath = steps.get(focusStep)!
        return { photoPath, focusStep, source: sourceFor(photoPath), encoding: 'jpeg' as const }
      }),
    })
  }
  return { batches, incompletePositions }
}

/** Scan indexes (XX) that occur in `photos`, ascending. */
export function scanIndexesIn(photos: readonly string[]): number[] {
  const indexes = new Set<number>()
  for (const photoPath of photos) {
    const parsed = parsePhotoName(photoPath)
    if (parsed) {
      indexes.add(parsed.scanIndex)
    }
  }
  return [...indexes].sort((a, b) => a - b)
}

/**
 * Stack size of a scan known only from its files (a local folder has no scan
 * settings): the most common number of focus steps per position. Unlike
 * OS3's "count the first position", one damaged position can't skew it.
 */
export function inferStackSize(photos: readonly string[], scanIndex: number): number {
  const perPosition = new Map<number, number>()
  for (const photoPath of photos) {
    const parsed = parsePhotoName(photoPath)
    if (parsed && parsed.scanIndex === scanIndex) {
      perPosition.set(parsed.position, (perPosition.get(parsed.position) ?? 0) + 1)
    }
  }
  const frequency = new Map<number, number>()
  for (const count of perPosition.values()) {
    frequency.set(count, (frequency.get(count) ?? 0) + 1)
  }
  let best = 0
  let bestFrequency = 0
  for (const [count, times] of frequency) {
    if (times > bestFrequency || (times === bestFrequency && count > best)) {
      best = count
      bestFrequency = times
    }
  }
  return best
}

/**
 * OS3's `spread` choice: `count` batches at linspace(0, n-1, count) over the
 * batches sorted by position. OS3 itself uses file-system order; position
 * order is the documented, reproducible equivalent (spec §4.2). Indices are
 * truncated like the reference's `np.linspace(..., dtype=int)`.
 */
export function pickSpreadBatches(batchesByPosition: readonly Batch[], count: number): Batch[] {
  const n = batchesByPosition.length
  const k = Math.min(count, n)
  if (k <= 1) {
    return batchesByPosition.slice(0, k)
  }
  return Array.from({ length: k }, (_, i) => batchesByPosition[Math.floor((i * (n - 1)) / (k - 1))]!)
}
