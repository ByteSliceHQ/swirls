---
'@swirls/deploy': minor
'vscode-swirls': minor
---

`identity <name> { claims: [org_id, org_role] }` declares who signs in the customers of your apps and what is said about each of them. An `access: custom` app names one with `identity: <name>`, and a database grant's `where` can test one of its claims with `@claim.<name>`, for example `where Invoice: { companyId: @claim.org_id }`. The check catches an app that names an identity no block declares and a grant that tests a claim no identity lists, and warns about a role whose `match` does. The block holds no issuer: which provider answers to it is set where the files are deployed, per environment. `identity` is now a keyword, so a block or a node can no longer be named that.
