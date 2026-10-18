/**
 * Messages between PyodideComputeBackend (page) and worker.ts. Plain data
 * only (structured clone): images travel as their source (URL or Blob),
 * results as the encoded JPEG Blob.
 */

import type { CalibrateResult, ImageSource, ProgressPhase, TilePlan } from '../types'

/** One batch as the worker needs it: images in focus-step order. */
export interface WorkerBatch {
  readonly position: number
  readonly sources: readonly ImageSource[]
}

export type WorkerRequest =
  | { readonly id: number; readonly kind: 'init'; readonly indexURL: string }
  | { readonly id: number; readonly kind: 'calibrate'; readonly batches: readonly WorkerBatch[] }
  | {
      readonly id: number
      readonly kind: 'stack'
      readonly batch: WorkerBatch
      readonly transforms: CalibrateResult['transforms']
      readonly tilePlan: TilePlan
      readonly quality: number
    }

/** A request before the backend gives it its id (Omit doesn't distribute over a union by itself). */
export type WorkerRequestBody = WorkerRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never

export interface StackOutput {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly timingsMs: { readonly fetch: number; readonly decode: number; readonly merge: number; readonly encode: number }
}

export type WorkerResponse =
  | { readonly id: number; readonly kind: 'progress'; readonly phase: ProgressPhase; readonly done: number; readonly total: number }
  | { readonly id: number; readonly kind: 'ok'; readonly result?: CalibrateResult | StackOutput | { readonly pythonVersion: string } }
  | { readonly id: number; readonly kind: 'error'; readonly code: string; readonly message: string }
