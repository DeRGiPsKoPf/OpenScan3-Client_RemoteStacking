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

/** Lower-case hex SHA-256 of `blob` (needs a secure context, like the folder dialog itself). */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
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

export async function rememberRoot(handle: FileSystemDirectoryHandle): Promise<void> {
  await withStore('readwrite', (store) => store.put(handle, ROOT_KEY))
}

export async function recallRoot(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const handle = await withStore<unknown>('readonly', (store) => store.get(ROOT_KEY))
    return (handle as FileSystemDirectoryHandle | undefined) ?? null
  } catch (error) {
    console.warn('Could not restore the storage folder.', error)
    return null
  }
}

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>
}

/**
 * Makes sure we may write to `handle`. Must be called before any other await
 * in a click handler: the permission prompt needs the click's user activation.
 */
export async function ensureWritePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as PermissionHandle
  if (!h.queryPermission || !h.requestPermission) {
    return true
  }
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') {
    return true
  }
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted'
}
