import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type {
  DirectoryEvent,
  EventDetail,
  EventParticipant,
  EventScriptStep,
  Evidence,
  EvidenceDetail,
  Group,
  GroupDetail,
  GroupMembership,
  GroupRole,
  Relationship,
  RelationshipDetail,
  RelationshipType,
  Student,
  StudentDetail,
  StudentListItem,
  Trait,
  TraitCategory,
  TraitDetail,
  VersionHistoryEntry
} from '../../../lib/types'
import type { EntityType, UserRole } from '../../../lib/types/enums'
import { ApiError } from '../../../lib/types/errors'
import type { Database } from '../db/client'
import {
  accounts,
  consentGrants,
  eventParticipants,
  events as eventRecords,
  evidence,
  evidenceAttachments,
  groupMemberships,
  groupRoles,
  groups,
  recordRevisions,
  relationshipTypes,
  relationships,
  students,
  traitCategories,
  traitEvidence,
  traits
} from '../db/schema'
import { stripPrivate } from '../privacy/strip'
import { dateOnly, iso, likePattern, pageWindow } from '../util'
import { describeRevision } from './revision-summary'
import { parseStoredScript, presentParticipant } from '../modules/events'
import { changedAtIso, hrefFor, revisionTitle } from './records'

export type Viewer = { role: UserRole }

const studentColumns = {
  id: students.id,
  displayName: students.displayName,
  graduationYear: students.graduationYear,
  generalComment: students.generalComment,
  archivedAt: students.archivedAt,
  currentVersion: students.currentVersion,
  createdAt: students.createdAt,
  updatedAt: students.updatedAt
}

function presentStudent(row: {
  id: string
  displayName: string
  graduationYear: number
  generalComment: string
  archivedAt: Date | null
  currentVersion: number
  createdAt: Date
  updatedAt: Date
}): Student {
  return {
    id: row.id,
    displayName: row.displayName,
    graduationYear: row.graduationYear,
    generalComment: row.generalComment,
    archivedAt: row.archivedAt ? iso(row.archivedAt) : null,
    currentVersion: row.currentVersion,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

function presentTrait(row: typeof traits.$inferSelect): Trait {
  return {
    id: row.id,
    studentId: row.studentId,
    title: row.title,
    categoryId: row.categoryId,
    description: row.description,
    status: row.status as Trait['status'],
    currentVersion: row.currentVersion,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

function presentCategory(row: typeof traitCategories.$inferSelect): TraitCategory {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isActive: row.isActive,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

function presentGroup(row: typeof groups.$inferSelect): Group {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    currentVersion: row.currentVersion,
    status: row.status as Group['status'],
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

function presentRole(row: typeof groupRoles.$inferSelect): GroupRole {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isActive: row.isActive,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

function presentType(row: typeof relationshipTypes.$inferSelect): RelationshipType {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    isActive: row.isActive,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

function presentRelationship(row: typeof relationships.$inferSelect): Relationship {
  return {
    id: row.id,
    sourceType: row.sourceType as Relationship['sourceType'],
    sourceId: row.sourceId,
    targetType: row.targetType as Relationship['targetType'],
    targetId: row.targetId,
    relationshipTypeId: row.relationshipTypeId,
    generalComment: row.generalComment,
    startDate: dateOnly(row.startDate),
    endDate: dateOnly(row.endDate),
    status: row.status as Relationship['status'],
    currentVersion: row.currentVersion,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

async function attachmentsFor(db: Database, evidenceIds: string[]) {
  if (!evidenceIds.length) return new Map<string, Evidence['attachments']>()
  const rows = await db.select({
    id: evidenceAttachments.id,
    evidenceId: evidenceAttachments.evidenceId,
    fileName: evidenceAttachments.fileName,
    contentType: evidenceAttachments.contentType,
    sizeBytes: evidenceAttachments.sizeBytes,
    authorized: evidenceAttachments.authorized
  }).from(evidenceAttachments).where(inArray(evidenceAttachments.evidenceId, evidenceIds))
  const grouped = new Map<string, Evidence['attachments']>()
  for (const row of rows) {
    const list = grouped.get(row.evidenceId) ?? []
    list.push(row)
    grouped.set(row.evidenceId, list)
  }
  return grouped
}

function presentEvidence(row: typeof evidence.$inferSelect, files: Evidence['attachments'], viewer: Viewer): Evidence {
  return {
    id: row.id,
    providerUserId: viewer.role === 'administrator' ? row.providerUserId : 'redacted',
    summary: row.summary,
    evidenceDate: row.evidenceDate,
    urls: row.urls,
    attachments: files,
    verificationStatus: row.verificationStatus as Evidence['verificationStatus'],
    reliabilityScore: row.reliabilityScore,
    status: row.status as Evidence['status'],
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

export async function historyFor(db: Database, entityType: EntityType, entityId: string): Promise<VersionHistoryEntry[]> {
  const rows = await db.select({
    id: recordRevisions.id,
    entityType: recordRevisions.entityType,
    entityId: recordRevisions.entityId,
    version: recordRevisions.version,
    previousValues: recordRevisions.previousValues,
    newValues: recordRevisions.newValues,
    changedAt: recordRevisions.changedAt,
    effectiveDate: recordRevisions.effectiveDate,
    changedByUserId: recordRevisions.changedByUserId
  }).from(recordRevisions).where(and(
    eq(recordRevisions.entityType, entityType),
    eq(recordRevisions.entityId, entityId)
  )).orderBy(desc(recordRevisions.version))
  return rows.map((row) => ({
    id: row.id,
    entityType: row.entityType as EntityType,
    entityId: row.entityId,
    version: row.version,
    previousValues: stripPrivate(row.previousValues),
    newValues: stripPrivate(row.newValues),
    changedAt: iso(row.changedAt),
    effectiveDate: row.effectiveDate,
    changedByUserId: row.changedByUserId
  }))
}

async function labelFor(db: Database, type: string, id: string) {
  if (type === 'student') {
    const rows = await db.select({ displayName: students.displayName }).from(students).where(eq(students.id, id)).limit(1)
    return rows[0]?.displayName ?? 'Unknown student'
  }
  const rows = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, id)).limit(1)
  return rows[0]?.name ?? 'Unknown group'
}

export async function listStudents(db: Database, query: {
  q?: string
  page: number
  pageSize: number
  graduationYear?: number
  categoryId?: string
  groupId?: string
  sort: 'name' | 'graduationYear'
  includeArchived?: boolean
}) {
  const filters = []
  if (!query.includeArchived) filters.push(isNull(students.archivedAt))
  if (query.graduationYear) filters.push(eq(students.graduationYear, query.graduationYear))
  if (query.q) filters.push(sql`${students.displayName} ilike ${likePattern(query.q)} escape '\\'`)
  if (query.groupId) {
    filters.push(sql`exists (select 1 from group_memberships m where m.student_id = ${students.id} and m.group_id = ${query.groupId} and m.end_date is null)`)
  }
  if (query.categoryId) {
    filters.push(sql`exists (select 1 from traits t where t.student_id = ${students.id} and t.category_id = ${query.categoryId} and t.status = 'active')`)
  }
  const where = filters.length ? and(...filters) : undefined
  const totals = await db.select({ total: count() }).from(students).where(where)
  const window = pageWindow(Number(totals[0]?.total ?? 0), query.page, query.pageSize)
  const rows = await db.select(studentColumns).from(students).where(where).orderBy(
    query.sort === 'graduationYear' ? desc(students.graduationYear) : asc(students.displayName),
    asc(students.displayName)
  ).limit(query.pageSize).offset(window.offset)
  const ids = rows.map((row) => row.id)
  const traitCounts = ids.length
    ? await db.select({ studentId: traits.studentId, total: count() }).from(traits).where(and(inArray(traits.studentId, ids), eq(traits.status, 'active'))).groupBy(traits.studentId)
    : []
  const groupCounts = ids.length
    ? await db.select({ studentId: groupMemberships.studentId, total: count() }).from(groupMemberships).where(and(inArray(groupMemberships.studentId, ids), isNull(groupMemberships.endDate))).groupBy(groupMemberships.studentId)
    : []
  const data: StudentListItem[] = rows.map((row) => ({
    ...presentStudent(row),
    traitCount: Number(traitCounts.find((item) => item.studentId === row.id)?.total ?? 0),
    groupCount: Number(groupCounts.find((item) => item.studentId === row.id)?.total ?? 0)
  }))
  return { data, meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages } }
}

export async function getStudent(db: Database, id: string): Promise<StudentDetail> {
  const rows = await db.select(studentColumns).from(students).where(eq(students.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  const traitRows = await db.select().from(traits).where(eq(traits.studentId, id)).orderBy(asc(traits.title))
  const membershipRows = await db.select().from(groupMemberships).where(eq(groupMemberships.studentId, id))
  const relationshipRows = await db.select().from(relationships).where(sql`
    (${relationships.sourceType} = 'student' and ${relationships.sourceId} = ${id})
    or (${relationships.targetType} = 'student' and ${relationships.targetId} = ${id})
  `)
  const memberships = []
  for (const membership of membershipRows) {
    const groupRows = await db.select().from(groups).where(eq(groups.id, membership.groupId)).limit(1)
    const roleRows = await db.select().from(groupRoles).where(eq(groupRoles.id, membership.roleId)).limit(1)
    const group = groupRows[0]
    const role = roleRows[0]
    if (!group || !role) continue
    memberships.push({
      id: membership.id,
      groupId: membership.groupId,
      studentId: membership.studentId,
      roleId: membership.roleId,
      startDate: membership.startDate,
      endDate: membership.endDate,
      createdAt: iso(membership.createdAt),
      updatedAt: iso(membership.updatedAt),
      group: presentGroup(group),
      role: presentRole(role)
    })
  }
  return {
    ...presentStudent(row),
    traits: traitRows.map(presentTrait),
    memberships,
    relationships: relationshipRows.map(presentRelationship)
  }
}

export async function studentTraits(db: Database, id: string, page = 1, pageSize = 20) {
  const exists = await db.select({ id: students.id }).from(students).where(eq(students.id, id)).limit(1)
  if (!exists[0]) throw ApiError.notFound()
  const rows = await db.select({ id: traits.id }).from(traits).where(and(eq(traits.studentId, id), eq(traits.status, 'active'))).orderBy(asc(traits.title))
  const window = pageWindow(rows.length, page, pageSize)
  const data = []
  for (const row of rows.slice(window.offset, window.offset + pageSize)) data.push(await getTrait(db, row.id))
  return { data, meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages } }
}

export async function studentGroups(db: Database, id: string, page = 1, pageSize = 20) {
  const detail = await getStudent(db, id)
  const window = pageWindow(detail.memberships.length, page, pageSize)
  return {
    data: detail.memberships.slice(window.offset, window.offset + pageSize),
    meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages }
  }
}

export async function listTraits(db: Database, query: { q?: string; page: number; pageSize: number; categoryId?: string; includeArchived?: boolean }) {
  const filters = []
  if (!query.includeArchived) filters.push(eq(traits.status, 'active'))
  if (query.categoryId) filters.push(eq(traits.categoryId, query.categoryId))
  if (query.q) filters.push(sql`${traits.title} ilike ${likePattern(query.q)} escape '\\'`)
  const where = filters.length ? and(...filters) : undefined
  const totals = await db.select({ total: count() }).from(traits).where(where)
  const window = pageWindow(Number(totals[0]?.total ?? 0), query.page, query.pageSize)
  const rows = await db.select({ id: traits.id }).from(traits).where(where).orderBy(asc(traits.title)).limit(query.pageSize).offset(window.offset)
  const data: TraitDetail[] = []
  for (const row of rows) data.push(await getTrait(db, row.id))
  return { data, meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages } }
}

export async function getTrait(db: Database, id: string): Promise<TraitDetail> {
  const rows = await db.select().from(traits).where(eq(traits.id, id)).limit(1)
  const trait = rows[0]
  if (!trait) throw ApiError.notFound()
  const studentRows = await db.select(studentColumns).from(students).where(eq(students.id, trait.studentId)).limit(1)
  const categoryRows = await db.select().from(traitCategories).where(eq(traitCategories.id, trait.categoryId)).limit(1)
  const student = studentRows[0]
  const category = categoryRows[0]
  if (!student || !category) throw ApiError.notFound()
  const links = await db.select({ evidenceId: traitEvidence.evidenceId }).from(traitEvidence).where(eq(traitEvidence.traitId, id))
  const evidenceRows = links.length
    ? await db.select().from(evidence).where(inArray(evidence.id, links.map((link) => link.evidenceId)))
    : []
  const files = await attachmentsFor(db, evidenceRows.map((item) => item.id))
  return {
    ...presentTrait(trait),
    student: presentStudent(student),
    category: presentCategory(category),
    evidence: evidenceRows.map((item) => presentEvidence(item, files.get(item.id) ?? [], { role: 'member' })),
    history: await historyFor(db, 'trait', id)
  }
}

export async function listCategories(db: Database) {
  const rows = await db.select().from(traitCategories).orderBy(asc(traitCategories.name))
  return rows.map(presentCategory)
}

export async function listEvidence(db: Database, viewer: Viewer, query: {
  q?: string
  page: number
  pageSize: number
  verificationStatus?: string
  minReliability?: number
  fromDate?: string
  toDate?: string
  includeArchived?: boolean
}) {
  const filters = []
  if (!query.includeArchived) filters.push(eq(evidence.status, 'active'))
  if (query.verificationStatus) filters.push(eq(evidence.verificationStatus, query.verificationStatus))
  if (query.minReliability) filters.push(sql`${evidence.reliabilityScore} >= ${query.minReliability}`)
  if (query.fromDate) filters.push(sql`${evidence.evidenceDate} >= ${query.fromDate}`)
  if (query.toDate) filters.push(sql`${evidence.evidenceDate} <= ${query.toDate}`)
  if (query.q) filters.push(sql`${evidence.summary} ilike ${likePattern(query.q)} escape '\\'`)
  const where = filters.length ? and(...filters) : undefined
  const totals = await db.select({ total: count() }).from(evidence).where(where)
  const window = pageWindow(Number(totals[0]?.total ?? 0), query.page, query.pageSize)
  const rows = await db.select().from(evidence).where(where).orderBy(desc(evidence.evidenceDate)).limit(query.pageSize).offset(window.offset)
  const files = await attachmentsFor(db, rows.map((row) => row.id))
  return {
    data: rows.map((row) => presentEvidence(row, files.get(row.id) ?? [], viewer)),
    meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages }
  }
}

export async function getEvidence(db: Database, viewer: Viewer, id: string): Promise<EvidenceDetail> {
  const rows = await db.select().from(evidence).where(eq(evidence.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  const files = await attachmentsFor(db, [id])
  const base = presentEvidence(row, files.get(id) ?? [], viewer)
  const linked = await evidenceTraits(db, id)
  let providerLabel = 'Provider identity withheld'
  if (viewer.role === 'administrator') {
    const emails = await db.select({ email: accounts.email }).from(accounts).where(eq(accounts.id, row.providerUserId)).limit(1)
    providerLabel = emails[0]?.email ?? 'Unknown provider'
  }
  return {
    ...base,
    traits: linked,
    providerVisible: viewer.role === 'administrator',
    providerLabel
  }
}

export async function evidenceTraits(db: Database, id: string) {
  const exists = await db.select({ id: evidence.id }).from(evidence).where(eq(evidence.id, id)).limit(1)
  if (!exists[0]) throw ApiError.notFound()
  const links = await db.select({ traitId: traitEvidence.traitId }).from(traitEvidence).where(eq(traitEvidence.evidenceId, id))
  const data: TraitDetail[] = []
  for (const link of links) data.push(await getTrait(db, link.traitId))
  return data
}

export async function listGroups(db: Database, query: { q?: string; page: number; pageSize: number; includeArchived?: boolean }) {
  const filters = []
  if (!query.includeArchived) filters.push(eq(groups.status, 'active'))
  if (query.q) filters.push(sql`${groups.name} ilike ${likePattern(query.q)} escape '\\'`)
  const where = filters.length ? and(...filters) : undefined
  const totals = await db.select({ total: count() }).from(groups).where(where)
  const window = pageWindow(Number(totals[0]?.total ?? 0), query.page, query.pageSize)
  const rows = await db.select().from(groups).where(where).orderBy(asc(groups.name)).limit(query.pageSize).offset(window.offset)
  return {
    data: rows.map(presentGroup),
    meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages }
  }
}

async function membershipView(db: Database, membership: typeof groupMemberships.$inferSelect) {
  const studentRows = await db.select(studentColumns).from(students).where(eq(students.id, membership.studentId)).limit(1)
  const roleRows = await db.select().from(groupRoles).where(eq(groupRoles.id, membership.roleId)).limit(1)
  const student = studentRows[0]
  const role = roleRows[0]
  if (!student || !role) return null
  return {
    id: membership.id,
    groupId: membership.groupId,
    studentId: membership.studentId,
    roleId: membership.roleId,
    startDate: membership.startDate,
    endDate: membership.endDate,
    createdAt: iso(membership.createdAt),
    updatedAt: iso(membership.updatedAt),
    student: presentStudent(student),
    role: presentRole(role)
  }
}

export async function getGroup(db: Database, id: string): Promise<GroupDetail> {
  const rows = await db.select().from(groups).where(eq(groups.id, id)).limit(1)
  const group = rows[0]
  if (!group) throw ApiError.notFound()
  const membershipRows = await db.select().from(groupMemberships).where(eq(groupMemberships.groupId, id))
  const currentMembers = []
  const historicalMembers = []
  for (const membership of membershipRows) {
    const view = await membershipView(db, membership)
    if (!view) continue
    if (membership.endDate) historicalMembers.push(view)
    else currentMembers.push(view)
  }
  const relationshipRows = await db.select().from(relationships).where(sql`
    (${relationships.sourceType} = 'group' and ${relationships.sourceId} = ${id})
    or (${relationships.targetType} = 'group' and ${relationships.targetId} = ${id})
  `)
  return {
    ...presentGroup(group),
    currentMembers,
    historicalMembers,
    relationships: relationshipRows.map(presentRelationship),
    history: await historyFor(db, 'group', id)
  }
}

export async function groupMembers(db: Database, id: string, query: { page: number; pageSize: number; includeArchived?: boolean }) {
  const exists = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, id)).limit(1)
  if (!exists[0]) throw ApiError.notFound()
  const filters = [eq(groupMemberships.groupId, id)]
  if (!query.includeArchived) filters.push(isNull(groupMemberships.endDate))
  const rows = await db.select().from(groupMemberships).where(and(...filters)).orderBy(asc(groupMemberships.startDate))
  const views = []
  for (const row of rows) {
    const view = await membershipView(db, row)
    if (view) views.push(view)
  }
  const window = pageWindow(views.length, query.page, query.pageSize)
  return {
    data: views.slice(window.offset, window.offset + query.pageSize),
    meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages }
  }
}

export async function listRoles(db: Database) {
  const rows = await db.select().from(groupRoles).orderBy(asc(groupRoles.name))
  return rows.map(presentRole)
}

export async function listRelationshipTypes(db: Database) {
  const rows = await db.select().from(relationshipTypes).orderBy(asc(relationshipTypes.name))
  return rows.map(presentType)
}

async function relationshipDetail(db: Database, row: typeof relationships.$inferSelect): Promise<RelationshipDetail> {
  const typeRows = await db.select().from(relationshipTypes).where(eq(relationshipTypes.id, row.relationshipTypeId)).limit(1)
  const type = typeRows[0]
  if (!type) throw ApiError.notFound()
  const grants = await db.select({
    id: consentGrants.id,
    subjectStudentId: consentGrants.subjectStudentId,
    scope: consentGrants.scope,
    entityType: consentGrants.entityType,
    entityId: consentGrants.entityId,
    pendingSubmissionId: consentGrants.pendingSubmissionId,
    grantedAt: consentGrants.grantedAt,
    revokedAt: consentGrants.revokedAt,
    status: consentGrants.status
  }).from(consentGrants).where(and(eq(consentGrants.entityType, 'relationship'), eq(consentGrants.entityId, row.id)))
  return {
    ...presentRelationship(row),
    sourceLabel: await labelFor(db, row.sourceType, row.sourceId),
    targetLabel: await labelFor(db, row.targetType, row.targetId),
    relationshipType: presentType(type),
    history: await historyFor(db, 'relationship', row.id),
    consent: grants.map((grant) => ({
      ...grant,
      entityType: grant.entityType as EntityType,
      grantedAt: grant.grantedAt ? iso(grant.grantedAt) : null,
      revokedAt: grant.revokedAt ? iso(grant.revokedAt) : null,
      status: grant.status as RelationshipDetail['consent'][number]['status']
    }))
  }
}

export async function listRelationships(db: Database, query: {
  q?: string
  page: number
  pageSize: number
  relationshipTypeId?: string
  sourceType?: string
  targetType?: string
  status?: string
  includeArchived?: boolean
}) {
  const filters = []
  if (query.status) filters.push(eq(relationships.status, query.status))
  else if (!query.includeArchived) filters.push(sql`${relationships.status} <> 'archived'`)
  if (query.relationshipTypeId) filters.push(eq(relationships.relationshipTypeId, query.relationshipTypeId))
  if (query.sourceType) filters.push(eq(relationships.sourceType, query.sourceType))
  if (query.targetType) filters.push(eq(relationships.targetType, query.targetType))
  if (query.q) filters.push(sql`${relationships.generalComment} ilike ${likePattern(query.q)} escape '\\'`)
  const where = filters.length ? and(...filters) : undefined
  const totals = await db.select({ total: count() }).from(relationships).where(where)
  const window = pageWindow(Number(totals[0]?.total ?? 0), query.page, query.pageSize)
  const rows = await db.select().from(relationships).where(where).orderBy(desc(relationships.updatedAt)).limit(query.pageSize).offset(window.offset)
  const data: RelationshipDetail[] = []
  for (const row of rows) data.push(await relationshipDetail(db, row))
  return { data, meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages } }
}

export async function getRelationship(db: Database, id: string) {
  const rows = await db.select().from(relationships).where(eq(relationships.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return relationshipDetail(db, row)
}

export async function relationshipsFor(db: Database, type: 'student' | 'group', id: string, page = 1, pageSize = 20) {
  const rows = await db.select().from(relationships).where(sql`
    (${relationships.sourceType} = ${type} and ${relationships.sourceId} = ${id})
    or (${relationships.targetType} = ${type} and ${relationships.targetId} = ${id})
  `)
  const visible = rows.filter((row) => row.status !== 'archived')
  const window = pageWindow(visible.length, page, pageSize)
  const data: RelationshipDetail[] = []
  for (const row of visible.slice(window.offset, window.offset + pageSize)) data.push(await relationshipDetail(db, row))
  return { data, meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages } }
}

function presentEvent(row: typeof eventRecords.$inferSelect, script: EventScriptStep[]): DirectoryEvent {
  return {
    id: row.id,
    title: row.title,
    startsAt: iso(row.startsAt),
    endsAt: row.endsAt ? iso(row.endsAt) : null,
    motivation: row.motivation,
    description: row.description,
    script,
    status: row.status as DirectoryEvent['status'],
    currentVersion: row.currentVersion,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

async function participantsFor(db: Database, eventId: string): Promise<EventParticipant[]> {
  const rows = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, eventId))
  const presented: EventParticipant[] = []
  for (const row of rows.sort((left, right) => left.sortOrder - right.sortOrder)) {
    presented.push(await presentParticipant(db, row))
  }
  return presented
}

async function eventDetail(db: Database, row: typeof eventRecords.$inferSelect, includeHistory: boolean): Promise<EventDetail> {
  return {
    ...presentEvent(row, parseStoredScript(row.script)),
    participants: await participantsFor(db, row.id),
    history: includeHistory ? await historyFor(db, 'event', row.id) : []
  }
}

export async function listEvents(db: Database, query: {
  q?: string
  page: number
  pageSize: number
  includeArchived?: boolean
  fromDate?: string
  toDate?: string
  studentId?: string
  groupId?: string
}) {
  const filters = []
  if (!query.includeArchived) filters.push(eq(eventRecords.status, 'active'))
  if (query.q) filters.push(sql`${eventRecords.title} ilike ${likePattern(query.q)} escape '\\'`)
  if (query.fromDate) filters.push(sql`${eventRecords.startsAt} >= ${`${query.fromDate.slice(0, 10)}T00:00:00.000Z`}`)
  if (query.toDate) filters.push(sql`${eventRecords.startsAt} <= ${`${query.toDate.slice(0, 10)}T23:59:59.999Z`}`)
  if (query.studentId) {
    filters.push(sql`exists (select 1 from event_participants p where p.event_id = ${eventRecords.id} and p.student_id = ${query.studentId})`)
  }
  if (query.groupId) {
    filters.push(sql`exists (select 1 from event_participants p where p.event_id = ${eventRecords.id} and p.group_id = ${query.groupId})`)
  }
  const where = filters.length ? and(...filters) : undefined
  const totals = await db.select({ total: count() }).from(eventRecords).where(where)
  const window = pageWindow(Number(totals[0]?.total ?? 0), query.page, query.pageSize)
  const rows = await db.select().from(eventRecords).where(where).orderBy(desc(eventRecords.startsAt)).limit(query.pageSize).offset(window.offset)
  const data: EventDetail[] = []
  for (const row of rows) data.push(await eventDetail(db, row, false))
  return { data, meta: { page: window.page, pageSize: window.pageSize, total: window.total, totalPages: window.totalPages } }
}

export async function getEvent(db: Database, id: string): Promise<EventDetail> {
  const rows = await db.select().from(eventRecords).where(eq(eventRecords.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return eventDetail(db, row, true)
}

export async function dashboardStats(db: Database) {
  const [studentCount] = await db.select({ total: count() }).from(students).where(isNull(students.archivedAt))
  const [groupCount] = await db.select({ total: count() }).from(groups).where(eq(groups.status, 'active'))
  const [traitCount] = await db.select({ total: count() }).from(traits).where(eq(traits.status, 'active'))
  const [evidenceCount] = await db.select({ total: count() }).from(evidence).where(eq(evidence.status, 'active'))
  const [relationshipCount] = await db.select({ total: count() }).from(relationships).where(sql`${relationships.status} <> 'archived'`)
  const [eventCount] = await db.select({ total: count() }).from(eventRecords).where(eq(eventRecords.status, 'active'))
  return {
    students: Number(studentCount?.total ?? 0),
    groups: Number(groupCount?.total ?? 0),
    traits: Number(traitCount?.total ?? 0),
    evidence: Number(evidenceCount?.total ?? 0),
    relationships: Number(relationshipCount?.total ?? 0),
    events: Number(eventCount?.total ?? 0)
  }
}

const recentLimit = 12

type RecentEvent = {
  id: string
  entityType: EntityType
  title: string
  href: string
  summary: string
  occurredAt: string
  at: number
}

export async function recentUpdates(db: Database) {
  const revisions = await db.select({
    id: recordRevisions.id,
    entityType: recordRevisions.entityType,
    entityId: recordRevisions.entityId,
    previousValues: recordRevisions.previousValues,
    newValues: recordRevisions.newValues,
    changedAt: recordRevisions.changedAt
  }).from(recordRevisions).orderBy(desc(recordRevisions.changedAt)).limit(40)
  const covered = new Set(revisions.map((row) => `${row.entityType}:${row.entityId}`))
  const events: RecentEvent[] = []
  for (const row of revisions) {
    const place = await resolvePlace(db, row.entityType, row.entityId, row.newValues)
    events.push({
      id: row.id,
      entityType: row.entityType as EntityType,
      title: place.title,
      href: place.href,
      summary: describeRevision(row.previousValues, row.newValues),
      occurredAt: changedAtIso(row.changedAt),
      at: row.changedAt.getTime()
    })
  }
  await appendUnloggedActivity(db, covered, events)
  events.sort((left, right) => right.at - left.at)
  return events.slice(0, recentLimit).map((event) => ({
    id: event.id,
    entityType: event.entityType,
    title: event.title,
    href: event.href,
    summary: event.summary,
    occurredAt: event.occurredAt
  }))
}

async function resolvePlace(db: Database, entityType: string, entityId: string, fallback: Record<string, unknown>) {
  const fallbackTitle = revisionTitle(fallback, entityType)
  if (entityType === 'student') {
    const rows = await db.select({ displayName: students.displayName }).from(students).where(eq(students.id, entityId)).limit(1)
    return { title: rows[0]?.displayName ?? fallbackTitle, href: `/students/${entityId}` }
  }
  if (entityType === 'trait') {
    const rows = await db.select({ title: traits.title, studentId: traits.studentId }).from(traits).where(eq(traits.id, entityId)).limit(1)
    const row = rows[0]
    if (!row) return { title: fallbackTitle, href: `/traits/${entityId}` }
    const names = await db.select({ displayName: students.displayName }).from(students).where(eq(students.id, row.studentId)).limit(1)
    const student = names[0]?.displayName
    return { title: student ? `${row.title} · ${student}` : row.title, href: `/traits/${entityId}` }
  }
  if (entityType === 'evidence') {
    const rows = await db.select({ summary: evidence.summary }).from(evidence).where(eq(evidence.id, entityId)).limit(1)
    return { title: rows[0]?.summary ?? fallbackTitle, href: `/evidence/${entityId}` }
  }
  if (entityType === 'group') {
    const rows = await db.select({ name: groups.name }).from(groups).where(eq(groups.id, entityId)).limit(1)
    return { title: rows[0]?.name ?? fallbackTitle, href: `/groups/${entityId}` }
  }
  if (entityType === 'event') {
    const rows = await db.select({ title: eventRecords.title }).from(eventRecords).where(eq(eventRecords.id, entityId)).limit(1)
    return { title: rows[0]?.title ?? fallbackTitle, href: `/events/${entityId}` }
  }
  if (entityType === 'relationship') {
    const rows = await db.select({
      sourceType: relationships.sourceType,
      sourceId: relationships.sourceId,
      targetType: relationships.targetType,
      targetId: relationships.targetId
    }).from(relationships).where(eq(relationships.id, entityId)).limit(1)
    const row = rows[0]
    if (!row) return { title: fallbackTitle, href: `/relationships/${entityId}` }
    const source = await labelFor(db, row.sourceType, row.sourceId)
    const target = await labelFor(db, row.targetType, row.targetId)
    return { title: `${source} → ${target}`, href: `/relationships/${entityId}` }
  }
  if (entityType === 'group_membership') {
    const rows = await db.select({
      groupId: groupMemberships.groupId,
      studentId: groupMemberships.studentId
    }).from(groupMemberships).where(eq(groupMemberships.id, entityId)).limit(1)
    const row = rows[0]
    if (!row) return { title: fallbackTitle, href: '/groups' }
    const student = await labelFor(db, 'student', row.studentId)
    const group = await labelFor(db, 'group', row.groupId)
    return { title: `${student} in ${group}`, href: `/groups/${row.groupId}` }
  }
  if (entityType === 'trait_category') {
    const rows = await db.select({ name: traitCategories.name }).from(traitCategories).where(eq(traitCategories.id, entityId)).limit(1)
    return { title: rows[0]?.name ?? fallbackTitle, href: '/traits' }
  }
  if (entityType === 'relationship_type') {
    const rows = await db.select({ name: relationshipTypes.name }).from(relationshipTypes).where(eq(relationshipTypes.id, entityId)).limit(1)
    return { title: rows[0]?.name ?? fallbackTitle, href: '/relationships' }
  }
  if (entityType === 'group_role') {
    const rows = await db.select({ name: groupRoles.name }).from(groupRoles).where(eq(groupRoles.id, entityId)).limit(1)
    return { title: rows[0]?.name ?? fallbackTitle, href: '/groups' }
  }
  return { title: fallbackTitle, href: hrefFor(entityType, entityId) }
}

async function appendUnloggedActivity(db: Database, covered: Set<string>, events: RecentEvent[]) {
  const studentRows = await db.select({
    id: students.id,
    createdAt: students.createdAt,
    updatedAt: students.updatedAt,
    archivedAt: students.archivedAt
  }).from(students).orderBy(desc(students.updatedAt)).limit(20)
  for (const row of studentRows) await remember(db, events, covered, 'student', row, row.archivedAt != null)

  const groupRows = await db.select({
    id: groups.id,
    status: groups.status,
    createdAt: groups.createdAt,
    updatedAt: groups.updatedAt
  }).from(groups).orderBy(desc(groups.updatedAt)).limit(20)
  for (const row of groupRows) await remember(db, events, covered, 'group', row, row.status === 'archived')

  const traitRows = await db.select({
    id: traits.id,
    status: traits.status,
    createdAt: traits.createdAt,
    updatedAt: traits.updatedAt
  }).from(traits).orderBy(desc(traits.updatedAt)).limit(20)
  for (const row of traitRows) await remember(db, events, covered, 'trait', row, row.status === 'archived')

  const evidenceRows = await db.select({
    id: evidence.id,
    status: evidence.status,
    createdAt: evidence.createdAt,
    updatedAt: evidence.updatedAt
  }).from(evidence).orderBy(desc(evidence.updatedAt)).limit(20)
  for (const row of evidenceRows) await remember(db, events, covered, 'evidence', row, row.status === 'archived')

  const relationshipRows = await db.select({
    id: relationships.id,
    status: relationships.status,
    createdAt: relationships.createdAt,
    updatedAt: relationships.updatedAt
  }).from(relationships).orderBy(desc(relationships.updatedAt)).limit(20)
  for (const row of relationshipRows) await remember(db, events, covered, 'relationship', row, row.status === 'archived')

  const directoryEventRows = await db.select({
    id: eventRecords.id,
    status: eventRecords.status,
    createdAt: eventRecords.createdAt,
    updatedAt: eventRecords.updatedAt
  }).from(eventRecords).orderBy(desc(eventRecords.updatedAt)).limit(20)
  for (const row of directoryEventRows) await remember(db, events, covered, 'event', row, row.status === 'archived')

  const membershipRows = await db.select({
    id: groupMemberships.id,
    createdAt: groupMemberships.createdAt,
    updatedAt: groupMemberships.updatedAt
  }).from(groupMemberships).orderBy(desc(groupMemberships.updatedAt)).limit(20)
  for (const row of membershipRows) await remember(db, events, covered, 'group_membership', row, false)

  const categoryRows = await db.select({
    id: traitCategories.id,
    createdAt: traitCategories.createdAt,
    updatedAt: traitCategories.updatedAt
  }).from(traitCategories).orderBy(desc(traitCategories.updatedAt)).limit(20)
  for (const row of categoryRows) await remember(db, events, covered, 'trait_category', row, false)

  const typeRows = await db.select({
    id: relationshipTypes.id,
    createdAt: relationshipTypes.createdAt,
    updatedAt: relationshipTypes.updatedAt
  }).from(relationshipTypes).orderBy(desc(relationshipTypes.updatedAt)).limit(20)
  for (const row of typeRows) await remember(db, events, covered, 'relationship_type', row, false)

  const roleRows = await db.select({
    id: groupRoles.id,
    createdAt: groupRoles.createdAt,
    updatedAt: groupRoles.updatedAt
  }).from(groupRoles).orderBy(desc(groupRoles.updatedAt)).limit(20)
  for (const row of roleRows) await remember(db, events, covered, 'group_role', row, false)
}

async function remember(
  db: Database,
  events: RecentEvent[],
  covered: Set<string>,
  entityType: EntityType,
  row: { id: string; createdAt: Date; updatedAt: Date },
  archived: boolean
) {
  if (covered.has(`${entityType}:${row.id}`)) return
  const place = await resolvePlace(db, entityType, row.id, {})
  const created = row.createdAt.getTime()
  const updated = row.updatedAt.getTime()
  events.push({
    id: `added:${entityType}:${row.id}`,
    entityType,
    title: place.title,
    href: place.href,
    summary: 'Added record',
    occurredAt: iso(row.createdAt),
    at: created
  })
  if (updated - created > 1000) {
    events.push({
      id: `updated:${entityType}:${row.id}`,
      entityType,
      title: place.title,
      href: place.href,
      summary: archived ? 'Archived record' : 'Updated record',
      occurredAt: iso(row.updatedAt),
      at: updated
    })
  }
}

export async function listAccounts(db: Database) {
  const rows = await db.select({
    id: accounts.id,
    email: accounts.email,
    emailVerified: accounts.emailVerified,
    role: accounts.role,
    matchedStudentId: accounts.matchedStudentId,
    matchStatus: accounts.matchStatus,
    createdAt: accounts.createdAt,
    updatedAt: accounts.updatedAt
  }).from(accounts).orderBy(asc(accounts.email))
  const data = rows.map((row) => ({
    id: row.id,
    email: row.email,
    emailVerified: row.emailVerified,
    role: row.role as UserRole,
    matchedStudentId: row.matchedStudentId,
    matchStatus: row.matchStatus as 'pending' | 'verified' | 'disputed' | 'corrected',
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }))
  return { data, meta: { page: 1, pageSize: Math.max(data.length, 1), total: data.length, totalPages: 1 } }
}

export async function loadCategory(db: Database, id: string) {
  const rows = await db.select().from(traitCategories).where(eq(traitCategories.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return presentCategory(row)
}

export async function loadGroupRow(db: Database, id: string) {
  const rows = await db.select().from(groups).where(eq(groups.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return presentGroup(row)
}

export async function loadMembership(db: Database, id: string): Promise<GroupMembership> {
  const rows = await db.select().from(groupMemberships).where(eq(groupMemberships.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return {
    id: row.id,
    groupId: row.groupId,
    studentId: row.studentId,
    roleId: row.roleId,
    startDate: row.startDate,
    endDate: row.endDate,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }
}

export async function loadRole(db: Database, id: string) {
  const rows = await db.select().from(groupRoles).where(eq(groupRoles.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return presentRole(row)
}

export async function loadRelationshipType(db: Database, id: string) {
  const rows = await db.select().from(relationshipTypes).where(eq(relationshipTypes.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  return presentType(row)
}

export async function loadEvidenceRow(db: Database, viewer: Viewer, id: string) {
  const rows = await db.select().from(evidence).where(eq(evidence.id, id)).limit(1)
  const row = rows[0]
  if (!row) throw ApiError.notFound()
  const files = await attachmentsFor(db, [id])
  return presentEvidence(row, files.get(id) ?? [], viewer)
}
