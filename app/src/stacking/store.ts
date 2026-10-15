/**
 * Orchestrator state for the Stacking tab: picks a real OS3 project/scan,
 * discovers its complete focus brackets (compute-interface.md §4.1), and
 * drives a ComputeBackend (the mock one, until Step 4) through calibrate()
 * then stackBatch() per position.
 *
 * Live mode (Step 3a): while the scan is still capturing, the run doesn't
 * end when it runs out of work — it waits for the scan task's next progress
 * event over /ws/tasks (OS3 reports a position only after its photos are
 * saved), re-reads the scan's photo list and stacks whatever became
 * complete. So when the scan ends, only its last position is left to stack.
 * A slow fallback poll covers a dropped WebSocket.
 *
 * Resume (§5.4): with a folder as storage target, the calibration record and
 * a run file (runFile.ts) are kept next to the results, so Start picks up
 * where an earlier run stopped, even after the tab was closed.
 *
 * Still to come in Step 3a: two-stage deletion (§5.3). Deletion stays
 * disabled while the mock backend is the only one: its results are
 * placeholders, and "verifying" originals against a placeholder would delete
 * real photos for nothing.
 */

// Browser globals missing from eslint.config.mjs's hand-maintained allowlist;
// declared here rather than touching the shared config.
/* global FileSystemDirectoryHandle, DOMException, BeforeUnloadEvent */

/**
 * How a run begins:
 * - 'start':    fresh, but continues from the run file in the folder if there is one;
 * - 'continue': keeps this tab's calibration and results after an abort/error;
 * - 'restart':  ignores everything earlier and overwrites it.
 */
export type StartMode = 'start' | 'continue' | 'restart'

import { defineStore } from 'pinia'
import { watch } from 'vue'
import type { Scan } from 'src/generated/api'
import { useTaskStore } from 'src/stores/tasks'
import { MockComputeBackend } from './compute/mock'
import { createMockBatches, MOCK_PROJECT_NAME, MOCK_SCAN_INDEX } from './mockBatches'
import { discoverBatches, pickSpreadBatches } from './batchDiscovery'
import {
  calibrationPath,
  ensureWritePermission,
  recallRoot,
  rememberRoot,
  resultPath,
  writeJson,
} from './storage'
import {
  entryFor,
  fromCalibrationRecord,
  loadResumeState,
  toCalibrationRecord,
  writeRunFile,
  type StackingRunFile,
} from './runFile'
import {
  fetchScan,
  findScanTask,
  hasPendingOs3Stacking,
  isScanActive,
  photoUrl,
  stackSizeOf,
} from './os3Scan'
import type {
  Batch,
  CalibrateResult,
  CalibrationPolicy,
  ComputeBackend,
  Progress,
  StackResult,
  StorageTarget,
} from './compute/types'

export type RunStatus = 'idle' | 'calibrating' | 'stacking' | 'waiting' | 'done' | 'error' | 'aborted'

/** OS3's own default JPEG output quality (openscan_firmware/utils/photos/stacking.py). */
const DEFAULT_JPEG_QUALITY = 90

/** Batches per calibration, as in OS3 (spec §4.2). */
const CALIBRATION_BATCH_COUNT = 3

/** Re-read the scan at least this often while live, in case a WebSocket event was missed. */
const FALLBACK_POLL_MS = 15000

/** Pseudo project for the built-in demo data; offered in dev builds only. */
export const DEMO_PROJECT = MOCK_PROJECT_NAME

function directoryPickerAvailable(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'ComputeError' && (error as { code?: string }).code === 'aborted'
}

/**
 * Resolves on the next progress/status change of the scan's task (as seen by
 * the client's task store), after `FALLBACK_POLL_MS`, or on abort —
 * whichever comes first. The caller re-reads the scan in every case.
 */
function waitForScanChange(
  projectName: string,
  scanIndex: number,
  taskId: string | null,
  signal: AbortSignal,
): Promise<void> {
  const taskStore = useTaskStore()
  const signature = () => {
    const task = findScanTask(taskStore.tasks, projectName, scanIndex, taskId)
    return task ? `${task.status}:${task.progress?.current ?? ''}` : ''
  }
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const finish = () => {
      stop()
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const stop = watch(signature, finish)
    const timer = setTimeout(finish, FALLBACK_POLL_MS)
    signal.addEventListener('abort', finish, { once: true })
  })
}

/**
 * Closing the tab ends the run (the browser path has no persistence beyond
 * the tab), so ask first. Registered for the whole run, not by the page:
 * navigating to another page of the app keeps the run going.
 */
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  // Older Chromium versions only show the dialog when returnValue is set.
  event.returnValue = ''
}

interface StackingState {
  selectedProject: string | null
  selectedScanIndex: number | null
  scan: Scan | null
  batches: Batch[]
  incompletePositions: number[]
  live: boolean
  calibration: CalibrateResult | null
  calibrationPolicy: CalibrationPolicy | null
  results: Record<number, StackResult>
  resultUrls: Record<number, string>
  status: RunStatus
  currentPosition: number | null
  progress: Progress | null
  error: string | null
  storageTarget: StorageTarget
  storageFolderName: string | null
  deleteOriginals: boolean
  abortController: AbortController | null
  /** The folder's run file as last written; null without a folder target. */
  runFile: StackingRunFile | null
  /** Positions taken over from an earlier run at the last start. */
  resumedCount: number
  /** Results whose file was missing or changed at the last start, so they're stacked again. */
  invalidatedCount: number
}

export const useStackingStore = defineStore('stacking', {
  state: (): StackingState => ({
    selectedProject: null,
    selectedScanIndex: null,
    scan: null,
    batches: [],
    incompletePositions: [],
    live: false,
    calibration: null,
    calibrationPolicy: null,
    results: {},
    resultUrls: {},
    status: 'idle',
    currentPosition: null,
    progress: null,
    error: null,
    storageTarget: { kind: 'memory' },
    storageFolderName: null,
    // Two-stage deletion (compute-interface.md §5.3) stays off and disabled
    // until a real compute backend exists (see the module comment).
    deleteOriginals: false,
    abortController: null,
    runFile: null,
    resumedCount: 0,
    invalidatedCount: 0,
  }),

  getters: {
    positions: (state) => state.batches.map((b) => b.position),
    isRunning: (state) =>
      state.status === 'calibrating' || state.status === 'stacking' || state.status === 'waiting',
    isDemo: (state) => state.selectedProject === DEMO_PROJECT,
    hasSelection: (state) =>
      state.selectedProject === DEMO_PROJECT ||
      (state.selectedProject !== null && state.selectedScanIndex !== null),
    /** An aborted or failed run of the selected scan that already has a calibration to build on. */
    canContinue: (state) =>
      (state.status === 'aborted' || state.status === 'error') && state.calibration !== null,
    os3StackingPending: (state) => (state.scan ? hasPendingOs3Stacking(state.scan) : false),
    canChooseFolder: () => directoryPickerAvailable(),
    downloadFallback: () => !directoryPickerAvailable(),
    // The folder dialog only exists in secure contexts (HTTPS or localhost),
    // so a missing picker usually means the page's address, not the browser.
    insecureContext: () => typeof window !== 'undefined' && !window.isSecureContext,
    // Brave ships the folder API switched off behind a flag; worth naming.
    braveBrowser: () => typeof navigator !== 'undefined' && 'brave' in navigator,
    downloadEach: (state) => state.storageTarget.kind === 'download',
    /** Project/scan the files are written for (the demo data has fixed ones). */
    runProject: (state) => state.selectedProject ?? MOCK_PROJECT_NAME,
    runScanIndex: (state) =>
      state.selectedProject === DEMO_PROJECT ? MOCK_SCAN_INDEX : (state.selectedScanIndex ?? 0),
  },

  actions: {
    async chooseStorageFolder() {
      if (!directoryPickerAvailable()) {
        this.storageTarget = { kind: 'download' }
        this.storageFolderName = null
        return
      }
      try {
        const picker = (window as unknown as {
          showDirectoryPicker: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
        }).showDirectoryPicker
        const handle = await picker({ mode: 'readwrite' })
        this.storageTarget = { kind: 'directory-handle', handle }
        this.storageFolderName = handle.name
        await rememberRoot(handle).catch((error) => {
          console.warn('Could not remember the storage folder.', error)
        })
      } catch (error) {
        // AbortError: the user closed the picker without choosing anything.
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('Could not open the folder picker.', error)
        }
      }
    },

    /** Brings back the folder chosen in an earlier session (permission is asked again on Start). */
    async restoreStorageFolder() {
      if (!directoryPickerAvailable() || this.storageTarget.kind !== 'memory' || this.isRunning) {
        return
      }
      const handle = await recallRoot()
      if (handle && this.storageTarget.kind === 'memory') {
        this.storageTarget = { kind: 'directory-handle', handle }
        this.storageFolderName = handle.name
      }
    },

    /** Without a folder: download every result as it's done, or keep them in this tab only. */
    setDownloadEach(enabled: boolean) {
      if (this.isRunning) {
        return
      }
      this.storageTarget = enabled ? { kind: 'download' } : { kind: 'memory' }
    },

    async selectScan(projectName: string | null, scanIndex: number | null) {
      if (this.isRunning) {
        return
      }
      this.reset()
      this.selectedProject = projectName
      this.selectedScanIndex = scanIndex
      this.scan = null
      this.batches = []
      this.incompletePositions = []
      if (projectName === DEMO_PROJECT) {
        this.batches = createMockBatches()
        return
      }
      if (projectName !== null && scanIndex !== null) {
        try {
          await this.refreshScan()
        } catch (error) {
          this.error = error instanceof Error ? error.message : String(error)
          console.error('Could not load the scan.', error)
        }
      }
    },

    /** Re-reads the selected scan from OS3 and re-discovers its batches. */
    async refreshScan() {
      const projectName = this.selectedProject
      const scanIndex = this.selectedScanIndex
      if (projectName === null || scanIndex === null || projectName === DEMO_PROJECT) {
        return
      }
      const scan = await fetchScan(projectName, scanIndex)
      const discovery = discoverBatches(
        projectName,
        scanIndex,
        scan.photos ?? [],
        stackSizeOf(scan),
        (photoPath) => ({ kind: 'url', url: photoUrl(projectName, scanIndex, photoPath) }),
      )
      this.scan = scan
      this.live = isScanActive(scan)
      this.batches = discovery.batches
      this.incompletePositions = discovery.incompletePositions
    },

    /** Starts a run; see `StartMode` for how earlier work is taken over. */
    async startRun(mode: StartMode = 'start') {
      if (this.isRunning || !this.hasSelection) {
        return
      }
      // First, before any other await: the permission prompt needs this
      // click's user activation (a remembered folder starts without access).
      const target = this.storageTarget
      if (target.kind === 'directory-handle' && !(await ensureWritePermission(target.handle))) {
        this.status = 'error'
        this.error = `No permission to write to the folder "${target.handle.name}".`
        return
      }
      if (mode === 'continue' && this.canContinue) {
        this.error = null
        this.progress = null
      } else {
        this.reset()
      }
      this.abortController = new AbortController()
      const signal = this.abortController.signal

      const backend: ComputeBackend = new MockComputeBackend()
      // Positions in the order they were first seen complete. Live, that's
      // capture order from the moment the run started (OS3's file names
      // carry the path index, not the capture order).
      const seenOrder: number[] = []
      window.addEventListener('beforeunload', warnBeforeUnload)
      try {
        const capabilities = await backend.init()
        if (!this.isDemo) {
          await this.refreshScan()
          if (this.scan && stackSizeOf(this.scan) < 2) {
            throw new Error('This scan has no focus brackets (focus stacks = 1) — nothing to stack.')
          }
          if (this.live) {
            // Shares the client's single task WebSocket; failure only means
            // we fall back to polling.
            await useTaskStore().ensureConnected().catch((error) => {
              console.warn('Task WebSocket unavailable, polling the scan instead.', error)
            })
          }
        }
        if (mode === 'start' && target.kind === 'directory-handle') {
          await this.resumeFromFolder(target.handle, capabilities.id)
        }

        while (!signal.aborted) {
          for (const batch of this.batches) {
            if (!seenOrder.includes(batch.position)) {
              seenOrder.push(batch.position)
            }
          }

          if (!this.calibration) {
            await this.calibrateIfReady(backend, capabilities.id, seenOrder, signal)
          }

          if (this.calibration) {
            this.status = 'stacking'
            const byPosition = new Map<number, Batch>(this.batches.map((b) => [b.position, b]))
            for (const position of seenOrder) {
              if (signal.aborted) {
                break
              }
              const batch = byPosition.get(position)
              if (batch && !this.results[position]) {
                await this.stackOne(backend, batch, signal)
              }
            }
          }

          if (!this.live || signal.aborted) {
            break
          }
          this.status = 'waiting'
          this.currentPosition = null
          this.progress = null
          await waitForScanChange(
            this.selectedProject!,
            this.selectedScanIndex!,
            this.scan?.task_id ?? null,
            signal,
          )
          if (!signal.aborted) {
            await this.refreshScan()
          }
        }

        this.currentPosition = null
        if (signal.aborted) {
          this.status = 'aborted'
        } else if (!this.calibration) {
          throw new Error('No complete position found in this scan — nothing to stack.')
        } else {
          this.status = 'done'
        }
      } catch (error) {
        if (isAbortError(error) || signal.aborted) {
          this.status = 'aborted'
        } else {
          this.status = 'error'
          this.error = error instanceof Error ? error.message : String(error)
          console.error('Stacking run failed.', error)
        }
      } finally {
        // Also on abort/error, so no card keeps showing "Working…".
        this.currentPosition = null
        this.progress = null
        window.removeEventListener('beforeunload', warnBeforeUnload)
        await backend.dispose()
        this.abortController = null
      }
    },

    /**
     * Calibrates once enough complete positions exist: live, the first
     * CALIBRATION_BATCH_COUNT in capture order (`leading`); for a finished
     * scan, or a live one that ended early, OS3's evenly spread choice.
     */
    async calibrateIfReady(
      backend: ComputeBackend,
      backendId: string,
      seenOrder: readonly number[],
      signal: AbortSignal,
    ) {
      let chosen: Batch[]
      let policy: CalibrationPolicy
      if (this.live) {
        if (seenOrder.length < CALIBRATION_BATCH_COUNT) {
          return
        }
        const byPosition = new Map<number, Batch>(this.batches.map((b) => [b.position, b]))
        chosen = seenOrder
          .slice(0, CALIBRATION_BATCH_COUNT)
          .map((p) => byPosition.get(p))
          .filter((b): b is Batch => b !== undefined)
        policy = { kind: 'leading', batchCount: CALIBRATION_BATCH_COUNT }
      } else {
        if (this.batches.length === 0) {
          return
        }
        chosen = pickSpreadBatches(this.batches, CALIBRATION_BATCH_COUNT)
        policy = { kind: 'spread', batchCount: CALIBRATION_BATCH_COUNT }
      }

      this.status = 'calibrating'
      this.calibration = await backend.calibrate(
        { batches: chosen, numberFormat: { bitsPerChannel: 8, channels: 3 } },
        { signal, onProgress: (p) => { this.progress = p } },
      )
      this.calibrationPolicy = policy

      // A new calibration starts a new run file: results merged with other
      // matrices must not be continued from (spec §5.4).
      if (this.storageTarget.kind === 'directory-handle') {
        const root = this.storageTarget.handle
        const record = toCalibrationRecord(
          this.runProject,
          this.runScanIndex,
          this.calibration,
          policy,
          chosen.map((b) => b.position),
        )
        await writeJson(root, calibrationPath(this.runProject, this.runScanIndex), record)
        this.runFile = {
          formatVersion: 1,
          project: this.runProject,
          scan_index: this.runScanIndex,
          stackSize: this.calibration.stackSize,
          calibrationFile: calibrationPath(this.runProject, this.runScanIndex),
          backend: backendId,
          positions: {},
          updatedAt: new Date().toISOString(),
        }
        await writeRunFile(root, this.runFile)
      }
    },

    /**
     * Takes over an earlier run's calibration and intact results from the
     * folder (spec §5.4). Results whose file went missing or changed are
     * dropped from the run file and stacked again.
     */
    async resumeFromFolder(root: FileSystemDirectoryHandle, backendId: string) {
      const stackSize = this.isDemo
        ? (this.batches[0]?.images.length ?? 0)
        : (this.scan ? stackSizeOf(this.scan) : 0)
      const state = await loadResumeState(root, this.runProject, this.runScanIndex, stackSize, backendId)
      if (!state.record) {
        return
      }
      this.calibration = fromCalibrationRecord(state.record)
      this.calibrationPolicy = state.record.policy
      const positions: StackingRunFile['positions'] = {}
      for (const [position, result] of state.done) {
        this.results[position] = result
        positions[String(position)] = state.runFile!.positions[String(position)]!
      }
      this.resumedCount = state.done.size
      this.invalidatedCount = state.invalid.length
      this.runFile = {
        formatVersion: 1,
        project: this.runProject,
        scan_index: this.runScanIndex,
        stackSize,
        calibrationFile: calibrationPath(this.runProject, this.runScanIndex),
        backend: backendId,
        positions,
        updatedAt: new Date().toISOString(),
      }
      if (state.invalid.length > 0 || !state.runFile) {
        await writeRunFile(root, this.runFile)
      }
    },

    async stackOne(backend: ComputeBackend, batch: Batch, signal: AbortSignal) {
      this.currentPosition = batch.position
      const relativePath = resultPath(this.runProject, this.runScanIndex, batch.position)
      const result = await backend.stackBatch(
        {
          batch,
          transforms: this.calibration!.transforms,
          tilePlan: { kind: 'untiled' },
          numberFormat: { bitsPerChannel: 8, channels: 3 },
          output: {
            relativePath,
            encoding: { format: 'jpeg', quality: DEFAULT_JPEG_QUALITY },
            target: this.storageTarget,
          },
        },
        { signal, onProgress: (p) => { this.progress = p } },
      )
      if (result.delivery.kind === 'verified' && this.storageTarget.kind === 'directory-handle' && this.runFile) {
        // Record what is actually on disk (fresh read), then persist the run
        // file after every position so a crash loses at most the one in progress.
        const root = this.storageTarget.handle
        const entry = await entryFor(root, relativePath)
        this.runFile = {
          ...this.runFile,
          positions: { ...this.runFile.positions, [String(batch.position)]: entry },
          updatedAt: entry.stackedAt,
        }
        await writeRunFile(root, this.runFile)
        this.results[batch.position] = { ...result, byteLength: entry.byteLength, sha256: entry.sha256 }
      } else {
        this.results[batch.position] = result
      }
      if (result.delivery.kind === 'returned') {
        this.resultUrls[batch.position] = URL.createObjectURL(result.delivery.blob)
      }
    },

    abortRun() {
      this.abortController?.abort()
    },

    reset() {
      // Pinia's `this` typing loses the Record's value type through Object.values.
      for (const url of Object.values(this.resultUrls) as string[]) {
        URL.revokeObjectURL(url)
      }
      this.calibration = null
      this.calibrationPolicy = null
      this.runFile = null
      this.resumedCount = 0
      this.invalidatedCount = 0
      this.results = {}
      this.resultUrls = {}
      this.status = 'idle'
      this.currentPosition = null
      this.progress = null
      this.error = null
    },
  },
})
