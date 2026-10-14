/**
 * Orchestrator state for the Stacking tab (Step 3): drives a ComputeBackend
 * (the mock one, for now) through calibrate() then stackBatch() per batch,
 * tracking progress and results. Real OS3 batch discovery, live WebSocket
 * hookup and two-stage deletion are Step 3a's job — this only exercises the
 * compute interface itself, per compute-interface.md.
 */

// Browser globals missing from eslint.config.mjs's hand-maintained allowlist;
// declared here rather than touching the shared config.
/* global FileSystemDirectoryHandle, DOMException */

import { defineStore } from 'pinia'
import { MockComputeBackend } from './compute/mock'
import { createMockBatches } from './mockBatches'
import type {
  Batch,
  CalibrateResult,
  ComputeBackend,
  Progress,
  StackResult,
  StorageTarget,
} from './compute/types'

export type RunStatus = 'idle' | 'calibrating' | 'stacking' | 'done' | 'error' | 'aborted'

/** OS3's own default JPEG output quality (openscan_firmware/utils/photos/stacking.py). */
const DEFAULT_JPEG_QUALITY = 90

function directoryPickerAvailable(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

function relativePathFor(batch: Batch): string {
  return `${batch.projectName}/scan${pad(batch.scanIndex, 2)}/` +
    `stacked_scan${pad(batch.scanIndex, 2)}_${pad(batch.position, 3)}.jpg`
}

interface StackingState {
  batches: Batch[]
  calibration: CalibrateResult | null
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
}

export const useStackingStore = defineStore('stacking', {
  state: (): StackingState => ({
    batches: createMockBatches(),
    calibration: null,
    results: {},
    resultUrls: {},
    status: 'idle',
    currentPosition: null,
    progress: null,
    error: null,
    storageTarget: { kind: 'memory' },
    storageFolderName: null,
    // Two-stage deletion (compute-interface.md §5.3) needs a live scan to
    // verify against — not available until Step 3a. The toggle exists so
    // the UI's shape doesn't change again then, but stays off and disabled.
    deleteOriginals: false,
    abortController: null,
  }),

  getters: {
    positions: (state) => [...state.batches.map((b) => b.position)].sort((a, b) => a - b),
    isRunning: (state) => state.status === 'calibrating' || state.status === 'stacking',
    canChooseFolder: () => directoryPickerAvailable(),
    downloadFallback: () => !directoryPickerAvailable(),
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
      } catch (error) {
        // AbortError: the user closed the picker without choosing anything.
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('Could not open the folder picker.', error)
        }
      }
    },

    async startRun() {
      if (this.isRunning) {
        return
      }
      this.reset()
      this.status = 'calibrating'
      this.abortController = new AbortController()
      const signal = this.abortController.signal

      const backend: ComputeBackend = new MockComputeBackend()
      try {
        await backend.init()

        this.calibration = await backend.calibrate(
          { batches: this.batches, numberFormat: { bitsPerChannel: 8, channels: 3 } },
          { signal, onProgress: (p) => { this.progress = p } },
        )

        this.status = 'stacking'
        for (const batch of [...this.batches].sort((a, b) => a.position - b.position)) {
          if (signal.aborted) {
            break
          }
          this.currentPosition = batch.position
          const result = await backend.stackBatch(
            {
              batch,
              transforms: this.calibration.transforms,
              tilePlan: { kind: 'untiled' },
              numberFormat: { bitsPerChannel: 8, channels: 3 },
              output: {
                relativePath: relativePathFor(batch),
                encoding: { format: 'jpeg', quality: DEFAULT_JPEG_QUALITY },
                target: this.storageTarget,
              },
            },
            { signal, onProgress: (p) => { this.progress = p } },
          )
          this.results[batch.position] = result
          if (result.delivery.kind === 'returned') {
            this.resultUrls[batch.position] = URL.createObjectURL(result.delivery.blob)
          }
        }

        this.currentPosition = null
        this.status = signal.aborted ? 'aborted' : 'done'
      } catch (error) {
        if (error instanceof Error && error.name === 'ComputeError' && (error as { code?: string }).code === 'aborted') {
          this.status = 'aborted'
        } else {
          this.status = 'error'
          this.error = error instanceof Error ? error.message : String(error)
          console.error('Stacking run failed.', error)
        }
      } finally {
        await backend.dispose()
        this.abortController = null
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
      this.results = {}
      this.resultUrls = {}
      this.status = 'idle'
      this.currentPosition = null
      this.progress = null
      this.error = null
    },
  },
})
