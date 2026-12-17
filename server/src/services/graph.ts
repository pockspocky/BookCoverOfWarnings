import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import type { GraphNeighborhood } from '../../../lib/types'
import type { GraphScope, GraphStatusFilter } from '../../../lib/graph/filter'
import type { EndpointType, RelationshipStatus } from '../../../lib/types/enums'
import { ApiError } from '../../../lib/types/errors'
import type { Database } from '../db/client'
import { groups, relationshipTypes, relationships, students } from '../db/schema'
import { likePattern } from '../util'

const nodeCap = 40
const edgeCap = 80

type Ref = { type: EndpointType; id: string }
type EdgeRow = {
  id: string
  sourceType: string
  sourceId: string
  targetType: string
  targetId: string
  relationshipTypeId: string
  status: string
}

export type GraphFilters = {
  q?: string
  nodeType?: EndpointType
  relationshipTypeId?: string
  scope?: GraphScope
  status?: GraphStatusFilter
  studentIds?: string[]
  groupIds?: string[]
  among?: boolean
}

function scopeSql(scope?: GraphScope): SQL | undefined {
  if (scope === 'students') return and(eq(relationships.sourceType, 'student'), eq(relationships.targetType, 'student'))
  if (scope === 'groups') return and(eq(relationships.sourceType, 'group'), eq(relationships.targetType, 'group'))
  if (scope === 'groupRelationships') return or(eq(relationships.sourceType, 'group'), eq(relationships.targetType, 'group'))
  return undefined
}

function statusSql(status?: GraphStatusFilter) {
  if (status) return eq(relationships.status, status)
  return sql`${relationships.status} <> 'archived'`
}

function selectionSql(typeColumn: typeof relationships.sourceType, idColumn: typeof relationships.sourceId, studentIds: string[], groupIds: string[]) {
  const parts: SQL[] = []
  if (studentIds.length) parts.push(and(eq(typeColumn, 'student'), inArray(idColumn, studentIds)) as SQL)
  if (groupIds.length) parts.push(and(eq(typeColumn, 'group'), inArray(idColumn, groupIds)) as SQL)
  if (!parts.length) return undefined
  if (parts.length === 1) return parts[0]
  return or(...parts)
}

async function edgesTouching(db: Database, node: Ref, filters: GraphFilters = {}) {
  const rows = await db.select({
    id: relationships.id,
    sourceType: relationships.sourceType,
    sourceId: relationships.sourceId,
    targetType: relationships.targetType,
    targetId: relationships.targetId,
    relationshipTypeId: relationships.relationshipTypeId,
    status: relationships.status
  }).from(relationships).where(and(
    statusSql(filters.status),
    filters.relationshipTypeId ? eq(relationships.relationshipTypeId, filters.relationshipTypeId) : undefined,
    scopeSql(filters.scope),
    or(
      and(eq(relationships.sourceType, node.type), eq(relationships.sourceId, node.id)),
      and(eq(relationships.targetType, node.type), eq(relationships.targetId, node.id))
    )
  )).limit(25)
  return rows
}

async function present(db: Database, refs: Ref[], edges: EdgeRow[]): Promise<GraphNeighborhood> {
  const typeIds = [...new Set(edges.map((edge) => edge.relationshipTypeId))]
  const types = typeIds.length
    ? await db.select({ id: relationshipTypes.id, name: relationshipTypes.name }).from(relationshipTypes).where(sql`${relationshipTypes.id} in (${sql.join(typeIds.map((id) => sql`${id}`), sql`, `)})`)
    : []
  const names = new Map(types.map((type) => [type.id, type.name]))
  const nodes = []
  for (const ref of refs) {
    if (ref.type === 'student') {
      const rows = await db.select({
        id: students.id,
        displayName: students.displayName,
        graduationYear: students.graduationYear,
        archivedAt: students.archivedAt
      }).from(students).where(eq(students.id, ref.id)).limit(1)
      const row = rows[0]
      if (!row) continue
      nodes.push({
        id: `student:${row.id}`,
        type: 'student' as const,
        label: row.displayName,
        graduationYear: row.graduationYear,
        status: row.archivedAt ? 'archived' : 'active'
      })
    } else {
      const rows = await db.select({
        id: groups.id,
        name: groups.name,
        status: groups.status
      }).from(groups).where(eq(groups.id, ref.id)).limit(1)
      const row = rows[0]
      if (!row) continue
      nodes.push({
        id: `group:${row.id}`,
        type: 'group' as const,
        label: row.name,
        status: row.status
      })
    }
  }
  return {
    nodes,
    edges: edges.map((edge) => ({
      id: edge.id,
      source: `${edge.sourceType}:${edge.sourceId}`,
      target: `${edge.targetType}:${edge.targetId}`,
      relationshipTypeId: edge.relationshipTypeId,
      relationshipTypeName: names.get(edge.relationshipTypeId) ?? 'Relationship',
      status: edge.status as RelationshipStatus,
      directed: true as const
    }))
  }
}

async function expand(db: Database, seeds: Ref[], depth: number, filters: GraphFilters = {}) {
  const visited = new Map<string, Ref>()
  for (const seed of seeds) visited.set(`${seed.type}:${seed.id}`, seed)
  const neighborCap = visited.size + nodeCap
  let frontier = [...visited.values()]
  const edges: EdgeRow[] = []
  for (let hop = 0; hop < depth; hop += 1) {
    const next: Ref[] = []
    for (const node of frontier) {
      if (edges.length >= edgeCap) break
      const found = await edgesTouching(db, node, filters)
      for (const edge of found) {
        if (edges.length >= edgeCap) break
        if (edges.some((item) => item.id === edge.id)) continue
        edges.push(edge)
        const other: Ref = edge.sourceType === node.type && edge.sourceId === node.id
          ? { type: edge.targetType as EndpointType, id: edge.targetId }
          : { type: edge.sourceType as EndpointType, id: edge.sourceId }
        const key = `${other.type}:${other.id}`
        if (!visited.has(key) && visited.size < neighborCap) {
          visited.set(key, other)
          next.push(other)
        }
      }
    }
    frontier = next
  }
  return present(db, [...visited.values()], edges)
}

async function selectedSeeds(db: Database, studentIds: string[], groupIds: string[]) {
  const refs: Ref[] = []
  if (studentIds.length) {
    const rows = await db.select({ id: students.id }).from(students).where(inArray(students.id, studentIds))
    const found = new Set(rows.map((row) => row.id))
    for (const id of studentIds) if (found.has(id)) refs.push({ type: 'student', id })
  }
  if (groupIds.length) {
    const rows = await db.select({ id: groups.id }).from(groups).where(inArray(groups.id, groupIds))
    const found = new Set(rows.map((row) => row.id))
    for (const id of groupIds) if (found.has(id)) refs.push({ type: 'group', id })
  }
  return refs
}

async function edgesAmong(db: Database, seeds: Ref[], filters: GraphFilters) {
  const studentIds = seeds.filter((seed) => seed.type === 'student').map((seed) => seed.id)
  const groupIds = seeds.filter((seed) => seed.type === 'group').map((seed) => seed.id)
  const source = selectionSql(relationships.sourceType, relationships.sourceId, studentIds, groupIds)
  const target = selectionSql(relationships.targetType, relationships.targetId, studentIds, groupIds)
  const rows = await db.select({
    id: relationships.id,
    sourceType: relationships.sourceType,
    sourceId: relationships.sourceId,
    targetType: relationships.targetType,
    targetId: relationships.targetId,
    relationshipTypeId: relationships.relationshipTypeId,
    status: relationships.status
  }).from(relationships).where(and(
    statusSql(filters.status),
    filters.relationshipTypeId ? eq(relationships.relationshipTypeId, filters.relationshipTypeId) : undefined,
    scopeSql(filters.scope),
    source,
    target
  )).limit(edgeCap)
  return present(db, seeds, rows)
}

async function namedRefs(db: Database, q: string, filters: GraphFilters) {
  const pattern = likePattern(q)
  const refs: Ref[] = []
  const wantStudents = filters.scope !== 'groups' && filters.nodeType !== 'group'
  const wantGroups = filters.scope !== 'students' && filters.nodeType !== 'student'
  if (wantStudents) {
    const rows = await db.select({ id: students.id }).from(students).where(and(
      isNull(students.archivedAt),
      sql`${students.displayName} ilike ${pattern} escape '\\'`
    )).orderBy(students.displayName).limit(40)
    for (const row of rows) refs.push({ type: 'student', id: row.id })
  }
  if (wantGroups) {
    const rows = await db.select({ id: groups.id }).from(groups).where(and(
      eq(groups.status, 'active'),
      sql`${groups.name} ilike ${pattern} escape '\\'`
    )).orderBy(groups.name).limit(40)
    for (const row of rows) refs.push({ type: 'group', id: row.id })
  }
  return refs
}

async function scopedOverview(db: Database, filters: GraphFilters) {
  const named = filters.q ? await namedRefs(db, filters.q, filters) : []
  if (filters.q && !named.length) return { nodes: [], edges: [] }
  const studentIds = named.filter((ref) => ref.type === 'student').map((ref) => ref.id)
  const groupIds = named.filter((ref) => ref.type === 'group').map((ref) => ref.id)
  const nameMatch = filters.q
    ? or(
      selectionSql(relationships.sourceType, relationships.sourceId, studentIds, groupIds),
      selectionSql(relationships.targetType, relationships.targetId, studentIds, groupIds)
    )
    : undefined
  const rows = await db.select({
    id: relationships.id,
    sourceType: relationships.sourceType,
    sourceId: relationships.sourceId,
    targetType: relationships.targetType,
    targetId: relationships.targetId,
    relationshipTypeId: relationships.relationshipTypeId,
    status: relationships.status
  }).from(relationships).where(and(
    statusSql(filters.status),
    filters.relationshipTypeId ? eq(relationships.relationshipTypeId, filters.relationshipTypeId) : undefined,
    scopeSql(filters.scope),
    nameMatch
  )).orderBy(desc(relationships.updatedAt)).limit(edgeCap)
  const refs = new Map<string, Ref>()
  for (const ref of named) refs.set(`${ref.type}:${ref.id}`, ref)
  for (const edge of rows) {
    refs.set(`${edge.sourceType}:${edge.sourceId}`, { type: edge.sourceType as EndpointType, id: edge.sourceId })
    refs.set(`${edge.targetType}:${edge.targetId}`, { type: edge.targetType as EndpointType, id: edge.targetId })
  }
  return present(db, [...refs.values()], rows)
}

export async function neighborhood(db: Database, nodeType: EndpointType, nodeId: string, depth = 1) {
  if (nodeType === 'student') {
    const rows = await db.select({ id: students.id }).from(students).where(eq(students.id, nodeId)).limit(1)
    if (!rows[0]) throw ApiError.notFound()
  } else {
    const rows = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, nodeId)).limit(1)
    if (!rows[0]) throw ApiError.notFound()
  }
  const safeDepth = Math.min(Math.max(depth || 1, 1), 3)
  return expand(db, [{ type: nodeType, id: nodeId }], safeDepth)
}

export async function overview(db: Database, filters: GraphFilters) {
  const studentIds = filters.studentIds ?? []
  const groupIds = filters.groupIds ?? []
  if (studentIds.length || groupIds.length) {
    const seeds = await selectedSeeds(db, studentIds, groupIds)
    if (!seeds.length) return { nodes: [], edges: [] }
    if (filters.among) return edgesAmong(db, seeds, filters)
    return expand(db, seeds, 1, filters)
  }
  if (filters.scope && filters.scope !== 'all') return scopedOverview(db, filters)
  const seeds: Ref[] = []
  if (!filters.nodeType || filters.nodeType === 'student') {
    const rows = await db.select({ id: students.id }).from(students).where(and(
      isNull(students.archivedAt),
      filters.q ? sql`${students.displayName} ilike ${likePattern(filters.q)} escape '\\'` : undefined
    )).orderBy(students.displayName)
    for (const row of rows) seeds.push({ type: 'student', id: row.id })
  }
  if (!filters.nodeType || filters.nodeType === 'group') {
    const rows = await db.select({ id: groups.id }).from(groups).where(and(
      eq(groups.status, 'active'),
      filters.q ? sql`${groups.name} ilike ${likePattern(filters.q)} escape '\\'` : undefined
    )).orderBy(groups.name)
    for (const row of rows) seeds.push({ type: 'group', id: row.id })
  }
  if (!seeds.length) return { nodes: [], edges: [] }
  return expand(db, seeds, 1, filters)
}
