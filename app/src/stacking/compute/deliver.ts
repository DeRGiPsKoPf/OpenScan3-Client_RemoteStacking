/**
 * Hands an encoded result to its storage target (compute-interface.md §5.2):
 * returned in memory, written and verified through a folder handle, or
 * offered as a download. Shared by every browser backend, so "verified" —
 * what deleting originals relies on (§5.3) — means the same everywhere.
 */

// Browser globals missing from eslint.config.mjs's hand-maintained allowlist;
// declared here rather than touching the shared config.
/* global FileSystemDirectoryHandle */

import type { ComputeErrorCode, Delivery, OutputSpec } from './types'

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

/**
 * Writes `blob` at `relativePath` (may contain "/") under `root`, creating
 * intermediate directories as needed, then re-opens the file and compares it
 * byte for byte with `blob` — what makes a delivery 'verified' (spec §5.3).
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

/** Delivers `blob` per `output`; main thread only (downloads need the document). */
export async function deliver(
  blob: Blob,
  output: OutputSpec,
): Promise<{ delivery: Delivery; sha256: string | null }> {
  const target = output.target
  if (target.kind === 'memory') {
    return { delivery: { kind: 'returned', blob }, sha256: null }
  }
  if (target.kind === 'directory-handle') {
    await writeAndVerify(target.handle, output.relativePath, blob)
    // Folder targets exist only in secure contexts, so crypto.subtle does too.
    return { delivery: { kind: 'verified', relativePath: output.relativePath }, sha256: await sha256Hex(blob) }
  }
  if (target.kind === 'download') {
    triggerDownload(blob, output.relativePath.split('/').pop() ?? 'stacked.jpg')
    return { delivery: { kind: 'unverified', relativePath: output.relativePath }, sha256: null }
  }
  throw new ComputeError('unsupported', `Storage target not supported in the browser: ${target.kind}`)
}
