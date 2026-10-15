<script setup lang="ts">
import { computed, onMounted } from 'vue'
import BasePage from 'components/base/BasePage.vue'
import BaseButtonPrimary from 'components/base/BaseButtonPrimary.vue'
import StackingResultCard from 'components/stacking/StackingResultCard.vue'
import { useProjectsStore } from 'src/stores/projects'
import { DEMO_PROJECT, useStackingStore } from 'src/stacking/store'

// Step 3a: picks a real OS3 scan and stacks it, live while it is still
// capturing. Computing is still the mock backend (placeholder images) until
// Step 4. See compute-interface.md for the interface and ROADMAP.md for the plan.

const store = useStackingStore()
const projectsStore = useProjectsStore()

const projectOptions = computed(() => {
  const options = projectsStore.projects
    .map((project) => ({ label: project.name, value: project.name }))
    .sort((a, b) => a.label.localeCompare(b.label))
  if (import.meta.env.DEV) {
    options.unshift({ label: 'Demo data (no scanner needed)', value: DEMO_PROJECT })
  }
  return options
})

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
      <q-banner class="bg-blue-1 text-blue-10" rounded>
        Preview: scans are read from the scanner for real, but stacking is
        still simulated — every result is a placeholder image.
      </q-banner>

      <q-card flat bordered>
        <q-card-section>
          <div class="text-subtitle1 q-mb-sm">Scan</div>
          <div class="row q-col-gutter-sm">
            <q-select
              class="col-12 col-sm-6"
              outlined
              dense
              emit-value
              map-options
              label="Project"
              :options="projectOptions"
              :model-value="store.selectedProject"
              :loading="projectsStore.loading"
              :disable="store.isRunning"
              @update:model-value="onProjectChange"
            />
            <q-select
              v-if="!store.isDemo"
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
          <div v-if="projectsStore.error" class="text-body2 text-negative q-mt-sm">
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
          <div class="text-subtitle1 q-mb-sm">Storage target</div>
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

        <q-card-section>
          <q-toggle
            v-model="store.deleteOriginals"
            disable
            label="Delete originals from the Pi once verified"
          />
          <div class="text-caption text-grey-7">
            Stays off while results are simulated — originals are never
            deleted for a placeholder.
          </div>
        </q-card-section>
      </q-card>

      <q-card flat bordered>
        <q-card-section class="row items-center q-gutter-md">
          <BaseButtonPrimary
            v-if="store.canContinue"
            label="Continue"
            icon="play_arrow"
            @click="store.startRun('continue')"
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
            v-if="store.canContinue"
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
        <q-card-section v-if="store.resumedCount || store.invalidatedCount" class="q-pt-none">
          <div class="text-caption text-grey-8">
            Continued an earlier run from the folder: {{ store.resumedCount }}
            positions already done.
            <span v-if="store.invalidatedCount" class="text-orange-9">
              {{ store.invalidatedCount === 1 ? '1 saved result was' : `${store.invalidatedCount} saved results were` }}
              missing or changed and {{ store.invalidatedCount === 1 ? 'is' : 'are' }} stacked again.
            </span>
          </div>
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
