/**
 * Pyodide compute backend (Step 4): OS3's stacking, run by the Python
 * reference code itself in a Web Worker (worker.ts). Slower than native
 * Python, but the same code and, with the browser's own JPEG codec, near
 * bit-exact with the reference (compute-interface.md §8).
 *
 * Python can't be interrupted mid-call without cross-origin isolation, so an
 * abort terminates the worker; the run that aborted ends with it, and the
 * next run starts a fresh backend (the orchestrator creates one per run).
 */

/* global Worker, ErrorEvent */

import { version as PYODIDE_VERSION } from 'pyodide/package.json'
import { ComputeError, deliver } from '../deliver'
import type {
  Batch,
  BackendCapabilities,
  CalibrateRequest,
  CalibrateResult,
  ComputeBackend,
  ComputeErrorCode,
  JobControl,
  NumberFormat,
  StackJob,
  StackResult,
  TilePlan,
} from '../types'
import { COMPUTE_INTERFACE_VERSION } from '../types'
import type { StackOutput, WorkerBatch, WorkerRequest, WorkerRequestBody, WorkerResponse } from './protocol'

/** Where scripts/fetch-pyodide.mjs puts Pyodide, numpy and OpenCV (served with the client). */
function pyodideIndexURL(): string {
  return new URL(`${import.meta.env.BASE_URL}pyodide/v${PYODIDE_VERSION}/`, window.location.href).href
}

type Pending = {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  control: JobControl | undefined
}

/** Spec §3.1: images.length === stackSize and images[i].focusStep === i. */
function checkBatch(batch: Batch, stackSize: number) {
  if (batch.images.length !== stackSize || batch.images.some((image, i) => image.focusStep !== i)) {
    throw new ComputeError(
      'invalid-job',
      `Position ${batch.position}: expected ${stackSize} photos with focus steps 0..${stackSize - 1}`,
    )
  }
}

function checkNumberFormat(format: NumberFormat) {
  if (format.bitsPerChannel !== 8) {
    throw new ComputeError('unsupported', `${format.bitsPerChannel} bits per channel: the browser backend does 8 only`)
  }
}

// Messages are copied into plain objects: jobs often come out of the
// orchestrator's reactive store, and Vue's proxies can't be posted to a worker.

function toWorkerBatch(batch: Batch): WorkerBatch {
  return {
    position: batch.position,
    sources: batch.images.map(({ source }) =>
      source.kind === 'url' ? { kind: 'url', url: source.url } : { kind: 'blob', blob: source.blob }),
  }
}

function plainTransforms(transforms: StackJob['transforms']): StackJob['transforms'] {
  return transforms.map(([a, b]) => [[a[0], a[1], a[2]], [b[0], b[1], b[2]]] as const)
}

function plainTilePlan(plan: TilePlan): TilePlan {
  return plan.kind === 'grid'
    ? { kind: 'grid', tileWidth: plan.tileWidth, tileHeight: plan.tileHeight, overlap: plan.overlap }
    : { kind: 'untiled' }
}

export class PyodideComputeBackend implements ComputeBackend {
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  async init(): Promise<BackendCapabilities> {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.onMessage(event.data)
    this.worker.onerror = (event: ErrorEvent) => {
      this.failAll(new ComputeError('internal', `Stacking worker failed: ${event.message || 'unknown error'}`))
    }
    await this.request({ kind: 'init', indexURL: pyodideIndexURL() }, undefined)
    return {
      id: 'pyodide',
      interfaceVersion: COMPUTE_INTERFACE_VERSION,
      bitsPerChannel: [8],
      imageSourceKinds: ['url', 'blob'],
      storageTargetKinds: ['directory-handle', 'download', 'memory'],
      preferredTilePlan: { kind: 'untiled' },
      maxConcurrentJobs: 1,
    }
  }

  async calibrate(request: CalibrateRequest, control?: JobControl): Promise<CalibrateResult> {
    if (request.batches.length === 0) {
      throw new ComputeError('invalid-job', 'calibrate() called with no batches')
    }
    checkNumberFormat(request.numberFormat)
    const stackSize = request.batches[0]!.images.length
    request.batches.forEach((batch) => checkBatch(batch, stackSize))
    return (await this.request(
      { kind: 'calibrate', batches: request.batches.map(toWorkerBatch) },
      control,
    )) as CalibrateResult
  }

  async stackBatch(job: StackJob, control?: JobControl): Promise<StackResult> {
    checkNumberFormat(job.numberFormat)
    checkBatch(job.batch, job.transforms.length)
    const output = (await this.request(
      {
        kind: 'stack',
        batch: toWorkerBatch(job.batch),
        transforms: plainTransforms(job.transforms),
        tilePlan: plainTilePlan(job.tilePlan),
        quality: job.output.encoding.quality,
      },
      control,
    )) as StackOutput

    control?.onProgress?.({ phase: 'write', done: 0, total: 1 })
    const start = performance.now()
    const { delivery, sha256 } = await deliver(output.blob, job.output)
    control?.onProgress?.({ phase: 'write', done: 1, total: 1 })
    return {
      position: job.batch.position,
      width: output.width,
      height: output.height,
      byteLength: output.blob.size,
      sha256,
      delivery,
      timingsMs: { ...output.timingsMs, write: performance.now() - start },
    }
  }

  async dispose(): Promise<void> {
    this.terminate(new ComputeError('aborted', 'Backend disposed'))
  }

  private request(message: WorkerRequestBody, control: JobControl | undefined): Promise<unknown> {
    const worker = this.worker
    if (!worker) {
      return Promise.reject(new ComputeError('internal', 'The stacking worker is not running (aborted or disposed)'))
    }
    const signal = control?.signal
    if (signal?.aborted) {
      return Promise.reject(new ComputeError('aborted', 'Aborted before starting'))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, control })
      signal?.addEventListener('abort', () => this.terminate(new ComputeError('aborted', 'Aborted')), { once: true })
      worker.postMessage({ ...message, id } as WorkerRequest)
    })
  }

  private onMessage(response: WorkerResponse) {
    const pending = this.pending.get(response.id)
    if (!pending) {
      return
    }
    if (response.kind === 'progress') {
      pending.control?.onProgress?.({ phase: response.phase, done: response.done, total: response.total })
      return
    }
    this.pending.delete(response.id)
    if (response.kind === 'ok') {
      pending.resolve(response.result)
    } else {
      pending.reject(new ComputeError(response.code as ComputeErrorCode, response.message))
    }
  }

  private failAll(error: Error) {
    for (const pending of this.pending.values()) {
      pending.reject(error)
    }
    this.pending.clear()
  }

  private terminate(error: Error) {
    this.worker?.terminate()
    this.worker = null
    this.failAll(error)
  }
}
