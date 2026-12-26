<template>
  <div class="grid gap-4">
    <label class="text-sm">Title
      <input v-model="form.title" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" required maxlength="200" />
    </label>
    <div class="grid gap-3 md:grid-cols-2">
      <label class="text-sm">Start
        <input v-model="form.startsAt" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" type="datetime-local" required />
      </label>
      <label class="text-sm">End
        <input v-model="form.endsAt" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" type="datetime-local" />
      </label>
    </div>
    <label class="text-sm">Motivation
      <textarea v-model="form.motivation" class="mt-1 h-24 w-full border border-panel-border bg-ink-950 p-2" />
    </label>
    <label class="text-sm">Description
      <textarea v-model="form.description" class="mt-1 h-28 w-full border border-panel-border bg-ink-950 p-2" />
    </label>

    <section class="border border-panel-border p-3">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">Participants</h2>
        <div class="flex flex-wrap gap-2">
          <button class="border border-panel-border px-2 py-1 text-xs" type="button" @click="addStudent">Add student</button>
          <button class="border border-panel-border px-2 py-1 text-xs" type="button" @click="addGroup">Add group</button>
          <button class="border border-panel-border px-2 py-1 text-xs" type="button" @click="addNamed">Add name</button>
        </div>
      </div>
      <p v-if="!form.participants.length" class="text-sm text-ink-400">No participants yet. Dialogue speakers are chosen from this list.</p>
      <ul class="space-y-3">
        <li v-for="(participant, index) in form.participants" :key="participant.id" class="grid gap-2 border border-panel-border p-2 md:grid-cols-[8rem_1fr_8rem_auto]">
          <p class="text-xs uppercase tracking-wider text-ink-400">{{ participant.kind }}</p>
          <label v-if="participant.kind === 'student'" class="text-sm">Student
            <select v-model="participant.studentId" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" required @change="syncStudent(participant)">
              <option value="">Select</option>
              <option v-for="student in students" :key="student.id" :value="student.id">{{ student.displayName }}</option>
            </select>
          </label>
          <label v-else-if="participant.kind === 'group'" class="text-sm">Group
            <select v-model="participant.groupId" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" required @change="syncGroup(participant)">
              <option value="">Select</option>
              <option v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}</option>
            </select>
          </label>
          <label v-else class="text-sm">Name
            <input v-model="participant.displayName" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" required maxlength="200" @input="participant.label = participant.displayName || ''" />
          </label>
          <label class="text-sm">Role
            <input v-model="participant.role" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" maxlength="100" />
          </label>
          <button class="self-end border border-panel-border px-2 py-1 text-xs" type="button" @click="removeParticipant(index)">Remove</button>
        </li>
      </ul>
    </section>

    <section class="border border-panel-border p-3">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">Script</h2>
        <div class="flex flex-wrap gap-2">
          <button class="border border-panel-border px-2 py-1 text-xs" type="button" @click="addDialogue">Add dialogue</button>
          <button class="border border-panel-border px-2 py-1 text-xs" type="button" @click="addAction">Add action</button>
        </div>
      </div>
      <p v-if="!form.script.length" class="text-sm text-ink-400">The script is an ordered list of dialogue and action.</p>
      <ol class="space-y-3">
        <li v-for="(step, index) in form.script" :key="step.id" class="border border-panel-border p-2">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs uppercase tracking-wider text-ink-400">{{ index + 1 }} · {{ step.kind }}</p>
            <div class="flex gap-2">
              <button class="border border-panel-border px-2 py-1 text-xs" type="button" :disabled="index === 0" @click="moveStep(index, -1)">Up</button>
              <button class="border border-panel-border px-2 py-1 text-xs" type="button" :disabled="index === form.script.length - 1" @click="moveStep(index, 1)">Down</button>
              <button class="border border-panel-border px-2 py-1 text-xs" type="button" @click="form.script.splice(index, 1)">Remove</button>
            </div>
          </div>
          <template v-if="step.kind === 'dialogue'">
            <label class="mb-2 block text-sm">Speaker
              <select v-model="step.speakerParticipantId" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1" required>
                <option value="">Select</option>
                <option v-for="participant in form.participants" :key="participant.id" :value="participant.id">{{ participantLabel(participant) }}</option>
              </select>
            </label>
            <label class="block text-sm">Line
              <textarea v-model="step.line" class="mt-1 h-20 w-full border border-panel-border bg-ink-950 p-2" required maxlength="4000" />
            </label>
          </template>
          <template v-else>
            <label class="mb-2 block text-sm">Actor
              <select v-model="step.actorParticipantId" class="mt-1 w-full border border-panel-border bg-ink-950 px-2 py-1">
                <option value="">No actor</option>
                <option v-for="participant in form.participants" :key="participant.id" :value="participant.id">{{ participantLabel(participant) }}</option>
              </select>
            </label>
            <label class="block text-sm">Action
              <textarea v-model="step.text" class="mt-1 h-20 w-full border border-panel-border bg-ink-950 p-2" required maxlength="4000" />
            </label>
          </template>
        </li>
      </ol>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { EventFormParticipant, EventFormState } from '../utils/events'

const form = defineModel<EventFormState>({ required: true })
const props = defineProps<{
  students: Array<{ id: string; displayName: string }>
  groups: Array<{ id: string; name: string }>
}>()

function participantLabel(participant: EventFormParticipant) {
  return participant.role ? `${participant.label} · ${participant.role}` : participant.label
}

function addStudent() {
  form.value.participants.push({
    id: crypto.randomUUID(),
    kind: 'student',
    studentId: '',
    groupId: null,
    displayName: '',
    role: '',
    label: 'Student'
  })
}

function addGroup() {
  form.value.participants.push({
    id: crypto.randomUUID(),
    kind: 'group',
    studentId: null,
    groupId: '',
    displayName: '',
    role: '',
    label: 'Group'
  })
}

function addNamed() {
  form.value.participants.push({
    id: crypto.randomUUID(),
    kind: 'named',
    studentId: null,
    groupId: null,
    displayName: '',
    role: '',
    label: ''
  })
}

function syncStudent(participant: EventFormParticipant) {
  const student = props.students.find((item) => item.id === participant.studentId)
  participant.label = student?.displayName ?? 'Student'
  participant.displayName = participant.label
}

function syncGroup(participant: EventFormParticipant) {
  const group = props.groups.find((item) => item.id === participant.groupId)
  participant.label = group?.name ?? 'Group'
  participant.displayName = participant.label
}

function removeParticipant(index: number) {
  form.value.participants.splice(index, 1)
}

function addDialogue() {
  form.value.script.push({
    id: crypto.randomUUID(),
    kind: 'dialogue',
    speakerParticipantId: form.value.participants[0]?.id ?? '',
    line: ''
  })
}

function addAction() {
  form.value.script.push({
    id: crypto.randomUUID(),
    kind: 'action',
    actorParticipantId: null,
    text: ''
  })
}

function moveStep(index: number, delta: number) {
  const next = index + delta
  const current = form.value.script[index]
  const swap = form.value.script[next]
  if (!current || !swap) return
  form.value.script[index] = swap
  form.value.script[next] = current
}
</script>
