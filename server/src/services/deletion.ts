import { and, eq, inArray, or } from 'drizzle-orm'
import type { EntityType } from '../../../lib/types/enums'
import { ApiError } from '../../../lib/types/errors'
import type { Actor } from '../auth/actor'
import type { Database } from '../db/client'
import {
  accounts,
  consentGrants,
  eventParticipants,
  events,
  evidence,
  evidenceAttachments,
  fieldDefinitions,
  fieldValues,
  groupMemberships,
  groups,
  privateAttributeValues,
  recordRevisions,
  relationships,
  rosterMappings,
  studentPrivateProfiles,
  students,
  submissions,
  traitEvidence,
  traits,
  uploadTickets
} from '../db/schema'
import { runInTransaction } from '../db/tx'
import { detachDirectoryParticipant } from '../modules/events'
import { removeSearch, writeAudit } from './records'

export type DeletableEntity = 'student' | 'relationship' | 'group' | 'trait' | 'evidence' | 'event'

function requireAdministrator(actor: Actor) {
  if (actor.role !== 'administrator') throw ApiError.forbidden('Administrator access is required.')
}

async function purgeArtifacts(db: Database, entityType: EntityType, entityId: string) {
  const definitions = await db.select({ id: fieldDefinitions.id }).from(fieldDefinitions).where(eq(fieldDefinitions.entityType, entityType))
  const definitionIds = definitions.map((row) => row.id)
  if (definitionIds.length) {
    await db.delete(fieldValues).where(and(
      eq(fieldValues.entityId, entityId),
      inArray(fieldValues.definitionId, definitionIds)
    ))
  }
  await db.delete(privateAttributeValues).where(eq(privateAttributeValues.entityId, entityId))
  await db.delete(consentGrants).where(and(
    eq(consentGrants.entityType, entityType),
    eq(consentGrants.entityId, entityId)
  ))
  await db.delete(recordRevisions).where(and(
    eq(recordRevisions.entityType, entityType),
    eq(recordRevisions.entityId, entityId)
  ))
  await removeSearch(db, entityType, entityId)
  const targeted = await db.select({ id: submissions.id }).from(submissions).where(and(
    eq(submissions.entityType, entityType),
    eq(submissions.targetEntityId, entityId)
  ))
  const submissionIds = targeted.map((row) => row.id)
  if (!submissionIds.length) return
  await db.delete(consentGrants).where(inArray(consentGrants.pendingSubmissionId, submissionIds))
  await db.delete(privateAttributeValues).where(inArray(privateAttributeValues.pendingSubmissionId, submissionIds))
  await db.delete(submissions).where(inArray(submissions.id, submissionIds))
}

async function deleteDirectRelationships(db: Database, endpointId: string, actorId: string) {
  const rows = await db.select({ id: relationships.id }).from(relationships).where(or(
    eq(relationships.sourceId, endpointId),
    eq(relationships.targetId, endpointId)
  ))
  for (const row of rows) {
    await deleteRelationshipRecord(db, row.id)
    await writeAudit(db, { action: 'delete', actorId, entityType: 'relationship', entityId: row.id })
  }
}

async function deleteDirectTraits(db: Database, studentId: string, actorId: string) {
  const rows = await db.select({ id: traits.id }).from(traits).where(eq(traits.studentId, studentId))
  for (const row of rows) {
    await deleteTraitRecord(db, row.id)
    await writeAudit(db, { action: 'delete', actorId, entityType: 'trait', entityId: row.id })
  }
}

async function deleteMemberships(db: Database, column: 'groupId' | 'studentId', id: string) {
  const filter = column === 'groupId' ? eq(groupMemberships.groupId, id) : eq(groupMemberships.studentId, id)
  const rows = await db.select({ id: groupMemberships.id }).from(groupMemberships).where(filter)
  for (const row of rows) await purgeArtifacts(db, 'group_membership', row.id)
  if (rows.length) await db.delete(groupMemberships).where(filter)
}

async function deleteTraitRecord(db: Database, id: string) {
  const rows = await db.select({ id: traits.id }).from(traits).where(eq(traits.id, id)).limit(1)
  if (!rows[0]) throw ApiError.notFound('Trait not found.')
  await db.delete(traitEvidence).where(eq(traitEvidence.traitId, id))
  await purgeArtifacts(db, 'trait', id)
  await db.delete(traits).where(eq(traits.id, id))
}

async function deleteEvidenceRecord(db: Database, id: string) {
  const rows = await db.select({ id: evidence.id }).from(evidence).where(eq(evidence.id, id)).limit(1)
  if (!rows[0]) throw ApiError.notFound('Evidence not found.')
  await db.delete(uploadTickets).where(eq(uploadTickets.evidenceId, id))
  await db.delete(evidenceAttachments).where(eq(evidenceAttachments.evidenceId, id))
  await db.delete(traitEvidence).where(eq(traitEvidence.evidenceId, id))
  await purgeArtifacts(db, 'evidence', id)
  await db.delete(evidence).where(eq(evidence.id, id))
}

async function deleteRelationshipRecord(db: Database, id: string) {
  const rows = await db.select({ id: relationships.id }).from(relationships).where(eq(relationships.id, id)).limit(1)
  if (!rows[0]) throw ApiError.notFound('Relationship not found.')
  await purgeArtifacts(db, 'relationship', id)
  await db.delete(relationships).where(eq(relationships.id, id))
}

async function deleteEventRecord(db: Database, id: string) {
  const rows = await db.select({ id: events.id }).from(events).where(eq(events.id, id)).limit(1)
  if (!rows[0]) throw ApiError.notFound('Event not found.')
  await db.delete(eventParticipants).where(eq(eventParticipants.eventId, id))
  await purgeArtifacts(db, 'event', id)
  await db.delete(events).where(eq(events.id, id))
}

async function deleteGroupRecord(db: Database, id: string, actorId: string) {
  const rows = await db.select({ id: groups.id, name: groups.name }).from(groups).where(eq(groups.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound('Group not found.')
  await detachDirectoryParticipant(db, 'groupId', id, row.name)
  await deleteDirectRelationships(db, id, actorId)
  await deleteMemberships(db, 'groupId', id)
  await purgeArtifacts(db, 'group', id)
  await db.delete(groups).where(eq(groups.id, id))
}

async function deleteStudentRecord(db: Database, id: string, actorId: string) {
  const rows = await db.select({ id: students.id, displayName: students.displayName }).from(students).where(eq(students.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound('Student not found.')
  await detachDirectoryParticipant(db, 'studentId', id, row.displayName)
  await deleteDirectTraits(db, id, actorId)
  await deleteDirectRelationships(db, id, actorId)
  await deleteMemberships(db, 'studentId', id)
  await db.delete(consentGrants).where(eq(consentGrants.subjectStudentId, id))
  await db.delete(privateAttributeValues).where(eq(privateAttributeValues.subjectStudentId, id))
  await db.delete(studentPrivateProfiles).where(eq(studentPrivateProfiles.studentId, id))
  await db.delete(rosterMappings).where(eq(rosterMappings.studentId, id))
  await db.update(accounts).set({
    matchedStudentId: null,
    matchStatus: 'pending',
    updatedAt: new Date()
  }).where(eq(accounts.matchedStudentId, id))
  await purgeArtifacts(db, 'student', id)
  await db.delete(students).where(eq(students.id, id))
}

const messages: Record<DeletableEntity, string> = {
  student: 'Student deleted. Traits, memberships, and relationships that used this student were removed. Events that named this student kept the name.',
  relationship: 'Relationship deleted. A mirrored record, if any, was kept.',
  group: 'Group deleted. Memberships and relationships that used this group were removed. Events that named this group kept the name.',
  trait: 'Trait deleted. Shared evidence was kept.',
  evidence: 'Evidence deleted. Traits that cited it were kept.',
  event: 'Event deleted. Participants and the script were removed with it.'
}

export async function deleteAdminRecord(db: Database, actor: Actor, entityType: DeletableEntity, id: string) {
  requireAdministrator(actor)
  await runInTransaction(db, async (tx) => {
    if (entityType === 'student') await deleteStudentRecord(tx, id, actor.id)
    else if (entityType === 'relationship') await deleteRelationshipRecord(tx, id)
    else if (entityType === 'group') await deleteGroupRecord(tx, id, actor.id)
    else if (entityType === 'trait') await deleteTraitRecord(tx, id)
    else if (entityType === 'event') await deleteEventRecord(tx, id)
    else await deleteEvidenceRecord(tx, id)
    await writeAudit(tx, { action: 'delete', actorId: actor.id, entityType, entityId: id })
  })
  return { id, deleted: true as const, message: messages[entityType] }
}
