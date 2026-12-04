# Footprint wire contract generation

The nine published contracts listed in [the SDL](../../spec/footprint.graphql) have one
editable declaration. Its typed rules describe wire fields, independent field presence and
value kinds, and constraints such as ECMAScript Unicode patterns and conditional branches.
Footprint's profile validates and normalizes the annotations through Wesley into a versioned
model. The three target projections read that model. GraphQL singleton list inputs are
coerced from the declared input types. The profile supports null-only predicates
and permits null alongside another published value kind. An exact-null public
value needs an explicit Zod null node for matching TypeScript inference, so
generation refuses that form.

Run `bun run contracts:generate` to update the checked-in TypeScript and Zod modules. To verify
the result, run `bun run contracts:check`. Both commands use the toolchain in
[`rust-toolchain.toml`](rust-toolchain.toml), the compiler revision in
[`package.json`](../../package.json), and the target revisions in the Cargo lockfile.
The CLI uses the checked-in artifacts and needs no Rust toolchain.

Freshness checks compare generated TypeScript and Zod bytes and every value in the nine JSON
Schema documents. Existing schema bytes are preserved when the documents agree. A generated
change to an existing document requires a new schema identity before it can be written.
Other result schemas remain registered independently.

The strict TypeScript gate checks both directions of assignability between the generated
types and Zod inference. The boundary fixtures test independently expected accept and reject
outcomes against the generated validators and the published JSON Schema documents. The CLI
tests apply both validators to the actual stream records they read.

The output adapter uses the generated TypeScript payloads and validates credential-redacted
results with the generated Zod validators for these contracts. It keeps the existing JSON
Schema validation path for the other result types. Numeric bounds, patterns, and cross-field
predicates remain runtime checks. The formats bridge uses the installed AJV and ajv-formats
runtime dependencies for URI and date-time subrules, including the existing
[date-time compatibility cases](../../docs/topics/output/date-time-compatibility.md).
