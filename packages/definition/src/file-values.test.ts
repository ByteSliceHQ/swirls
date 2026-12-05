import { describe, expect, test } from 'bun:test'

import {
  FILE_BLOB_KIND,
  FILE_HANDLE_KIND,
  fileBlobSchema,
  fileHandleSchema,
  isFileBlob,
  isFileHandle,
  isTextPresentableMediaType,
  parseFileRetentionLiteral,
  schemaNodeMarksFileValue,
  swirlsFileJsonSchema,
  SWIRLS_FILE_REF,
} from './file-values'

describe('fileHandleSchema', () => {
  test('accepts a valid handle', () => {
    const handle = {
      kind: FILE_HANDLE_KIND,
      id: 'f_abc123',
      mediaType: 'application/pdf',
      name: 'invoice.pdf',
      size: 12345,
      sha256: 'abc',
    }

    expect(fileHandleSchema.parse(handle)).toEqual(handle)
    expect(isFileHandle(handle)).toBe(true)
  })

  test('rejects handles with forbidden shape fields at parse time', () => {
    expect(
      isFileHandle({
        kind: FILE_HANDLE_KIND,
        id: 'x',
        mediaType: 'text/plain',
        name: 'a.txt',
        size: 1,
        bucket: 'secret',
      }),
    ).toBe(false)
  })
})

describe('fileBlobSchema', () => {
  const svg = {
    kind: FILE_BLOB_KIND,
    mediaType: 'image/svg+xml',
    name: 'chart.svg',
    text: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  }

  const png = {
    kind: FILE_BLOB_KIND,
    mediaType: 'image/png',
    name: 'pixel.png',
    base64: 'iVBORw0KGgo=',
  }

  test('the kind is swirls.blob', () => {
    expect(FILE_BLOB_KIND).toBe('swirls.blob')
  })

  test('accepts a blob holding text', () => {
    expect(fileBlobSchema.parse(svg)).toEqual(svg)
    expect(isFileBlob(svg)).toBe(true)
  })

  test('accepts a blob holding base64', () => {
    expect(fileBlobSchema.parse(png)).toEqual(png)
    expect(isFileBlob(png)).toBe(true)
  })

  test('accepts empty content: an empty file is still a file', () => {
    expect(isFileBlob({ ...svg, text: '' })).toBe(true)
    expect(isFileBlob({ ...png, base64: '' })).toBe(true)
  })

  test('rejects a blob holding both base64 and text', () => {
    expect(isFileBlob({ ...svg, base64: 'PHN2Zy8+' })).toBe(false)
  })

  test('rejects a blob holding neither', () => {
    expect(isFileBlob({ kind: FILE_BLOB_KIND, mediaType: 'text/plain', name: 'a.txt' })).toBe(false)
  })

  test('rejects content that is not a string', () => {
    expect(isFileBlob({ ...svg, text: 42 })).toBe(false)
    expect(isFileBlob({ ...png, base64: [1, 2, 3] })).toBe(false)
  })

  test('rejects a missing or empty media type or name', () => {
    expect(isFileBlob({ kind: FILE_BLOB_KIND, name: 'a.txt', text: 'hi' })).toBe(false)
    expect(isFileBlob({ kind: FILE_BLOB_KIND, mediaType: 'text/plain', text: 'hi' })).toBe(false)
    expect(isFileBlob({ ...svg, mediaType: '' })).toBe(false)
    expect(isFileBlob({ ...svg, name: '' })).toBe(false)
  })

  test('rejects any other field', () => {
    expect(isFileBlob({ ...svg, size: 41 })).toBe(false)
    expect(isFileBlob({ ...png, url: 'https://example.com/pixel.png' })).toBe(false)
  })

  test('rejects another kind, and a handle is not a blob', () => {
    expect(isFileBlob({ ...svg, kind: 'blob' })).toBe(false)

    expect(
      isFileBlob({
        kind: FILE_HANDLE_KIND,
        id: 'f_abc123',
        mediaType: 'image/svg+xml',
        name: 'chart.svg',
        size: 41,
      }),
    ).toBe(false)

    expect(isFileHandle(svg)).toBe(false)
  })

  test('rejects values that are not objects', () => {
    expect(isFileBlob(null)).toBe(false)
    expect(isFileBlob('swirls.blob')).toBe(false)
  })
})

describe('schemaNodeMarksFileValue', () => {
  test('matches swirls:file ref', () => {
    expect(schemaNodeMarksFileValue({ $ref: SWIRLS_FILE_REF })).toBe(true)
  })

  test('matches contentMediaType', () => {
    expect(schemaNodeMarksFileValue({ type: 'string', contentMediaType: 'application/pdf' })).toBe(
      true,
    )
  })

  test('does not match plain strings', () => {
    expect(schemaNodeMarksFileValue({ type: 'string' })).toBe(false)
  })
})

describe('isTextPresentableMediaType', () => {
  test('recognizes text-presentable types', () => {
    expect(isTextPresentableMediaType('text/plain')).toBe(true)
    expect(isTextPresentableMediaType('text/markdown')).toBe(true)
  })

  test('rejects binary types', () => {
    expect(isTextPresentableMediaType('application/pdf')).toBe(false)
  })
})

describe('parseFileRetentionLiteral', () => {
  test('parses forever', () => {
    expect(parseFileRetentionLiteral('forever')).toEqual({ mode: 'forever' })
  })

  test('parses day counts', () => {
    expect(parseFileRetentionLiteral('30d')).toEqual({ mode: 'days', days: 30 })
  })

  test('rejects invalid literals', () => {
    expect(parseFileRetentionLiteral('30m')).toBeNull()
    expect(parseFileRetentionLiteral('')).toBeNull()
  })
})

describe('swirlsFileJsonSchema', () => {
  test('defines required handle properties', () => {
    const schema = swirlsFileJsonSchema()
    expect(schema.$id).toBe(SWIRLS_FILE_REF)
    expect(schema.required).toEqual(['kind', 'id', 'mediaType', 'name', 'size'])
    expect(schema.additionalProperties).toBe(false)
  })
})
