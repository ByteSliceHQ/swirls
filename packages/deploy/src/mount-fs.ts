/**
 * The in-memory file system `lowerSwirlsMounts` lays its mounts out in.
 *
 * Every mount sits under one virtual root at `/m/<index>` (the index in the
 * order the mounts were given, never the host's id, which need not be a path
 * segment). Files are text or bytes: `readFileSync(path, 'utf-8')` decodes
 * bytes strictly and `readFileBuffer` answers them exactly, so skill files
 * survive byte for byte.
 */
import { normalize } from 'pathe'

import type { SwirlsWorkspaceFileSystem } from '@swirls/language/workspace'

import { utf8Bytes } from './bytes'
import type { DeployBundleDirent } from './fs'
import type { SkillDeployFs, SkillDeployStat } from './skills/skill-fs'

/** The virtual root every mount directory sits under. */
export const MOUNTS_ROOT = '/m'

/** The internal directory of the mount given at `index`. */
export function mountDirectory(index: number): string {
  return `${MOUNTS_ROOT}/${index}`
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true })
const lenientUtf8 = new TextDecoder('utf-8')

/** Decode UTF-8 text, or answer null when the bytes are not UTF-8. */
export function decodeUtf8(content: string | Uint8Array): string | null {
  if (typeof content === 'string') {
    return content
  }

  try {
    return strictUtf8.decode(content)
  } catch {
    return null
  }
}

/** Decode for display: invalid sequences become U+FFFD. */
export function decodeUtf8Lenient(content: string | Uint8Array): string {
  return typeof content === 'string' ? content : lenientUtf8.decode(content)
}

/** The bytes of a file's content: text as UTF-8. */
export function contentBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? utf8Bytes(content) : content
}

/** A file system that can both resolve `.swirls` files and read skill trees. */
export interface MountFileSystem extends SkillDeployFs, SwirlsWorkspaceFileSystem {}

function clean(path: string): string {
  const normalized = normalize(path)

  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized
}

function enoent(path: string): Error {
  return new Error(`ENOENT: no such file or directory, "${path}"`)
}

/**
 * A byte-safe file system over absolute posix paths. Every ancestor of a file
 * is a directory; a path is never both. Each of `directories` exists even when
 * no file is under it, so a mount with no file lists as empty.
 */
export function createMountFs(
  files: ReadonlyMap<string, string | Uint8Array>,
  directories: readonly string[] = [],
): MountFileSystem {
  const children = new Map<string, Map<string, 'file' | 'dir'>>([['/', new Map()]])

  // A directory is laid out as the parent of a placeholder that is never a file.
  const placeholder = '\0'

  for (const path of [...files.keys(), ...directories.map((dir) => `${dir}/${placeholder}`)]) {
    const parts = path.split('/').filter(Boolean)
    let dir = '/'

    for (const [index, part] of parts.entries()) {
      const isLast = index === parts.length - 1
      const listing = children.get(dir) ?? new Map<string, 'file' | 'dir'>()

      children.set(dir, listing)

      if (isLast) {
        if (part !== placeholder) {
          listing.set(part, 'file')
        }
      } else {
        if (listing.get(part) !== 'file') {
          listing.set(part, 'dir')
        }

        dir = dir === '/' ? `/${part}` : `${dir}/${part}`

        if (!children.has(dir)) {
          children.set(dir, new Map())
        }
      }
    }
  }

  const isDirectory = (path: string): boolean => !files.has(path) && children.has(path)

  return {
    readdirSync(path: string, _options: { withFileTypes: true }): DeployBundleDirent[] {
      const dir = clean(path)

      if (!isDirectory(dir)) {
        throw enoent(path)
      }

      const listing = children.get(dir) ?? new Map<string, 'file' | 'dir'>()

      return [...listing.keys()].sort().map((name) => {
        const kind = listing.get(name)

        return {
          name,
          isDirectory: () => kind === 'dir',
          isFile: () => kind === 'file',
        }
      })
    },

    readFileSync(path: string, _encoding: 'utf-8'): string {
      const content = files.get(clean(path))

      if (content === undefined) {
        throw enoent(path)
      }

      const text = decodeUtf8(content)

      if (text === null) {
        throw new Error(`"${path}" is not UTF-8 text`)
      }

      return text
    },

    readFileBuffer(path: string): Uint8Array {
      const content = files.get(clean(path))

      if (content === undefined) {
        throw enoent(path)
      }

      return contentBytes(content)
    },

    lstatSync(path: string): SkillDeployStat {
      const target = clean(path)

      if (files.has(target)) {
        return { isSymbolicLink: false, isFile: true, isDirectory: false, mode: 0o644 }
      }

      if (children.has(target)) {
        return { isSymbolicLink: false, isFile: false, isDirectory: true, mode: 0o755 }
      }

      throw enoent(path)
    },

    existsSync(path: string): boolean {
      return files.has(clean(path))
    },
  }
}

/** True when `path` is `dir` or below it. */
export function isWithin(dir: string, path: string): boolean {
  const target = normalize(path)

  return target === dir || target.startsWith(`${dir}/`)
}

/**
 * A view of `fs` that reads only below `dir`: what one mount's `.swirls` files
 * may resolve `@ts` files and operation scripts through. A path outside `dir`
 * does not exist and cannot be read.
 */
export function confineTo(fs: MountFileSystem, dir: string): SwirlsWorkspaceFileSystem {
  return {
    readdirSync(path, options) {
      if (!isWithin(dir, path)) {
        throw enoent(path)
      }

      return fs.readdirSync(path, options)
    },
    readFileSync(path, encoding) {
      if (!isWithin(dir, path)) {
        throw new Error(
          `"${path}" is outside this directory: a file may reference only files in its own mount`,
        )
      }

      return fs.readFileSync(path, encoding)
    },
    existsSync(path) {
      return isWithin(dir, path) && fs.existsSync(path)
    },
  }
}
