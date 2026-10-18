/**
 * Orchestrator-side file access for the `directory-handle` storage target
 * (compute-interface.md §5): paths, reading files back, hashing, and keeping
 * the chosen folder across page reloads.
 *
 * Backends write results; the orchestrator writes the calibration record and
 * the run file, and re-reads results to record their length and hash. That
 * re-read goes through the handle (a fresh read from disk, not a cached
 * buffer), which is what makes a result resumable — and later deletable.
 */

// Browser globals missing from eslint.config.mjs's hand-maintained allowlist;
// declared here rather than touching the shared config.
/* global FileSystemDirectoryHandle, FileSystemFileHandle, DOMException, IDBDatabase, IDBObjectStore, IDBRequest, PermissionState, indexedDB */

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

/** Spec §5.1: characters Windows/macOS don't allow in names (and control characters) become "_". */
export function sanitizeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
}

export function scanDir(projectName: string, scanIndex: number): string {
  return `${sanitizeName(projectName)}/scan${pad(scanIndex, 2)}`
}

export function resultPath(projectName: string, scanIndex: number, position: number): string {
  return `${scanDir(projectName, scanIndex)}/stacked_scan${pad(scanIndex, 2)}_${pad(position, 3)}.jpg`
}

export function calibrationPath(projectName: string, scanIndex: number): string {
  return `${scanDir(projectName, scanIndex)}/calibration_scan${pad(scanIndex, 2)}.json`
}

export function runFilePath(projectName: string, scanIndex: number): string {
  return `${scanDir(projectName, scanIndex)}/stacking_run_scan${pad(scanIndex, 2)}.json`
}

async function resolveParent(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  create: boolean,
): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
  const parts = relativePath.split('/').filter(Boolean)
  const name = parts.pop()
  if (!name) {
    throw new Error(`Empty relative path: "${relativePath}"`)
  }
  let dir = root
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create })
  }
  return { dir, name }
}

/** The file at `relativePath`, freshly read from disk, or null if it doesn't exist. */
export async function readFile(root: FileSystemDirectoryHandle, relativePath: string): Promise<File | null> {
  try {
    const { dir, name } = await resolveParent(root, relativePath, false)
    const handle: FileSystemFileHandle = await dir.getFileHandle(name)
    return await handle.getFile()
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')) {
      return null
    }
    throw error
  }
}

export async function writeFile(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  data: Blob | string,
): Promise<void> {
  const { dir, name } = await resolveParent(root, relativePath, true)
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(data)
  await writable.close()
}

export async function readJson<T>(root: FileSystemDirectoryHandle, relativePath: string): Promise<T | null> {
  const file = await readFile(root, relativePath)
  if (!file) {
    return null
  }
  try {
    return JSON.parse(await file.text()) as T
  } catch {
    // A half-written or hand-edited file: treat as absent rather than abort the run.
    console.warn(`Ignoring unreadable ${relativePath}.`)
    return null
  }
}

export function writeJson(root: FileSystemDirectoryHandle, relativePath: string, value: unknown): Promise<void> {
  return writeFile(root, relativePath, `${JSON.stringify(value, null, 2)}\n`)
}

/**
 * writeJson(), then a fresh read through the handle that must give back the
 * identical text — stage 1 of the two-stage deletion for files the
 * orchestrator writes itself (spec §5.3). Throws if it doesn't.
 */
export async function writeJsonVerified(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  value: unknown,
): Promise<void> {
  const text = `${JSON.stringify(value, null, 2)}\n`
  await writeFile(root, relativePath, text)
  const file = await readFile(root, relativePath)
  if (!file || (await file.text()) !== text) {
    throw new Error(`${relativePath} reads back differently right after writing it.`)
  }
}

/** Lower-case hex SHA-256 of `blob` (needs a secure context, like the folder dialog itself). */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// --- Notes about earlier runs ---------------------------------------------------
// One small note per scan in localStorage for folder-backed runs: how far the
// last run got, into which folder, and how it ended. The folder's run file is
// the real record, but it can't be read before the user grants access again
// (after a reload), so these notes are what the page shows and offers to
// continue from. A note still "running" when the page loads means the tab
// was closed or crashed mid-run.

export type RunNoteState =
  | 'running'
  /** Was running when the tab went away; the user has seen and dismissed the offer. */
  | 'interrupted'
  | 'aborted'
  | 'error'
  | 'done'

export interface RunNote {
  readonly project: string
  /** null for the demo data. */
  readonly scanIndex: number | null
  readonly stacked: number
  readonly total: number
  readonly folderName: string
  /** Where the photos came from; a local Source has to be chosen again before continuing. */
  readonly source?: 'scanner' | 'local'
  readonly state: RunNoteState
  /** ISO 8601. */
  readonly updatedAt: string
}

const RUN_NOTES_KEY = 'os3-stacking.runNotes'
/** Enough history for anyone's recent scans; older notes are dropped. */
const MAX_RUN_NOTES = 50

export function runNoteKey(project: string, scanIndex: number | null): string {
  return `${project}::${scanIndex ?? '-'}`
}

export function loadRunNotes(): Record<string, RunNote> {
  try {
    const raw = localStorage.getItem(RUN_NOTES_KEY)
    return raw ? (JSON.parse(raw) as Record<string, RunNote>) : {}
  } catch {
    return {}
  }
}

/** Stores `note` and returns all notes as now stored. */
export function saveRunNote(note: RunNote): Record<string, RunNote> {
  const notes = { ...loadRunNotes(), [runNoteKey(note.project, note.scanIndex)]: note }
  const kept = Object.fromEntries(
    Object.entries(notes)
      .sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))
      .slice(0, MAX_RUN_NOTES),
  )
  try {
    localStorage.setItem(RUN_NOTES_KEY, JSON.stringify(kept))
  } catch {
    // Storage blocked or full: the notes are a convenience only.
  }
  return kept
}

// --- Remembering the chosen folder ------------------------------------------
// Directory handles survive in IndexedDB (they're structured-cloneable), so a
// reload doesn't need another folder dialog — only a permission prompt, which
// the browser shows on the next Start click.

const DB_NAME = 'os3-stacking'
const STORE = 'handles'
const ROOT_KEY = 'storageRoot'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  })
}

async function withStore<T>(mode: 'readonly' | 'readwrite', run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
    })
  } finally {
    db.close()
  }
}

/** The Source folder (local photos) is remembered separately from the Target. */
const SOURCE_KEY = 'sourceRoot'

async function rememberHandle(key: string, handle: FileSystemDirectoryHandle): Promise<void> {
  await withStore('readwrite', (store) => store.put(handle, key))
}

async function recallHandle(key: string): Promise<FileSystemDirectoryHandle | null> {
  try {
    const handle = await withStore<unknown>('readonly', (store) => store.get(key))
    return (handle as FileSystemDirectoryHandle | undefined) ?? null
  } catch (error) {
    console.warn('Could not restore a remembered folder.', error)
    return null
  }
}

export const rememberRoot = (handle: FileSystemDirectoryHandle) => rememberHandle(ROOT_KEY, handle)
export const recallRoot = () => recallHandle(ROOT_KEY)
export const rememberSourceRoot = (handle: FileSystemDirectoryHandle) => rememberHandle(SOURCE_KEY, handle)
export const recallSourceRoot = () => recallHandle(SOURCE_KEY)

type AccessMode = 'read' | 'readwrite'

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?: (options: { mode: AccessMode }) => Promise<PermissionState>
  requestPermission?: (options: { mode: AccessMode }) => Promise<PermissionState>
}

/**
 * Makes sure we may access `handle`. Asking needs the click's user activation,
 * which a permission prompt uses up: two prompts can't follow one click. So
 * this returns 'needs-click' instead of throwing when the browser refuses to
 * ask, and the caller can ask the user to click once more.
 */
export async function ensurePermission(
  handle: FileSystemDirectoryHandle,
  mode: AccessMode,
): Promise<'granted' | 'denied' | 'needs-click'> {
  const h = handle as PermissionHandle
  if (!h.queryPermission || !h.requestPermission) {
    return 'granted'
  }
  if ((await h.queryPermission({ mode })) === 'granted') {
    return 'granted'
  }
  try {
    return (await h.requestPermission({ mode })) === 'granted' ? 'granted' : 'denied'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') {
      return 'needs-click'
    }
    throw error
  }
}

export async function ensureWritePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  return (await ensurePermission(handle, 'readwrite')) === 'granted'
}

/** Async iteration over a directory's entries; not in every TypeScript DOM lib yet. */
type IterableDirectory = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>
}

/**
 * All files below `dir` whose name `accept`s, up to two folder levels down
 * (a scan folder, or a project folder with scanXX subfolders). OS3's own
 * `stacked` output folders are skipped. Returns File snapshots; their bytes
 * are only read when a position is stacked.
 */
export async function collectFiles(
  dir: FileSystemDirectoryHandle,
  accept: (name: string) => boolean,
  depth = 2,
): Promise<File[]> {
  const files: File[] = []
  for await (const entry of (dir as IterableDirectory).values()) {
    if (entry.kind === 'file') {
      if (accept(entry.name)) {
        files.push(await (entry as FileSystemFileHandle).getFile())
      }
    } else if (depth > 0 && entry.name !== 'stacked') {
      files.push(...await collectFiles(entry as FileSystemDirectoryHandle, accept, depth - 1))
    }
  }
  return files
}
