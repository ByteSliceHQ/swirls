/**
 * Parsing for top-level `swarm <name> { … }` blocks.
 */

import type { ConfigValue, SourceRange } from '../ast'
import { readDurationValue } from '../duration'
import type { Token } from '../lexer'
import type { ResourceParserDelegate } from '../parser-delegate'
import type {
  SwarmBudgetCadence,
  SwarmBudgetDecl,
  SwarmChannelDecl,
  SwarmChannelMode,
  SwarmChannelWriters,
  SwarmDecl,
  SwarmMemberDecl,
} from './ast'

function rangeFromTokens(start: Token, end: Token): SourceRange {
  return {
    start: { ...start.range.start },
    end: { ...end.range.end },
  }
}

function parseIdentOrString(
  d: ResourceParserDelegate,
): { value: string; range: SourceRange } | null {
  const tok = d.peek()

  if (tok && (tok.kind === 'identifier' || tok.kind === 'keyword' || tok.kind === 'string')) {
    d.advance()
    return { value: String(tok.value), range: { ...tok.range } }
  }

  return null
}

/**
 * Parse a channel name or filter: identifier/keyword (optionally followed by an
 * immediately adjacent `/…` path token from the lexer, e.g. `support/` or
 * `support/billing`), or a quoted string.
 */
export function parseChannelRefToken(
  d: ResourceParserDelegate,
): { value: string; range: SourceRange } | null {
  const tok = d.peek()

  if (!tok) {
    return null
  }

  if (tok.kind === 'string') {
    d.advance()
    return { value: String(tok.value), range: { ...tok.range } }
  }

  if (tok.kind === 'identifier' || tok.kind === 'keyword') {
    d.advance()
    let value = String(tok.value)
    let endTok = tok

    // Support dotted subchannels (`support.billing` -> `support/billing`).
    while (d.peek()?.kind === 'dot') {
      d.advance()
      const seg = d.peek()

      if (seg && (seg.kind === 'identifier' || seg.kind === 'keyword')) {
        d.advance()
        value += `/${String(seg.value)}`
        endTok = seg
      } else {
        d.error('Expected channel segment after "."', seg)
        break
      }
    }

    // Support slash subchannels/subtree filters without quotes (`support/`, `support/billing`),
    // which the lexer tokenizes as identifier followed immediately by a slash-prefixed string.
    const next = d.peek()

    if (
      next?.kind === 'string' &&
      typeof next.value === 'string' &&
      next.value.startsWith('/') &&
      next.range.start.offset === endTok.range.end.offset
    ) {
      d.advance()
      value += next.value
      endTok = next
    }

    return { value, range: rangeFromTokens(tok, endTok) }
  }

  return null
}

function parseBareIdentList(
  d: ResourceParserDelegate,
  itemLabel: string,
): { names: string[]; ranges: SourceRange[] } | null {
  if (!d.expect('lbracket')) {
    d.error('Expected [', d.peek())
    return null
  }

  const names: string[] = []
  const ranges: SourceRange[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    if (t.kind === 'identifier' || t.kind === 'keyword') {
      d.advance()
      names.push(String(t.value))
      ranges.push({ ...t.range })
      continue
    }

    d.error(`Expected ${itemLabel} name`, t)
    d.parseValue()
  }

  d.expect('rbracket')
  return { names, ranges }
}

function parseChannelList(
  d: ResourceParserDelegate,
): { names: string[]; ranges: SourceRange[] } | null {
  if (!d.expect('lbracket')) {
    d.error('Expected [', d.peek())
    return null
  }

  const names: string[] = []
  const ranges: SourceRange[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const parsed = parseChannelRefToken(d)

    if (parsed) {
      names.push(parsed.value)
      ranges.push(parsed.range)
      continue
    }

    d.error('Expected channel name or quoted channel filter', t)
    d.parseValue()
  }

  d.expect('rbracket')
  return { names, ranges }
}

function parseBudgetBlock(d: ResourceParserDelegate, startTok: Token): SwarmBudgetDecl | null {
  if (!d.expect('lbrace')) {
    d.error('Expected { after budget', d.peek())
    return null
  }

  let activations: number | undefined
  let activationsRange: SourceRange | undefined
  let cadence: SwarmBudgetCadence | undefined
  let cadenceRange: SourceRange | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after budget.${key}`, d.peek())
      break
    }

    if (key === 'activations') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'number') {
        activations = val
        activationsRange = vt?.range
      } else {
        d.error('budget.activations must be an integer', vt)
      }

      continue
    }

    if (key === 'cadence') {
      const ref = parseIdentOrString(d)

      if (ref && (ref.value === 'daily' || ref.value === 'weekly')) {
        cadence = ref.value
        cadenceRange = ref.range
      } else {
        d.error('budget.cadence must be daily or weekly', d.peek())

        if (!ref) {
          d.parseValue()
        }
      }

      continue
    }

    d.error(`Unknown budget property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? startTok

  return {
    activations,
    activationsRange,
    cadence,
    cadenceRange,
    range: rangeFromTokens(startTok, end),
  }
}

const VALID_SWARM_CHANNEL_MODES = new Set<string>(['threads', 'knowledge', 'human_only', 'log'])

function parseWritersList(
  d: ResourceParserDelegate,
): { names: string[]; ranges: SourceRange[] } | null {
  if (!d.expect('lbracket')) {
    d.error('Expected [', d.peek())
    return null
  }

  const names: string[] = []
  const ranges: SourceRange[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const ref = parseIdentOrString(d)

    if (ref) {
      names.push(ref.value)
      ranges.push(ref.range)
      continue
    }

    d.error('Expected member name in writers list', t)
    d.parseValue()
  }

  d.expect('rbracket')
  return { names, ranges }
}

function parseChannelBlock(
  d: ResourceParserDelegate,
  channelKw: Token,
  docComment?: string,
): SwarmChannelDecl | null {
  const nameRef = parseChannelRefToken(d)

  if (!nameRef) {
    d.error('Expected channel name', d.peek())
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected { after channel name', d.peek())
    d.skipToNextBlock()
    return null
  }

  let mode: SwarmChannelMode = 'threads'
  let modeRange: SourceRange | undefined
  let description: string | undefined
  let descriptionRange: SourceRange | undefined
  let maxPeerHops: number | undefined
  let maxPeerHopsRange: SourceRange | undefined
  let maxWake: number | undefined
  let maxWakeRange: SourceRange | undefined
  let writers: SwarmChannelWriters | undefined
  let writersRange: SourceRange | undefined
  let writersRanges: SourceRange[] | undefined
  let wakeOnHumanWrite: boolean | undefined
  let wakeOnHumanWriteRange: SourceRange | undefined
  let archived: boolean | undefined
  let archivedRange: SourceRange | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after channel.${key}`, d.peek())
      break
    }

    if (key === 'mode') {
      const ref = parseIdentOrString(d)

      if (ref && VALID_SWARM_CHANNEL_MODES.has(ref.value)) {
        mode = ref.value as SwarmChannelMode
        modeRange = ref.range
      } else {
        d.error(
          'channel mode must be threads, knowledge, human_only, or log',
          ref ? undefined : d.peek(),
        )

        if (!ref) {
          d.parseValue()
        }
      }

      continue
    }

    if (key === 'description') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'string') {
        description = val
        descriptionRange = vt?.range
      } else {
        d.error('channel description must be a string', vt ?? keyTok)
      }

      continue
    }

    if (key === 'max_peer_hops') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'number') {
        maxPeerHops = val
        maxPeerHopsRange = vt?.range
      } else {
        d.error('channel max_peer_hops must be an integer', vt ?? keyTok)
      }

      continue
    }

    if (key === 'max_wake') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'number') {
        maxWake = val
        maxWakeRange = vt?.range
      } else {
        d.error('channel max_wake must be an integer', vt ?? keyTok)
      }

      continue
    }

    if (key === 'writers') {
      const vt = d.peek()

      if (vt?.kind === 'lbracket') {
        const list = parseWritersList(d)

        if (list) {
          writers = list.names
          writersRange = vt.range
          writersRanges = list.ranges
        }
      } else {
        const ref = parseIdentOrString(d)

        if (ref && (ref.value === 'any' || ref.value === 'human')) {
          writers = ref.value
          writersRange = ref.range
        } else {
          d.error('channel writers must be any, human, or a list of member names', vt ?? keyTok)

          if (!ref) {
            d.parseValue()
          }
        }
      }

      continue
    }

    if (key === 'wake_on_human_write') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'boolean') {
        wakeOnHumanWrite = val
        wakeOnHumanWriteRange = vt?.range
      } else {
        d.error('channel wake_on_human_write must be true or false', vt ?? keyTok)
      }

      continue
    }

    if (key === 'archived') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'boolean') {
        archived = val
        archivedRange = vt?.range
      } else {
        d.error('channel archived must be true or false', vt ?? keyTok)
      }

      continue
    }

    d.error(`Unknown channel property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? channelKw

  return {
    name: nameRef.value,
    nameRange: nameRef.range,
    mode,
    modeRange,
    description,
    descriptionRange,
    maxPeerHops,
    maxPeerHopsRange,
    maxWake,
    maxWakeRange,
    writers,
    writersRange,
    writersRanges,
    wakeOnHumanWrite,
    wakeOnHumanWriteRange,
    archived,
    archivedRange,
    docComment,
    range: rangeFromTokens(channelKw, end),
  }
}

function parseMemberBlock(
  d: ResourceParserDelegate,
  memberKw: Token,
  docComment?: string,
): SwarmMemberDecl | null {
  const nameTok = d.advance()

  if (
    !nameTok ||
    (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword' && nameTok.kind !== 'string')
  ) {
    d.error('Expected member name', nameTok)
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected { after member name', d.peek())
    d.skipToNextBlock()
    return null
  }

  let agent = ''
  let agentRange: SourceRange | undefined
  let profile: string | undefined
  let profileRange: SourceRange | undefined
  let description = ''
  let descriptionRange: SourceRange | undefined
  let channels: string[] | undefined
  let channelsRanges: SourceRange[] | undefined
  let canWake: string[] | undefined
  let canWakeRange: SourceRange | undefined
  let canWakeRanges: SourceRange[] | undefined
  let rest: string | undefined
  let restSeconds: number | undefined
  let restRange: SourceRange | undefined
  let retries: number | undefined
  let retriesRange: SourceRange | undefined
  let tasks: boolean | undefined
  let tasksRange: SourceRange | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after member.${key}`, d.peek())
      break
    }

    if (key === 'agent') {
      const ref = parseIdentOrString(d)

      if (ref) {
        agent = ref.value
        agentRange = ref.range
      } else {
        d.error('Expected agent block name after agent:', d.peek())
        d.parseValue()
      }

      continue
    }

    if (key === 'profile') {
      const ref = parseIdentOrString(d)

      if (ref) {
        profile = ref.value
        profileRange = ref.range
      } else {
        d.error('Expected profile name after profile:', d.peek())
        d.parseValue()
      }

      continue
    }

    if (key === 'description') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'string') {
        description = val
        descriptionRange = vt?.range
      } else {
        d.error('member description must be a string', vt ?? keyTok)
      }

      continue
    }

    if (key === 'channels') {
      const list = parseChannelList(d)

      if (list) {
        channels = list.names
        channelsRanges = list.ranges
      }

      continue
    }

    if (key === 'can_wake') {
      const vt = d.peek()

      if (vt?.kind === 'lbracket') {
        const list = parseWritersList(d)

        if (list) {
          canWake = list.names
          canWakeRange = vt.range
          canWakeRanges = list.ranges
        }
      } else {
        d.error('member can_wake must be a list of member names', vt ?? keyTok)
        d.parseValue()
      }

      continue
    }

    if (key === 'rest') {
      const dur = readDurationValue(d, 'member rest')

      if (dur) {
        rest = dur.literal
        restSeconds = dur.seconds ?? undefined
        restRange = dur.range
      }

      continue
    }

    if (key === 'retries') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'number') {
        retries = val
        retriesRange = vt?.range
      } else {
        d.error('member retries must be an integer', vt ?? keyTok)
      }

      continue
    }

    if (key === 'tasks') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'boolean') {
        tasks = val
        tasksRange = vt?.range
      } else {
        d.error('member tasks must be true or false', vt ?? keyTok)
      }

      continue
    }

    d.error(`Unknown member property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? nameTok

  return {
    name: String(nameTok.value),
    nameRange: { ...nameTok.range },
    agent,
    agentRange,
    profile,
    profileRange,
    description,
    descriptionRange,
    channels,
    channelsRanges,
    canWake,
    canWakeRange,
    canWakeRanges,
    rest,
    restSeconds,
    restRange,
    retries,
    retriesRange,
    tasks,
    tasksRange,
    docComment,
    range: rangeFromTokens(memberKw, end),
  }
}

export function parseSwarmBlock(d: ResourceParserDelegate, docComment?: string): SwarmDecl | null {
  const start = d.expect('keyword')

  if (!start || (start.value as string) !== 'swarm') {
    return null
  }

  const nameTok = d.advance()

  if (!nameTok || (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword')) {
    d.error('Expected swarm name', nameTok)
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected {', d.peek())
    d.skipToNextBlock()
    return null
  }

  let label: string | undefined
  let description: string | undefined
  let objective: string | undefined
  let goals: string[] | undefined
  let goalsRanges: SourceRange[] | undefined
  let instructions: ConfigValue | undefined
  let channels: string[] | undefined
  let channelsRanges: SourceRange[] | undefined
  let tasks: boolean | undefined
  let tasksRange: SourceRange | undefined
  let poll: string | undefined
  let pollSeconds: number | undefined
  let pollRange: SourceRange | undefined
  let enabled: boolean | undefined
  let enabledRange: SourceRange | undefined
  let budget: SwarmBudgetDecl | undefined
  const channelDecls: SwarmChannelDecl[] = []
  const members: SwarmMemberDecl[] = []
  let pendingMemberDoc: string | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment') {
      const next = d.advance()
      pendingMemberDoc = next?.value !== undefined ? String(next.value) : undefined
      continue
    }

    if (t.kind === 'comma') {
      d.advance()
      continue
    }

    if ((t.kind === 'identifier' || t.kind === 'keyword') && t.value === 'channel') {
      const channelDoc = pendingMemberDoc
      pendingMemberDoc = undefined
      d.advance()
      const channel = parseChannelBlock(d, t, channelDoc)

      if (channel) {
        channelDecls.push(channel)
      }

      continue
    }

    if ((t.kind === 'identifier' || t.kind === 'keyword') && t.value === 'member') {
      const memberDoc = pendingMemberDoc
      pendingMemberDoc = undefined
      d.advance()
      const member = parseMemberBlock(d, t, memberDoc)

      if (member) {
        members.push(member)
      }

      continue
    }

    pendingMemberDoc = undefined

    if ((t.kind === 'identifier' || t.kind === 'keyword') && t.value === 'budget') {
      d.advance()

      if (d.peek()?.kind === 'colon') {
        d.advance()
      }

      budget = parseBudgetBlock(d, t) ?? undefined
      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after ${key}`, d.peek())
      break
    }

    if (key === 'label') {
      const val = d.parseValue()

      if (typeof val === 'string') {
        label = val
      } else {
        d.error('swarm label must be a string', keyTok)
      }

      continue
    }

    if (key === 'description') {
      const val = d.parseValue()

      if (typeof val === 'string') {
        description = val
      } else {
        d.error('swarm description must be a string', keyTok)
      }

      continue
    }

    if (key === 'objective') {
      const val = d.parseValue()

      if (typeof val === 'string') {
        objective = val
      } else {
        d.error('swarm objective must be a string', keyTok)
      }

      continue
    }

    if (key === 'goals') {
      const list = parseBareIdentList(d, 'goal')

      if (list) {
        goals = list.names
        goalsRanges = list.ranges
      }

      continue
    }

    if (key === 'instructions') {
      const vt = d.peek()
      const cv = vt ? d.parseConfigValue(vt) : undefined

      if (cv && (cv.kind === 'string' || cv.kind === 'ts_block' || cv.kind === 'ts_file_ref')) {
        if (cv.kind === 'ts_block' && cv.captures?.length) {
          d.error('@ts capture lists are only supported in workflow node fields', vt)
        } else {
          instructions = cv
        }
      } else {
        d.error(
          'swarm instructions must be a string, @ts { … } block, or @ts "path.ts.swirls" file reference',
          vt ?? keyTok,
        )
      }

      continue
    }

    if (key === 'channels') {
      const list = parseChannelList(d)

      if (list) {
        channels = list.names
        channelsRanges = list.ranges
      }

      continue
    }

    if (key === 'tasks') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'boolean') {
        tasks = val
        tasksRange = vt?.range
      } else {
        d.error('swarm tasks must be true or false', vt ?? keyTok)
      }

      continue
    }

    if (key === 'poll') {
      const vt = d.peek()

      if (
        vt &&
        (vt.kind === 'identifier' || vt.kind === 'keyword' || vt.kind === 'string') &&
        String(vt.value) === 'manual'
      ) {
        d.advance()
        poll = 'manual'
        pollSeconds = undefined
        pollRange = { ...vt.range }
      } else {
        const dur = readDurationValue(d, 'swarm poll')

        if (dur) {
          poll = dur.literal
          pollSeconds = dur.seconds ?? undefined
          pollRange = dur.range
        }
      }

      continue
    }

    if (key === 'enabled') {
      const vt = d.peek()
      const val = d.parseValue()

      if (typeof val === 'boolean') {
        enabled = val
        enabledRange = vt?.range
      } else {
        d.error('swarm enabled must be true or false', vt ?? keyTok)
      }

      continue
    }

    d.error(`Unknown swarm property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? nameTok
  const name = String(nameTok.value)

  return {
    name,
    label: label ?? name,
    description,
    objective,
    goals,
    goalsRanges,
    instructions,
    channels,
    channelsRanges,
    ...(channelDecls.length > 0 ? { channelDecls } : {}),
    tasks,
    tasksRange,
    poll,
    pollSeconds,
    pollRange,
    enabled,
    enabledRange,
    budget,
    members,
    docComment,
    range: rangeFromTokens(start, end),
  }
}
