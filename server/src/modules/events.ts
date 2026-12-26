import { eq } from 'drizzle-orm'
import { eventChangeSchema, eventWriteSchema } from '../../../lib/schemas/index'
import type { EventParticipant, EventScriptStep } from '../../../lib/types'
import { ApiError } from '../../../lib/types/errors'
import type { EntityModule } from './types'
import type { Database } from '../db/client'
import { eventParticipants, events, groups, students } from '../db/schema'
import { bindAttributes } from './fields'
import { removeSearch, upsertSearch, writeRevision } from '../services/records'
import { iso, newId } from '../util'
import { z } from 'zod'

const emptySchema = z.object({}).passthrough()

type ParticipantWrite = z.infer<typeof eventWriteSchema>['participants'][number]
type ScriptWrite = z.infer<typeof eventWriteSchema>['script']

function asRecord(value: unknown) {
  return (value ?? {}) as Record<string, unknown>
}

function parseTime(value: string, field: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw ApiError.validation('Time is invalid.', { [field]: ['Time is invalid.'] })
  return date
}

function normalizeScript(script: ScriptWrite): EventScriptStep[] {
  return script.map((step) => {
    if (step.kind === 'dialogue') {
      return { id: step.id, kind: 'dialogue', speakerParticipantId: step.speakerParticipantId, line: step.line }
    }
    return { id: step.id, kind: 'action', actorParticipantId: step.actorParticipantId ?? null, text: step.text }
  })
}

export function parseStoredScript(value: unknown): EventScriptStep[] {
  if (!Array.isArray(value)) return []
  const steps: EventScriptStep[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const step = item as Record<string, unknown>
    if (step.kind === 'dialogue' && typeof step.id === 'string' && typeof step.speakerParticipantId === 'string' && typeof step.line === 'string') {
      steps.push({ id: step.id, kind: 'dialogue', speakerParticipantId: step.speakerParticipantId, line: step.line })
    }
    if (step.kind === 'action' && typeof step.id === 'string' && typeof step.text === 'string') {
      steps.push({
        id: step.id,
        kind: 'action',
        actorParticipantId: typeof step.actorParticipantId === 'string' ? step.actorParticipantId : null,
        text: step.text
      })
    }
  }
  return steps
}

async function requireStudent(db: Database, id: string) {
  const rows = await db.select({ id: students.id, displayName: students.displayName }).from(students).where(eq(students.id, id)).limit(1)
  if (!rows[0]) throw ApiError.validation('Unknown student.', { studentId: ['Unknown student.'] })
  return rows[0]
}

async function requireGroup(db: Database, id: string) {
  const rows = await db.select({ id: groups.id, name: groups.name }).from(groups).where(eq(groups.id, id)).limit(1)
  if (!rows[0]) throw ApiError.validation('Unknown group.', { groupId: ['Unknown group.'] })
  return rows[0]
}

async function assertParticipants(db: Database, participants: ParticipantWrite[]) {
  for (const participant of participants) {
    if (participant.kind === 'student' && participant.studentId) await requireStudent(db, participant.studentId)
    if (participant.kind === 'group' && participant.groupId) await requireGroup(db, participant.groupId)
  }
}

function assertScriptAgainst(participants: Array<{ id: string }>, script: EventScriptStep[]) {
  const ids = new Set(participants.map((item) => item.id))
  script.forEach((step, index) => {
    if (step.kind === 'dialogue' && !ids.has(step.speakerParticipantId)) {
      throw ApiError.validation('The speaker must be a participant in this event.', {
        [`script.${index}.speakerParticipantId`]: ['The speaker must be a participant in this event.']
      })
    }
    if (step.kind === 'action' && step.actorParticipantId && !ids.has(step.actorParticipantId)) {
      throw ApiError.validation('The actor must be a participant in this event.', {
        [`script.${index}.actorParticipantId`]: ['The actor must be a participant in this event.']
      })
    }
  })
}

async function replaceParticipants(db: Database, eventId: string, participants: ParticipantWrite[]) {
  await db.delete(eventParticipants).where(eq(eventParticipants.eventId, eventId))
  for (const [index, participant] of participants.entries()) {
    await db.insert(eventParticipants).values({
      id: participant.id,
      eventId,
      kind: participant.kind,
      studentId: participant.kind === 'student' ? participant.studentId ?? null : null,
      groupId: participant.kind === 'group' ? participant.groupId ?? null : null,
      displayName: participant.kind === 'named' ? participant.displayName?.trim() ?? '' : '',
      role: participant.role?.trim() ? participant.role.trim() : null,
      sortOrder: index
    })
  }
}

async function participantSnapshot(db: Database, eventId: string) {
  const rows = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, eventId))
  const presented = []
  for (const row of rows.sort((left, right) => left.sortOrder - right.sortOrder)) {
    presented.push(await presentParticipant(db, row))
  }
  return presented
}

export async function presentParticipant(db: Database, row: typeof eventParticipants.$inferSelect): Promise<EventParticipant> {
  let displayName = row.displayName
  if (row.kind === 'student' && row.studentId) {
    const found = await db.select({ displayName: students.displayName }).from(students).where(eq(students.id, row.studentId)).limit(1)
    displayName = found[0]?.displayName ?? row.displayName
  }
  if (row.kind === 'group' && row.groupId) {
    const found = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, row.groupId)).limit(1)
    displayName = found[0]?.name ?? row.displayName
  }
  return {
    id: row.id,
    eventId: row.eventId,
    kind: row.kind as EventParticipant['kind'],
    studentId: row.studentId,
    groupId: row.groupId,
    displayName,
    role: row.role,
    sortOrder: row.sortOrder
  }
}

export async function projectEvent(db: Database, id: string) {
  const rows = await db.select().from(events).where(eq(events.id, id)).limit(1)
  const row = rows[0]
  if (!row || row.status === 'archived') {
    await removeSearch(db, 'event', id)
    return
  }
  const participants = await participantSnapshot(db, id)
  const names = participants.map((item) => item.displayName).filter(Boolean)
  await upsertSearch(db, {
    entityType: 'event',
    entityId: id,
    title: row.title,
    subtitle: names.length ? `${iso(row.startsAt)} · ${names.join(', ')}` : iso(row.startsAt),
    href: `/events/${id}`,
    filters: { status: row.status, startsAt: iso(row.startsAt) }
  })
}

function revisionValues(input: {
  title: string
  startsAt: Date
  endsAt: Date | null
  motivation: string
  description: string
  participants: EventParticipant[]
  script: EventScriptStep[]
  status: string
}) {
  return {
    title: input.title,
    startsAt: iso(input.startsAt),
    endsAt: input.endsAt ? iso(input.endsAt) : null,
    motivation: input.motivation,
    description: input.description,
    participants: input.participants.map((item) => ({
      id: item.id,
      kind: item.kind,
      displayName: item.displayName,
      role: item.role
    })),
    script: input.script,
    status: input.status
  }
}

export const eventModule: EntityModule = {
  entityType: 'event',
  sensitiveKeys: ['sexualityPreset', 'sexualityCustom'],
  denial: 'Only administrators may change events.',
  allows: (operation, role) => role === 'administrator' && ['create', 'update', 'archive', 'correction'].includes(operation),
  schema(operation) {
    if (operation === 'create') return eventWriteSchema
    if (operation === 'archive') return emptySchema
    return eventChangeSchema
  },
  consentSubjects: async () => [],
  async currentVersion(db, id) {
    const rows = await db.select({ currentVersion: events.currentVersion }).from(events).where(eq(events.id, id)).limit(1)
    return rows[0]?.currentVersion ?? null
  },
  async apply(db, submission, actorId) {
    if (submission.operation === 'archive' && submission.targetEntityId) {
      await this.archiveById(db, submission.targetEntityId, actorId)
      return [submission.targetEntityId]
    }
    if (submission.operation === 'create') {
      const data = eventWriteSchema.parse(submission.proposedData)
      await assertParticipants(db, data.participants)
      const script = normalizeScript(data.script)
      assertScriptAgainst(data.participants, script)
      const id = newId()
      const now = new Date()
      const startsAt = parseTime(data.startsAt, 'startsAt')
      const endsAt = data.endsAt ? parseTime(data.endsAt, 'endsAt') : null
      await db.insert(events).values({
        id,
        title: data.title,
        startsAt,
        endsAt,
        motivation: data.motivation,
        description: data.description,
        script,
        status: 'active',
        currentVersion: 1,
        createdAt: now,
        updatedAt: now
      })
      await replaceParticipants(db, id, data.participants)
      const participants = await participantSnapshot(db, id)
      await writeRevision(db, {
        entityType: 'event',
        entityId: id,
        version: 1,
        previousValues: {},
        newValues: revisionValues({
          title: data.title,
          startsAt,
          endsAt,
          motivation: data.motivation,
          description: data.description,
          participants,
          script,
          status: 'active'
        }),
        actorId
      })
      await bindAttributes(db, 'event', id, asRecord(submission.proposedData), submission.id)
      await projectEvent(db, id)
      return [id]
    }
    const id = submission.targetEntityId
    if (!id) throw ApiError.validation('A correction needs a target record.')
    const data = eventChangeSchema.parse(submission.proposedData)
    const rows = await db.select().from(events).where(eq(events.id, id)).limit(1)
    const current = rows[0]
    if (!current) throw ApiError.notFound()
    const previousParticipants = await participantSnapshot(db, id)
    const previousScript = parseStoredScript(current.script)
    if (data.participants) await assertParticipants(db, data.participants)
    const nextParticipants = data.participants ?? previousParticipants.map((item) => ({
      id: item.id,
      kind: item.kind,
      studentId: item.studentId,
      groupId: item.groupId,
      displayName: item.displayName,
      role: item.role
    }))
    const nextScript = data.script ? normalizeScript(data.script) : previousScript
    assertScriptAgainst(nextParticipants, nextScript)
    const startsAt = data.startsAt ? parseTime(data.startsAt, 'startsAt') : current.startsAt
    const endsAt = data.endsAt === undefined ? current.endsAt : data.endsAt ? parseTime(data.endsAt, 'endsAt') : null
    if (endsAt && endsAt.getTime() < startsAt.getTime()) {
      throw ApiError.validation('End time cannot be earlier than start time.', { endsAt: ['End time cannot be earlier than start time.'] })
    }
    const next = {
      title: data.title ?? current.title,
      startsAt,
      endsAt,
      motivation: data.motivation ?? current.motivation,
      description: data.description ?? current.description,
      script: nextScript
    }
    const version = current.currentVersion + 1
    await db.update(events).set({ ...next, currentVersion: version, updatedAt: new Date() }).where(eq(events.id, id))
    if (data.participants) await replaceParticipants(db, id, data.participants)
    const participants = await participantSnapshot(db, id)
    await writeRevision(db, {
      entityType: 'event',
      entityId: id,
      version,
      previousValues: revisionValues({
        title: current.title,
        startsAt: current.startsAt,
        endsAt: current.endsAt,
        motivation: current.motivation,
        description: current.description,
        participants: previousParticipants,
        script: previousScript,
        status: current.status
      }),
      newValues: revisionValues({
        ...next,
        participants,
        status: current.status
      }),
      actorId
    })
    await bindAttributes(db, 'event', id, asRecord(submission.proposedData), submission.id)
    await projectEvent(db, id)
    return [id]
  },
  async archiveById(db, id, actorId) {
    const rows = await db.select().from(events).where(eq(events.id, id)).limit(1)
    const row = rows[0]
    if (!row) throw ApiError.notFound()
    if (row.status === 'archived') return
    const participants = await participantSnapshot(db, id)
    const script = parseStoredScript(row.script)
    const version = row.currentVersion + 1
    await db.update(events).set({ status: 'archived', currentVersion: version, updatedAt: new Date() }).where(eq(events.id, id))
    await writeRevision(db, {
      entityType: 'event',
      entityId: id,
      version,
      previousValues: revisionValues({
        title: row.title,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        motivation: row.motivation,
        description: row.description,
        participants,
        script,
        status: row.status
      }),
      newValues: revisionValues({
        title: row.title,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        motivation: row.motivation,
        description: row.description,
        participants,
        script,
        status: 'archived'
      }),
      actorId
    })
    await removeSearch(db, 'event', id)
  }
}

export async function detachDirectoryParticipant(
  db: Database,
  column: 'studentId' | 'groupId',
  id: string,
  displayName: string
) {
  const filter = column === 'studentId' ? eq(eventParticipants.studentId, id) : eq(eventParticipants.groupId, id)
  const rows = await db.select({ eventId: eventParticipants.eventId }).from(eventParticipants).where(filter)
  if (!rows.length) return
  await db.update(eventParticipants).set({
    kind: 'named',
    studentId: null,
    groupId: null,
    displayName
  }).where(filter)
  const eventIds = [...new Set(rows.map((row) => row.eventId))]
  for (const eventId of eventIds) await projectEvent(db, eventId)
}
