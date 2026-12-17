import type { GraphEdge, GraphNeighborhood } from '../types'

export const graphScopes = ['all', 'students', 'groups', 'groupRelationships'] as const
export type GraphScope = (typeof graphScopes)[number]
export type GraphStatusFilter = 'active' | 'ended'

export interface GraphViewFilters {
  scope?: GraphScope
  relationshipTypeId?: string
  status?: GraphStatusFilter
  focusIds?: string[]
  among?: boolean
}

function endpointKind(id: string) {
  return id.split(':')[0]
}

export function edgeMatchesScope(edge: Pick<GraphEdge, 'source' | 'target'>, scope: GraphScope = 'all') {
  const source = endpointKind(edge.source)
  const target = endpointKind(edge.target)
  if (scope === 'students') return source === 'student' && target === 'student'
  if (scope === 'groups') return source === 'group' && target === 'group'
  if (scope === 'groupRelationships') return source === 'group' || target === 'group'
  return true
}

export function filterNeighborhood(graph: GraphNeighborhood, filters: GraphViewFilters = {}): GraphNeighborhood {
  const scope = filters.scope && filters.scope !== 'all' ? filters.scope : 'all'
  const focus = new Set(filters.focusIds ?? [])
  const among = Boolean(filters.among && focus.size)
  const edges = graph.edges.filter((edge) => {
    if (!edgeMatchesScope(edge, scope)) return false
    if (filters.relationshipTypeId && edge.relationshipTypeId !== filters.relationshipTypeId) return false
    if (filters.status && edge.status !== filters.status) return false
    if (among && (!focus.has(edge.source) || !focus.has(edge.target))) return false
    return true
  })
  if (scope === 'all' && !among) return { nodes: graph.nodes, edges }
  const keep = new Set<string>(focus)
  if (!among) {
    for (const edge of edges) {
      keep.add(edge.source)
      keep.add(edge.target)
    }
  }
  return { nodes: graph.nodes.filter((node) => keep.has(node.id)), edges }
}
