<script setup lang="ts">
import { computed } from 'vue'
import type { StackResult } from 'src/stacking/compute/types'

const props = defineProps<{
  position: number
  result?: StackResult
  previewUrl?: string
  isCurrent: boolean
  /** The position's original photos were deleted on the Pi after its result was verified. */
  originalsDeleted?: boolean
}>()

const emit = defineEmits<{ download: [position: number] }>()

const statusLabel = computed(() => {
  if (props.result) {
    return props.result.delivery.kind === 'returned'
      ? 'Done (not saved to disk)'
      : props.result.delivery.kind === 'verified'
        ? (props.originalsDeleted ? 'Saved · originals deleted' : 'Saved')
        : 'Downloaded'
  }
  return props.isCurrent ? 'Working…' : 'Pending'
})

const statusColor = computed(() => {
  if (props.result) return 'positive'
  return props.isCurrent ? 'primary' : 'grey-6'
})
</script>

<template>
  <q-card flat bordered class="result-card">
    <div class="result-card__preview">
      <img v-if="previewUrl" :src="previewUrl" :alt="`Stacked result, position ${position}`" />
      <q-icon v-else-if="isCurrent" name="autorenew" size="32px" class="rotating" />
      <q-icon v-else name="hourglass_empty" size="32px" color="grey-5" />
    </div>
    <q-card-section class="q-pa-sm">
      <div class="row items-center no-wrap">
        <div class="col">
          <div class="text-caption">Position {{ String(position).padStart(3, '0') }}</div>
          <div class="text-caption" :class="`text-${statusColor}`">{{ statusLabel }}</div>
        </div>
        <q-btn
          v-if="result?.delivery.kind === 'returned'"
          flat
          dense
          round
          icon="download"
          size="sm"
          @click="emit('download', position)"
        >
          <q-tooltip>Download</q-tooltip>
        </q-btn>
      </div>
    </q-card-section>
  </q-card>
</template>

<style scoped>
.result-card {
  width: 160px;
}

.result-card__preview {
  height: 110px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.04);
}

.result-card__preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.rotating {
  animation: spin 1.2s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
