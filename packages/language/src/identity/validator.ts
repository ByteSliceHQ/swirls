/**
 * Validation for `identity` blocks, and for what tests their claims: a role's `match` here, and
 * `@claim.<name>` in a grant through `declaredClaims`.
 */

import { MAX_IDENTITY_CLAIMS } from '@swirls/definition/deployment-definition'
import { resourceNameSchema } from '@swirls/definition/schemas'

import type { Diagnostic, SourceRange, SwirlsFile } from '../ast'
import { isClaimName } from '../lexer'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import type { IdentityDecl } from './ast'

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

/** Every identity a file can name, in it or elsewhere in the workspace. */
export function identitiesOf(
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): ReadonlyMap<string, IdentityDecl> {
  return new Map([
    ...(workspace?.identityBlocks ?? []),
    ...(ast.identities ?? []).map((identity) => [identity.name, identity] as const),
  ])
}

/** Every claim some identity lists: what a role or a grant may test of a customer. */
export function declaredClaims(
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): ReadonlySet<string> {
  return new Set(
    [...identitiesOf(ast, workspace).values()].flatMap(({ claims }) =>
      claims.map((claim) => claim.name),
    ),
  )
}

function validateClaims(identity: IdentityDecl): Diagnostic[] {
  const out: Diagnostic[] = []
  const at = identity.claimsRange ?? identity.range
  const seen = new Set<string>()

  if (identity.claims.length === 0) {
    out.push(
      diag(
        `Identity "${identity.name}" lists no claims, so no role could tell its people apart; add claims: [org_id], or what your provider says of a person`,
        at,
      ),
    )
  }

  if (identity.claims.length > MAX_IDENTITY_CLAIMS) {
    out.push(diag(`Identity "${identity.name}" lists more than ${MAX_IDENTITY_CLAIMS} claims`, at))
  }

  for (const claim of identity.claims) {
    if (!isClaimName(claim.name)) {
      out.push(
        diag(`Identity "${identity.name}": "${claim.name}" cannot name a claim`, claim.range),
      )
    } else if (seen.has(claim.name)) {
      out.push(
        diag(`Identity "${identity.name}" lists claim "${claim.name}" more than once`, claim.range),
      )
    }

    seen.add(claim.name)
  }

  return out
}

export function validateIdentityBlocks(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []
  const identities = ast.identities ?? []
  const names = new Set<string>()

  for (const identity of identities) {
    const name = resourceNameSchema.safeParse(identity.name)

    if (!name.success) {
      out.push(
        diag(`Identity name: ${name.error.issues[0]?.message ?? 'Invalid name'}`, identity.range),
      )
    }

    if (names.has(identity.name)) {
      out.push(diag(`Duplicate identity name "${identity.name}"`, identity.range))
    }

    names.add(identity.name)
    out.push(...validateClaims(identity))
  }

  // A role's `match` may be for callers other than an app's customers, so a claim no identity
  // lists is a warning, and only where there are identities to compare with.
  if (identitiesOf(ast, options?.workspace).size > 0) {
    const claims = declaredClaims(ast, options?.workspace)

    for (const role of ast.roles) {
      for (const condition of role.match) {
        if (!claims.has(condition.claim)) {
          out.push(
            diag(
              `Role "${role.name}" matches claim "${condition.claim}", which no identity lists, so no customer of an app ever holds it`,
              condition.claimRange ?? condition.range,
              'warning',
            ),
          )
        }
      }
    }
  }

  return out
}
