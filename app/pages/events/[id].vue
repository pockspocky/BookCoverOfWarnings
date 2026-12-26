<template>
  <div>
    <SkeletonBlock v-if="pending" />
    <EmptyState v-else-if="error" title="Event unavailable" :description="error" />
    <div v-else-if="record">
      <PageHeader :title="record.title" kicker="Event" :description="formatEventWhen(record.startsAt, record.endsAt)">
        <StatusBadge :label="record.status" :tone="record.status === 'active' ? 'good' : 'muted'" />
        <button v-if="auth.isAdmin" class="border border-panel-border px-3 py-1.5 text-sm" type="button" @click="showEdit = !showEdit">Edit</button>
        <button v-if="auth.isAdmin && record.status !== 'archived'" class="border border-panel-border px-3 py-1.5 text-sm" type="button" @click="askArchive">Archive</button>
        <button v-if="auth.isAdmin" class="border border-red-400 px-3 py-1.5 text-sm text-red-300" type="button" @click="askDelete">Delete</button>
      </PageHeader>
      <form v-if="auth.isAdmin && showEdit" class="mb-6 border border-panel-border bg-panel p-4" @submit.prevent="askSave">
        <h2 class="mb-3 font-semibold">Edit event</h2>
        <EventEditor v-model="form" :students="students" :groups="groups" />
        <p v-if="editError" class="mt-3 text-sm text-red-300">{{ editError }}</p>
        <button class="mt-3 bg-accent px-3 py-1.5 text-sm text-accent-fg" type="submit">Save version</button>
      </form>
      <div class="grid gap-6 lg:grid-cols-3">
        <div class="space-y-6 lg:col-span-2">
          <section class="border border-panel-border bg-panel p-4">
            <h2 class="mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Motivation</h2>
            <MarkdownView :source="record.motivation" />
          </section>
          <section class="border border-panel-border bg-panel p-4">
            <h2 class="mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Description</h2>
            <MarkdownView :source="record.description" />
          </section>
          <section class="border border-panel-border bg-panel p-4">
            <h2 class="mb-3 text-sm font-semibold uppercase tracking-wider text-ink-400">Script</h2>
            <ol v-if="record.script.length" class="space-y-3">
              <li v-for="(step, index) in record.script" :key="step.id" class="border border-panel-border p-3 text-sm">
                <p class="mono-meta mb-1 uppercase">{{ index + 1 }} · {{ step.kind }}</p>
                <p v-if="step.kind === 'dialogue'"><span class="font-semibold">{{ participantName(step.speakerParticipantId) }}:</span> {{ step.line }}</p>
                <p v-else>
                  <span v-if="step.actorParticipantId" class="font-semibold">{{ participantName(step.actorParticipantId) }} · </span>{{ step.text }}
                </p>
              </li>
            </ol>
            <p v-else class="text-sm text-ink-400">No script has been written for this event.</p>
          </section>
        </div>
        <aside class="space-y-4">
          <section class="border border-panel-border bg-panel p-4">
            <h2 class="mb-3 text-sm font-semibold uppercase tracking-wider text-ink-400">Participants</h2>
            <ul v-if="record.participants.length" class="space-y-2 text-sm">
              <li v-for="participant in record.participants" :key="participant.id">
                <NuxtLink v-if="participant.kind === 'student' && participant.studentId" :to="`/students/${participant.studentId}`" class="text-accent">{{ participant.displayName }}</NuxtLink>
                <NuxtLink v-else-if="participant.kind === 'group' && participant.groupId" :to="`/groups/${participant.groupId}`" class="text-accent">{{ participant.displayName }}</NuxtLink>
                <span v-else>{{ participant.displayName }}</span>
                <span v-if="participant.role" class="text-ink-400"> · {{ participant.role }}</span>
              </li>
            </ul>
            <p v-else class="text-sm text-ink-400">No participants.</p>
          </section>
          <p class="mono-meta">v{{ record.currentVersion }} · {{ record.id }}</p>
        </aside>
      </div>
    </div>
    <ConfirmDialog :open="dialog.open" :title="dialog.title" :message="dialog.message" :confirm-label="dialog.confirmLabel" @cancel="dialog.open = false" @confirm="confirmDialog" />
  </div>
</template>

<script setup lang="ts">
import { errorMessage } from '../../utils/errors'
import { emptyEventForm, formFromEvent, formatEventWhen, payloadFromForm, scriptReferenceError } from '../../utils/events'

const route = useRoute()
const { $api } = useNuxtApp()
const auth = useAuthStore()
const toasts = useToastStore()
const pending = ref(true)
const error = ref('')
const editError = ref('')
const record = ref<Awaited<ReturnType<typeof $api.events.get>> | null>(null)
const students = ref<Awaited<ReturnType<typeof $api.students.list>>['data']>([])
const groups = ref<Awaited<ReturnType<typeof $api.groups.list>>['data']>([])
const showEdit = ref(false)
const form = ref(emptyEventForm())
const dialog = reactive({ open: false, title: '', message: '', confirmLabel: 'Confirm', action: '' as 'save' | 'archive' | 'delete' })
const saving = ref(false)
const allowLeave = ref(false)
useUnsavedGuard(computed(() => !allowLeave.value && showEdit.value))

function participantName(id: string) {
  return record.value?.participants.find((item) => item.id === id)?.displayName ?? 'Unknown participant'
}

async function load() {
  const id = String(route.params.id)
  record.value = await $api.events.get(id)
  form.value = formFromEvent(record.value)
  if (auth.isAdmin) {
    students.value = (await $api.students.list({ pageSize: 100 })).data
    groups.value = (await $api.groups.list({ pageSize: 100 })).data
  }
}

function askSave() {
  editError.value = scriptReferenceError(form.value)
  if (editError.value) return
  dialog.action = 'save'
  dialog.title = 'Publish a new version?'
  dialog.message = 'This publishes a new version of the event. A stale version is rejected and nothing is written.'
  dialog.confirmLabel = 'Save version'
  dialog.open = true
}

function askArchive() {
  dialog.action = 'archive'
  dialog.title = 'Archive event?'
  dialog.message = 'The event leaves the default directory and search. The record stays available from its page.'
  dialog.confirmLabel = 'Archive'
  dialog.open = true
}

function askDelete() {
  dialog.action = 'delete'
  dialog.title = 'Delete this event permanently?'
  dialog.message = 'This removes the event, its participants, and its script.'
  dialog.confirmLabel = 'Delete event'
  dialog.open = true
}

async function confirmDialog() {
  const action = dialog.action
  dialog.open = false
  if (saving.value || !record.value) return
  saving.value = true
  try {
    if (action === 'save') await save()
    if (action === 'archive') await archive()
    if (action === 'delete') await remove()
  } finally {
    saving.value = false
  }
}

async function save() {
  if (!record.value) return
  editError.value = ''
  try {
    await $api.admin.patchEvent(record.value.id, { ...payloadFromForm(form.value), baseVersion: record.value.currentVersion })
    toasts.push('Event version published.', 'success')
    showEdit.value = false
    await load()
  } catch (err) {
    editError.value = errorMessage(err)
    toasts.push(editError.value, 'error')
  }
}

async function archive() {
  if (!record.value) return
  try {
    await $api.admin.archiveEvent(record.value.id)
    toasts.push('Event archived.', 'success')
    await load()
  } catch (err) {
    editError.value = errorMessage(err)
    toasts.push(editError.value, 'error')
  }
}

async function remove() {
  if (!record.value) return
  try {
    await $api.admin.deleteEvent(record.value.id)
    toasts.push('Event deleted.', 'success')
    allowLeave.value = true
    await navigateTo('/events')
  } catch (err) {
    editError.value = errorMessage(err)
    toasts.push(editError.value, 'error')
  }
}

onMounted(async () => {
  try {
    await load()
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    pending.value = false
  }
})
</script>
