/**
 * AST types for top-level `identity name { … }` declarations.
 *
 * An identity says who signs in the people outside a business that its apps serve, and what is
 * said about each of them: a name for apps to give, and the claims roles and grants may test. It
 * holds no address and no key. The host is told, per environment, which provider answers to it.
 */

import type { SourceRange } from '../ast'

export interface IdentityClaimDecl {
  name: string
  range: SourceRange
}

export interface IdentityDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  label?: string
  description?: string
  /** What the provider says about a person, by the names its tokens use (`claims: [org_id]`). */
  claims: IdentityClaimDecl[]
  claimsRange?: SourceRange
  /** Doc comment immediately above this declaration; shown on hover. */
  docComment?: string
  range: SourceRange
}
