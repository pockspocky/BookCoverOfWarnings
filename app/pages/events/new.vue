<template>
  <div>
    <PageHeader
      title="Create an event"
      kicker="Event"
      description="Administrators publish events immediately. Members can read the published record."
    />
    <EmptyState v-if="!auth.isAdmin" title="Administrators create events" description="Members cannot propose an event. An administrator publishes it directly." />
    <form v-else class="grid max-w-4xl gap-4 border border-panel-border bg-panel p-4" @submit.prevent="askSubmit">
      <EventEditor v-model="form" :students="students" :groups="groups" />
      <p v-if="formError" class="text-sm text-red-300">{{ formError }}</p>
      <button class="w-fit bg-accent px-3 py-1.5 text-sm text-accent-fg" type="submit">Publish event</button>
    </form>
    <ConfirmDialog :open="dialog.open" title="Publish this event?" message="This publishes the event, participants, and script immediately." confirm-label="Publish event" @cancel="dialog.open = false" @confirm="confirmSubmit" />
  </div>
</template>

<script setup lang="ts">
import { errorMessage } from '../../utils/errors'
import { emptyEventForm, payloadFromForm, scriptReferenceError } from '../../utils/events'

const { $api } = useNuxtApp()
const auth = useAuthStore()
const toasts = useToastStore()
const students = ref<Awaited<ReturnType<typeof $api.students.list>>['data']>([])
const groups = ref<Awaited<ReturnType<typeof $api.groups.list>>['data']>([])
const form = ref(emptyEventForm())
const formError = ref('')
const dialog = reactive({ open: false })
const saving = ref(false)
const allowLeave = ref(false)
useUnsavedGuard(computed(() => !allowLeave.value && Boolean(form.value.title || form.value.startsAt || form.value.participants.length || form.value.script.length)))

function askSubmit() {
  formError.value = scriptReferenceError(form.value)
  if (formError.value) return
  dialog.open = true
}

async function confirmSubmit() {
  dialog.open = false
  if (saving.value) return
  saving.value = true
  formError.value = ''
  try {
    const created = await $api.admin.createEvent(payloadFromForm(form.value))
    allowLeave.value = true
    toasts.push('Event published.', 'success')
    await navigateTo(`/events/${created.data.id}`)
  } catch (err) {
    formError.value = errorMessage(err)
    toasts.push(formError.value, 'error')
  } finally {
    saving.value = false
  }
}

onMounted(async () => {
  if (!auth.isAdmin) return
  students.value = (await $api.students.list({ pageSize: 100 })).data
  groups.value = (await $api.groups.list({ pageSize: 100 })).data
})
</script>
