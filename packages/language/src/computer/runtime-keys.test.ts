import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validateComputerBlocks } from './validator'

function messages(source: string): { errors: string[]; diagnostics: string[] } {
  const { ast, errors } = parse(source)

  return {
    errors: errors.map((error) => error.message),
    diagnostics: validateComputerBlocks(ast).map(
      (diagnostic) => `${diagnostic.severity ?? 'error'}: ${diagnostic.message}`,
    ),
  }
}

describe('computer repos:', () => {
  test('parses the short form and the object form with every key', () => {
    const { ast, errors } = parse(`
computer site_desk {
  repos: [
    self,
    "granby-site",
    {
      repo: "report-scripts",
      path: "tools/reports",
      ref: "main",
      access: change,
      title: "Nightly report fixes",
      depth: full,
      submodules: true,
      lfs: false
    },
    { repo: "other", ref: deployed, path: "here" }
  ]
}
`)

    expect(errors).toEqual([])
    const repos = ast.computer[0]?.repos ?? []

    expect(repos.map((entry) => entry.repo.value)).toEqual([
      { kind: 'self' },
      { kind: 'named', name: 'granby-site' },
      { kind: 'named', name: 'report-scripts' },
      { kind: 'named', name: 'other' },
    ])

    expect(repos.map((entry) => entry.short)).toEqual([true, true, false, false])

    expect(repos[2]).toMatchObject({
      path: { value: 'tools/reports' },
      ref: { value: { text: 'main', bare: false } },
      access: { value: 'change' },
      title: { value: 'Nightly report fixes' },
      depth: { value: 'full' },
      submodules: { value: true },
      lfs: { value: false },
    })

    expect(repos[3]?.ref?.value).toEqual({ text: 'deployed', bare: true })
    expect(validateComputerBlocks(ast)).toEqual([])
  })

  test('refuses a bare repository name, an unknown key, a repeated key and a missing repo', () => {
    const { errors } = parse(`
computer box {
  repos: [
    granby_site,
    { repo: "a", branch: "main" },
    { repo: "b", path: "x", path: "y" },
    { path: "z" }
  ]
}
`)

    expect(errors.map((error) => error.message)).toEqual([
      'repos: write the repository name in quotes ("granby_site"), or self for the repository this file is in',
      'Unknown repos property "branch"; expected one of repo, path, ref, access, title, depth, submodules, lfs',
      'repos: "path" is written twice in one entry',
      'repos: an entry needs repo, a quoted repository name or self',
    ])
  })

  test('a malformed entry does not swallow the keys after the list', () => {
    const { ast, errors } = parse(`
computer box {
  repos: [{ repo: "a", access: "change" }]
  idle: "10m"
}
`)

    expect(errors.map((error) => error.message)).toEqual([
      'repos: access takes a bare word, not a quoted string; write access: change',
    ])

    expect(ast.computer[0]?.idle?.seconds).toBe(600)
  })

  test('checks paths, refs, access, depth, title and duplicates', () => {
    const found = messages(`
computer box {
  repos: [
    { repo: "a", path: "/abs" },
    { repo: "b", path: "../up" },
    { repo: "c", ref: main },
    { repo: "d", ref: "head" },
    { repo: "e", ref: "bad..branch" },
    { repo: "f", access: write },
    { repo: "g", depth: deep },
    { repo: "h", title: "Only with change" },
    { repo: "i", path: "repos/a" },
    { repo: "j", path: "tools" },
    { repo: "k", path: "tools/inner" },
    "a"
  ]
}
`)

    expect(found.errors).toEqual([])

    expect(found.diagnostics).toEqual([
      'error: Computer "box" repos: "a": path "/abs" must be relative to the working folder, not start with "/"',
      'error: Computer "box" repos: "b": path "../up" may not hold "." or ".." as a name',
      'error: Computer "box" repos: "c": ref main is not deployed or head; write a branch or commit in quotes ("main")',
      'warning: Computer "box" repos: "d": ref "head" in quotes names a branch called head; write ref: head without quotes for the tip of the deploying branch',
      'error: Computer "box" repos: "e": ref "bad..branch" is not a branch name git accepts (it holds "..", "@{" or "//") or a full 40- or 64-character commit id',
      'error: Computer "box" repos: "f": access must be read or change, got write',
      'error: Computer "box" repos: "g": depth must be shallow or full, got deep',
      'warning: Computer "box" repos: "h": title names the change a step proposes, so it only applies with access: change',
      'error: Computer "box" puts "k" at "tools/inner", inside or around "j" at "tools"; working copies may not nest',
      'error: Computer "box" lists repository "a" twice in repos:',
    ])
  })

  test('two working copies at one default path are refused', () => {
    const found = messages(`
computer box {
  repos: ["site", { repo: "other", path: "repos/site" }]
}
`)

    expect(found.diagnostics).toEqual([
      'error: Computer "box" puts "other" and "site" at the same path "repos/site"; give one a different path:',
    ])
  })

  test('a full commit id is accepted as a ref', () => {
    expect(
      messages(`
computer box {
  repos: [{ repo: "a", ref: "0123456789abcdef0123456789abcdef01234567" }]
}
`).diagnostics,
    ).toEqual([])
  })
})

describe('computer egress:', () => {
  test('accepts exact hosts and wildcards', () => {
    const found = messages(`
computer box {
  egress: ["registry.npmjs.org", "*.githubusercontent.com", "api.example.co.uk"]
}
`)

    expect(found).toEqual({ errors: [], diagnostics: [] })
  })

  test('refuses URLs, ports, paths, addresses, upper case, bad wildcards and duplicates', () => {
    const found = messages(`
computer box {
  egress: [
    "https://api.example.com",
    "api.example.com:443",
    "api.example.com/v1",
    "10.0.0.1",
    "API.example.com",
    "api.*.example.com",
    "*",
    "localhost",
    "*.example.com",
    "cdn.example.com",
    "*.example.com"
  ]
}
`)

    expect(found.diagnostics).toEqual([
      'error: Computer "box" egress "https://api.example.com" is a URL; write the host name alone, without a scheme',
      'error: Computer "box" egress "api.example.com:443" holds a port; write the host name alone',
      'error: Computer "box" egress "api.example.com/v1" holds a path; write the host name alone',
      'error: Computer "box" egress "10.0.0.1" is an IP address; egress takes host names',
      'error: Computer "box" egress "API.example.com" must be written in lower case',
      'error: Computer "box" egress "api.*.example.com" may only use * as the whole first label, as in "*.example.com"',
      'error: Computer "box" egress "*" opens every host; list the hosts the machine needs instead',
      'error: Computer "box" egress "localhost" is not a host name such as "api.example.com" or "*.example.com"',
      'error: Computer "box" lists egress "*.example.com" twice',
      'warning: Computer "box" egress "cdn.example.com" is already allowed by "*.example.com"',
    ])
  })

  test('a bare host is refused at parse time', () => {
    expect(messages('computer box {\n  egress: [example]\n}\n').errors).toEqual([
      'egress: each entry must be a quoted host, such as "api.example.com", or { host: "...", secrets: [...] }',
    ])
  })
})

const MODEL_KEYS = `
secret model_keys {
  label: "Model keys"
  vars: [OPENAI_API_KEY, GITHUB_TOKEN]
}
`

describe('computer egress: secrets', () => {
  test('parses a host with the secrets it may receive beside plain hosts', () => {
    const { ast, errors } = parse(`${MODEL_KEYS}
computer box {
  egress: [
    "pypi.org",
    {
      host: "api.openai.com"
      secrets: [
        { secret: model_keys.OPENAI_API_KEY, header: "authorization", format: bearer },
        { secret: model_keys.GITHUB_TOKEN, header: "x-token" }
      ]
    }
  ]
}
`)

    expect(errors).toEqual([])
    expect(ast.computer[0]?.egress?.[0]).toMatchObject({ host: 'pypi.org' })
    expect(ast.computer[0]?.egress?.[0]).not.toHaveProperty('secrets')

    expect(ast.computer[0]?.egress?.[1]).toMatchObject({
      host: 'api.openai.com',
      secrets: [
        {
          block: 'model_keys',
          variable: 'OPENAI_API_KEY',
          header: 'authorization',
          format: 'bearer',
        },
        { block: 'model_keys', variable: 'GITHUB_TOKEN', header: 'x-token' },
      ],
    })

    expect(validateComputerBlocks(ast)).toEqual([])
  })

  test('round-trips through the serializer', () => {
    const source = `${MODEL_KEYS}
computer box {
  egress: ["pypi.org", { host: "api.openai.com", secrets: [{ secret: model_keys.OPENAI_API_KEY, header: "authorization", format: bearer }] }]
}
`

    const first = parse(source)
    const again = parse(serialize(first.ast))

    expect(again.errors).toEqual([])

    expect(again.ast.computer[0]?.egress).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ host: 'pypi.org' }),
        expect.objectContaining({
          host: 'api.openai.com',
          secrets: [
            expect.objectContaining({
              block: 'model_keys',
              variable: 'OPENAI_API_KEY',
              header: 'authorization',
              format: 'bearer',
            }),
          ],
        }),
      ]),
    )
  })

  test('refuses an undeclared block or variable, a reserved header, an unknown format and a repeat', () => {
    const found = messages(`${MODEL_KEYS}
computer box {
  egress: [
    {
      host: "api.example.com"
      secrets: [
        { secret: vendor.KEY, header: "authorization" },
        { secret: model_keys.MISSING, header: "authorization" },
        { secret: model_keys.OPENAI_API_KEY, header: "Host" },
        { secret: model_keys.OPENAI_API_KEY, header: "archil-token" },
        { secret: model_keys.GITHUB_TOKEN, header: "x token" },
        { secret: model_keys.GITHUB_TOKEN, header: "x-token", format: basic }
      ]
    },
    { host: "plain.example.com", secrets: [] }
  ]
}
`)

    expect(found.errors).toEqual([])

    expect(found.diagnostics).toEqual([
      'error: Computer "box" egress "api.example.com" names secret "vendor.KEY", but no secret block "vendor" is declared',
      'error: Computer "box" egress "api.example.com" names secret "model_keys.MISSING", but secret block "model_keys" has no variable "MISSING"',
      'error: Computer "box" egress "api.example.com" header "Host" is set by the connection itself and cannot carry a secret',
      'error: Computer "box" egress "api.example.com" lists secret "model_keys.OPENAI_API_KEY" twice',
      'error: Computer "box" egress "api.example.com" header "archil-token" is kept for the gateway that forwards the machine’s requests',
      'error: Computer "box" egress "api.example.com" header "x token" is not a header name; use letters, digits and hyphens, such as "authorization"',
      'error: Computer "box" egress "api.example.com" lists secret "model_keys.GITHUB_TOKEN" twice',
      'error: Computer "box" egress "api.example.com" format "basic" is not one of bearer, plain',
      'warning: Computer "box" egress "plain.example.com" lists no secrets; write the host as a plain string, "plain.example.com"',
    ])
  })

  test('a secret written without its variable, or without a header, is refused at parse time', () => {
    expect(
      messages(`computer box {
  egress: [{ host: "a.example.com", secrets: [{ secret: model_keys, header: "x-key" }] }]
}
`).errors,
    ).toEqual(['egress: secret must name a variable of the block, as in model_keys.VARIABLE'])

    expect(
      messages(`computer box {
  egress: [{ host: "a.example.com", secrets: [{ secret: model_keys.KEY }] }]
}
`).errors,
    ).toEqual(['egress: each secret needs header, the request header its value goes in'])
  })
})

describe('computer idle: and keep:', () => {
  test('parses durations to seconds', () => {
    const { ast, errors } = parse('computer box {\n  idle: "30m"\n  keep: "14d"\n}\n')
    expect(errors).toEqual([])
    expect(ast.computer[0]?.idle).toMatchObject({ literal: '30m', seconds: 1800 })
    expect(ast.computer[0]?.keep).toMatchObject({ literal: '14d', seconds: 1_209_600 })
    expect(validateComputerBlocks(ast)).toEqual([])
  })

  test('a bare duration is refused with the quoted form', () => {
    expect(messages('computer box {\n  idle: 30m\n}\n').errors).toEqual([
      'Computer "box" idle must be a quoted duration like "30m" (whole number followed by s, m, h, or d); quote it as "30m"',
    ])
  })

  test('a malformed or zero duration, and a keep shorter than idle', () => {
    expect(messages('computer box {\n  idle: "soon"\n  keep: "0m"\n}\n').diagnostics).toEqual([
      'error: Computer "box" idle must be a quoted duration like "30m" (whole number followed by s, m, h, or d)',
      'error: Computer "box" keep must be longer than zero',
    ])

    expect(messages('computer box {\n  idle: "2h"\n  keep: "30m"\n}\n').diagnostics).toEqual([
      'warning: Computer "box" keeps its machine for 30m, less than idle: 2h; the machine would be deleted before it stops',
    ])
  })
})

describe('computer runtime keys round-trip through the serializer', () => {
  test('serialize then parse gives the same keys', () => {
    const source = `
computer site_desk {
  label: "Website desk"
  resources: { cpus: 1, memory_mib: 2048 }
  repos: [
    self,
    { repo: "granby-site", path: "site", ref: "main", access: change, title: "Seasonal rate update", depth: full, submodules: true, lfs: true },
    { repo: "tracked", ref: head }
  ]
  egress: ["registry.npmjs.org", "*.githubusercontent.com"]
  idle: "15m"
  keep: "7d"
}
`

    const first = parse(source)
    expect(first.errors).toEqual([])
    const text = serialize(first.ast)
    const second = parse(text)
    expect(second.errors).toEqual([])
    expect(serialize(second.ast)).toBe(text)

    const strip = (value: unknown): unknown =>
      JSON.parse(
        JSON.stringify(value, (key, inner) =>
          key === 'range' || key.endsWith('Range') ? undefined : inner,
        ),
      )

    expect(strip(second.ast.computer[0])).toEqual(strip(first.ast.computer[0]))
    expect(text).toContain('  repos: [\n    self,\n')
    expect(text).toContain('  idle: "15m"\n  keep: "7d"\n')
  })

  test('a list of short entries stays on one line', () => {
    const text = serialize(parse('computer box {\n  repos: [self, "site"]\n}\n').ast)
    expect(text).toContain('  repos: [self, "site"]\n')
  })
})
