/**
 * Orchestrator state for the Stacking tab: picks a real OS3 project/scan,
 * discovers its complete focus brackets (compute-interface.md §4.1), and
 * drives a ComputeBackend through calibrate() then stackBatch() per
 * position: Pyodide (Step 4, OS3's algorithm via the Python reference code in
 * a worker) for real photos, the mock for the demo data and, in dev builds,
 * on request.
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
 * Two-stage deletion (§5.3), optional: once a position's result is verified
 * in the Target folder (stage 1), its originals are deleted on the Pi
 * (stage 2) — see deleteVerifiedOriginals(). Never with the mock backend (its
 * results are placeholders), and locked for now until it has been tried
 * against a real scanner (DELETION_ENABLED).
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
import { PyodideComputeBackend } from './compute/pyodide/backend'
import { createMockBatches, MOCK_PROJECT_NAME, MOCK_SCAN_INDEX } from './mockBatches'
import {
  discoverBatches,
  inferStackSize,
  parsePhotoName,
  pickSpreadBatches,
  scanIndexesIn,
} from './batchDiscovery'
import {
  calibrationPath,
  collectFiles,
  ensurePermission,
  recallSourceRoot,
  rememberSourceRoot,
  loadRunNotes,
  recallRoot,
  rememberRoot,
  resultPath,
  runNoteKey,
  saveRunNote,
  writeJsonVerified,
  type RunNote,
  type RunNoteState,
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
  deleteScanPhotos,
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

export type RunStatus =
  | 'idle'
  /** Loading the compute backend (Pyodide: a few seconds, longer the first time). */
  | 'preparing'
  | 'calibrating'
  | 'stacking'
  | 'waiting'
  | 'done'
  | 'error'
  | 'aborted'

/** Which compute path runs: OS3's algorithm in Pyodide, or placeholders (demo data, dev builds). */
export type BackendKind = 'pyodide' | 'mock'

/** OS3's own default JPEG output quality (openscan_firmware/utils/photos/stacking.py). */
const DEFAULT_JPEG_QUALITY = 90

/** Batches per calibration, as in OS3 (spec §4.2). */
const CALIBRATION_BATCH_COUNT = 3

/** Re-read the scan at least this often while live, in case a WebSocket event was missed. */
const FALLBACK_POLL_MS = 15000

/**
 * Two-stage deletion is built (spec §5.3) but hasn't been tried against a
 * real scanner yet; until then the toggle stays locked.
 */
const DELETION_ENABLED = false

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
  /** Like invalidatedCount, but their originals were deleted already: these results are lost. */
  lostPositions: number[]
  /** The calibration record is on disk and read back unchanged (a condition for deleting, §5.3). */
  calibrationVerified: boolean
  /** Positions whose originals were deleted on the Pi (this run or, per the run file, earlier). */
  deletedPositions: number[]
  /** Why deleting originals is on hold or failed; the run itself goes on. */
  deletionNotice: string | null
  /** Per scan: how its last folder-backed run went (see storage.ts). */
  runNotes: Record<string, RunNote>
  /** Where the photos come from: the scanner's API, or a folder on this computer. */
  sourceKind: 'scanner' | 'local'
  /** Name of the chosen local Source folder (also used as project name for the Target paths). */
  localSourceName: string | null
  /** Scan indexes found in the local Source folder. */
  localScanIndexes: number[]
  localPhotoCount: number
  localSourceLoading: boolean
  /** The last local Source folder chosen with the folder dialog (from IndexedDB after a reload). */
  rememberedSourceHandle: FileSystemDirectoryHandle | null
  /** A hint for the user that isn't an error, e.g. "click once more". */
  notice: string | null
  /** Chosen compute path; the demo data always uses the mock (see `effectiveBackend`). */
  backendKind: BackendKind
}

/**
 * The local Source's files, by file name. Kept outside the store's reactive
 * state on purpose: thousands of File objects gain nothing from reactivity.
 */
let localFiles = new Map<string, File>()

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
    // Two-stage deletion (compute-interface.md §5.3): off by default, and
    // locked until a real compute backend exists (see the module comment).
    deleteOriginals: false,
    abortController: null,
    runFile: null,
    resumedCount: 0,
    invalidatedCount: 0,
    lostPositions: [],
    calibrationVerified: false,
    deletedPositions: [],
    deletionNotice: null,
    runNotes: {},
    sourceKind: 'scanner',
    localSourceName: null,
    localScanIndexes: [],
    localPhotoCount: 0,
    localSourceLoading: false,
    rememberedSourceHandle: null,
    notice: null,
    backendKind: 'pyodide',
  }),

  getters: {
    /** Every position with photos or a result; deleted originals leave only the result. */
    positions: (state) =>
      [...new Set([...state.batches.map((b) => b.position), ...Object.keys(state.results).map(Number)])]
        .sort((a, b) => a - b),
    isRunning: (state) =>
      state.status === 'preparing' || state.status === 'calibrating' || state.status === 'stacking' ||
      state.status === 'waiting',
    /** The demo data has no photos, so it always gets placeholders. */
    effectiveBackend: (state): BackendKind =>
      state.sourceKind === 'scanner' && state.selectedProject === DEMO_PROJECT ? 'mock' : state.backendKind,
    isDemo: (state) => state.sourceKind === 'scanner' && state.selectedProject === DEMO_PROJECT,
    isLocal: (state) => state.sourceKind === 'local',
    hasSelection: (state) =>
      (state.sourceKind === 'scanner' && state.selectedProject === DEMO_PROJECT) ||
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
    /**
     * Deleting originals on the Pi (spec §5.3): never while results are
     * placeholders (mock backend), never without a verifiable Target, never
     * for a local Source or the demo data (neither is on the Pi). Locked
     * altogether until tried on a scanner (DELETION_ENABLED).
     */
    deletionAvailable(): boolean {
      return DELETION_ENABLED && this.effectiveBackend !== 'mock' && this.sourceKind === 'scanner' &&
        this.storageTarget.kind === 'directory-handle'
    },
    /** What the deletion step must check: the toggle only counts while deletion is available. */
    willDeleteOriginals(): boolean {
      return this.deleteOriginals && this.deletionAvailable
    },
    /**
     * The most recent run that was still going when its tab went away and
     * hasn't been dismissed — offered as a banner. Needs a folder to continue.
     */
    interruptedRun: (state): RunNote | null => {
      if (state.storageTarget.kind !== 'directory-handle') {
        return null
      }
      // A local run can only continue with one click if its Source folder is
      // the remembered one (chosen with the folder dialog, not a file input).
      const running = Object.values(state.runNotes).filter((note) =>
        note.state === 'running' &&
        (note.source !== 'local' || note.project === state.rememberedSourceHandle?.name))
      return running.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
    },
    /** The selected scan's note, shown next to Start while no run is going. */
    previousRun: (state): RunNote | null =>
      state.selectedProject === null
        ? null
        : (state.runNotes[runNoteKey(state.selectedProject, state.selectedScanIndex)] ?? null),
    /** Whether the chosen folder is (by name) the one the previous run wrote to. */
    previousRunFolderMatches(): boolean {
      const note = this.previousRun
      return note !== null && this.storageTarget.kind === 'directory-handle' &&
        this.storageTarget.handle.name === note.folderName
    },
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

    /**
     * Brings back the folder chosen in an earlier session (permission is
     * asked again on Start) and notices a run that ended unexpectedly.
     */
    async restoreStorageFolder() {
      if (!directoryPickerAvailable() || this.isRunning) {
        return
      }
      if (this.storageTarget.kind === 'memory') {
        const handle = await recallRoot()
        if (handle && this.storageTarget.kind === 'memory') {
          this.storageTarget = { kind: 'directory-handle', handle }
          this.storageFolderName = handle.name
        }
      }
      this.rememberedSourceHandle = await recallSourceRoot()
      this.runNotes = loadRunNotes()
    },

    /**
     * One click to pick an interrupted run back up. Permissions come first,
     * while the click still counts as a user action: the Source folder's (for
     * a local run), then the Target's. Each prompt uses up the click, so if
     * both are needed the user is asked to click once more (`notice`). Only
     * then the photos are read and the run starts from the run file.
     */
    async continueInterruptedRun() {
      const run = this.interruptedRun
      const target = this.storageTarget
      if (!run || this.isRunning || target.kind !== 'directory-handle') {
        return
      }
      this.notice = null
      const source = run.source === 'local' ? this.rememberedSourceHandle : null
      if (run.source === 'local' && !source) {
        return
      }
      const checks: [FileSystemDirectoryHandle, 'read' | 'readwrite', string][] = [
        ...(source ? [[source, 'read', 'Source'] as [FileSystemDirectoryHandle, 'read', string]] : []),
        [target.handle, 'readwrite', 'Target'],
      ]
      for (const [handle, mode, role] of checks) {
        const permission = await ensurePermission(handle, mode)
        if (permission === 'needs-click') {
          this.notice = `Click Continue once more to allow access to the ${role} folder "${handle.name}".`
          return
        }
        if (permission === 'denied') {
          this.error = `No permission for the ${role} folder "${handle.name}".`
          return
        }
      }
      if (source) {
        await this.loadLocalSourceFolder(source)
        this.selectLocalScan(run.scanIndex)
      } else {
        await this.selectScan(run.project, run.scanIndex)
      }
      if (this.error) {
        return
      }
      await this.startRun('start')
    },

    /**
     * Lets the user pick the local Source folder with the browser's folder
     * dialog (read access only — no "upload files?" question, unlike a file
     * input, and the folder can be remembered for resuming). Returns false
     * where the dialog doesn't exist, so the page falls back to a file input.
     */
    async chooseSourceFolder(): Promise<boolean> {
      if (!directoryPickerAvailable() || this.isRunning) {
        return directoryPickerAvailable()
      }
      let handle: FileSystemDirectoryHandle
      try {
        const picker = (window as unknown as {
          showDirectoryPicker: (options?: {
            id?: string
            mode?: 'read' | 'readwrite'
            startIn?: FileSystemDirectoryHandle
          }) => Promise<FileSystemDirectoryHandle>
        }).showDirectoryPicker
        handle = await picker({
          id: 'os3-stacking-source',
          mode: 'read',
          ...(this.rememberedSourceHandle ? { startIn: this.rememberedSourceHandle } : {}),
        })
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('Could not open the folder picker.', error)
        }
        return true
      }
      await this.loadLocalSourceFolder(handle)
      this.rememberedSourceHandle = handle
      await rememberSourceRoot(handle).catch((error) => {
        console.warn('Could not remember the source folder.', error)
      })
      return true
    },

    /** Reads the photo list of a local Source folder (needs read permission already). */
    async loadLocalSourceFolder(handle: FileSystemDirectoryHandle) {
      this.localSourceLoading = true
      try {
        const files = await collectFiles(handle, (name) => parsePhotoName(name) !== null)
        this.applyLocalFiles(files, handle.name)
      } finally {
        this.localSourceLoading = false
      }
    },

    /** Hides the banner; the scan keeps its note ("stopped unexpectedly") for when it's selected. */
    dismissInterruptedRun() {
      const run = this.interruptedRun
      if (run) {
        this.runNotes = saveRunNote({ ...run, state: 'interrupted' })
      }
    },

    /** Updates the selected scan's note; folder-backed runs only (nothing else can be continued). */
    noteRun(state: RunNoteState) {
      if (this.storageTarget.kind !== 'directory-handle' || this.selectedProject === null) {
        return
      }
      this.runNotes = saveRunNote({
        project: this.selectedProject,
        scanIndex: this.selectedScanIndex,
        stacked: Object.keys(this.results).length,
        total: this.scan?.settings?.points ?? this.batches.length,
        folderName: this.storageTarget.handle.name,
        source: this.sourceKind,
        state,
        updatedAt: new Date().toISOString(),
      })
    },

    /**
     * Dev builds only (the page offers it there): placeholders instead of
     * real stacking. Drops this tab's earlier results, so a calibration from
     * one backend is never continued with the other.
     */
    setBackendKind(kind: BackendKind) {
      if (this.isRunning || kind === this.backendKind) {
        return
      }
      this.reset()
      this.backendKind = kind
    },

    /** Without a folder: download every result as it's done, or keep them in this tab only. */
    setDownloadEach(enabled: boolean) {
      if (this.isRunning) {
        return
      }
      this.storageTarget = enabled ? { kind: 'download' } : { kind: 'memory' }
    },

    /** Switches to a local Source; the folder itself comes from setLocalSource(). */
    useLocalSource() {
      if (this.isRunning) {
        return
      }
      this.selectLocalScan(this.localScanIndexes[0] ?? null)
    },

    /**
     * Fallback where the folder dialog doesn't exist (Firefox, Safari, plain
     * HTTP): the files of a file input with folder selection. Works
     * everywhere, but the browser asks whether to "upload" them (nothing is
     * uploaded) and the folder can't be remembered for resuming.
     */
    setLocalSource(files: readonly File[]) {
      if (this.isRunning) {
        return
      }
      const relative = (files[0] as (File & { webkitRelativePath?: string }) | undefined)?.webkitRelativePath ?? ''
      this.applyLocalFiles(files, relative.split('/')[0] || 'local')
    },

    /** Keeps only OS3 photo names from `files` and selects the first scan found. */
    applyLocalFiles(files: readonly File[], folderName: string) {
      localFiles = new Map()
      for (const file of files) {
        if (parsePhotoName(file.name)) {
          localFiles.set(file.name, file)
        }
      }
      this.localSourceName = folderName
      this.localPhotoCount = localFiles.size
      this.localScanIndexes = scanIndexesIn([...localFiles.keys()])
      this.selectLocalScan(this.localScanIndexes[0] ?? null)
    },

    /** Selects one scan of the local Source. A finished scan: never live, OS3's spread calibration. */
    selectLocalScan(scanIndex: number | null) {
      if (this.isRunning) {
        return
      }
      this.reset()
      this.sourceKind = 'local'
      // Nothing on the Pi belongs to a local Source.
      this.deleteOriginals = false
      this.selectedProject = this.localSourceName
      this.selectedScanIndex = this.localSourceName === null ? null : scanIndex
      this.scan = null
      this.live = false
      this.batches = []
      this.incompletePositions = []
      if (this.selectedScanIndex === null) {
        return
      }
      const names = [...localFiles.keys()]
      const discovery = discoverBatches(
        this.localSourceName!,
        this.selectedScanIndex,
        names,
        inferStackSize(names, this.selectedScanIndex),
        (name) => ({ kind: 'blob', blob: localFiles.get(name)! }),
      )
      this.batches = discovery.batches
      this.incompletePositions = discovery.incompletePositions
    },

    async selectScan(projectName: string | null, scanIndex: number | null) {
      if (this.isRunning) {
        return
      }
      this.reset()
      this.sourceKind = 'scanner'
      this.selectedProject = projectName
      this.selectedScanIndex = scanIndex
      this.scan = null
      this.live = false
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
      if (projectName === null || scanIndex === null || this.isDemo || this.isLocal) {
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
      this.notice = null
      if (target.kind === 'directory-handle') {
        const permission = await ensurePermission(target.handle, 'readwrite')
        if (permission === 'needs-click') {
          this.notice = `Click once more to allow access to the Target folder "${target.handle.name}".`
          return
        }
        if (permission === 'denied') {
          this.status = 'error'
          this.error = `No permission to write to the Target folder "${target.handle.name}".`
          return
        }
      }
      if (mode === 'continue' && this.canContinue) {
        this.error = null
        this.progress = null
      } else {
        this.reset()
      }
      this.abortController = new AbortController()
      const signal = this.abortController.signal

      const backend: ComputeBackend =
        this.effectiveBackend === 'mock' ? new MockComputeBackend() : new PyodideComputeBackend()
      // Positions in the order they were first seen complete. Live, that's
      // capture order from the moment the run started (OS3's file names
      // carry the path index, not the capture order).
      const seenOrder: number[] = []
      window.addEventListener('beforeunload', warnBeforeUnload)
      try {
        this.status = 'preparing'
        const capabilities = await backend.init()
        if (this.isLocal && (this.batches[0]?.images.length ?? 0) < 2) {
          throw new Error('These photos have no focus brackets (one photo per position) — nothing to stack.')
        }
        if (!this.isDemo && !this.isLocal) {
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
        this.noteRun('running')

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
            await this.deleteVerifiedOriginals(signal)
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
        // How the run ended, for when this scan is selected again. (A closed
        // tab never gets here: its note stays "running".)
        if (this.status === 'done' || this.status === 'aborted' || this.status === 'error') {
          this.noteRun(this.status)
        }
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
        await writeJsonVerified(root, calibrationPath(this.runProject, this.runScanIndex), record)
        this.calibrationVerified = true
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
      const stackSize = this.isDemo || this.isLocal
        ? (this.batches[0]?.images.length ?? 0)
        : (this.scan ? stackSizeOf(this.scan) : 0)
      const state = await loadResumeState(root, this.runProject, this.runScanIndex, stackSize, backendId)
      if (!state.record) {
        return
      }
      this.calibration = fromCalibrationRecord(state.record)
      this.calibrationPolicy = state.record.policy
      // Just read back from disk, so it counts as verified for deleting.
      this.calibrationVerified = true
      const positions: StackingRunFile['positions'] = {}
      for (const [position, result] of state.done) {
        this.results[position] = result
        const entry = state.runFile!.positions[String(position)]!
        positions[String(position)] = entry
        if (entry.originalsDeletedAt) {
          this.deletedPositions.push(position)
        }
      }
      // Kept in the run file so the loss is reported again on the next start.
      for (const position of state.lost) {
        positions[String(position)] = state.runFile!.positions[String(position)]!
      }
      this.resumedCount = state.done.size
      this.invalidatedCount = state.invalid.length
      this.lostPositions = state.lost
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
        if (entry.byteLength !== result.byteLength || (result.sha256 !== null && entry.sha256 !== result.sha256)) {
          throw new Error(`The saved result of position ${batch.position} differs from what was computed.`)
        }
        this.runFile = {
          ...this.runFile,
          positions: { ...this.runFile.positions, [String(batch.position)]: entry },
          updatedAt: entry.stackedAt,
        }
        await writeRunFile(root, this.runFile)
        this.results[batch.position] = { ...result, byteLength: entry.byteLength, sha256: entry.sha256 }
        this.noteRun('running')
      } else {
        this.results[batch.position] = result
      }
      if (result.delivery.kind === 'returned') {
        this.resultUrls[batch.position] = URL.createObjectURL(result.delivery.blob)
      }
    },

    /**
     * Stage 2 of the two-stage deletion (spec §5.3): deletes the originals of
     * every position whose result is verified in the Target folder — written,
     * re-read, and recorded with its hash in the run file — once the
     * calibration record is verified too and no OS3 focus stacking task for
     * this scan still needs the photos. Runs after every stacking pass, so
     * live, a position's photos go right after its result is saved. Never
     * stops the run: a refusal or failure is shown and retried next pass.
     */
    async deleteVerifiedOriginals(signal: AbortSignal) {
      const target = this.storageTarget
      const runFile = this.runFile
      if (!this.willDeleteOriginals || signal.aborted || !this.calibrationVerified ||
        target.kind !== 'directory-handle' || !runFile) {
        return
      }
      // Only positions whose photos are still listed: batches of deleted
      // originals are gone from discovery (and from `batches`, below).
      const deletable = this.batches.filter((batch) => {
        const result = this.results[batch.position]
        const entry = runFile.positions[String(batch.position)]
        return result?.delivery.kind === 'verified' && result.sha256 !== null &&
          entry !== undefined && entry.sha256 === result.sha256 && entry.byteLength === result.byteLength
      })
      if (deletable.length === 0) {
        return
      }
      const projectName = this.selectedProject!
      const scanIndex = this.selectedScanIndex!
      // What was being done when something failed, for the notice.
      let doing = 'check the scan before deleting originals'
      try {
        // A fresh look, not the last poll: the Scan page may have scheduled
        // OS3's own stacking (`depends_on`) since, and that needs the originals.
        const scan = await fetchScan(projectName, scanIndex)
        this.scan = scan
        if (hasPendingOs3Stacking(scan)) {
          this.deletionNotice =
            "Deleting originals is on hold: the scanner's own focus stacking for this scan still needs them."
          return
        }
        this.deletionNotice = null
        for (const batch of deletable) {
          if (signal.aborted) {
            return
          }
          doing = `delete the originals of position ${batch.position}`
          await deleteScanPhotos(projectName, scanIndex, batch.images.map((image) => image.photoPath))
          const key = String(batch.position)
          const deletedAt = new Date().toISOString()
          this.runFile = {
            ...this.runFile!,
            positions: { ...this.runFile!.positions, [key]: { ...this.runFile!.positions[key]!, originalsDeletedAt: deletedAt } },
            updatedAt: deletedAt,
          }
          this.deletedPositions.push(batch.position)
          this.batches = this.batches.filter((b) => b.position !== batch.position)
          doing = `record in the run file that position ${batch.position}'s originals are deleted`
          await writeRunFile(target.handle, this.runFile)
        }
      } catch (error) {
        this.deletionNotice = `Could not ${doing} (tried again after the next position): ` +
          (error instanceof Error ? error.message : String(error))
        console.error('Deleting originals failed.', error)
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
      this.calibrationVerified = false
      this.runFile = null
      this.resumedCount = 0
      this.invalidatedCount = 0
      this.lostPositions = []
      this.deletedPositions = []
      this.deletionNotice = null
      this.results = {}
      this.resultUrls = {}
      this.status = 'idle'
      this.currentPosition = null
      this.progress = null
      this.error = null
    },
  },
})
