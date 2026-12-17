<template>
  <div>
    <PageHeader title="Graph" kicker="Neighborhood" description="Students are circles and groups are squares. Filter to student relationships, group relationships, or the people and groups you name. Arrows follow the relationship direction. A dashed line is an ended relationship. Private fields are never included." />
    <form class="mb-4 space-y-3" @submit.prevent="loadOverview">
      <div class="grid gap-3 md:grid-cols-4">
        <label class="text-sm">Name
          <input v-model="q" class="mt-1 w-full border border-panel-border bg-panel px-3 py-2" placeholder="Student or group" />
        </label>
        <label class="text-sm">Show
          <select v-model="scope" class="mt-1 w-full border border-panel-border bg-panel px-3 py-2" @change="loadOverview">
            <option value="all">All relationships</option>
            <option value="students">Student relationships only</option>
            <option value="groupRelationships">Group relationships only</option>
            <option value="groups">Group-to-group only</option>
          </select>
        </label>
        <label class="text-sm">Relationship type
          <select v-model="relationshipTypeId" class="mt-1 w-full border border-panel-border bg-panel px-3 py-2" @change="loadOverview">
            <option value="">All types</option>
            <option v-for="type in types" :key="type.id" :value="type.id">{{ type.name }}</option>
          </select>
        </label>
        <label class="text-sm">Status
          <select v-model="status" class="mt-1 w-full border border-panel-border bg-panel px-3 py-2" @change="loadOverview">
            <option value="">Active and ended</option>
            <option value="active">Active only</option>
            <option value="ended">Ended only</option>
          </select>
        </label>
      </div>
      <div class="grid gap-3 md:grid-cols-2">
        <div class="text-sm">
          <span class="block">Students</span>
          <div v-if="selectedStudents.length" class="mt-1 flex flex-wrap gap-1">
            <button v-for="student in selectedStudents" :key="student.id" class="border border-accent px-2 py-1 text-xs text-accent" type="button" @click="removeStudent(student.id)">{{ student.label }} ×</button>
          </div>
          <input v-model="studentSearch" class="mt-1 w-full border border-panel-border bg-panel px-3 py-2" placeholder="Search students to add" @focus="searchStudents" @input="queueStudentSearch" @keydown.enter.prevent="searchStudents" />
          <ul v-if="studentHits.length" class="mt-1 max-h-36 overflow-auto border border-panel-border bg-panel">
            <li v-for="student in studentHits" :key="student.id">
              <button class="block w-full px-3 py-1.5 text-left text-sm hover:text-accent" type="button" @click="addStudent(student)">{{ student.displayName }}</button>
            </li>
          </ul>
        </div>
        <div class="text-sm">
          <span class="block">Groups</span>
          <div v-if="selectedGroups.length" class="mt-1 flex flex-wrap gap-1">
            <button v-for="group in selectedGroups" :key="group.id" class="border border-accent px-2 py-1 text-xs text-accent" type="button" @click="removeGroup(group.id)">{{ group.label }} ×</button>
          </div>
          <input v-model="groupSearch" class="mt-1 w-full border border-panel-border bg-panel px-3 py-2" placeholder="Search groups to add" @focus="searchGroups" @input="queueGroupSearch" @keydown.enter.prevent="searchGroups" />
          <ul v-if="groupHits.length" class="mt-1 max-h-36 overflow-auto border border-panel-border bg-panel">
            <li v-for="group in groupHits" :key="group.id">
              <button class="block w-full px-3 py-1.5 text-left text-sm hover:text-accent" type="button" @click="addGroup(group)">{{ group.name }}</button>
            </li>
          </ul>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <label class="flex items-center gap-2 text-sm">
          <input v-model="among" type="checkbox" :disabled="!selectedStudents.length && !selectedGroups.length" @change="loadOverview" />
          Only relationships among the selected records
        </label>
        <button class="border border-accent px-3 py-2 text-sm text-accent" type="submit">Apply</button>
        <button class="border border-panel-border px-3 py-2 text-sm" type="button" @click="collapse">Reset</button>
      </div>
    </form>
    <p v-if="!pending && !error" class="mb-3 text-xs text-ink-400">{{ visible.nodes.length }} nodes · {{ visible.edges.length }} relationships</p>
    <SkeletonBlock v-if="pending" />
    <EmptyState v-else-if="error" title="Graph unavailable" :description="error" />
    <EmptyState v-else-if="!visible.nodes.length" title="No visible nodes" description="Adjust the filters or search for a published student or group." />
    <div v-else class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <RelationshipGraph :graph="visible" :selected-node-id="selectedNode?.id" :selected-edge-id="selectedEdge?.id" :highlight-query="q" @select-node="selectedNode = $event" @select-edge="selectedEdge = $event" />
      <aside class="space-y-4 border border-panel-border bg-panel p-4">
        <div v-if="selectedNode">
          <p class="mono-meta uppercase">{{ selectedNode.type }}</p>
          <h2 class="text-lg font-semibold">{{ selectedNode.label }}</h2>
          <p class="mt-1 text-xs text-ink-400">Immediate neighbors are highlighted. Other nodes are dimmed.</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <NuxtLink class="border border-accent px-2 py-1 text-sm text-accent" :to="profileHref(selectedNode)">Open profile</NuxtLink>
            <button class="border border-panel-border px-2 py-1 text-sm disabled:opacity-40" type="button" :disabled="among" @click="expand(selectedNode)">Expand {{ depth }} hop{{ depth === 1 ? '' : 's' }}</button>
            <label class="flex items-center gap-2 text-xs text-ink-400">Depth
              <input v-model.number="depth" class="w-24" type="range" min="1" max="3" step="1" :disabled="among" />
            </label>
          </div>
        </div>
        <div v-if="selectedEdge" class="border-t border-panel-border pt-3">
          <p class="mono-meta uppercase">Edge · {{ selectedEdge.status }}</p>
          <p class="text-sm">{{ selectedEdge.relationshipTypeName }}</p>
          <NuxtLink class="mt-2 inline-block text-sm text-accent" :to="`/relationships/${selectedEdge.id}`">Relationship details</NuxtLink>
        </div>
        <div>
          <h2 class="mb-2 text-sm font-semibold uppercase tracking-wider text-ink-400">Nodes</h2>
          <ul class="max-h-80 space-y-1 overflow-auto text-sm">
            <li v-for="node in visible.nodes" :key="node.id" class="flex items-center justify-between gap-2">
              <button class="text-left hover:text-accent" type="button" @click="selectedNode = node">{{ node.label }}</button>
              <NuxtLink class="font-mono text-[11px] text-accent" :to="profileHref(node)">Open</NuxtLink>
            </li>
          </ul>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { errorMessage } from '../utils/errors'
import { filterNeighborhood, type GraphScope, type GraphStatusFilter } from '../../lib/graph/filter'
import type { GraphEdge, GraphNeighborhood, GraphNode } from '../../lib/types'

type Picked = { id: string; label: string }

const route = useRoute()
const router = useRouter()
const { $api } = useNuxtApp()
const q = ref(typeof route.query.q === 'string' ? route.query.q : '')
const scope = ref<GraphScope>(readScope(route.query.scope))
const relationshipTypeId = ref(typeof route.query.relationshipTypeId === 'string' ? route.query.relationshipTypeId : '')
const status = ref<'' | GraphStatusFilter>(route.query.status === 'active' || route.query.status === 'ended' ? route.query.status : '')
const among = ref(route.query.among === '1' || route.query.among === 'true')
const selectedStudents = ref<Picked[]>(idsFromQuery(route.query.studentIds).map((id) => ({ id, label: 'Student' })))
const selectedGroups = ref<Picked[]>(idsFromQuery(route.query.groupIds).map((id) => ({ id, label: 'Group' })))
const studentSearch = ref('')
const groupSearch = ref('')
const studentHits = ref<Array<{ id: string; displayName: string }>>([])
const groupHits = ref<Array<{ id: string; name: string }>>([])
const pending = ref(true)
const error = ref('')
const types = ref<Awaited<ReturnType<typeof $api.relationships.types>>>([])
const graph = ref<GraphNeighborhood>({ nodes: [], edges: [] })
const selectedNode = ref<GraphNode | null>(null)
const selectedEdge = ref<GraphEdge | null>(null)
const depth = ref(1)
let requestSerial = 0
let studentSearchSerial = 0
let groupSearchSerial = 0
let studentTimer: ReturnType<typeof setTimeout> | undefined
let groupTimer: ReturnType<typeof setTimeout> | undefined

const focusIds = computed(() => [
  ...selectedStudents.value.map((student) => `student:${student.id}`),
  ...selectedGroups.value.map((group) => `group:${group.id}`)
])

const visible = computed(() => filterNeighborhood(graph.value, {
  scope: scope.value,
  relationshipTypeId: relationshipTypeId.value || undefined,
  status: status.value || undefined,
  focusIds: focusIds.value,
  among: among.value
}))

watch(visible, (next) => {
  if (selectedNode.value && !next.nodes.some((node) => node.id === selectedNode.value?.id)) selectedNode.value = null
  if (selectedEdge.value && !next.edges.some((edge) => edge.id === selectedEdge.value?.id)) selectedEdge.value = null
})

function readScope(value: unknown): GraphScope {
  if (value === 'students' || value === 'groups' || value === 'groupRelationships' || value === 'all') return value
  return 'all'
}

function idsFromQuery(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return []
  return value.split(',').map((item) => item.trim()).filter(Boolean).slice(0, 20)
}

function profileHref(node: GraphNode) {
  const id = node.id.split(':')[1]
  return node.type === 'student' ? `/students/${id}` : `/groups/${id}`
}

function merge(next: GraphNeighborhood) {
  const nodes = new Map(graph.value.nodes.map((node) => [node.id, node]))
  const edges = new Map(graph.value.edges.map((edge) => [edge.id, edge]))
  for (const node of next.nodes) nodes.set(node.id, node)
  for (const edge of next.edges) edges.set(edge.id, edge)
  graph.value = { nodes: [...nodes.values()], edges: [...edges.values()] }
}

function rememberLabels() {
  for (const student of selectedStudents.value) {
    const node = graph.value.nodes.find((item) => item.id === `student:${student.id}`)
    if (node) student.label = node.label
  }
  for (const group of selectedGroups.value) {
    const node = graph.value.nodes.find((item) => item.id === `group:${group.id}`)
    if (node) group.label = node.label
  }
}

async function loadOverview() {
  const serial = ++requestSerial
  pending.value = true
  error.value = ''
  selectedNode.value = null
  selectedEdge.value = null
  studentHits.value = []
  groupHits.value = []
  try {
    const next = await $api.graph.overview({
      q: selectedStudents.value.length || selectedGroups.value.length ? undefined : q.value || undefined,
      scope: scope.value === 'all' ? undefined : scope.value,
      relationshipTypeId: relationshipTypeId.value || undefined,
      status: status.value || undefined,
      studentIds: selectedStudents.value.map((student) => student.id),
      groupIds: selectedGroups.value.map((group) => group.id),
      among: among.value && (selectedStudents.value.length || selectedGroups.value.length) ? true : undefined
    })
    if (serial !== requestSerial) return
    graph.value = next
    rememberLabels()
    await router.replace({ path: '/graph', query: shareQuery() })
  } catch (err) {
    if (serial !== requestSerial) return
    error.value = errorMessage(err)
  } finally {
    if (serial === requestSerial) pending.value = false
  }
}

function shareQuery() {
  const query: Record<string, string> = {}
  if (q.value) query.q = q.value
  if (scope.value !== 'all') query.scope = scope.value
  if (relationshipTypeId.value) query.relationshipTypeId = relationshipTypeId.value
  if (status.value) query.status = status.value
  if (selectedStudents.value.length) query.studentIds = selectedStudents.value.map((student) => student.id).join(',')
  if (selectedGroups.value.length) query.groupIds = selectedGroups.value.map((group) => group.id).join(',')
  if (among.value && (selectedStudents.value.length || selectedGroups.value.length)) query.among = '1'
  return query
}

async function expand(node: GraphNode) {
  if (among.value) return
  const [, id] = node.id.split(':')
  if (!id) return
  try {
    const next = await $api.graph.neighborhood(node.type, id, depth.value)
    merge(next)
  } catch (err) {
    error.value = errorMessage(err)
  }
}

function collapse() {
  q.value = ''
  scope.value = 'all'
  relationshipTypeId.value = ''
  status.value = ''
  among.value = false
  selectedStudents.value = []
  selectedGroups.value = []
  studentSearch.value = ''
  groupSearch.value = ''
  loadOverview()
}

function queueStudentSearch() {
  clearTimeout(studentTimer)
  studentTimer = setTimeout(() => { void searchStudents() }, 250)
}

function queueGroupSearch() {
  clearTimeout(groupTimer)
  groupTimer = setTimeout(() => { void searchGroups() }, 250)
}

async function searchStudents() {
  const serial = ++studentSearchSerial
  const query = studentSearch.value
  try {
    const page = await $api.students.list({ q: query || undefined, pageSize: 12 })
    if (serial !== studentSearchSerial) return
    const chosen = new Set(selectedStudents.value.map((student) => student.id))
    studentHits.value = page.data.filter((student) => !chosen.has(student.id)).map((student) => ({ id: student.id, displayName: student.displayName }))
  } catch (err) {
    if (serial !== studentSearchSerial) return
    error.value = errorMessage(err)
  }
}

async function searchGroups() {
  const serial = ++groupSearchSerial
  const query = groupSearch.value
  try {
    const page = await $api.groups.list({ q: query || undefined, pageSize: 12 })
    if (serial !== groupSearchSerial) return
    const chosen = new Set(selectedGroups.value.map((group) => group.id))
    groupHits.value = page.data.filter((group) => !chosen.has(group.id)).map((group) => ({ id: group.id, name: group.name }))
  } catch (err) {
    if (serial !== groupSearchSerial) return
    error.value = errorMessage(err)
  }
}

function addStudent(student: { id: string; displayName: string }) {
  if (selectedStudents.value.length >= 20 || selectedStudents.value.some((item) => item.id === student.id)) return
  selectedStudents.value = [...selectedStudents.value, { id: student.id, label: student.displayName }]
  studentHits.value = []
  studentSearch.value = ''
  void loadOverview()
}

function addGroup(group: { id: string; name: string }) {
  if (selectedGroups.value.length >= 20 || selectedGroups.value.some((item) => item.id === group.id)) return
  selectedGroups.value = [...selectedGroups.value, { id: group.id, label: group.name }]
  groupHits.value = []
  groupSearch.value = ''
  void loadOverview()
}

function removeStudent(id: string) {
  selectedStudents.value = selectedStudents.value.filter((student) => student.id !== id)
  if (!selectedStudents.value.length && !selectedGroups.value.length) among.value = false
  void loadOverview()
}

function removeGroup(id: string) {
  selectedGroups.value = selectedGroups.value.filter((group) => group.id !== id)
  if (!selectedStudents.value.length && !selectedGroups.value.length) among.value = false
  void loadOverview()
}

function readFocus() {
  const focus = typeof route.query.node === 'string' ? route.query.node : typeof route.query.focus === 'string' ? route.query.focus : ''
  if (!focus.includes(':')) return
  const [type, id] = focus.split(':')
  if (!id) return
  if (type === 'student' && !selectedStudents.value.some((student) => student.id === id)) {
    selectedStudents.value = [...selectedStudents.value, { id, label: 'Student' }]
  }
  if (type === 'group' && !selectedGroups.value.some((group) => group.id === id)) {
    selectedGroups.value = [...selectedGroups.value, { id, label: 'Group' }]
  }
}

onMounted(async () => {
  types.value = await $api.relationships.types()
  readFocus()
  await loadOverview()
})
</script>
