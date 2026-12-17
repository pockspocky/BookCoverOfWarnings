import { describe, expect, it } from 'vitest'
import { filterNeighborhood } from '../../lib/graph/filter'
import type { GraphNeighborhood } from '../../lib/types'

const graph: GraphNeighborhood = {
  nodes: [
    { id: 'student:a', type: 'student', label: 'A' },
    { id: 'student:b', type: 'student', label: 'B' },
    { id: 'student:c', type: 'student', label: 'C' },
    { id: 'group:g', type: 'group', label: 'G' }
  ],
  edges: [
    { id: 'ab', source: 'student:a', target: 'student:b', relationshipTypeId: 'type-1', relationshipTypeName: 'Friend', status: 'active', directed: true },
    { id: 'ag', source: 'group:g', target: 'student:a', relationshipTypeId: 'type-2', relationshipTypeName: 'Member', status: 'active', directed: true },
    { id: 'ended', source: 'student:b', target: 'student:c', relationshipTypeId: 'type-1', relationshipTypeName: 'Friend', status: 'ended', directed: true }
  ]
}

describe('graph filters', () => {
  it('keeps only student-to-student relationships', () => {
    const visible = filterNeighborhood(graph, { scope: 'students' })
    expect(visible.edges.map((edge) => edge.id).sort()).toEqual(['ab', 'ended'])
    expect(visible.nodes.map((node) => node.id).sort()).toEqual(['student:a', 'student:b', 'student:c'])
  })

  it('keeps relationships that touch a group', () => {
    const visible = filterNeighborhood(graph, { scope: 'groupRelationships' })
    expect(visible.edges.map((edge) => edge.id)).toEqual(['ag'])
    expect(visible.nodes.map((node) => node.id).sort()).toEqual(['group:g', 'student:a'])
  })

  it('limits the graph to the named students and the relationships among them', () => {
    const visible = filterNeighborhood(graph, { focusIds: ['student:a', 'student:b'], among: true })
    expect(visible.nodes.map((node) => node.id).sort()).toEqual(['student:a', 'student:b'])
    expect(visible.edges.map((edge) => edge.id)).toEqual(['ab'])
  })

  it('keeps a named student who has no matching relationship', () => {
    const visible = filterNeighborhood(graph, { scope: 'groups', focusIds: ['student:c'] })
    expect(visible.nodes.map((node) => node.id)).toEqual(['student:c'])
    expect(visible.edges).toEqual([])
  })

  it('filters by relationship status without dropping unrelated nodes when every endpoint kind is allowed', () => {
    const visible = filterNeighborhood(graph, { status: 'active' })
    expect(visible.nodes).toHaveLength(4)
    expect(visible.edges.map((edge) => edge.id).sort()).toEqual(['ab', 'ag'])
  })
})
