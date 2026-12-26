import type { EventDetail, EventScriptStep, EventWriteParticipant, EventWritePayload } from '../../lib/types'

export interface EventFormParticipant extends EventWriteParticipant {
  label: string
}

export interface EventFormState {
  title: string
  startsAt: string
  endsAt: string
  motivation: string
  description: string
  participants: EventFormParticipant[]
  script: EventScriptStep[]
}

export function emptyEventForm(): EventFormState {
  return {
    title: '',
    startsAt: '',
    endsAt: '',
    motivation: '',
    description: '',
    participants: [],
    script: []
  }
}

export function toLocalInput(value: string | null | undefined) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromLocalInput(value: string) {
  return new Date(value).toISOString()
}

export function formFromEvent(record: EventDetail): EventFormState {
  return {
    title: record.title,
    startsAt: toLocalInput(record.startsAt),
    endsAt: toLocalInput(record.endsAt),
    motivation: record.motivation,
    description: record.description,
    participants: record.participants.map((item) => ({
      id: item.id,
      kind: item.kind,
      studentId: item.studentId,
      groupId: item.groupId,
      displayName: item.displayName,
      role: item.role,
      label: item.displayName
    })),
    script: record.script.map((step) => ({ ...step }))
  }
}

export function payloadFromForm(form: EventFormState): EventWritePayload {
  return {
    title: form.title.trim(),
    startsAt: fromLocalInput(form.startsAt),
    endsAt: form.endsAt ? fromLocalInput(form.endsAt) : null,
    motivation: form.motivation,
    description: form.description,
    participants: form.participants.map((item) => ({
      id: item.id,
      kind: item.kind,
      studentId: item.kind === 'student' ? item.studentId : null,
      groupId: item.kind === 'group' ? item.groupId : null,
      displayName: item.kind === 'named' ? item.displayName : item.label,
      role: item.role?.trim() ? item.role.trim() : null
    })),
    script: form.script.map((step) => step.kind === 'dialogue'
      ? { id: step.id, kind: 'dialogue', speakerParticipantId: step.speakerParticipantId, line: step.line }
      : { id: step.id, kind: 'action', actorParticipantId: step.actorParticipantId || null, text: step.text })
  }
}

export function scriptReferenceError(form: EventFormState) {
  const ids = new Set(form.participants.map((item) => item.id))
  for (const step of form.script) {
    if (step.kind === 'dialogue' && !ids.has(step.speakerParticipantId)) {
      return 'A dialogue line refers to someone who is no longer a participant.'
    }
    if (step.kind === 'action' && step.actorParticipantId && !ids.has(step.actorParticipantId)) {
      return 'An action refers to someone who is no longer a participant.'
    }
  }
  return ''
}

export function formatEventWhen(startsAt: string, endsAt: string | null) {
  const start = new Date(startsAt)
  const startLabel = Number.isNaN(start.getTime())
    ? startsAt
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(start)
  if (!endsAt) return startLabel
  const end = new Date(endsAt)
  const endLabel = Number.isNaN(end.getTime())
    ? endsAt
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(end)
  return `${startLabel} → ${endLabel}`
}
