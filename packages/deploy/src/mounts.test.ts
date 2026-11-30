import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

import { z } from 'zod'

import { parseDeploymentDefinition } from '@swirls/definition/deployment-definition'

import { utf8Text } from './bytes'
import { parseDeploymentSourceManifestV2 } from './manifest-v2'
import { lowerSwirlsMounts, type SwirlsMount } from './mounts'

const INTAKE = `
form intake {
  label: "Intake"
  schema: @json {
    { "type": "object", "properties": { "email": { "type": "string" } } }
  }
}

trigger on_intake {
  form:intake -> greet
}
`

const GREET = `
workflow greet {
  label: "Greet"

  root {
    type: code
    label: "Entry"
    code: @ts { return { ok: true } }
  }

  node reply {
    type: code
    label: "Reply"
    code: @ts { return { done: true } }
  }

  flow {
    root -> reply
  }
}
`

const WITH_HELPER = `
workflow helper {
  label: "Helper"

  root {
    type: code
    label: "Entry"
    code: @ts "./step.ts.swirls"
  }
}
`

const AGENT = (skills: string[]) => `
secret creds {
  vars: [OPENROUTER_API_KEY]
}

agent helper_agent {
  provider: openrouter
  model: "gpt-4o"
  secrets: creds
  skills: [ ${skills.join(', ')} ]
}
`

const SKILL_MD = '---\nname: kit\ndescription: A kit\n---\n# Kit\n'

/** A UUIDv8 from a hash of `seed`: what a host might pass as `newId`. */
function uuidV8(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex')
  const variant = ((Number.parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16)

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Standard base64 back to bytes, written out so the test needs no `Buffer`. */
function fromBase64(text: string): Uint8Array {
  const out: number[] = []
  let bits = 0
  let value = 0

  for (const char of text.replace(/=+$/, '')) {
    value = (value << 6) | BASE64.indexOf(char)
    bits += 6

    if (bits >= 8) {
      bits -= 8
      out.push((value >> bits) & 0xff)
    }
  }

  return Uint8Array.from(out)
}

function errorsOf(result: ReturnType<typeof lowerSwirlsMounts>) {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
}

describe('lowerSwirlsMounts', () => {
  test('two mounts referencing each other by bare name lower as one program', () => {
    const result = lowerSwirlsMounts([
      { id: 'front', files: { 'intake.swirls': INTAKE } },
      { id: 'flows', files: new Map([['greet.swirls', GREET]]) },
    ])

    expect(errorsOf(result)).toEqual([])
    expect(result.ok).toBe(true)

    const parsed = parseDeploymentDefinition(result.definition)

    expect(parsed.success).toBe(true)
    expect(parsed.data?.triggers?.map((trigger) => trigger.name)).toEqual(['on_intake'])

    expect(result.sourceFiles.map((file) => [file.mount, file.path])).toEqual([
      ['flows', 'greet.swirls'],
      ['front', 'intake.swirls'],
    ])

    expect(result.mounts.map((mount) => mount.mount)).toEqual(['flows', 'front'])

    const resources = result.manifest?.resources.map((r) => [r.kind, r.name, r.mount, r.path])

    expect(resources).toEqual([
      ['form', 'intake', 'front', 'intake.swirls'],
      ['trigger', 'on_intake', 'front', 'intake.swirls'],
      ['workflow', 'greet', 'flows', 'greet.swirls'],
    ])

    expect(result.manifest?.nodes.map((node) => [node.nodeName, node.mount])).toEqual([
      ['reply', 'flows'],
      ['root', 'flows'],
    ])
  })

  test('a mount with no file contributes nothing, and no file at all is an empty definition', () => {
    const beside = lowerSwirlsMounts([
      { id: 'front', files: { 'intake.swirls': INTAKE, 'greet.swirls': GREET } },
      { id: 'empty', files: {} },
    ])

    expect(errorsOf(beside)).toEqual([])
    expect(beside.ok).toBe(true)
    expect(beside.sourceFiles.map((file) => file.mount)).toEqual(['front', 'front'])

    for (const mounts of [[{ id: 'empty', files: {} }], []] satisfies SwirlsMount[][]) {
      const result = lowerSwirlsMounts(mounts)

      expect(errorsOf(result).map((error) => error.stage)).toEqual(['definition'])
      expect(result.sourceFiles).toEqual([])
    }
  })

  test('a duplicate across mounts is an error at each site, naming the other', () => {
    const result = lowerSwirlsMounts([
      { id: 'one', files: { 'a.swirls': GREET } },
      { id: 'two', files: { 'nested/b.swirls': GREET } },
    ])

    expect(result.ok).toBe(false)
    expect(result.definition).toBeNull()

    const merge = errorsOf(result).filter((diagnostic) => diagnostic.stage === 'merge')

    expect(merge.map((diagnostic) => [diagnostic.mount, diagnostic.path])).toEqual([
      ['one', 'a.swirls'],
      ['two', 'nested/b.swirls'],
    ])

    expect(merge[0]?.message).toBe(
      'Duplicate workflow name "greet": also declared in nested/b.swirls (in mount two).',
    )

    expect(merge[1]?.message).toBe(
      'Duplicate workflow name "greet": also declared in a.swirls (in mount one).',
    )

    for (const diagnostic of merge) {
      expect(diagnostic.range?.start.line).toBeGreaterThan(0)
      expect(diagnostic.related).toHaveLength(1)
      expect(diagnostic.related?.[0]?.mount).toBe(diagnostic.mount === 'one' ? 'two' : 'one')
      expect(diagnostic.related?.[0]?.range?.start.line).toBeGreaterThan(0)
    }
  })

  test('three declarations of one name give three errors, each relating the other two', () => {
    const result = lowerSwirlsMounts([
      { id: 'a', files: { 'x.swirls': GREET, 'y.swirls': GREET } },
      { id: 'b', files: { 'z.swirls': GREET } },
    ])

    const merge = errorsOf(result).filter((diagnostic) => diagnostic.stage === 'merge')

    expect(merge).toHaveLength(3)
    expect(merge.map((diagnostic) => diagnostic.related?.length)).toEqual([2, 2, 2])

    expect(merge[0]?.message).toBe(
      'Duplicate workflow name "greet": also declared in y.swirls, z.swirls (in mount b).',
    )
  })

  test('names are unique per kind: a form and a workflow may share one', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'a',
        files: {
          'form.swirls': `
form greet {
  label: "Greet form"
  schema: @json { { "type": "object" } }
}
`,
        },
      },
      { id: 'b', files: { 'greet.swirls': GREET } },
    ])

    expect(errorsOf(result)).toEqual([])
    expect(result.ok).toBe(true)
  })

  test('a @ts file in another mount is outside this directory, and so is an operation script', () => {
    const result = lowerSwirlsMounts([
      { id: 'm1', files: { 'step.ts.swirls': 'return 1', 'run.sh': 'uptime\n' } },
      {
        id: 'm2',
        files: {
          'helper.swirls': WITH_HELPER.replace('./step.ts.swirls', '../0/step.ts.swirls'),
          'ops.swirls': `
operation uptime {
  command: @sh "../0/run.sh"
}
`,
          'abs.swirls': GREET.replace('greet', 'abs').replace(
            '@ts { return { ok: true } }',
            '@ts "/m/0/step.ts.swirls"',
          ),
        },
      },
    ])

    expect(result.ok).toBe(false)

    const outside = errorsOf(result).filter((diagnostic) =>
      diagnostic.message.includes('is outside this directory'),
    )

    expect(outside.map((diagnostic) => [diagnostic.mount, diagnostic.path])).toEqual([
      ['m2', 'abs.swirls'],
      ['m2', 'helper.swirls'],
      ['m2', 'ops.swirls'],
    ])

    expect(outside[1]?.message).toBe(
      '"../0/step.ts.swirls" is outside this directory: a file may reference only files in its own mount',
    )

    for (const diagnostic of outside) {
      expect(diagnostic.stage).toBe('validate')
      expect(diagnostic.range?.start.line).toBeGreaterThan(0)
    }

    expect(errorsOf(result).some((diagnostic) => diagnostic.message.includes('not found'))).toBe(
      false,
    )
  })

  test('a @ts file in the same mount is read', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'm1',
        files: { 'flows/helper.swirls': WITH_HELPER, 'flows/step.ts.swirls': 'return 42' },
      },
    ])

    expect(errorsOf(result)).toEqual([])
    expect(JSON.stringify(result.definition)).toContain('return 42')
  })

  test('mount ids that are not path segments work and appear verbatim', () => {
    const ids = ['node_modules', '../x', 'a/b']

    const result = lowerSwirlsMounts([
      { id: ids[0] ?? '', files: { 'intake.swirls': INTAKE } },
      { id: ids[1] ?? '', files: { 'greet.swirls': GREET } },
      { id: ids[2] ?? '', files: { 'form.swirls': INTAKE.replace(/intake/g, 'other') } },
    ])

    expect(errorsOf(result)).toEqual([])
    expect(result.ok).toBe(true)
    expect(new Set(result.sourceFiles.map((file) => file.mount))).toEqual(new Set(ids))
    expect(new Set(result.manifest?.resources.map((r) => r.mount))).toEqual(new Set(ids))
    expect(result.mounts.map((mount) => mount.mount).sort()).toEqual([...ids].sort())
  })

  test('duplicate and empty mount ids are mount errors', () => {
    const result = lowerSwirlsMounts([
      { id: 'same', files: { 'a.swirls': GREET } },
      { id: 'same', files: {} },
      { id: '', files: {} },
    ])

    expect(result.ok).toBe(false)

    const mount = errorsOf(result).filter((diagnostic) => diagnostic.stage === 'mount')

    expect(mount).toHaveLength(2)
    expect(mount[0]?.mount).toBe('same')
    expect(mount[0]?.message).toContain('more than once')
    expect(mount[1]?.message).toContain('has no id')
    expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/)
  })

  test('unusable file paths and skills roots are mount errors with their path', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'bad',
        files: {
          '/abs.swirls': GREET,
          'a/../b.swirls': GREET,
          './c.swirls': GREET,
          'd\\e.swirls': GREET,
          '': GREET,
        },
      },
      { id: 'root', files: {}, skillsRoot: '../skills' },
    ])

    const mount = errorsOf(result).filter((diagnostic) => diagnostic.stage === 'mount')

    expect(mount.map((diagnostic) => diagnostic.path)).toEqual([
      '/abs.swirls',
      'a/../b.swirls',
      './c.swirls',
      'd\\e.swirls',
      '',
      undefined,
    ])

    expect(mount[5]?.mount).toBe('root')
    expect(mount[5]?.message).toContain('skillsRoot')
  })

  test('a binary skill file is returned byte for byte', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index)

    const result = lowerSwirlsMounts([
      {
        id: 'kit',
        files: {
          'agent.swirls': `${AGENT(['kit'])}\nskill kit {\n  name: "kit"\n}\n${GREET}`,
          '.agents/skills/kit/SKILL.md': SKILL_MD,
          '.agents/skills/kit/data.bin': bytes,
        },
      },
    ])

    expect(errorsOf(result)).toEqual([])
    expect(result.skillFiles).toHaveLength(1)

    const data = result.skillFiles[0]?.files.find((file) => file.path === 'data.bin')

    expect(data?.size).toBe(256)
    expect(fromBase64(data?.contentBase64 ?? '')).toEqual(bytes)
    expect(result.skillFiles[0]?.mount).toBe('kit')
  })

  test('a .swirls file given as invalid UTF-8 bytes is a parse error at its path', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'm',
        files: { 'good.swirls': GREET, 'bad.swirls': Uint8Array.from([0x66, 0xff, 0xfe, 0x00]) },
      },
    ])

    expect(result.ok).toBe(false)

    expect(errorsOf(result)).toEqual([
      {
        severity: 'error',
        stage: 'parse',
        message: '"bad.swirls" is not UTF-8 text',
        mount: 'm',
        path: 'bad.swirls',
      },
    ])

    expect(result.sourceFiles.find((file) => file.path === 'bad.swirls')?.size).toBe(4)
  })

  test('a .swirls file given as valid UTF-8 bytes lowers like text', () => {
    const result = lowerSwirlsMounts([
      { id: 'm', files: { 'greet.swirls': new TextEncoder().encode(GREET) } },
    ])

    const text = lowerSwirlsMounts([{ id: 'm', files: { 'greet.swirls': GREET } }])

    expect(errorsOf(result)).toEqual([])
    expect(result.fingerprint).toBe(text.fingerprint)
  })

  test('a skill declared in one mount and used by an agent in another is read from the declaring mount', () => {
    const result = lowerSwirlsMounts([
      { id: 'agents', files: { 'agent.swirls': `${AGENT(['kit'])}${GREET}` } },
      {
        id: 'skills',
        files: {
          'skill.swirls': 'skill kit {\n  name: "kit"\n}\n',
          '.agents/skills/kit/SKILL.md': SKILL_MD,
        },
      },
    ])

    expect(errorsOf(result)).toEqual([])

    expect(result.skillFiles.map((bundle) => [bundle.blockName, bundle.mount])).toEqual([
      ['kit', 'skills'],
    ])
  })

  test('a missing skill is an error at the skill block, in its mount', () => {
    const result = lowerSwirlsMounts([
      { id: 'agents', files: { 'agent.swirls': `${AGENT(['kit'])}${GREET}` } },
      { id: 'skills', files: { 'skill.swirls': 'skill kit {\n  name: "kit"\n}\n' } },
    ])

    expect(result.ok).toBe(false)

    expect(errorsOf(result).map((d) => [d.stage, d.mount, d.path, d.range !== undefined])).toEqual([
      ['lower', 'skills', 'skill.swirls', true],
    ])
  })

  test('two mounts with the same skill slug under different blocks give two bundles', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'a',
        files: {
          'a.swirls': `skill kit_a {\n  name: "kit"\n}\n${AGENT(['kit_a', 'kit_b'])}${GREET}`,
          '.agents/skills/kit/SKILL.md': `${SKILL_MD}from a\n`,
        },
      },
      {
        id: 'b',
        files: {
          'b.swirls': 'skill kit_b {\n  name: "kit"\n}\n',
          '.agents/skills/kit/SKILL.md': `${SKILL_MD}from b\n`,
        },
      },
    ])

    expect(errorsOf(result)).toEqual([])

    expect(
      result.skillFiles.map((bundle) => [
        bundle.blockName,
        bundle.mount,
        utf8Text(fromBase64(bundle.files[0]?.contentBase64 ?? ''))
          .trim()
          .split('\n')
          .at(-1),
      ]),
    ).toEqual([
      ['kit_a', 'a', 'from a'],
      ['kit_b', 'b', 'from b'],
    ])
  })

  test('a mount reads its skills from its own skillsRoot', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'm',
        skillsRoot: 'skills',
        files: {
          'agent.swirls': `${AGENT(['kit'])}\nskill kit {\n  name: "kit"\n}\n${GREET}`,
          'skills/kit/SKILL.md': SKILL_MD,
        },
      },
    ])

    expect(errorsOf(result)).toEqual([])
    expect(result.skillFiles[0]?.files.map((file) => file.path)).toEqual(['SKILL.md'])
  })

  test('files that declare different versions are an error at each', () => {
    const result = lowerSwirlsMounts([
      { id: 'a', files: { 'a.swirls': `version: 1\n${GREET}` } },
      { id: 'b', files: { 'b.swirls': `version: 2\n${INTAKE}` } },
    ])

    expect(result.ok).toBe(false)

    const merge = errorsOf(result).filter((diagnostic) => diagnostic.stage === 'merge')

    expect(
      merge.map((diagnostic) => [diagnostic.mount, diagnostic.path, diagnostic.message]),
    ).toEqual([
      ['a', 'a.swirls', 'declares version 1, and b.swirls (in mount b) declares 2'],
      ['b', 'b.swirls', 'declares version 2, and a.swirls (in mount a) declares 1'],
    ])

    expect(merge[0]?.related).toEqual([{ mount: 'b', path: 'b.swirls' }])

    const agreeing = lowerSwirlsMounts([
      { id: 'a', files: { 'a.swirls': `version: 1\n${GREET}` } },
      { id: 'b', files: { 'b.swirls': `version: 1\n${INTAKE}` } },
    ])

    expect(errorsOf(agreeing)).toEqual([])
  })

  test('the definition holds no mount id and no source marks', () => {
    const ids = ['mount-alpha-7f3', 'mount-beta-9c1']

    const result = lowerSwirlsMounts([
      {
        id: ids[0] ?? '',
        files: {
          'intake.swirls': `${INTAKE}\nmock defaults {\n  mode: all\n}\n`,
        },
      },
      {
        id: ids[1] ?? '',
        files: {
          'greet.swirls': `${GREET}
playbook smoke {
  label: "Smoke"
  mocks: defaults

  case happy {
    workflow: greet
    input: @json { { "email": "a@example.com" } }

    expect {
      status: completed
    }
  }
}
`,
        },
      },
    ])

    expect(errorsOf(result)).toEqual([])

    const json = JSON.stringify(result.definition)

    for (const id of ids) {
      expect(json).not.toContain(id)
    }

    expect(json).not.toContain('sourceMount')
    expect(json).not.toContain('sourcePath')
  })

  test('manifest v2 places every named block kind, with its mount and range', () => {
    const result = lowerSwirlsMounts([
      {
        id: 'data',
        files: {
          'data.swirls': `
database crm {
  schema: @prisma { model Deal { id Int @id @@map("deals") } }
  connection app { label: "App" }
}

query open_deals {
  label: "Open deals"
  database: crm
  sql: @sql {
    SELECT COUNT(*)::int AS value FROM deals
  }
}

computer box {}

operation uptime {
  command: @sh { uptime }
}

role finance {
  description: "Finance"
  match {
    department: "finance"
  }
}
`,
        },
      },
      {
        id: 'flows',
        files: {
          'flows.swirls': `${GREET}
mock defaults {
  mode: all
}

playbook smoke {
  label: "Smoke"
  mocks: defaults

  case happy {
    workflow: greet
    input: @json { { "email": "a@example.com" } }

    expect {
      status: completed
    }
  }
}
`,
        },
      },
    ])

    expect(errorsOf(result)).toEqual([])

    const manifest = result.manifest

    expect(parseDeploymentSourceManifestV2(manifest).success).toBe(true)
    expect(manifest?.version).toBe(2)

    const byKind = new Map(manifest?.resources.map((r) => [r.kind, r]))

    for (const [kind, mount] of [
      ['database', 'data'],
      ['query', 'data'],
      ['computer', 'data'],
      ['operation', 'data'],
      ['role', 'data'],
      ['workflow', 'flows'],
      ['mock', 'flows'],
      ['playbook', 'flows'],
    ] as const) {
      const resource = byKind.get(kind)

      expect(resource?.mount).toBe(mount)
      expect(resource?.range.start.line).toBeGreaterThan(0)

      if (kind === 'role') {
        expect(resource?.id).toBeUndefined()
      } else {
        expect(resource?.id).toMatch(/^[0-9a-f-]{36}$/)
      }
    }

    expect(manifest?.mounts.map((mount) => mount.id)).toEqual(['data', 'flows'])

    expect(manifest?.files.map((file) => [file.mount, file.path])).toEqual([
      ['data', 'data.swirls'],
      ['flows', 'flows.swirls'],
    ])

    expect(manifest?.fingerprint).toBe(result.fingerprint)
  })

  test('the fingerprint covers skill files and where files are, not the order of mounts', () => {
    const skill = (content: string): SwirlsMount => ({
      id: 'b',
      files: {
        'skill.swirls': 'skill kit {\n  name: "kit"\n}\n',
        '.agents/skills/kit/notes.md': content,
      },
    })

    const base = lowerSwirlsMounts([{ id: 'a', files: { 'greet.swirls': GREET } }, skill('one')])

    const changedSkill = lowerSwirlsMounts([
      { id: 'a', files: { 'greet.swirls': GREET } },
      skill('two'),
    ])

    const reordered = lowerSwirlsMounts([
      skill('one'),
      { id: 'a', files: { 'greet.swirls': GREET } },
    ])

    const moved = lowerSwirlsMounts([
      { id: 'a', files: {} },
      { ...skill('one'), files: { ...skill('one').files, 'greet.swirls': GREET } },
    ])

    expect(changedSkill.fingerprint).not.toBe(base.fingerprint)
    expect(changedSkill.mounts[1]?.skills).not.toBe(base.mounts[1]?.skills)
    expect(changedSkill.mounts[1]?.sources).toBe(base.mounts[1]?.sources)
    expect(reordered.fingerprint).toBe(base.fingerprint)
    expect(moved.fingerprint).not.toBe(base.fingerprint)
  })

  test('a seeded newId gets every site once, with the declaring mount', () => {
    const calls: Array<[string, string]> = []

    const mounts: SwirlsMount[] = [
      { id: 'front', files: { 'intake.swirls': INTAKE } },
      {
        id: 'flows',
        files: {
          'greet.swirls': GREET,
          'db.swirls':
            'database crm {\n  schema: @prisma { model Deal { id Int @id } }\n  connection app { label: "App" }\n}\n',
        },
      },
    ]

    const result = lowerSwirlsMounts(mounts, {
      newId: (site, mount) => {
        calls.push([site, mount])

        return uuidV8(`shop\0${site}`)
      },
    })

    expect(errorsOf(result)).toEqual([])

    const expected: Array<[string, string]> = [
      ['database:crm', 'flows'],
      ['database:crm/connection:app', 'flows'],
      ['form:intake', 'front'],
      ['trigger:on_intake', 'front'],
      ['workflow:greet', 'flows'],
      ['workflow:greet/edge:root->reply', 'flows'],
      ['workflow:greet/node:reply', 'flows'],
      ['workflow:greet/node:root', 'flows'],
    ]

    expect(calls.sort()).toEqual(expected.sort())

    const parsed = parseDeploymentDefinition(result.definition)

    expect(parsed.success).toBe(true)

    for (const id of JSON.stringify(result.definition).match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? []) {
      expect(z.uuid().safeParse(id).success).toBe(true)
    }
  })

  test('two edges between the same nodes get distinct sites', () => {
    const sites: string[] = []

    const result = lowerSwirlsMounts(
      [
        {
          id: 'm',
          files: {
            'greet.swirls': GREET.replace('root -> reply', 'root -> reply\n    root -> reply'),
          },
        },
      ],
      {
        newId: (site) => {
          sites.push(site)

          return uuidV8(site)
        },
      },
    )

    expect(errorsOf(result)).toEqual([])
    expect(sites).toContain('workflow:greet/edge:root->reply')
    expect(sites).toContain('workflow:greet/edge:root->reply#2')
    expect(new Set(sites).size).toBe(sites.length)
  })

  test('seeded ids are identical for identical mounts, and for an untouched mount when another changes', () => {
    const newId = (site: string) => uuidV8(`shop\0${site}`)
    const flows: SwirlsMount = { id: 'flows', files: { 'greet.swirls': GREET } }

    const first = lowerSwirlsMounts([{ id: 'front', files: { 'intake.swirls': INTAKE } }, flows], {
      newId,
    })

    const again = lowerSwirlsMounts([{ id: 'front', files: { 'intake.swirls': INTAKE } }, flows], {
      newId,
    })

    const changed = lowerSwirlsMounts(
      [
        {
          id: 'front',
          files: {
            'intake.swirls': `${INTAKE}\nform extra {\n  label: "Extra"\n  schema: @json { { "type": "object" } }\n}\n`,
          },
        },
        flows,
      ],
      { newId },
    )

    expect(again.definition).toEqual(first.definition)

    const workflowOf = (result: typeof first) =>
      parseDeploymentDefinition(result.definition).data?.workflows

    expect(workflowOf(changed)).toEqual(workflowOf(first))
    expect(workflowOf(first)?.[0]?.id).toBe(uuidV8('shop\0workflow:greet'))
  })

  test('random mount ids never throw and come back verbatim', () => {
    const alphabet = 'ab/._-\\: é中\u{1F600}\0'

    for (let index = 0; index < 10_000; index++) {
      const length = Math.floor(Math.random() * 12)

      const chars = Array.from({ length }, () =>
        alphabet.charAt(Math.floor(Math.random() * alphabet.length)),
      )

      const id = chars.join('')
      const result = lowerSwirlsMounts([{ id, files: { 'README.md': 'none' } }])

      expect(result.ok).toBe(false)

      if (id.length > 0) {
        expect(result.mounts[0]?.mount).toBe(id)
      }
    }
  })
})
