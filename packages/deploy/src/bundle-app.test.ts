import { describe, expect, test } from 'bun:test'

import { parseDeploymentDefinition } from '@swirls/definition/deployment-definition'
import { parse, type SwirlsFile } from '@swirls/language'

import { buildDeploymentDefinitionPayload } from './bundle'
import { computeDefinitionHash } from './definition-hash'
import { computeDeploymentDefinitionFingerprint } from './deployment-fingerprint'
import { lowerSwirlsMounts } from './mounts'
import { stripEditorMetadata } from './strip-metadata'

describe('app deployment payload', () => {
  test('carries optional page icons into the deployment definition', () => {
    const source = parse(`
app crm_desk {
  label: "CRM Desk"

  page dashboard {
    label: "Dashboard"
    icon: "layout-dashboard"
    render: @openui {
      root = Markdown("Dashboard")
    }
  }
}
`)

    expect(source.errors).toEqual([])
    const payload = buildDeploymentDefinitionPayload(source.ast)
    expect(payload.parseError).toBeNull()

    const definition = parseDeploymentDefinition(payload.definition)
    expect(definition.success).toBe(true)

    if (!definition.success) {
      throw definition.error
    }

    expect(definition.data.apps?.[0]?.pages[0]?.icon).toBe('layout-dashboard')
  })

  test('carries channel pages with resolved agent into the deployment definition', () => {
    const source = parse(`
agent triage {
  provider: openrouter
  model: "gpt4o"
  secrets: ai_creds
}

secret ai_creds {
  vars: [ OPENROUTER_API_KEY ]
}

channel support_room {
  platform: swirls
  agent: triage
}

app support_center {
  label: "Acme Support Center"

  page room {
    icon: "hash"
    channel: support_room
  }
}
`)

    expect(source.errors).toEqual([])
    const payload = buildDeploymentDefinitionPayload(source.ast)
    expect(payload.parseError).toBeNull()

    const definition = parseDeploymentDefinition(payload.definition)
    expect(definition.success).toBe(true)

    if (!definition.success) {
      throw definition.error
    }

    expect(definition.data.apps?.[0]?.pages[0]).toEqual({
      name: 'room',
      icon: 'hash',
      channel: 'support_room',
      agent: 'triage',
    })
  })

  test('carries reviews workflows into the deployment definition', () => {
    const source = parse(`
workflow refund_request {
  label: "Refund"
  root {
    type: code
    code: @ts { return { ok: true } }
  }
}

app review_queue {
  label: "Review queue"

  page pending {
    reviews: [refund_request]
  }
}
`)

    expect(source.errors).toEqual([])
    const payload = buildDeploymentDefinitionPayload(source.ast)
    expect(payload.parseError).toBeNull()

    const definition = parseDeploymentDefinition(payload.definition)
    expect(definition.success).toBe(true)

    if (!definition.success) {
      throw definition.error
    }

    expect(definition.data.apps?.[0]?.pages[0]).toEqual({
      name: 'pending',
      reviews: ['refund_request'],
    })
  })

  test('carries sparse brand tokens into the deployment definition', () => {
    const source = parse(`
app support_center {
  label: "Support"
  brand {
    accent: "#B33A2B"
    tokens {
      light {
        canvas: "#f7f5f1"
        viewport: "#ffffff"
        brand: "#B33A2B"
        brand_foreground: "#ffffff"
        warning: "#a66a1f"
        radius: "8px"
      }
      dark {
        canvas: "#090807"
      }
    }
  }
  page dashboard {
    render: @openui {
      root = Markdown("Dashboard")
    }
  }
}
`)

    expect(source.errors).toEqual([])
    const payload = buildDeploymentDefinitionPayload(source.ast)
    expect(payload.parseError).toBeNull()

    const definition = parseDeploymentDefinition(payload.definition)
    expect(definition.success).toBe(true)

    if (!definition.success) {
      throw definition.error
    }

    expect(definition.data.apps?.[0]?.brand).toEqual({
      accent: '#B33A2B',
      tokens: {
        light: {
          canvas: '#f7f5f1',
          viewport: '#ffffff',
          brand: '#B33A2B',
          brand_foreground: '#ffffff',
          warning: '#a66a1f',
          radius: '8px',
        },
        dark: { canvas: '#090807' },
      },
    })
  })

  test('carries audience policy into the deployment definition', () => {
    const source = parse(`
app client_portal {
  label: "Client Portal"

  audience {
    admission: invite_or_domain
    auth: email_otp
    allow_domains: ["acme.com", "*.partners.acme.com"]
    deny_domains: ["contractors.acme.com"]
  }

  page home {
    render: @openui {
      root = Markdown("Welcome")
    }
  }
}
`)

    expect(source.errors).toEqual([])
    const payload = buildDeploymentDefinitionPayload(source.ast)
    expect(payload.parseError).toBeNull()

    const definition = parseDeploymentDefinition(payload.definition)
    expect(definition.success).toBe(true)

    if (!definition.success) {
      throw definition.error
    }

    expect(definition.data.apps?.[0]?.audience).toEqual({
      admission: 'invite_or_domain',
      auth: 'email_otp',
      allowDomains: ['acme.com', '*.partners.acme.com'],
      denyDomains: ['contractors.acme.com'],
    })
  })

  test('lowers v2 declarative web apps with defaults and all bindings', () => {
    const source = parse(`
secret vendor_keys {
  vars: [RESEND_API_KEY, OPENROUTER_API_KEY]
}

database bookings_db {
  schema: @prisma {
    model Booking {
      id Int @id
    }
  }
}

workflow new_contact {
  label: "New contact"
  root {
    type: code
    code: @ts { return { ok: true } }
  }
}

agent spool_assistant {
  provider: openrouter
  model: "gpt4o"
  secrets: vendor_keys
}

webhook booking_inquiry {
  label: "Booking inquiry"
}

stream activity {
  label: "Activity"
  workflow: new_contact
  version: v1
  versions: {
    v1 {
      schema: @json { { "type": "object" } }
      prepare: @ts { return context.output }
    }
  }
}

disk attachments {
  label: "Attachments"
}

app website {
  repo: "acme-website"
}

app crm {
  label: "Sales CRM"
  description: "Internal pipeline"
  path: "apps/crm"
  framework: tanstack_start
  access: staff
  private_database: true
  databases: [bookings_db]
  workflows: [new_contact]
  agents: [spool_assistant]
  webhooks: [booking_inquiry]
  streams: [activity]
  disks: [attachments]
  secrets: [vendor_keys.RESEND_API_KEY]
  migrate: "bun run db:migrate"
  health_path: "/healthz"
  crons: [
    { path: "/api/cron/sequences", schedule: "*/5 * * * *" }
  ]
}
`)

    expect(source.errors).toEqual([])
    const payload = buildDeploymentDefinitionPayload(source.ast)
    expect(payload.parseError).toBeNull()

    const definition = parseDeploymentDefinition(payload.definition)
    expect(definition.success).toBe(true)

    if (!definition.success) {
      throw definition.error
    }

    const website = definition.data.apps?.find((a) => a.name === 'website')

    expect(website).toMatchObject({
      name: 'website',
      label: 'website',
      kind: 'web',
      repo: 'acme-website',
      path: '.',
      framework: 'tanstack_start',
      access: 'public',
      privateDatabase: false,
      pages: [],
    })

    const crm = definition.data.apps?.find((a) => a.name === 'crm')

    expect(crm).toMatchObject({
      name: 'crm',
      label: 'Sales CRM',
      description: 'Internal pipeline',
      kind: 'web',
      path: 'apps/crm',
      framework: 'tanstack_start',
      access: 'staff',
      privateDatabase: true,
      databases: ['bookings_db'],
      workflows: ['new_contact'],
      agents: ['spool_assistant'],
      webhooks: ['booking_inquiry'],
      streams: ['activity'],
      disks: ['attachments'],
      secrets: [{ block: 'vendor_keys', variable: 'RESEND_API_KEY' }],
      migrate: 'bun run db:migrate',
      healthPath: '/healthz',
      crons: [{ path: '/api/cron/sequences', schedule: '*/5 * * * *' }],
      pages: [],
    })
  })

  test('canonicalizes v2 app bindings in deployment fingerprint and strips editor ranges', () => {
    const first = parse(`
secret keys { vars: [A, B] }
workflow wf_a { label: "A" root { type: code code: @ts { return {} } } }
workflow wf_b { label: "B" root { type: code code: @ts { return {} } } }
app crm {
  label: "CRM"
  path: "apps/crm"
  workflows: [wf_a, wf_b]
  secrets: [keys.A, keys.B]
  crons: [
    { path: "/api/cron/a", schedule: "*/5 * * * *" },
    { path: "/api/cron/b", schedule: "0 * * * *" }
  ]
}
`)

    const reordered = parse(`
secret keys { vars: [A, B] }
workflow wf_a { label: "A" root { type: code code: @ts { return {} } } }
workflow wf_b { label: "B" root { type: code code: @ts { return {} } } }

app crm {
  label: "CRM"
  path: "apps/crm"
  workflows: [wf_b, wf_a]
  secrets: [keys.B, keys.A]
  crons: [
    { path: "/api/cron/b", schedule: "0 * * * *" },
    { path: "/api/cron/a", schedule: "*/5 * * * *" }
  ]
}
`)

    const defA = parseDeploymentDefinition(buildDeploymentDefinitionPayload(first.ast).definition)

    const defB = parseDeploymentDefinition(
      buildDeploymentDefinitionPayload(reordered.ast).definition,
    )

    if (!defA.success || !defB.success) {
      throw new Error('expected valid definitions')
    }

    expect(computeDeploymentDefinitionFingerprint(defA.data)).toBe(
      computeDeploymentDefinitionFingerprint(defB.data),
    )

    const formatted = parse(`
// leading comment
secret keys { vars: [A, B] }
workflow wf_a { label: "A" root { type: code code: @ts { return {} } } }
workflow wf_b { label: "B" root { type: code code: @ts { return {} } } }

app crm {
  label: "CRM"
  path: "apps/crm"
  workflows: [wf_a, wf_b]
  secrets: [keys.A, keys.B]
  crons: [
    { path: "/api/cron/a", schedule: "*/5 * * * *" },
    { path: "/api/cron/b", schedule: "0 * * * *" }
  ]
}
`)

    expect(computeDefinitionHash(stripEditorMetadata(first.ast) as SwirlsFile)).toBe(
      computeDefinitionHash(stripEditorMetadata(formatted.ast) as SwirlsFile),
    )
  })

  test('lowers v2 apps across mounts and enforces cross-mount privateDatabase isolation', () => {
    const ok = lowerSwirlsMounts([
      {
        id: 'automations',
        files: {
          'swirls/core.swirls': `
secret vendor_keys { vars: [RESEND_API_KEY] }
database bookings_db {
  schema: @prisma {
    model Booking {
      id Int @id
    }
  }
}
workflow notify_crm {
  label: "Notify CRM"
  root {
    type: code
    code: @ts(url = apps.crm.url, token = apps.crm.token) {
      return { url, token }
    }
  }
}
`,
        },
      },
      {
        id: 'crm-repo',
        files: {
          'swirls/app.swirls': `
app crm {
  label: "Sales CRM"
  path: "."
  framework: tanstack_start
  access: staff
  private_database: true
  databases: [bookings_db]
  workflows: [notify_crm]
  secrets: [vendor_keys.RESEND_API_KEY]
  migrate: "bun run db:migrate"
  health_path: "/healthz"
}
`,
        },
      },
    ])

    expect(ok.ok).toBe(true)
    expect(ok.diagnostics.filter((d) => d.severity === 'error')).toEqual([])

    expect(
      ok.manifest?.resources.some(
        (r) => r.kind === 'app' && r.name === 'crm' && r.mount === 'crm-repo',
      ),
    ).toBe(true)

    const blocked = lowerSwirlsMounts([
      {
        id: 'automations',
        files: {
          'swirls/bad.swirls': `
workflow peek_private_db {
  label: "Peek"
  root {
    type: database
    database: crm
    operation: query
    run: @ts { return [] }
  }
}
`,
        },
      },
      {
        id: 'crm-repo',
        files: {
          'swirls/app.swirls': `
app crm {
  label: "Sales CRM"
  path: "."
  private_database: true
}
`,
        },
      },
    ])

    expect(blocked.ok).toBe(false)

    expect(
      blocked.diagnostics.some((d) => d.message.includes('app "crm"\'s private_database')),
    ).toBe(true)
  })
})
