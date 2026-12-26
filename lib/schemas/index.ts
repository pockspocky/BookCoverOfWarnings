import { z } from 'zod'
import { graphScopes } from '../types/entities'
import {
  ConsentStatus,
  EndpointType,
  EntityType,
  EventParticipantKind,
  MatchStatus,
  RecordStatus,
  RelationshipStatus,
  SexualityPreset,
  SubmissionOperation,
  SubmissionStatus,
  UserRole,
  VerificationStatus
} from '../types/enums'

export const uuidSchema = z.string().uuid()
export const isoDateSchema = z.string().datetime({ offset: true }).or(z.string().date())
export const isoDateTimeSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
  message: 'Time is invalid.'
})
export const markdownSchema = z.string().max(20_000)
export const httpsUrlSchema = z.string().url().refine((value) => value.startsWith('https://'), {
  message: 'Only HTTPS URLs are permitted.'
})

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8)
})

export const schoolEmailSchema = (domain: string) =>
  loginSchema.superRefine((value, ctx) => {
    const at = value.email.split('@')[1]?.toLowerCase()
    if (at !== domain.toLowerCase()) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: `Email must use the school domain @${domain}.`
      })
    }
  })

export const privateProfilePatchSchema = z
  .object({
    sexualityPreset: z.enum(SexualityPreset).nullable(),
    sexualityCustom: z.string().max(200).nullable().optional()
  })
  .superRefine((value, ctx) => {
    if (value.sexualityPreset === 'other' && !value.sexualityCustom?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['sexualityCustom'],
        message: 'Custom text is required when using Other / Self-described.'
      })
    }
    if (value.sexualityPreset !== 'other' && value.sexualityCustom) {
      ctx.addIssue({
        code: 'custom',
        path: ['sexualityCustom'],
        message: 'Custom text is only permitted for Other / Self-described.'
      })
    }
  })

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
})

export const studentListQuerySchema = paginationQuerySchema.extend({
  q: z.string().optional(),
  graduationYear: z.coerce.number().int().optional(),
  categoryId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  sort: z.enum(['name', 'graduationYear']).default('name'),
  includeArchived: z.coerce.boolean().optional()
})

export const createRelationshipSchema = z.object({
  sourceType: z.enum(EndpointType),
  sourceId: uuidSchema,
  targetType: z.enum(EndpointType),
  targetId: uuidSchema,
  relationshipTypeId: uuidSchema.optional(),
  relationshipTypeName: z.string().min(1).max(200).optional(),
  generalComment: markdownSchema,
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  createMirroredRelationship: z.boolean().optional().default(false)
}).superRefine((value, ctx) => {
  if (value.sourceType === value.targetType && value.sourceId === value.targetId) {
    ctx.addIssue({ code: 'custom', message: 'A record cannot relate to itself.', path: ['targetId'] })
  }
  if (!value.relationshipTypeId && !value.relationshipTypeName?.trim()) {
    ctx.addIssue({ code: 'custom', message: 'A relationship type is required.', path: ['relationshipTypeName'] })
  }
})

export const eventParticipantWriteSchema = z.object({
  id: uuidSchema,
  kind: z.enum(EventParticipantKind),
  studentId: uuidSchema.nullable().optional(),
  groupId: uuidSchema.nullable().optional(),
  displayName: z.string().max(200).optional(),
  role: z.string().max(100).nullable().optional()
}).superRefine((value, ctx) => {
  if (value.kind === 'student') {
    if (!value.studentId) ctx.addIssue({ code: 'custom', path: ['studentId'], message: 'A student participant needs a student id.' })
    if (value.groupId) ctx.addIssue({ code: 'custom', path: ['groupId'], message: 'A student participant cannot also name a group.' })
  }
  if (value.kind === 'group') {
    if (!value.groupId) ctx.addIssue({ code: 'custom', path: ['groupId'], message: 'A group participant needs a group id.' })
    if (value.studentId) ctx.addIssue({ code: 'custom', path: ['studentId'], message: 'A group participant cannot also name a student.' })
  }
  if (value.kind === 'named') {
    if (value.studentId || value.groupId) {
      ctx.addIssue({ code: 'custom', path: ['kind'], message: 'A named participant cannot point at a directory record.' })
    }
    if (!value.displayName?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['displayName'], message: 'A named participant needs a name.' })
    }
  }
})

export const eventScriptStepSchema = z.discriminatedUnion('kind', [
  z.object({
    id: uuidSchema,
    kind: z.literal('dialogue'),
    speakerParticipantId: uuidSchema,
    line: z.string().min(1).max(4000)
  }),
  z.object({
    id: uuidSchema,
    kind: z.literal('action'),
    actorParticipantId: uuidSchema.nullable().optional(),
    text: z.string().min(1).max(4000)
  })
])

function refineEventTimes(value: { startsAt?: string; endsAt?: string | null }, ctx: z.RefinementCtx) {
  if (!value.startsAt || value.endsAt == null || value.endsAt === '') return
  if (Date.parse(value.endsAt) < Date.parse(value.startsAt)) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End time cannot be earlier than start time.' })
  }
}

function refineEventScript(
  participants: Array<{ id: string }> | undefined,
  script: Array<{ kind: string; speakerParticipantId?: string; actorParticipantId?: string | null }> | undefined,
  ctx: z.RefinementCtx
) {
  if (!participants || !script) return
  const ids = new Set(participants.map((item) => item.id))
  if (ids.size !== participants.length) {
    ctx.addIssue({ code: 'custom', path: ['participants'], message: 'Participant ids must be unique.' })
  }
  script.forEach((step, index) => {
    if (step.kind === 'dialogue' && step.speakerParticipantId && !ids.has(step.speakerParticipantId)) {
      ctx.addIssue({ code: 'custom', path: ['script', index, 'speakerParticipantId'], message: 'The speaker must be a participant in this event.' })
    }
    if (step.kind === 'action' && step.actorParticipantId && !ids.has(step.actorParticipantId)) {
      ctx.addIssue({ code: 'custom', path: ['script', index, 'actorParticipantId'], message: 'The actor must be a participant in this event.' })
    }
  })
}

function refineEventParticipants(
  participants: Array<{ kind: string; studentId?: string | null; groupId?: string | null }> | undefined,
  ctx: z.RefinementCtx
) {
  if (!participants) return
  const studentsSeen = new Set<string>()
  const groupsSeen = new Set<string>()
  participants.forEach((item, index) => {
    if (item.kind === 'student' && item.studentId) {
      if (studentsSeen.has(item.studentId)) {
        ctx.addIssue({ code: 'custom', path: ['participants', index, 'studentId'], message: 'A student can appear only once in an event.' })
      }
      studentsSeen.add(item.studentId)
    }
    if (item.kind === 'group' && item.groupId) {
      if (groupsSeen.has(item.groupId)) {
        ctx.addIssue({ code: 'custom', path: ['participants', index, 'groupId'], message: 'A group can appear only once in an event.' })
      }
      groupsSeen.add(item.groupId)
    }
  })
}

export const eventWriteSchema = z.object({
  title: z.string().min(1).max(200),
  startsAt: isoDateTimeSchema,
  endsAt: isoDateTimeSchema.nullable().optional(),
  motivation: markdownSchema,
  description: markdownSchema,
  participants: z.array(eventParticipantWriteSchema).max(50),
  script: z.array(eventScriptStepSchema).max(500)
}).superRefine((value, ctx) => {
  refineEventTimes(value, ctx)
  refineEventParticipants(value.participants, ctx)
  refineEventScript(value.participants, value.script, ctx)
})

export const eventChangeSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  startsAt: isoDateTimeSchema.optional(),
  endsAt: isoDateTimeSchema.nullable().optional(),
  motivation: markdownSchema.optional(),
  description: markdownSchema.optional(),
  participants: z.array(eventParticipantWriteSchema).max(50).optional(),
  script: z.array(eventScriptStepSchema).max(500).optional()
}).superRefine((value, ctx) => {
  refineEventTimes(value, ctx)
  refineEventParticipants(value.participants, ctx)
  refineEventScript(value.participants, value.script, ctx)
})

export const createSubmissionSchema = z.object({
  entityType: z.enum(EntityType),
  operation: z.enum(SubmissionOperation),
  targetEntityId: uuidSchema.nullable().optional(),
  proposedData: z.record(z.string(), z.unknown()),
  baseVersion: z.number().int().nullable().optional()
})

export const verifyEvidenceSchema = z.object({
  verificationStatus: z.enum(VerificationStatus),
  reliabilityScore: z.number().int().min(1).max(5).nullable()
})

export const profileMatchCorrectionSchema = z.object({
  matchedStudentId: uuidSchema.nullable(),
  matchStatus: z.enum(MatchStatus),
  reason: z.string().min(8).max(500)
})

function splitIds(value?: string) {
  return value?.split(',').map((item) => item.trim()).filter(Boolean) ?? []
}

export const graphOverviewQuerySchema = z.object({
  q: z.string().max(200).optional(),
  nodeType: z.enum(EndpointType).optional(),
  relationshipTypeId: uuidSchema.optional(),
  scope: z.enum(graphScopes).optional(),
  status: z.enum(['active', 'ended']).optional(),
  studentIds: z.string().optional(),
  groupIds: z.string().optional(),
  among: z.union([z.boolean(), z.literal('1'), z.literal('0')]).optional()
}).superRefine((value, ctx) => {
  for (const key of ['studentIds', 'groupIds'] as const) {
    const ids = splitIds(value[key])
    if (ids.length > 20) ctx.addIssue({ code: 'custom', path: [key], message: 'Choose at most 20 records.' })
    if (ids.some((id) => !uuidSchema.safeParse(id).success)) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Ids must be comma-separated UUIDs.' })
    }
  }
}).transform((value) => ({
  q: value.q,
  nodeType: value.nodeType,
  relationshipTypeId: value.relationshipTypeId,
  scope: value.scope,
  status: value.status,
  studentIds: splitIds(value.studentIds),
  groupIds: splitIds(value.groupIds),
  among: value.among === true || value.among === '1'
}))

export const searchFiltersSchema = paginationQuerySchema.extend({
  q: z.string().optional(),
  studentId: uuidSchema.optional(),
  graduationYear: z.coerce.number().int().optional(),
  traitTitle: z.string().optional(),
  traitCategoryId: uuidSchema.optional(),
  groupId: uuidSchema.optional(),
  groupName: z.string().optional(),
  relationshipTypeId: uuidSchema.optional(),
  endpointType: z.enum(EndpointType).optional(),
  endpointId: uuidSchema.optional(),
  connectedToType: z.enum(EndpointType).optional(),
  connectedToId: uuidSchema.optional(),
  verificationStatus: z.enum(VerificationStatus).optional(),
  minReliability: z.coerce.number().int().min(1).max(5).optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  status: z.string().optional(),
  entityTypes: z.array(z.enum(EntityType)).optional()
})

export const consentGrantSchema = z.object({
  subjectStudentId: uuidSchema,
  scope: z.string().min(3),
  entityType: z.enum(EntityType),
  entityId: uuidSchema.nullable(),
  pendingSubmissionId: uuidSchema.nullable(),
  status: z.enum(ConsentStatus)
})

export const roleSchema = z.enum(UserRole)
export const recordStatusSchema = z.enum(RecordStatus)
export const relationshipStatusSchema = z.enum(RelationshipStatus)
export const submissionStatusSchema = z.enum(SubmissionStatus)
