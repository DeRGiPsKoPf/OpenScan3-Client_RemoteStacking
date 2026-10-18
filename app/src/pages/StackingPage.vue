<script setup lang="ts">
// Browser globals missing from eslint.config.mjs's hand-maintained allowlist.
/* global HTMLInputElement */
import { computed, onMounted, ref } from 'vue'
import BasePage from 'components/base/BasePage.vue'
import BaseButtonPrimary from 'components/base/BaseButtonPrimary.vue'
import StackingResultCard from 'components/stacking/StackingResultCard.vue'
import { useProjectsStore } from 'src/stores/projects'
import { DEMO_PROJECT, useStackingStore } from 'src/stacking/store'

// Picks a real OS3 scan (or a local folder of its photos) and stacks it, live
// while it is still capturing, with OS3's algorithm in the browser (Pyodide).
// See compute-interface.md for the interface and ROADMAP.md for the plan.

/** Placeholder results instead of real stacking: offered in dev builds only. */
const showBackendSwitch = import.meta.env.DEV

const store = useStackingStore()
const projectsStore = useProjectsStore()

const projectOptions = computed(() => {
  const options = projectsStore.projects
    .map((project) => ({ label: project.name, value: project.name }))
    .sort((a, b) => a.label.localeCompare(b.label))
  if (import.meta.env.DEV) {
    options.unshift({ label: 'Demo data (no scanner needed)', value: DEMO_PROJECT })
  }
  options.push({ label: 'Local folder on this computer…', value: LOCAL_SOURCE })
  return options
})

/** Pseudo project entry for a Source folder on this computer instead of the scanner. */
const LOCAL_SOURCE = '__local_source__'

const sourceFolderInput = ref<HTMLInputElement | null>(null)

const projectModel = computed(() => (store.isLocal ? LOCAL_SOURCE : store.selectedProject))

const localScanOptions = computed(() =>
  store.localScanIndexes.map((index) => ({ label: `Scan ${index}`, value: index })),
)

async function chooseSourceFolder() {
  // The folder dialog where the browser has it; a plain folder input otherwise.
  if (!(await store.chooseSourceFolder())) {
    sourceFolderInput.value?.click()
  }
}

const deletionLockReason = computed(() => {
  if (store.effectiveBackend === 'mock') {
    return 'Stays off while results are simulated — originals are never deleted for a placeholder.'
  }
  if (store.storageTarget.kind !== 'directory-handle') {
    return 'Needs a Target folder: only results saved there can be checked before deleting.'
  }
  return 'Not available yet: deleting originals is still being tested on a scanner.'
})

// Deleting originals can't be undone: switching it on needs an explicit confirmation.
const confirmDeleteOpen = ref(false)

function onDeleteToggle(enabled: boolean) {
  if (enabled) {
    confirmDeleteOpen.value = true
  } else {
    store.deleteOriginals = false
  }
}

function confirmDelete() {
  store.deleteOriginals = true
  confirmDeleteOpen.value = false
}

function onSourceFolderPicked(event: Event) {
  const input = event.target as HTMLInputElement
  store.setLocalSource(Array.from(input.files ?? []))
  // Allow picking the same folder again (e.g. after adding photos to it).
  input.value = ''
}

const scanOptions = computed(() => {
  const project = store.selectedProject ? projectsStore.getProjectByName(store.selectedProject) : undefined
  return Object.values(project?.scans ?? {})
    .sort((a, b) => a.index - b.index)
    .map((scan) => {
      const stacks = scan.settings?.focus_stacks ?? 1
      return {
        label: `Scan ${scan.index} · ${scan.status ?? 'unknown'} · ` +
          (stacks > 1 ? `${stacks} focus steps` : 'no focus stacking'),
        value: scan.index,
        disable: stacks < 2,
      }
    })
})

async function onProjectChange(projectName: string | null) {
  if (projectName === LOCAL_SOURCE) {
    store.useLocalSource()
    return
  }
  await store.selectScan(projectName, null)
  // Preselect the newest stackable scan — usually the one just started.
  const newest = [...scanOptions.value].reverse().find((option) => !option.disable)
  if (newest && projectName !== DEMO_PROJECT) {
    await store.selectScan(projectName, newest.value)
  }
}

function onScanChange(scanIndex: number | null) {
  void store.selectScan(store.selectedProject, scanIndex)
}

const interruptedScanLabel = computed(() => {
  const index = store.interruptedRun?.scanIndex
  return index === null || index === undefined ? '' : `, scan ${index},`
})

// The selected scan's earlier folder-backed run, while nothing runs in this tab.
const previousRun = computed(() =>
  store.isRunning || store.status !== 'idle' ? null : store.previousRun,
)

/** Continue from the folder: only an unfinished run, and only with its own folder chosen. */
const canContinueFromFolder = computed(() =>
  previousRun.value !== null && previousRun.value.state !== 'done' && store.previousRunFolderMatches,
)

const previousRunText = computed(() => {
  const note = previousRun.value
  if (!note) return ''
  const when = new Date(note.updatedAt).toLocaleString()
  const progress = `${note.stacked} of ${note.total} positions`
  const how = {
    running: `stopped unexpectedly (tab closed or reloaded) after ${progress}`,
    interrupted: `stopped unexpectedly (tab closed or reloaded) after ${progress}`,
    aborted: `was aborted after ${progress}`,
    error: `failed after ${progress}`,
    done: `finished all ${note.stacked} positions`,
  }[note.state]
  return `Last run ${how} (${when}, folder "${note.folderName}").`
})

const otherFolderText = computed(() => {
  const note = previousRun.value
  if (!note || note.state === 'done' || store.previousRunFolderMatches) return ''
  return `To continue, choose the folder "${note.folderName}" again — with ` +
    (store.storageTarget.kind === 'directory-handle' ? 'this folder' : 'no folder') +
    ' the run starts from scratch.'
})

onMounted(() => {
  void projectsStore.fetchProjects()
  void store.restoreStorageFolder()
})

const progressLabel = computed(() => {
  if (!store.progress) return ''
  const { phase, done, total } = store.progress
  return `${phase} (${done}/${total})`
})

const progressFraction = computed(() => {
  if (!store.progress || store.progress.total === 0) return 0
  return store.progress.done / store.progress.total
})

const statusText = computed(() => {
  switch (store.status) {
    case 'idle': return 'Not started'
    case 'preparing': return store.effectiveBackend === 'mock'
      ? 'Starting…'
      : 'Loading the stacking engine (Python in the browser) — a few seconds…'
    case 'calibrating': return 'Calibrating…'
    case 'stacking': return `Stacking position ${store.currentPosition ?? '?'}…`
    case 'waiting': return store.calibration
      ? 'Up to date — waiting for the scan to capture the next position…'
      : 'Waiting for the first complete positions to calibrate from…'
    case 'done': return 'Done'
    case 'aborted': return 'Aborted'
    case 'error': return `Error: ${store.error ?? 'unknown'}`
    default: return ''
  }
})

function downloadResult(position: number) {
  const url = store.resultUrls[position]
  if (!url) return
  const link = document.createElement('a')
  link.href = url
  link.download = `stacked_position_${String(position).padStart(3, '0')}.jpg`
  document.body.appendChild(link)
  link.click()
  link.remove()
}
</script>

<template>
  <BasePage class="stacking-page" content-class="stacking-page__content">
    <div class="q-gutter-md">
      <q-banner v-if="store.effectiveBackend === 'mock'" class="bg-blue-1 text-blue-10" rounded>
        Simulated stacking: every result is a placeholder image
        {{ store.isDemo ? '(demo data has no real photos)' : '(switched on below, dev builds only)' }}.
      </q-banner>

      <q-banner
        v-if="store.interruptedRun && !store.isRunning"
        class="bg-orange-1 text-orange-10"
        rounded
      >
        <template #avatar>
          <q-icon name="history" color="orange-9" />
        </template>
        The last run of <strong>{{ store.interruptedRun.project }}</strong>{{ interruptedScanLabel }}
        stopped unexpectedly after {{ store.interruptedRun.stacked }} of
        {{ store.interruptedRun.total }} positions. Continue where it left off?
        <div v-if="store.notice" class="text-weight-medium q-mt-xs">{{ store.notice }}</div>
        <template #action>
          <q-btn flat label="Dismiss" @click="store.dismissInterruptedRun()" />
          <BaseButtonPrimary
            label="Continue"
            icon="play_arrow"
            @click="store.continueInterruptedRun()"
          />
        </template>
      </q-banner>

      <q-card flat bordered>
        <q-card-section>
          <div class="text-subtitle1 q-mb-sm">Source</div>
          <div class="row q-col-gutter-sm">
            <q-select
              class="col-12 col-sm-6"
              outlined
              dense
              emit-value
              map-options
              label="Project"
              :options="projectOptions"
              :model-value="projectModel"
              :loading="projectsStore.loading"
              :disable="store.isRunning"
              @update:model-value="onProjectChange"
            />
            <div v-if="store.isLocal" class="col-12 col-sm-6 row items-center q-gutter-sm no-wrap">
              <!-- A plain folder input: works in every browser, no folder API or HTTPS needed. -->
              <input
                ref="sourceFolderInput"
                type="file"
                webkitdirectory
                multiple
                class="hidden"
                @change="onSourceFolderPicked"
              />
              <BaseButtonPrimary
                label="Choose source folder…"
                icon="folder_open"
                :disable="store.isRunning"
                :loading="store.localSourceLoading"
                @click="chooseSourceFolder"
              />
              <q-select
                v-if="store.localScanIndexes.length > 1"
                class="col"
                outlined
                dense
                emit-value
                map-options
                label="Scan"
                :options="localScanOptions"
                :model-value="store.selectedScanIndex"
                :disable="store.isRunning"
                @update:model-value="store.selectLocalScan"
              />
            </div>
            <q-select
              v-else-if="!store.isDemo"
              class="col-12 col-sm-6"
              outlined
              dense
              emit-value
              map-options
              label="Scan"
              :options="scanOptions"
              :model-value="store.selectedScanIndex"
              :disable="store.isRunning || !store.selectedProject"
              @update:model-value="onScanChange"
            />
          </div>
          <div v-if="store.isLocal" class="text-body2 text-grey-8 q-mt-sm">
            <template v-if="!store.localSourceName">
              Choose a folder with photos downloaded from the scanner
              (file names like <code>scan01_004_fs02.jpg</code>).
            </template>
            <template v-else-if="store.localPhotoCount === 0">
              <span class="text-orange-9">
                No scanner photos found in "{{ store.localSourceName }}"
                (expected names like <code>scan01_004_fs02.jpg</code>).
              </span>
            </template>
            <template v-else>
              Source: <strong>{{ store.localSourceName }}</strong>
              · {{ store.batches.length }} complete positions
              · {{ store.batches[0]?.images.length ?? 0 }} focus steps
              <span v-if="store.incompletePositions.length" class="text-orange-9">
                · {{ store.incompletePositions.length }} incomplete, skipped
              </span>
            </template>
          </div>
          <div v-else-if="projectsStore.error" class="text-body2 text-negative q-mt-sm">
            {{ projectsStore.error }} — is the scanner reachable?
          </div>
          <div v-else-if="store.scan" class="text-body2 text-grey-8 q-mt-sm">
            {{ store.batches.length }} complete positions
            <span v-if="store.incompletePositions.length">
              · {{ store.incompletePositions.length }} still capturing
            </span>
            <q-badge v-if="store.live" color="positive" class="q-ml-sm">live</q-badge>
          </div>
          <div v-if="store.os3StackingPending" class="text-body2 text-orange-9 q-mt-sm">
            The scanner will also run its own focus stacking for this scan
            afterwards. That is fine, but originals can't be deleted from here
            until it has finished.
          </div>
        </q-card-section>
      </q-card>

      <q-card flat bordered>
        <q-card-section>
          <div class="text-subtitle1 q-mb-sm">Target</div>
          <div class="row items-center q-gutter-sm">
            <BaseButtonPrimary
              v-if="store.canChooseFolder"
              label="Choose folder…"
              icon="folder_open"
              :disable="store.isRunning"
              @click="store.chooseStorageFolder()"
            />
            <div v-if="store.storageFolderName" class="text-body2">
              Saving to: <strong>{{ store.storageFolderName }}</strong>
            </div>
            <div v-else-if="store.insecureContext" class="text-body2 text-orange-9">
              Saving to a folder needs a secure connection (HTTPS, or this page
              opened as localhost).
            </div>
            <div v-else-if="store.downloadFallback && store.braveBrowser" class="text-body2 text-orange-9">
              Brave has saving to a folder switched off. To use it, open
              <code>brave://flags/#file-system-access-api</code>, enable it and
              restart Brave.
            </div>
            <div v-else-if="store.downloadFallback" class="text-body2 text-orange-9">
              This browser can't save to a folder (Chrome or Edge can).
            </div>
            <div v-else class="text-body2 text-grey-7">
              No folder chosen yet — results will only be shown here, not saved.
            </div>
          </div>
          <q-toggle
            v-if="store.downloadFallback"
            class="q-mt-sm"
            :model-value="store.downloadEach"
            :disable="store.isRunning"
            label="Download every result as soon as it's done"
            @update:model-value="store.setDownloadEach"
          />
          <div v-if="store.downloadFallback && !store.downloadEach" class="text-caption text-grey-7">
            Otherwise results stay in this tab; download them one by one below.
          </div>
        </q-card-section>

        <q-separator />

        <q-card-section v-if="store.isLocal">
          <div class="text-caption text-grey-7">
            The photos come from a folder on this computer — they are only
            read, never changed or deleted.
          </div>
        </q-card-section>
        <q-card-section v-else>
          <q-toggle
            :model-value="store.deleteOriginals"
            :disable="!store.deletionAvailable || store.isRunning"
            color="negative"
            label="Delete originals from the Pi once verified"
            @update:model-value="onDeleteToggle"
          />
          <div v-if="!store.deletionAvailable" class="text-caption text-grey-7">
            {{ deletionLockReason }}
          </div>
          <div v-else-if="store.deleteOriginals" class="text-caption text-negative">
            On: each position's original photos are deleted from the scanner
            once its result has been saved and checked in the Target folder.
          </div>
        </q-card-section>
      </q-card>

      <q-dialog v-model="confirmDeleteOpen" persistent>
        <q-card style="max-width: 460px">
          <q-card-section class="row items-center no-wrap q-gutter-sm">
            <q-icon name="warning" color="negative" size="32px" />
            <div class="text-h6">Delete originals from the scanner?</div>
          </q-card-section>
          <q-card-section class="q-pt-none text-body2">
            After each position is stacked and its result has been saved and
            re-read from the Target folder, that position's original photos
            are <strong>deleted from the scanner for good</strong>. They can't
            be restored — not from the scanner, not from here.
            <br /><br />
            Only the stacked results in the Target folder remain. Keep this
            off if you might want to stack again later, with other settings or
            another program.
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat label="Cancel" v-close-popup />
            <q-btn
              unelevated
              color="negative"
              icon="delete_forever"
              label="Delete originals"
              @click="confirmDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-card flat bordered>
        <q-card-section class="row items-center q-gutter-md">
          <BaseButtonPrimary
            v-if="store.canContinue"
            label="Continue"
            icon="play_arrow"
            @click="store.startRun('continue')"
          />
          <BaseButtonPrimary
            v-else-if="canContinueFromFolder"
            label="Continue"
            icon="play_arrow"
            @click="store.startRun('start')"
          />
          <BaseButtonPrimary
            v-else
            label="Start"
            icon="play_arrow"
            :disable="store.isRunning || !store.hasSelection"
            :loading="store.isRunning && store.status !== 'waiting'"
            @click="store.startRun()"
          />
          <q-btn
            v-if="store.canContinue || canContinueFromFolder"
            flat
            label="Start over"
            icon="restart_alt"
            @click="store.startRun('restart')"
          />
          <q-btn
            v-if="store.isRunning"
            flat
            color="negative"
            label="Abort"
            icon="stop"
            @click="store.abortRun()"
          />
          <div class="col text-body2">{{ statusText }}</div>
          <q-toggle
            v-if="showBackendSwitch && !store.isDemo"
            dense
            :model-value="store.backendKind === 'mock'"
            :disable="store.isRunning"
            label="Simulate (dev)"
            @update:model-value="(on: boolean) => store.setBackendKind(on ? 'mock' : 'pyodide')"
          />
        </q-card-section>
        <q-linear-progress
          v-if="store.isRunning && store.status !== 'waiting'"
          :value="progressFraction"
          color="primary"
          size="8px"
        />
        <q-card-section v-if="store.isRunning && store.progress" class="q-pt-none">
          <div class="text-caption text-grey-7">{{ progressLabel }}</div>
        </q-card-section>
        <q-card-section v-if="store.notice && !store.interruptedRun" class="q-pt-none">
          <div class="text-caption text-orange-9">{{ store.notice }}</div>
        </q-card-section>
        <q-card-section v-if="previousRun" class="q-pt-none">
          <div class="text-caption text-grey-8">{{ previousRunText }}</div>
          <div v-if="otherFolderText" class="text-caption text-orange-9">{{ otherFolderText }}</div>
        </q-card-section>
        <q-card-section
          v-if="store.resumedCount || store.invalidatedCount || store.lostPositions.length"
          class="q-pt-none"
        >
          <div class="text-caption text-grey-8">
            Continued an earlier run from the folder: {{ store.resumedCount }}
            positions already done.
            <span v-if="store.invalidatedCount" class="text-orange-9">
              {{ store.invalidatedCount === 1 ? '1 saved result was' : `${store.invalidatedCount} saved results were` }}
              missing or changed and {{ store.invalidatedCount === 1 ? 'is' : 'are' }} stacked again.
            </span>
          </div>
          <div v-if="store.lostPositions.length" class="text-caption text-negative">
            The saved {{ store.lostPositions.length === 1 ? 'result' : 'results' }} of
            {{ store.lostPositions.length === 1 ? 'position' : 'positions' }}
            {{ store.lostPositions.join(', ') }} went missing or changed after
            {{ store.lostPositions.length === 1 ? 'its' : 'their' }} originals were
            deleted from the scanner — {{ store.lostPositions.length === 1 ? 'it' : 'they' }}
            can't be stacked again.
          </div>
        </q-card-section>
        <q-card-section v-if="store.deletedPositions.length || store.deletionNotice" class="q-pt-none">
          <div v-if="store.deletedPositions.length" class="text-caption text-grey-8">
            Originals deleted from the scanner for {{ store.deletedPositions.length }}
            {{ store.deletedPositions.length === 1 ? 'position' : 'positions' }}.
          </div>
          <div v-if="store.deletionNotice" class="text-caption text-orange-9">{{ store.deletionNotice }}</div>
        </q-card-section>
      </q-card>

      <q-card flat bordered>
        <q-card-section>
          <div class="text-subtitle1 q-mb-sm">
            Positions ({{ store.positions.length }})
          </div>
          <div class="row q-gutter-sm">
            <StackingResultCard
              v-for="position in store.positions"
              :key="position"
              :position="position"
              :result="store.results[position]"
              :preview-url="store.resultUrls[position]"
              :is-current="store.currentPosition === position"
              :originals-deleted="store.deletedPositions.includes(position)"
              @download="downloadResult"
            />
          </div>
        </q-card-section>
      </q-card>
    </div>
  </BasePage>
</template>

<style scoped>
.stacking-page__content {
  max-width: 900px;
}
</style>
