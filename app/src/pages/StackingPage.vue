<script setup lang="ts">
import { computed } from 'vue'
import BasePage from 'components/base/BasePage.vue'
import BaseButtonPrimary from 'components/base/BaseButtonPrimary.vue'
import StackingResultCard from 'components/stacking/StackingResultCard.vue'
import { useStackingStore } from 'src/stacking/store'

// Step 3: this tab runs entirely against the mock compute backend and a
// fixed set of made-up batches (src/stacking/mockBatches.ts) — there is no
// live scan hookup yet (that's Step 3a: OS3 WebSocket progress, two-stage
// deletion, beforeunload). See compute-interface.md for the interface this
// exercises and ROADMAP.md for the overall plan.

const store = useStackingStore()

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
        Step 3 preview: this tab runs against mock data and a mock compute
        path, not a real scan. Live hookup to OS3 comes in Step 3a.
      </q-banner>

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
            <div v-else-if="store.downloadFallback" class="text-body2 text-orange-9">
              Your browser has no folder-access API — results download individually instead.
            </div>
            <div v-else class="text-body2 text-grey-7">
              No folder chosen yet — results will only be shown here, not saved.
            </div>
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
            Needs a live scan to verify against — available from Step 3a on.
          </div>
        </q-card-section>
      </q-card>

      <q-card flat bordered>
        <q-card-section class="row items-center q-gutter-md">
          <BaseButtonPrimary
            label="Start"
            icon="play_arrow"
            :disable="store.isRunning"
            :loading="store.isRunning"
            @click="store.startRun()"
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
          v-if="store.isRunning"
          :value="progressFraction"
          color="primary"
          size="8px"
        />
        <q-card-section v-if="store.isRunning" class="q-pt-none">
          <div class="text-caption text-grey-7">{{ progressLabel }}</div>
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
