import { describe, expect, test } from 'bun:test'

import { FILE_HANDLE_KIND, type FileHandle } from './file-values'
import {
  type Content,
  contentSchema,
  emailContentSchema,
  fileContentSchema,
  isContentEnvelope,
} from './schemas'

const handle: FileHandle = {
  kind: FILE_HANDLE_KIND,
  id: 'file_01jz8k2v9qf0a8m3c7t5x4n6pd',
  mediaType: 'image/png',
  name: 'chart.png',
  size: 2048,
}

/** One envelope of every kind. A kind added to `Content` must be added here. */
const samples: { [K in Content['kind']]: Extract<Content, { kind: K }> } = {
  text: { kind: 'text', text: 'Plain' },
  markdown: { kind: 'markdown', markdown: '# Title' },
  html: { kind: 'html', html: '<p>Hi</p>' },
  image: { kind: 'image', url: 'https://example.com/a.png', mime: 'image/png', alt: 'A' },
  video: { kind: 'video', url: 'https://example.com/a.mp4', poster: 'https://example.com/a.jpg' },
  audio: { kind: 'audio', url: 'https://example.com/a.mp3' },
  email: { kind: 'email', to: 'ada@example.com', subject: 'Hello', text: 'Body' },
  file: { kind: 'file', file: handle },
  json: { kind: 'json', value: { a: 1 } },
  mixed: { kind: 'mixed', parts: [{ kind: 'text', text: 'One' }] },
}

describe('contentSchema', () => {
  for (const [kind, sample] of Object.entries(samples)) {
    test(`accepts a ${kind} envelope`, () => {
      expect(contentSchema.parse(sample)).toEqual(sample)
      expect(isContentEnvelope(sample)).toBe(true)
    })
  }

  test('rejects an unknown kind and a value that is no envelope', () => {
    expect(isContentEnvelope({ kind: 'pdf', url: 'https://example.com/a.pdf' })).toBe(false)
    expect(isContentEnvelope('# Title')).toBe(false)
    expect(isContentEnvelope(null)).toBe(false)
  })

  test('a mixed envelope holds email and file parts, nested', () => {
    const mixed: Content = {
      kind: 'mixed',
      parts: [
        samples.email,
        { kind: 'mixed', parts: [samples.file, { kind: 'html', html: '<b>x</b>' }] },
      ],
    }

    expect(contentSchema.parse(mixed)).toEqual(mixed)
  })

  test('a part that is not content fails the whole envelope', () => {
    expect(isContentEnvelope({ kind: 'mixed', parts: [samples.text, { kind: 'file' }] })).toBe(
      false,
    )
  })
})

describe('email content', () => {
  test('accepts every header and both bodies', () => {
    const email: Content = {
      kind: 'email',
      from: 'Swirls <noreply@example.com>',
      to: 'ada@example.com',
      cc: 'grace@example.com',
      bcc: 'audit@example.com',
      replyTo: 'support@example.com',
      subject: 'Your quote',
      text: 'Plain body',
      html: '<p>HTML body</p>',
    }

    expect(emailContentSchema.parse(email)).toEqual(email)
    expect(contentSchema.parse(email)).toEqual(email)
  })

  test('needs only a recipient and a subject', () => {
    expect(isContentEnvelope({ kind: 'email', to: 'ada@example.com', subject: 'Hello' })).toBe(true)
  })

  test('rejects an email with no recipient or no subject', () => {
    expect(isContentEnvelope({ kind: 'email', subject: 'Hello' })).toBe(false)
    expect(isContentEnvelope({ kind: 'email', to: 'ada@example.com' })).toBe(false)
  })

  test('rejects a header that is not a string', () => {
    expect(isContentEnvelope({ kind: 'email', to: ['ada@example.com'], subject: 'Hello' })).toBe(
      false,
    )
  })
})

describe('file content', () => {
  test('accepts a file handle and an alt text', () => {
    const file: Content = { kind: 'file', file: { ...handle, sha256: 'abc' }, alt: 'Revenue chart' }

    expect(fileContentSchema.parse(file)).toEqual(file)
    expect(contentSchema.parse(file)).toEqual(file)
  })

  test('rejects a file that is not a whole handle', () => {
    const partial = { kind: FILE_HANDLE_KIND, id: 'x' }

    expect(isContentEnvelope({ kind: 'file' })).toBe(false)
    expect(isContentEnvelope({ kind: 'file', file: partial })).toBe(false)
  })

  test('rejects a handle carrying where its bytes are', () => {
    expect(
      isContentEnvelope({ kind: 'file', file: { ...handle, url: 'https://example.com/a.png' } }),
    ).toBe(false)
  })

  test('rejects a blob: only a stored file can be shown', () => {
    expect(
      isContentEnvelope({
        kind: 'file',
        file: { kind: 'swirls.blob', mediaType: 'text/plain', name: 'a.txt', text: 'hi' },
      }),
    ).toBe(false)
  })
})
