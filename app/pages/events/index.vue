<template>
  <div>
    <PageHeader title="Events" kicker="Directory" description="Administrator-published events. Members can read the record and its script.">
      <NuxtLink v-if="auth.isAdmin" to="/events/new" class="bg-accent px-3 py-1.5 text-sm text-accent-fg">Add event</NuxtLink>
    </PageHeader>
    <form class="mb-4 flex flex-wrap gap-3" @submit.prevent="load">
      <input v-model="q" class="border border-panel-border bg-panel px-3 py-2 text-sm" placeholder="Title" />
      <label class="text-sm">From
        <input v-model="fromDate" class="ml-2 border border-panel-border bg-panel px-2 py-1" type="date" />
      </label>
      <label class="text-sm">To
        <input v-model="toDate" class="ml-2 border border-panel-border bg-panel px-2 py-1" type="date" />
      </label>
      <label class="flex items-center gap-2 text-sm"><input v-model="includeArchived" type="checkbox" /> Archived</label>
      <button class="border border-accent px-3 py-2 text-sm text-accent" type="submit">Filter</button>
    </form>
    <SkeletonBlock v-if="pending" />
    <EmptyState v-else-if="error" title="Could not load events" :description="error" />
    <EmptyState v-else-if="!rows.length" title="No events" description="No authorized events match these filters." />
    <DataTable v-else :columns="['Title', 'When', 'Participants', 'Status']">
      <tr v-for="row in rows" :key="row.id" class="border-b border-panel-border">
        <td class="px-3 py-2"><NuxtLink :to="`/events/${row.id}`" class="text-accent">{{ row.title }}</NuxtLink></td>
        <td class="px-3 py-2 font-mono text-xs">{{ formatEventWhen(row.startsAt, row.endsAt) }}</td>
        <td class="px-3 py-2 text-sm">{{ row.participants.map((item) => item.displayName).join(', ') || '—' }}</td>
        <td class="px-3 py-2">{{ row.status }}</td>
      </tr>
    </DataTable>
    <PaginationBar v-if="meta" :meta="meta" @page="(n) => { page = n; load() }" />
  </div>
</template>

<script setup lang="ts">
import { errorMessage } from '../../utils/errors'
import { formatEventWhen } from '../../utils/events'

const { $api } = useNuxtApp()
const auth = useAuthStore()
const q = ref('')
const fromDate = ref('')
const toDate = ref('')
const includeArchived = ref(false)
const page = ref(1)
const pending = ref(true)
const error = ref('')
const rows = ref<Awaited<ReturnType<typeof $api.events.list>>['data']>([])
const meta = ref<Awaited<ReturnType<typeof $api.events.list>>['meta'] | null>(null)

async function load() {
  pending.value = true
  error.value = ''
  try {
    const result = await $api.events.list({
      q: q.value || undefined,
      fromDate: fromDate.value || undefined,
      toDate: toDate.value || undefined,
      includeArchived: includeArchived.value,
      page: page.value,
      pageSize: 12
    })
    rows.value = result.data
    meta.value = result.meta
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    pending.value = false
  }
}

onMounted(load)
</script>
