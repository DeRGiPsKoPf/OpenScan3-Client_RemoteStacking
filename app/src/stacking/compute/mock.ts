/**
 * Mock compute backend (Step 3): implements ComputeBackend without doing any
 * real alignment or merging, so the Stacking tab's UI, progress reporting,
 * storage-target writing and result display can all be built and tested
 * before Step 4/5/6 provide a real one.
 *
 * calibrate() returns identity transforms after a short simulated delay.
 * stackBatch() draws a labelled placeholder image and, depending on the
 * job's storage target, either returns it in memory, writes and verifies it
 * through a real FileSystemDirectoryHandle, or triggers a browser download — the same
 * three paths a real backend goes through, so the orchestrator's handling
 * of each is exercised for real even though the "merge" itself is fake.
 */

// Browser globals missing from eslint.config.mjs's hand-maintained allowlist;
// declared here rather than touching the shared config.
/* global FileSystemDirectoryHandle */

import type {
  AffineMatrix,
  Batch,
  BackendCapabilities,
  CalibrateRequest,
  CalibrateResult,
  ComputeBackend,
  ComputeErrorCode,
  Delivery,
  JobControl,
  Progress,
  StackJob,
  StackResult,
} from './types'
import { COMPUTE_INTERFACE_VERSION } from './types'

/** Placeholder result image size (the mock never decodes real photos). */
const MOCK_WIDTH = 640
const MOCK_HEIGHT = 480

const IDENTITY: AffineMatrix = [
  [1, 0, 0],
  [0, 1, 0],
]

export class ComputeError extends Error {
  readonly code: ComputeErrorCode
  readonly retryable: boolean

  constructor(code: ComputeErrorCode, message: string, retryable = false) {
    super(message)
    this.name = 'ComputeError'
    this.code = code
    this.retryable = retryable
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ComputeError('aborted', 'Aborted before starting'))
      return
    }
    const timeout = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timeout)
      reject(new ComputeError('aborted', 'Aborted'))
    }, { once: true })
  })
}

function report(control: JobControl | undefined, progress: Progress) {
  control?.onProgress?.(progress)
}

/** A small deterministic colour per position, so mock results are visually distinguishable. */
function colourForPosition(position: number): string {
  const hue = (position * 47) % 360
  return `hsl(${hue}, 65%, 45%)`
}

function drawPlaceholder(batch: Batch): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = MOCK_WIDTH
  canvas.height = MOCK_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new ComputeError('internal', 'Could not get a 2D canvas context')
  }

  ctx.fillStyle = colourForPosition(batch.position)
  ctx.fillRect(0, 0, MOCK_WIDTH, MOCK_HEIGHT)

  ctx.fillStyle = 'white'
  ctx.textAlign = 'center'
  ctx.font = 'bold 40px sans-serif'
  ctx.fillText(`Position ${batch.position.toString().padStart(3, '0')}`, MOCK_WIDTH / 2, MOCK_HEIGHT / 2 - 10)
  ctx.font = '20px sans-serif'
  ctx.fillText(`mock result — ${batch.images.length} focus steps merged`, MOCK_WIDTH / 2, MOCK_HEIGHT / 2 + 30)

  return canvas
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new ComputeError('internal', 'canvas.toBlob returned null'))),
      'image/jpeg',
      quality / 100,
    )
  })
}

/**
 * Writes `blob` at `relativePath` (may contain "/") under `root`, creating
 * intermediate directories as needed, then re-opens the file and compares it
 * byte for byte with `blob` — what makes a delivery 'verified' (spec §5.3).
 * Fake merging, real verification: deletion relies on this contract.
 */
async function writeAndVerify(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  blob: Blob,
): Promise<void> {
  const parts = relativePath.split('/').filter(Boolean)
  const fileName = parts.pop()
  if (!fileName) {
    throw new ComputeError('invalid-job', `Empty relativePath: ${relativePath}`)
  }

  let dir = root
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create: true })
  }

  const fileHandle = await dir.getFileHandle(fileName, { create: true })
  const writable = await fileHandle.createWritable()
  await writable.write(blob)
  await writable.close()

  const written = new Uint8Array(await (await fileHandle.getFile()).arrayBuffer())
  const expected = new Uint8Array(await blob.arrayBuffer())
  if (written.length !== expected.length || written.some((byte, i) => byte !== expected[i])) {
    throw new ComputeError('verify-failed', `${relativePath} reads back differently right after writing it`)
  }
}

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function triggerDownload(blob: Blob, suggestedName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = suggestedName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Give the download a moment to start before revoking (Firefox in
  // particular can fail the download if the URL is revoked immediately).
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export class MockComputeBackend implements ComputeBackend {
  async init(): Promise<BackendCapabilities> {
    return {
      id: 'mock',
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
    const stackSize = request.batches[0]!.images.length
    for (const batch of request.batches) {
      if (batch.images.length !== stackSize) {
        throw new ComputeError(
          'invalid-job',
          `All batches must share the same stack size; position ${request.batches[0]!.position} ` +
          `has ${stackSize}, position ${batch.position} has ${batch.images.length}`,
        )
      }
    }

    report(control, { phase: 'align', done: 0, total: request.batches.length })
    await delay(300, control?.signal)
    report(control, { phase: 'align', done: request.batches.length, total: request.batches.length })

    const transforms: AffineMatrix[] = Array.from({ length: stackSize }, () => IDENTITY)
    return {
      transforms,
      referenceStep: Math.floor(stackSize / 2),
      stackSize,
      imageWidth: MOCK_WIDTH,
      imageHeight: MOCK_HEIGHT,
      perBatchTransforms: request.batches.map(() => transforms),
      failures: [],
    }
  }

  async stackBatch(job: StackJob, control?: JobControl): Promise<StackResult> {
    const start = performance.now()
    report(control, { phase: 'merge', done: 0, total: 1 })
    await delay(400, control?.signal)
    const mergeDone = performance.now()

    const canvas = drawPlaceholder(job.batch)
    report(control, { phase: 'encode', done: 0, total: 1 })
    const blob = await canvasToBlob(canvas, job.output.encoding.quality)
    const encodeDone = performance.now()

    report(control, { phase: 'write', done: 0, total: 1 })
    let delivery: Delivery
    let sha256: string | null = null
    const target = job.output.target
    if (target.kind === 'memory') {
      delivery = { kind: 'returned', blob }
    } else if (target.kind === 'directory-handle') {
      report(control, { phase: 'verify', done: 0, total: 1 })
      await writeAndVerify(target.handle, job.output.relativePath, blob)
      // Folder targets exist only in secure contexts, so crypto.subtle does too.
      sha256 = await sha256Hex(blob)
      delivery = { kind: 'verified', relativePath: job.output.relativePath }
    } else if (target.kind === 'download') {
      const suggestedName = job.output.relativePath.split('/').pop() ?? 'stacked.jpg'
      triggerDownload(blob, suggestedName)
      delivery = { kind: 'unverified', relativePath: job.output.relativePath }
    } else {
      throw new ComputeError('unsupported', `Mock backend does not support storage target: ${target.kind}`)
    }
    const writeDone = performance.now()
    report(control, { phase: 'write', done: 1, total: 1 })

    return {
      position: job.batch.position,
      width: MOCK_WIDTH,
      height: MOCK_HEIGHT,
      byteLength: blob.size,
      sha256,
      delivery,
      timingsMs: {
        fetch: 0,
        decode: 0,
        merge: mergeDone - start,
        encode: encodeDone - mergeDone,
        write: writeDone - encodeDone,
      },
    }
  }

  async dispose(): Promise<void> {
    // Nothing to release.
  }
}
