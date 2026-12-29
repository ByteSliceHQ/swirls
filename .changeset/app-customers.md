---
'@swirls/deploy': minor
'vscode-swirls': minor
---

An `access: custom` app names the identity provider that signs in its customers with `identity: <name>`, and a database grant's `where` can test a claim that provider vouched for with `@claim.<name>`, for example `where Invoice: { companyId: @claim.org_id }`.
