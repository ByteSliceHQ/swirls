import { describe, expect, test } from 'bun:test'

import { FILE_HANDLE_KIND, type FileHandle } from './file-values'
import {
  type AIAudioOptions,
  type AIEmbedOptions,
  type AIImageOptions,
  type AINodeConfig,
  type AIVideoOptions,
  aiAudioOptionsSchema,
  aiEmbedOptionsSchema,
  aiImageOptionsSchema,
  aiKindSchema,
  aiNodeConfigSchema,
  aiVideoOptionsSchema,
  type Content,
  contentSchema,
  emailContentSchema,
  fileContentSchema,
  isContentEnvelope,
  NODE_CREDIT_POLICIES,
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

describe('ai kinds', () => {
  test('the kinds are text, object, image, audio, video and embed', () => {
    expect(aiKindSchema.options).toEqual(['text', 'object', 'image', 'audio', 'video', 'embed'])
  })

  test('an ai node config accepts every kind, and refuses any other', () => {
    for (const kind of aiKindSchema.options) {
      expect(aiNodeConfigSchema.safeParse({ type: 'ai', kind }).success).toBe(true)
    }

    expect(aiNodeConfigSchema.safeParse({ type: 'ai', kind: 'speech' }).success).toBe(false)
  })

  test('an audio node config keeps its root fields and its options', () => {
    const config: AINodeConfig = {
      type: 'ai',
      kind: 'audio',
      provider: 'openrouter',
      model: 'hexgrad/kokoro-82m',
      prompt: 'Hello',
      options: { voice: 'af_heart', format: 'mp3' },
    }

    expect(aiNodeConfigSchema.parse(config)).toEqual(config)
  })

  test('audio adds no credit tier', () => {
    const { ai } = NODE_CREDIT_POLICIES

    if (ai.kind !== 'ai') {
      throw new Error('expected the ai policy to be priced by tier')
    }

    expect(Object.keys(ai.tiers).sort()).toEqual([
      'cheap',
      'embed',
      'frontier',
      'image',
      'mid',
      'video',
    ])
  })
})

describe('ai image options', () => {
  const all: AIImageOptions = {
    n: 4,
    size: '1024x1024',
    aspectRatio: '16:9',
    resolution: '2K',
    quality: 'high',
    format: 'webp',
    background: 'transparent',
    seed: 42,
  }

  test('accepts every option, and none', () => {
    expect(aiImageOptionsSchema.parse(all)).toEqual(all)
    expect(aiImageOptionsSchema.parse({})).toEqual({})
  })

  test('n is an integer from 1 to 10', () => {
    expect(aiImageOptionsSchema.safeParse({ n: 1 }).success).toBe(true)
    expect(aiImageOptionsSchema.safeParse({ n: 10 }).success).toBe(true)
    expect(aiImageOptionsSchema.safeParse({ n: 0 }).success).toBe(false)
    expect(aiImageOptionsSchema.safeParse({ n: 11 }).success).toBe(false)
    expect(aiImageOptionsSchema.safeParse({ n: 1.5 }).success).toBe(false)
  })

  test('format is png, jpeg or webp', () => {
    for (const format of ['png', 'jpeg', 'webp']) {
      expect(aiImageOptionsSchema.safeParse({ format }).success).toBe(true)
    }

    expect(aiImageOptionsSchema.safeParse({ format: 'gif' }).success).toBe(false)
  })

  test('background is auto, transparent or opaque', () => {
    for (const background of ['auto', 'transparent', 'opaque']) {
      expect(aiImageOptionsSchema.safeParse({ background }).success).toBe(true)
    }

    expect(aiImageOptionsSchema.safeParse({ background: 'white' }).success).toBe(false)
  })

  test('seed is an integer', () => {
    expect(aiImageOptionsSchema.safeParse({ seed: 0.5 }).success).toBe(false)
  })

  test('rejects an option of another kind', () => {
    expect(aiImageOptionsSchema.safeParse({ voice: 'af_heart' }).success).toBe(false)
    expect(aiImageOptionsSchema.safeParse({ temperature: 0.5 }).success).toBe(false)
  })
})

describe('ai audio options', () => {
  const all: AIAudioOptions = {
    voice: 'af_heart',
    format: 'wav',
    speed: 1.25,
    instructions: 'Calm and slow.',
  }

  test('accepts every option, and none', () => {
    expect(aiAudioOptionsSchema.parse(all)).toEqual(all)
    expect(aiAudioOptionsSchema.parse({})).toEqual({})
  })

  test('format is mp3 or wav', () => {
    expect(aiAudioOptionsSchema.safeParse({ format: 'mp3' }).success).toBe(true)
    expect(aiAudioOptionsSchema.safeParse({ format: 'wav' }).success).toBe(true)
    expect(aiAudioOptionsSchema.safeParse({ format: 'ogg' }).success).toBe(false)
  })

  test('rejects a voice or a speed of the wrong type', () => {
    expect(aiAudioOptionsSchema.safeParse({ voice: 1 }).success).toBe(false)
    expect(aiAudioOptionsSchema.safeParse({ speed: 'fast' }).success).toBe(false)
  })

  test('rejects an option of another kind', () => {
    expect(aiAudioOptionsSchema.safeParse({ n: 2 }).success).toBe(false)
    expect(aiAudioOptionsSchema.safeParse({ duration: 4 }).success).toBe(false)
  })
})

describe('ai video options', () => {
  const all: AIVideoOptions = {
    duration: 4,
    resolution: '720p',
    aspectRatio: '16:9',
    size: '1280x720',
    audio: true,
    seed: 7,
  }

  test('accepts every option, and none', () => {
    expect(aiVideoOptionsSchema.parse(all)).toEqual(all)
    expect(aiVideoOptionsSchema.parse({})).toEqual({})
  })

  test('duration and seed are integers, and audio is a boolean', () => {
    expect(aiVideoOptionsSchema.safeParse({ duration: 4.5 }).success).toBe(false)
    expect(aiVideoOptionsSchema.safeParse({ seed: 0.5 }).success).toBe(false)
    expect(aiVideoOptionsSchema.safeParse({ audio: 'on' }).success).toBe(false)
  })

  test('rejects an option of another kind', () => {
    expect(aiVideoOptionsSchema.safeParse({ n: 2 }).success).toBe(false)
    expect(aiVideoOptionsSchema.safeParse({ voice: 'af_heart' }).success).toBe(false)
  })
})

describe('ai embed options', () => {
  test('accepts dimensions, and none', () => {
    const options: AIEmbedOptions = { dimensions: 512 }

    expect(aiEmbedOptionsSchema.parse(options)).toEqual(options)
    expect(aiEmbedOptionsSchema.parse({})).toEqual({})
  })

  test('dimensions is an integer', () => {
    expect(aiEmbedOptionsSchema.safeParse({ dimensions: 512.5 }).success).toBe(false)
    expect(aiEmbedOptionsSchema.safeParse({ dimensions: '512' }).success).toBe(false)
  })

  test('rejects an option of another kind', () => {
    expect(aiEmbedOptionsSchema.safeParse({ n: 2 }).success).toBe(false)
  })
})
