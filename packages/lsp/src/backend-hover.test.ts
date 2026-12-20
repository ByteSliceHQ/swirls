import { describe, expect, test } from 'bun:test'

import { TextDocument } from 'vscode-languageserver-textdocument'

import { parse } from '@swirls/language'

import { getBackendHover } from './backend-hover'

const TEXT = `database crm {
  schema: @prisma {
    /// Someone Marlow Kitchens works for
    model Client {
      id    String  @id @default(uuid(7))
      /// Name
      name  String
      email String?
    }
  }
  model Client {
    title: name
    append_only: true
  }
}
`

describe('getBackendHover', () => {
  const doc = TextDocument.create('file:///crm.swirls', 'swirls', 1, TEXT)
  const { ast } = parse(TEXT)

  test('hovers the model a settings block names', () => {
    const hover = getBackendHover(doc, { line: 10, character: 9 }, ast)
    expect(hover?.value).toContain('**model Client** in database `crm`')
    expect(hover?.value).toContain('Someone Marlow Kitchens works for')
    expect(hover?.value).toContain('name: String  // Name')
    expect(hover?.value).toContain('email: String?')
    expect(hover?.range?.start).toEqual({ line: 10, character: 8 })
  })

  test('hovers a settings key', () => {
    expect(getBackendHover(doc, { line: 11, character: 5 }, ast)?.value).toContain('**title**')

    expect(getBackendHover(doc, { line: 12, character: 5 }, ast)?.value).toContain(
      '**append_only**',
    )
  })

  test('is silent elsewhere', () => {
    expect(getBackendHover(doc, { line: 6, character: 7 }, ast)).toBeNull()
  })
})
