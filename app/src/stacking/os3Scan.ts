/**
 * The Stacking tab's access to OS3: scans, their photo lists and the scan
 * task that captures them — and its one write, deleting originals (spec
 * §5.3). Kept in one place so the orchestrator never builds API paths itself
 * and the touch points with OS3's API stay visible.
 */

import type { Scan, Task, TaskStatus } from 'src/generated/api'
import { apiClient, buildApiUrl, getApiSdk } from 'src/services/apiClient'

/** OS3's task type for scans (same constant the client's taskUtils uses). */
const SCAN_TASK_TYPE = 'scan_task'

/** Scan states in which more photos can still arrive. */
const ACTIVE_STATUSES: readonly TaskStatus[] = ['pending', 'running', 'paused', 'interrupted']

export function isScanActive(scan: Pick<Scan, 'status'>): boolean {
  return scan.status !== undefined && ACTIVE_STATUSES.includes(scan.status)
}

/** Photos per position; 1 (or unset) means the scan has no focus brackets to stack. */
export function stackSizeOf(scan: Scan): number {
  return scan.settings?.focus_stacks ?? 1
}

/** True if OS3's own focus stacking task for this scan is pending, running or paused (spec §5.3). */
export function hasPendingOs3Stacking(scan: Scan): boolean {
  const status = scan.stacking_task_status?.status
  return status === 'pending' || status === 'running' || status === 'paused' || status === 'interrupted'
}

export async function fetchScan(projectName: string, scanIndex: number): Promise<Scan> {
  const response = await getApiSdk().getScan({
    client: apiClient,
    path: { project_name: projectName, scan_index: scanIndex },
    throwOnError: true,
  })
  const payload = (response as { data?: unknown }).data ?? response
  return payload as Scan
}

/**
 * Deletes original photos of one scan on the Pi, for good. Only the
 * orchestrator's two-stage deletion may call this (spec §5.3). OS3 removes
 * the files, their metadata and their entries in the scan's photo list; its
 * scan task resumes by step count, not by the photos present, so deleting
 * doesn't make a paused scan capture a position again.
 */
export async function deleteScanPhotos(
  projectName: string,
  scanIndex: number,
  photoPaths: readonly string[],
): Promise<void> {
  await getApiSdk().deletePhotos({
    client: apiClient,
    path: { project_name: projectName, scan_index: scanIndex },
    query: { photo_filenames: [...photoPaths] },
    throwOnError: true,
  })
}

/** URL of one original photo as raw file (spec §4.1). */
export function photoUrl(projectName: string, scanIndex: number, photoPath: string): string {
  return buildApiUrl(
    `projects/${encodeURIComponent(projectName)}/${scanIndex}/photo` +
    `?filename=${encodeURIComponent(photoPath)}&file_only=true`,
  )
}

/**
 * The scan task capturing `projectName`/`scanIndex`. Matched by the scan's
 * own `task_id` first: tasks that first reach the client as WebSocket
 * updates carry no `run_args` (seen on OS3 v0.9), so matching by arguments
 * only works for tasks loaded over REST. Falls back to the arguments,
 * newest first if OS3 kept several.
 */
export function findScanTask(
  tasks: readonly Task[],
  projectName: string,
  scanIndex: number,
  taskId?: string | null,
): Task | null {
  if (taskId) {
    const byId = tasks.find((task) => task.id === taskId)
    if (byId) {
      return byId
    }
  }
  let newest: Task | null = null
  for (const task of tasks) {
    if (task.task_type !== SCAN_TASK_TYPE || !Array.isArray(task.run_args)) {
      continue
    }
    const args = task.run_args[0] as { project_name?: unknown; index?: unknown } | undefined
    if (args?.project_name !== projectName || args?.index !== scanIndex) {
      continue
    }
    if (!newest || (task.created_at ?? '') > (newest.created_at ?? '')) {
      newest = task
    }
  }
  return newest
}
