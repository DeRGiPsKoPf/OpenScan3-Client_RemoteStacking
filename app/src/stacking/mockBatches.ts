/**
 * Self-contained mock project data for Step 3: the Stacking tab's UI,
 * progress reporting and result handling are built and demonstrated against
 * this instead of a live OS3 scan. Real batch discovery (via OS3's REST API
 * and WebSocket progress) is Step 3a's job, not this one's.
 */

import type { Batch, StackImage } from './compute/types'

export const MOCK_PROJECT_NAME = 'MockProject'
export const MOCK_SCAN_INDEX = 0
export const MOCK_STACK_SIZE = 4
const MOCK_POSITIONS = [0, 1, 2, 3, 4, 5]

function makeImage(position: number, focusStep: number): StackImage {
  const photoPath = `scan${String(MOCK_SCAN_INDEX).padStart(2, '0')}_` +
    `${String(position).padStart(3, '0')}_fs${String(focusStep).padStart(2, '0')}.jpg`
  return {
    photoPath,
    focusStep,
    // No real photo exists for the mock; the mock backend never reads it.
    source: { kind: 'url', url: `mock://${photoPath}` },
    encoding: 'jpeg',
  }
}

export function createMockBatches(): Batch[] {
  return MOCK_POSITIONS.map((position) => ({
    projectName: MOCK_PROJECT_NAME,
    scanIndex: MOCK_SCAN_INDEX,
    position,
    images: Array.from({ length: MOCK_STACK_SIZE }, (_, focusStep) => makeImage(position, focusStep)),
  }))
}
