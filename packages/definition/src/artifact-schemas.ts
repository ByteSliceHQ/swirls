/**
 * Built-in artifact JSON Schemas referenced by `schema: artifact("<type>")` in `.swirls`
 * and mirrored by `@swirlsv2/artifacts` at runtime.
 */

const MEDIA_ASSET_SCHEMA: Record<string, unknown> = {
  oneOf: [
    {
      type: 'object',
      required: ['id', 'name', 'mediaType', 'size'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        mediaType: { type: 'string' },
        size: { type: 'number' },
        sha256: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        alt: { type: 'string' },
      },
    },
    {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string', format: 'uri' },
        mime: { type: 'string' },
        alt: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        durationSec: { type: 'number' },
        posterUrl: { type: 'string', format: 'uri' },
      },
    },
  ],
}

const BUDGET_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['type', 'amountCents', 'currency'],
  properties: {
    type: { type: 'string', enum: ['daily', 'lifetime'] },
    amountCents: { type: 'integer', minimum: 1 },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
  },
}

const SCHEDULE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    startAt: { type: 'string', format: 'date-time' },
    endAt: { type: 'string', format: 'date-time' },
    timezone: { type: 'string' },
  },
}

const DESTINATION_LINK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['url'],
  properties: {
    url: { type: 'string', format: 'uri' },
    utmSource: { type: 'string' },
    utmMedium: { type: 'string' },
    utmCampaign: { type: 'string' },
    utmContent: { type: 'string' },
    utmTerm: { type: 'string' },
  },
}

const TARGETING_SPEC_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    locations: { type: 'array', items: { type: 'string' } },
    excludedLocations: { type: 'array', items: { type: 'string' } },
    languages: { type: 'array', items: { type: 'string' } },
    ageRange: {
      type: 'object',
      properties: {
        min: { type: 'integer', minimum: 13 },
        max: { type: 'integer', maximum: 100 },
      },
    },
    genders: { type: 'array', items: { type: 'string', enum: ['all', 'male', 'female'] } },
    audiences: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'kind'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          kind: { type: 'string', enum: ['custom', 'lookalike', 'retargeting', 'saved'] },
          exclude: { type: 'boolean' },
        },
      },
    },
    interests: { type: 'array', items: { type: 'string' } },
    jobTitles: { type: 'array', items: { type: 'string' } },
    industries: { type: 'array', items: { type: 'string' } },
    companySizes: { type: 'array', items: { type: 'string' } },
    devices: { type: 'array', items: { type: 'string', enum: ['mobile', 'desktop'] } },
    summary: { type: 'string' },
  },
}

export const BUILTIN_ARTIFACT_TYPES = [
  'social.linkedin.post',
  'social.x.post',
  'social.instagram.post',
  'ads.meta.creative',
  'ads.google.search',
  'ads.linkedin.sponsored',
  'ads.plan',
  'email.message',
  'marketing.article',
] as const

export type BuiltinArtifactType = (typeof BUILTIN_ARTIFACT_TYPES)[number]

export const ARTIFACT_JSON_SCHEMAS: Readonly<Record<BuiltinArtifactType, Record<string, unknown>>> =
  {
    'social.linkedin.post': {
      type: 'object',
      required: ['text'],
      properties: {
        format: { type: 'string', enum: ['post', 'carousel', 'document', 'article'] },
        text: { type: 'string', maxLength: 3000, description: 'LinkedIn post body text' },
        media: { type: 'array', items: MEDIA_ASSET_SCHEMA },
        linkCard: {
          type: 'object',
          required: ['url'],
          properties: {
            url: { type: 'string', format: 'uri' },
            title: { type: 'string' },
            description: { type: 'string' },
            imageUrl: { type: 'string', format: 'uri' },
          },
        },
        visibility: { type: 'string', enum: ['public', 'connections'] },
        scheduledAt: { type: 'string', format: 'date-time' },
      },
    },

    'social.x.post': {
      type: 'object',
      required: ['posts'],
      properties: {
        posts: {
          type: 'array',
          minItems: 1,
          maxItems: 25,
          items: {
            type: 'object',
            required: ['text'],
            properties: {
              text: { type: 'string', description: 'Post text (280 chars unless longform)' },
              media: { type: 'array', items: MEDIA_ASSET_SCHEMA, maxItems: 4 },
              poll: {
                type: 'object',
                required: ['options', 'durationMinutes'],
                properties: {
                  options: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string' } },
                  durationMinutes: { type: 'integer', minimum: 5, maximum: 10080 },
                },
              },
            },
          },
        },
        longform: { type: 'boolean' },
        replySettings: { type: 'string', enum: ['everyone', 'following', 'mentioned'] },
        quoteUrl: { type: 'string', format: 'uri' },
        scheduledAt: { type: 'string', format: 'date-time' },
      },
    },

    'social.instagram.post': {
      type: 'object',
      required: ['format', 'caption', 'media'],
      properties: {
        format: { type: 'string', enum: ['feed', 'carousel', 'reel', 'story'] },
        caption: { type: 'string', maxLength: 2200 },
        media: { type: 'array', items: MEDIA_ASSET_SCHEMA },
        firstComment: { type: 'string' },
        location: { type: 'string' },
        coverFrameUrl: { type: 'string', format: 'uri' },
        scheduledAt: { type: 'string', format: 'date-time' },
      },
    },

    'ads.meta.creative': {
      type: 'object',
      required: ['placements', 'primaryText', 'headline', 'cta', 'destination', 'media'],
      properties: {
        placements: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'string',
            enum: ['facebook_feed', 'instagram_feed', 'instagram_story', 'instagram_reels'],
          },
        },
        primaryText: { type: 'string', description: 'Primary ad copy (~125 chars mobile fold)' },
        headline: { type: 'string', description: 'Headline (~40 chars recommended)' },
        description: { type: 'string' },
        cta: {
          type: 'string',
          enum: [
            'LEARN_MORE',
            'SIGN_UP',
            'SHOP_NOW',
            'BOOK_NOW',
            'CONTACT_US',
            'DOWNLOAD',
            'GET_QUOTE',
            'SUBSCRIBE',
            'WATCH_MORE',
            'APPLY_NOW',
          ],
        },
        destination: DESTINATION_LINK_SCHEMA,
        media: { type: 'array', items: MEDIA_ASSET_SCHEMA },
        carouselCards: {
          type: 'array',
          items: {
            type: 'object',
            required: ['media', 'headline'],
            properties: {
              media: MEDIA_ASSET_SCHEMA,
              headline: { type: 'string' },
              description: { type: 'string' },
              url: { type: 'string', format: 'uri' },
            },
          },
        },
        budget: BUDGET_SCHEMA,
        schedule: SCHEDULE_SCHEMA,
        targeting: TARGETING_SPEC_SCHEMA,
        objective: { type: 'string' },
        conversionEvent: { type: 'string' },
      },
    },

    'ads.google.search': {
      type: 'object',
      required: ['headlines', 'descriptions', 'finalUrl'],
      properties: {
        headlines: {
          type: 'array',
          minItems: 3,
          maxItems: 15,
          items: {
            type: 'object',
            required: ['text'],
            properties: {
              text: { type: 'string', maxLength: 30 },
              pin: { type: 'integer', enum: [1, 2, 3] },
            },
          },
        },
        descriptions: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: {
            type: 'object',
            required: ['text'],
            properties: {
              text: { type: 'string', maxLength: 90 },
              pin: { type: 'integer', enum: [1, 2] },
            },
          },
        },
        finalUrl: DESTINATION_LINK_SCHEMA,
        displayPath: {
          type: 'array',
          maxItems: 2,
          items: { type: 'string', maxLength: 15 },
        },
        sitelinks: {
          type: 'array',
          items: {
            type: 'object',
            required: ['text', 'url'],
            properties: {
              text: { type: 'string', maxLength: 25 },
              description1: { type: 'string', maxLength: 35 },
              description2: { type: 'string', maxLength: 35 },
              url: { type: 'string', format: 'uri' },
            },
          },
        },
        callouts: { type: 'array', items: { type: 'string', maxLength: 25 } },
        keywords: {
          type: 'array',
          items: {
            type: 'object',
            required: ['text', 'matchType'],
            properties: {
              text: { type: 'string' },
              matchType: { type: 'string', enum: ['broad', 'phrase', 'exact'] },
            },
          },
        },
        negativeKeywords: {
          type: 'array',
          items: {
            type: 'object',
            required: ['text', 'matchType'],
            properties: {
              text: { type: 'string' },
              matchType: { type: 'string', enum: ['broad', 'phrase', 'exact'] },
            },
          },
        },
        budget: BUDGET_SCHEMA,
        biddingStrategy: { type: 'string' },
        targeting: TARGETING_SPEC_SCHEMA,
      },
    },

    'ads.linkedin.sponsored': {
      type: 'object',
      required: ['format', 'introText', 'headline', 'cta', 'destination', 'media'],
      properties: {
        format: { type: 'string', enum: ['single_image', 'carousel', 'video'] },
        introText: { type: 'string', maxLength: 600 },
        headline: { type: 'string', maxLength: 200 },
        description: { type: 'string' },
        cta: {
          type: 'string',
          enum: [
            'APPLY',
            'DOWNLOAD',
            'VIEW_QUOTE',
            'LEARN_MORE',
            'SIGN_UP',
            'SUBSCRIBE',
            'REGISTER',
            'JOIN',
            'ATTEND',
            'REQUEST_DEMO',
          ],
        },
        destination: DESTINATION_LINK_SCHEMA,
        media: { type: 'array', items: MEDIA_ASSET_SCHEMA },
        leadGenFormName: { type: 'string' },
        budget: BUDGET_SCHEMA,
        schedule: SCHEDULE_SCHEMA,
        targeting: TARGETING_SPEC_SCHEMA,
      },
    },

    'ads.plan': {
      type: 'object',
      required: ['provider', 'mode', 'summary', 'currency'],
      properties: {
        provider: { type: 'string', enum: ['meta', 'google', 'linkedin', 'tiktok', 'x'] },
        mode: { type: 'string', enum: ['create', 'update'] },
        summary: { type: 'string' },
        currency: { type: 'string', minLength: 3, maxLength: 3 },
        estimatedDailySpendCents: { type: 'integer', minimum: 0 },
        estimatedTotalSpendCents: { type: 'integer', minimum: 0 },
        campaigns: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'status'],
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              status: { type: 'string', enum: ['active', 'paused', 'draft'] },
              objective: { type: 'string' },
              conversionEvent: { type: 'string' },
              attributionWindow: { type: 'string' },
              budget: BUDGET_SCHEMA,
              schedule: SCHEDULE_SCHEMA,
              adSets: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['name', 'status'],
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    status: { type: 'string', enum: ['active', 'paused', 'draft'] },
                    budget: BUDGET_SCHEMA,
                    schedule: SCHEDULE_SCHEMA,
                    bidding: { type: 'string' },
                    targeting: TARGETING_SPEC_SCHEMA,
                    creativeItemIds: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'enabled', 'entityType', 'entityName', 'action'],
            properties: {
              id: { type: 'string' },
              enabled: { type: 'boolean' },
              entityType: {
                type: 'string',
                enum: [
                  'campaign',
                  'ad_set',
                  'ad',
                  'keyword',
                  'negative_keyword',
                  'audience',
                  'bid',
                ],
              },
              entityId: { type: 'string' },
              entityName: { type: 'string' },
              action: { type: 'string', enum: ['create', 'update', 'pause', 'enable', 'remove'] },
              field: { type: 'string' },
              before: {},
              after: {},
              metrics: { type: 'object', additionalProperties: true },
              reason: { type: 'string' },
            },
          },
        },
        metrics: {
          type: 'array',
          items: {
            type: 'object',
            required: ['label', 'value'],
            properties: {
              label: { type: 'string' },
              value: { type: 'string' },
              delta: { type: 'string' },
            },
          },
        },
      },
    },

    'email.message': {
      type: 'object',
      required: ['subject'],
      properties: {
        from: { type: 'string' },
        to: { type: 'string' },
        audience: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string' },
            recipientCount: { type: 'integer', minimum: 0 },
            segmentQuery: { type: 'string' },
          },
        },
        cc: { type: 'string' },
        bcc: { type: 'string' },
        replyTo: { type: 'string' },
        subject: { type: 'string' },
        previewText: { type: 'string' },
        text: { type: 'string' },
        html: { type: 'string' },
        scheduledAt: { type: 'string', format: 'date-time' },
      },
    },

    'marketing.article': {
      type: 'object',
      required: ['format', 'title', 'bodyMarkdown'],
      properties: {
        format: { type: 'string', enum: ['blog', 'landing_page', 'press_release', 'case_study'] },
        title: { type: 'string' },
        slug: { type: 'string' },
        seoTitle: { type: 'string', maxLength: 60 },
        metaDescription: { type: 'string', maxLength: 160 },
        heroMedia: MEDIA_ASSET_SCHEMA,
        bodyMarkdown: { type: 'string' },
        ogCard: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            image: MEDIA_ASSET_SCHEMA,
          },
        },
        cta: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            url: { type: 'string', format: 'uri' },
          },
        },
        scheduledAt: { type: 'string', format: 'date-time' },
      },
    },
  }

const builtinSet = new Set<string>(BUILTIN_ARTIFACT_TYPES)

export function isBuiltinArtifactType(value: string): value is BuiltinArtifactType {
  return builtinSet.has(value)
}

export function getArtifactJsonSchema(type: string): Record<string, unknown> | undefined {
  return isBuiltinArtifactType(type) ? ARTIFACT_JSON_SCHEMAS[type] : undefined
}
