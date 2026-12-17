import { z } from 'zod'
import { graphScopes } from '../types/entities'
import {
  ConsentStatus,
  EndpointType,
  EntityType,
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
