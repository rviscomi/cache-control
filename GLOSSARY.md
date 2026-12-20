# Glossary

Domain terms for the HTTP Headers Explainer.

- **Header Family**: A category of HTTP headers sharing a semantic role palette, syntax grammar, and explainer treatment (e.g., Cache-Control, Set-Cookie, Content-Security-Policy, Strict-Transport-Security, or Companion Header).
- **Header Alias**: A short or alternate header identifier (such as `csp` or `hsts`) that resolves to a canonical Header Family.
- **Header Descriptor**: The canonical definition of a Header Family, including its canonical name, route path, default example, directive delimiter, semantic role legend, curated presets, and random example bank.
- **Companion Header**: A response header outside the four dedicated families (such as `Vary`, `Age`, `ETag`, `Permissions-Policy`, `Referrer-Policy`, or CORS headers) that is explained alongside them on a Plate or Response Sheet.
- **Plate**: The annotated visual explanation of a single HTTP header: its color-coded syntax tokens, direct annotations, plain-English synthesis, optional lifecycle timeline or cookie matrix, and contextual note or HTTP Archive fact.
- **Response Sheet**: The vertical multi-header view shown when inspecting a pasted HTTP response block, grouping related Plates and surfacing cross-header Interplay.
- **Interplay**: A conflict, interaction, or missing-pair diagnostic that emerges only when two or more HTTP headers are evaluated together on the same response.
- **Semantic Role**: The meaning-encoded color category assigned to a directive or token within its Header Family (scope, freshness, stale grace, revalidation, restriction, or unknown).
- **Redaction**: Replacing sensitive credential, session, or high-entropy cookie and authorization values with safe placeholders before emitting shareable URLs, HTML metadata, or social preview cards.
