/**
 * Web Worker of the Pyodide backend (Step 4): runs the os3stack reference
 * code (./os3stack, a verbatim copy) in Pyodide, off the main thread.
 *
 * Only the computation runs in Python. JPEG decoding and encoding use the
 * browser's own codec instead of Pyodide's OpenCV build: Chromium's decoder
 * gives exactly the pixels of OpenCV's libjpeg-turbo, and its encoder at the
 * same quality decodes to exactly the same pixels too, while Pyodide's
 * OpenCV uses a different JPEG library (measured 2026-10-19). That keeps the
 * browser path near bit-exact with the reference.
 *
 * Pyodide, numpy and OpenCV are served with the client (public/pyodide,
 * scripts/fetch-pyodide.mjs), so this works without internet access.
 */

// Worker globals missing from eslint.config.mjs's hand-maintained allowlist;
// declared here rather than touching the shared config.
/* global self, OffscreenCanvas, OffscreenCanvasRenderingContext2D, ImageBitmap, ImageData, createImageBitmap, Transferable */

import type { CalibrateResult, ImageSource, ProgressPhase } from '../types'
import type { StackOutput, WorkerBatch, WorkerRequest, WorkerResponse } from './protocol'
import bridgeSource from './bridge.py?raw'

const os3stackSources = import.meta.glob('./os3stack/*.py', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

/** The parts of Pyodide's API this worker uses (no type package needed). */
interface PyProxy {
  toJs(): unknown
  destroy(): void
}
interface Bridge {
  calibrate_start(): void
  calibrate_add(position: number, keys: string[]): void
  calibrate_finish(width: number, height: number): string
  merge(position: number, keys: string[], jobJson: string): PyProxy
}
interface Pyodide {
  version: string
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: string): void }
  loadPackage(names: string[], options?: { messageCallback?: (message: string) => void }): Promise<unknown>
  registerJsModule(name: string, module: object): void
  runPython(code: string): unknown
  pyimport(name: string): unknown
}

const scope = self as unknown as {
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
}

let pyodide: Pyodide | null = null
let bridge: Bridge | null = null

/** Decoded photos waiting for Python to take them, by key; each is handed over once. */
const decoded = new Map<string, ImageBitmap>()
let canvas: OffscreenCanvas | null = null
let context: OffscreenCanvasRenderingContext2D | null = null

class WorkerError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

function canvasOf(width: number, height: number): OffscreenCanvasRenderingContext2D {
  if (!canvas || !context) {
    canvas = new OffscreenCanvas(width, height)
    // A CPU-backed canvas: pixels are read back right after every draw.
    context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) {
      throw new WorkerError('internal', 'No 2D canvas in this worker')
    }
  }
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  return context
}

/** Called synchronously from Python (bridge._load): RGBA of one decoded photo. */
function pixels(key: string): { width: number; height: number; data: Uint8ClampedArray } {
  const bitmap = decoded.get(key)
  if (!bitmap) {
    throw new WorkerError('internal', `Photo ${key} was requested but isn't decoded (or was already used)`)
  }
  decoded.delete(key)
  const { width, height } = bitmap
  const ctx = canvasOf(width, height)
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return { width, height, data: ctx.getImageData(0, 0, width, height).data }
}

async function fetchBlob(source: ImageSource): Promise<Blob> {
  if (source.kind === 'blob') {
    return source.blob
  }
  const response = await fetch(source.url)
  if (!response.ok) {
    throw new WorkerError('fetch-failed', `Could not load ${source.url}: HTTP ${response.status}`)
  }
  return response.blob()
}

/**
 * Fetches and decodes one batch; returns its keys in focus-step order. Same
 * decoding as cv2.imread(IMREAD_COLOR): EXIF orientation applied, no colour
 * management (compute-interface.md §3.1).
 */
async function decodeBatch(
  batch: WorkerBatch,
  progress: (done: number) => void,
  timings: { fetch: number; decode: number },
): Promise<{ keys: string[]; width: number; height: number }> {
  const keys: string[] = []
  let size: { width: number; height: number } | null = null
  for (const [step, source] of batch.sources.entries()) {
    let start = performance.now()
    const blob = await fetchBlob(source)
    timings.fetch += performance.now() - start
    start = performance.now()
    let bitmap: ImageBitmap
    try {
      bitmap = await createImageBitmap(blob, {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
        imageOrientation: 'from-image',
      })
    } catch {
      throw new WorkerError('decode-failed', `Position ${batch.position}, focus step ${step}: not a readable JPEG`)
    }
    timings.decode += performance.now() - start
    if (size && (bitmap.width !== size.width || bitmap.height !== size.height)) {
      bitmap.close()
      throw new WorkerError(
        'size-mismatch',
        `Position ${batch.position}: focus step ${step} is ${bitmap.width}×${bitmap.height}, ` +
        `the others ${size.width}×${size.height}`,
      )
    }
    size = { width: bitmap.width, height: bitmap.height }
    const key = `p${batch.position}_fs${step}`
    decoded.set(key, bitmap)
    keys.push(key)
    progress(step + 1)
  }
  if (!size) {
    throw new WorkerError('invalid-job', `Position ${batch.position} has no photos`)
  }
  return { keys, ...size }
}

function releaseDecoded() {
  for (const bitmap of decoded.values()) {
    bitmap.close()
  }
  decoded.clear()
}

async function init(indexURL: string): Promise<{ pythonVersion: string }> {
  const { loadPyodide } = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as {
    loadPyodide(options: { indexURL: string }): Promise<Pyodide>
  }
  const py = await loadPyodide({ indexURL })
  await py.loadPackage(['numpy', 'opencv-python'], { messageCallback: () => {} })
  py.FS.mkdirTree('/os3/os3stack')
  for (const [path, source] of Object.entries(os3stackSources)) {
    py.FS.writeFile(`/os3/os3stack/${path.split('/').pop()!}`, source)
  }
  py.FS.writeFile('/os3/bridge.py', bridgeSource)
  py.registerJsModule('os3bridge', { pixels })
  py.runPython("import sys\nif '/os3' not in sys.path: sys.path.insert(0, '/os3')")
  bridge = py.pyimport('bridge') as Bridge
  pyodide = py
  return { pythonVersion: `Pyodide ${py.version}` }
}

async function calibrate(
  batches: readonly WorkerBatch[],
  progress: (phase: 'decode' | 'align', done: number, total: number) => void,
): Promise<CalibrateResult> {
  const b = bridge!
  const timings = { fetch: 0, decode: 0 }
  let size: { width: number; height: number } | null = null
  b.calibrate_start()
  // One batch at a time: only its photos are decoded at once.
  for (const [index, batch] of batches.entries()) {
    const total = batch.sources.length
    const { keys, width, height } = await decodeBatch(batch, (done) => progress('decode', done, total), timings)
    if (size && (size.width !== width || size.height !== height)) {
      throw new WorkerError('size-mismatch', `Position ${batch.position} has a different image size than the others`)
    }
    size = { width, height }
    progress('align', index, batches.length)
    b.calibrate_add(batch.position, keys)
    releaseDecoded()
  }
  progress('align', batches.length, batches.length)
  return JSON.parse(b.calibrate_finish(size!.width, size!.height)) as CalibrateResult
}

async function stack(
  request: Extract<WorkerRequest, { kind: 'stack' }>,
  progress: (phase: 'decode' | 'merge' | 'encode', done: number, total: number) => void,
): Promise<StackOutput> {
  const timings = { fetch: 0, decode: 0 }
  const total = request.batch.sources.length
  const { keys } = await decodeBatch(request.batch, (done) => progress('decode', done, total), timings)

  progress('merge', 0, 1)
  let start = performance.now()
  const result = bridge!.merge(
    request.batch.position,
    keys,
    JSON.stringify({ transforms: request.transforms, tilePlan: request.tilePlan }),
  )
  releaseDecoded()
  const [width, height, rgba] = result.toJs() as [number, number, Uint8Array]
  result.destroy()
  const merge = performance.now() - start

  progress('encode', 0, 1)
  start = performance.now()
  const ctx = canvasOf(width, height)
  const clamped = new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength)
  ctx.putImageData(new ImageData(clamped, width, height), 0, 0)
  const blob = await canvas!.convertToBlob({ type: 'image/jpeg', quality: request.quality / 100 })
  const encode = performance.now() - start
  return { blob, width, height, timingsMs: { ...timings, merge, encode } }
}

function errorCode(error: unknown): { code: string; message: string } {
  if (error instanceof WorkerError) {
    return { code: error.code, message: error.message }
  }
  const message = error instanceof Error ? error.message : String(error)
  // Python's MemoryError, or WebAssembly running out of its 4 GB.
  if (/MemoryError|out of memory|Out of bounds memory/i.test(message)) {
    return { code: 'out-of-memory', message }
  }
  return { code: 'internal', message }
}

scope.onmessage = (event) => {
  const request = event.data
  const progress = (phase: ProgressPhase, done: number, total: number) => {
    scope.postMessage({ id: request.id, kind: 'progress', phase, done, total })
  }
  const run = async () => {
    if (request.kind === 'init') {
      return init(request.indexURL)
    }
    if (!pyodide || !bridge) {
      throw new WorkerError('internal', 'Worker used before init')
    }
    return request.kind === 'calibrate' ? calibrate(request.batches, progress) : stack(request, progress)
  }
  run().then(
    (result) => scope.postMessage({ id: request.id, kind: 'ok', result }),
    (error: unknown) => {
      releaseDecoded()
      scope.postMessage({ id: request.id, kind: 'error', ...errorCode(error) })
    },
  )
}
