# Feature Ticket Spec: e3d-tokenize v1

## Summary

Build **e3d-tokenize**: a one-shot, no-UI CLI that tokenizes arbitrary
documents (resumes, certificates, public documents, and similar files) as
NFTs via the existing, shared `E3DNFTManager` contract — the same contract
and the same generic, product-agnostic server-side mint infrastructure
(`nftUpload.js` / `mintSessions.js` / `mintRoutes.js`, `/api/mint/session*`,
the `/mint` client page) already built and proven working for
`e3d-netdoctor`'s `mint` command.

The differentiator feature: given a **list** of documents, tokenize each one
individually, then tokenize one additional NFT representing the **group** as
a whole (a manifest referencing every individual item).

This is deliberately the second caller of the generic mint API — proof that
building it product-agnostic (rather than netdoctor-specific) was the right
call. One small backwards-compatible `e3d` server change is required before
this CLI can preserve arbitrary binary originals: the mint-session JSON API
must accept base64-encoded animation/original-file content and decode it back
to a `Buffer` before pinning.

---

## Why This Exists

- Documents/certificates/resumes are a genuinely different, lower-risk
  category than real property: minting proves **"this exact content existed,
  unaltered, at this wallet, at this time"** — not legal title or truth of
  content. That framing must be explicit in the tool's own docs/messaging,
  not just implied.
- There's a second, independent value beyond authenticity: a **costly
  signal**. A tokenized resume with a real wallet, a real (small) cost, and a
  real on-chain record behind it demonstrates actual hands-on blockchain
  fluency, not just claimed familiarity — valuable in Web3-adjacent hiring
  specifically, not a universal resume upgrade.
- Every NFT minted through `E3DNFTManager` **already** entitles its creator to
  an automatic resale royalty via the standard ERC-2981 `royaltyInfo()`
  interface (10%, contract-wide) — no extra design or flag needed from this
  tool. Worth stating as a benefit in docs; nothing to build for it.
- `e3d.ai/marketplace` already gives every minted NFT a public, no-wallet-
  required view page — combined with the "display without being for sale"
  mode (in progress separately, on the `e3d` client), this becomes the
  shareable, non-crypto-friendly verification link this tool's use cases
  (e.g. "put this link on your resume") depend on. No new viewer needed here.

---

## Verified Technical Facts (do not re-litigate — read before starting)

These were each confirmed by direct testing or by reading the actual
contract/server source during spec discussion, specifically because an
initial assumption turned out to be wrong. Don't re-assume the opposite.

1. **`linkedNFTContracts` (the second parameter to `E3DNFTManager.mintNFT`)
   is not a grouping mechanism.** Traced in `E3DNFTManager.sol`
   (`distributeRoyalties`/`distributeRoyaltiesETH`): it's used only for
   **resale royalty redirection** — on a resale processed through the
   contract's own `buyNFT`, it calls `ownerOf(tokenId)` (this NFT's own
   tokenId) on each linked contract and pays whoever owns that same numbered
   token there. It does not accept wallet addresses, does not support
   "distribute to these people," and silently drops (not refunds) the
   royalty share for any linked contract where the lookup fails. **This
   project always passes `[]` for `linkedNFTContracts`** — grouping is
   implemented entirely via metadata (see Phase 4), and no royalty-
   distribution feature is built in v1 (see Non-Goals).
2. **Headless Chrome's `--screenshot` flag does not reliably render PDF
   page content.** Tested directly (twice, including with
   `--virtual-time-budget=5000`) against both a malformed and a
   Chrome-generated valid PDF: only the PDF viewer's own toolbar chrome
   renders; the page content area stays blank. **PDFs get a generic
   placeholder card image in v1** (rendered via the same, proven
   HTML-screenshot pipeline used for everything else) — the original PDF
   bytes are still fully preserved via the content pin, just without a real
   content thumbnail. A real per-page thumbnail (e.g. via `pdftoppm`/
   poppler, detected-and-optional the same way the browser itself is) is an
   explicit non-goal for v1, not a gap to silently work around.
3. **The server-side pinning helper already supports binary animation/original
   content, but the mint-session route needs one JSON transport field.**
   Confirmed by reading `e3d/server/nftUpload.js`: `animationContent` already
   accepts either a `Buffer` (used as-is — e.g. raw PDF/original file bytes) or
   a string (converted via UTF-8 — e.g. HTML or plain text), and `properties`
   is pinned as an arbitrary, caller-supplied JSON object with no server-side
   opinion about its shape. However, `e3d-tokenize` calls `/api/mint/session`
   over JSON, so raw Buffers cannot be sent directly. Add a small
   backwards-compatible `e3d/server` route/session/upload patch before the CLI
   relies on PDF/original binary preservation:
   - `mintRoutes.js` accepts optional `animationContentBase64`,
     `animationFilename`, and `animationContentType` fields.
   - If `animationContentBase64` is present, decode it with
     `Buffer.from(value, 'base64')` and pass that Buffer to the session store as
     `animationContent`; keep existing string `animationContent` behavior
     unchanged for `e3d-netdoctor`.
   - Pass `animationFilename` through to `nftUpload.js`, defaulting to
     `nft-animation.html` for existing callers and to the original filename for
     tokenized binary files. `animationContentType` is stored/passed for future
     clarity if the upload helper can use it, but v1's existing Pinata helper
     only needs the filename.
4. **Creator royalty is automatic and requires no design work.**
   `E3DNFTManager.royaltyInfo(tokenId, salePrice)` always returns
   `(nftData[tokenId].creator, 10% of salePrice)` for every minted token,
   independent of `linkedNFTContracts`. This is the standard ERC-2981
   interface external marketplaces check on resale. Mention it in the
   README as an inherent benefit; there is nothing to implement.

---

## Product Requirements

### The v1 tool must:

- Accept one or more input files on the command line and tokenize each one
  as an NFT via the existing wallet-session mint flow (no custodial keys —
  the same trust model as `e3d-netdoctor`'s `--wallet` payment and `mint`
  flows: the user's own wallet signs every transaction in a browser, the CLI
  only polls a session for completion).
- Support, at minimum: images (`.png/.jpg/.jpeg/.gif/.webp`), HTML
  (`.html/.htm`), plain text and Markdown (`.txt/.md`), and PDF (`.pdf`,
  placeholder preview image per the verified fact above). Reject any other
  extension with a clear, specific error before minting anything.
- When given more than one file, after all individual items have minted
  successfully, mint one additional **group** NFT whose metadata
  (`properties.members`) references every individual item's `tokenId`,
  `metadataURI`, original filename, and content hash. When given exactly one
  file, skip the group step entirely (no redundant extra mint).
- Compute and include a SHA-256 hash of each original file's raw bytes in its
  `properties`, so a copy of the file can later be independently verified
  against what was actually tokenized.
- Require an explicit `--confirm-public` flag before minting anything — every
  file gets pinned to IPFS **permanently and publicly**, and (unlike
  `e3d-netdoctor`, which auto-redacts local network identifiers before
  minting) this tool has no equivalent redaction step: input-content
  sensitivity is entirely the caller's responsibility, and this must be
  stated plainly in `--help`/README output, not just assumed.
- Fail closed and validate the entire input file list (existence + supported
  extension) **before** minting any file — never partway through a batch.
- Reuse the existing generic `e3d` mint session API flow exactly as
  `e3d-netdoctor` does (`createMintSession`/`getMintSessionResult`, the
  `/mint?session=...` browser page, polling with expiry/timeout handling) —
  with only the Phase 1 backwards-compatible JSON transport extension for
  base64 binary animation/original content.

### Non-Goals (v1)

- **Real per-page PDF thumbnails.** Placeholder card image only (verified
  fact #2 above). A poppler/`pdftoppm`-based real thumbnail, detected the
  same optional way the browser executable is, is a plausible v2 addition —
  not required here.
- **Batch/multicall minting.** Each mint is a real wallet-signed transaction;
  tokenizing N files means N+1 manual browser/MetaMask round trips (N items
  + 1 group). This is an accepted, explicitly-documented tradeoff, not
  something to build around with a relayer or new contract function in v1.
- **Office document formats** (`.docx`/`.xlsx`/`.pptx`/etc.) — out of scope;
  users convert to a supported format first.
- **Real-property tokenization** (houses, boats, deeds, titles, or anything
  implying transfer of legal ownership of a physical asset). Minting an NFT
  does not transfer real-world legal title, and this tool must never present
  or imply otherwise. Entirely out of scope, not just deferred.
- **`linkedNFTContracts`-based royalty distribution to chosen recipients.**
  Per verified fact #1, this doesn't map cleanly onto "pay these wallets" —
  building it correctly would require a separate helper/registry contract,
  which is out of scope for this CLI. `linkedNFTContracts` is always `[]`.
- **Per-item custom name/description overrides.** v1 derives each item's
  name from its filename; `--name`/`--description` flags apply to the group
  NFT only (or the single item, when only one file is given).

---

## Resolved Reuse Decisions

1. **Copy, don't cross-repo-import, from `e3d-netdoctor`.** Same
   "no dependency, copy the code" discipline netdoctor itself follows for
   its own cross-repo reuse. Copy these files near-verbatim (they are
   already fully generic — no netdoctor-specific logic in any of them):
   - `src/e3dMintClient.js` — **not copyable verbatim in isolation**: as
     written in `e3d-netdoctor` it imports `requestJson` from
     `./e3dPaymentsClient.js`, a file that otherwise only contains
     payments-specific code (`E3DPaymentsClient`, credit-quote/purchase
     methods) this project has no use for. Do not copy
     `e3dPaymentsClient.js` alongside it. Instead, inline a minimal,
     self-contained `requestJson(url, options)` directly into this
     project's own `src/e3dMintClient.js` (same body: `fetch`, JSON
     parse, throw an `Error` with `status`/`code`/`body` attached on a
     non-ok response) — same self-containment approach already used for
     `screenshotExport.js` below. The `E3DMintClient` class itself
     (`createMintSession`/`getMintSessionResult`) is otherwise copied
     unchanged.
   - `src/walletMintFlow.js` — near-verbatim, with one tokenize-required
     extension: `resolveMintViaWallet(...)` must accept optional
     `animationContentBase64`, `animationFilename`, and `animationContentType`
     parameters and pass them through to `mintClient.createMintSession(...)`.
     Keep `pollForMintSessionResult` and `buildMintPageUrl` unchanged. Note
     for Phase 4: `resolveMintViaWallet` resolves to only `{tokenId, txHash}`
     — `metadataURI` is available solely via the `onMintUrl(url, metadataURI)`
     callback, not the return value.
   - The screenshot-rendering pipeline (netdoctor's
     `src/screenshotExport.js` + the `findBrowserExecutable` helper from its
     `src/pdfExport.js`) — copy **only** the browser-discovery +
     screenshot-capture logic into this project's own
     `src/screenshotExport.js`, self-contained (this project has no need for
     actual PDF *export*/`--print-to-pdf`, only the screenshot capability —
     do not bring over unrelated PDF-export code). Generalize it to accept
     either HTML content (writes to a temp file, netdoctor's current
     behavior) **or** an existing file path directly (skips the temp-file
     write) — needed so the placeholder-card renderer and the
     HTML/text-file renderer can share one code path.
2. **Do not touch `e3d/client/`, and keep `e3d/server/` changes limited to
   Phase 1.** Per verified fact #3, the generic pinning helper already
   supports the needed content model; the only shared-server change in scope
   is the backwards-compatible JSON transport extension for binary
   animation/original content. Do not add tokenize-specific routes or product
   branches.

---

# Phased Implementation Plan

Each phase is scoped to be run as its own `codex-spec-runner` ticket, ordered
so the project is left in a working, testable state after any phase. Run
**one ticket per phase** (five tickets total, Phase 1 → 5, in order) — the
"Codex-spec-runner ticket suggestions" listed under each phase are
illustrative sub-step names/commit-message hooks for that one ticket, not an
instruction to split a phase into multiple separate tickets.

---

## Phase 1 — Mint API Binary Animation Compatibility

### Objective

Make the existing generic `e3d` mint-session API able to transport arbitrary
binary animation/original-file content over JSON without breaking existing
string-based callers such as `e3d-netdoctor`.

### Scope

In the `e3d` repository only (`/Users/mini/e3d`; run this phase from that repo
or give the runner write access to it before starting Phase 1):

- `server/mintRoutes.js`: accept optional `animationContentBase64`,
  `animationFilename`, and `animationContentType` fields on
  `/api/mint/session` and `/mint/session`. If `animationContentBase64` is
  present, decode it with `Buffer.from(String(value), 'base64')` and pass the
  resulting Buffer to the session store as `animationContent`; otherwise keep
  passing the existing `body.animationContent` value unchanged.
- `server/mintSessions.js`: thread optional `animationFilename` and
  `animationContentType` through to `nftUploadService.pinNftMetadata(...)`.
- `server/nftUpload.js`: accept optional `animationFilename` and
  `animationContentType`; when pinning animation/original content, call
  `uploadImageToIPFS(animationBuffer, animationFilename || 'nft-animation.html')`.
  Preserve current behavior for existing callers that only pass string
  `animationContent`.
- Tests: extend `server/mintRoutes.test.js`, `server/mintSessions.test.js`,
  and/or `server/nftUpload.test.js` to prove base64 PDF bytes decode back to
  the original Buffer and are uploaded with the supplied filename.

### Requirements

- Backwards compatible: existing `animationContent: '<html>...'` requests from
  `e3d-netdoctor` must continue to pin exactly as before.
- Do not add a product-specific route or tokenize-specific server branch; this
  remains part of the generic mint API.
- Reject malformed base64 with a clear 400-level error rather than silently
  pinning corrupted content. Do not rely on `Buffer.from(value, 'base64')`
  alone for validation; validate that the field is a non-empty base64 string
  and that re-encoding the decoded bytes matches the normalized input.

### Acceptance Criteria

- A mint-session create request with
  `{ animationContentBase64, animationFilename: 'resume.pdf',
  animationContentType: 'application/pdf' }` results in the upload service
  receiving a Buffer equal to the original PDF bytes and filename
  `resume.pdf`.
- A mint-session create request with existing string `animationContent`
  continues to upload UTF-8 HTML content with filename `nft-animation.html`.
- Existing mint-route/session tests still pass.

### Verification

- From the `e3d` repo: run the relevant server test suite, including
  `server/mintRoutes.test.js`, `server/mintSessions.test.js`, and
  `server/nftUpload.test.js`.

### Codex-spec-runner ticket suggestions

- `mint-api-animation-base64`
- `mint-api-animation-filename`
- `mint-api-binary-animation-tests`

---

## Phase 2 — Repo Scaffolding & Copied Wallet-Mint Primitives

### Objective

Stand up a runnable `e3d-tokenize` project skeleton with the already-proven,
fully-generic wallet-mint plumbing copied over from `e3d-netdoctor`, verified
working standalone before any new document-handling logic is added.

### Scope

- `package.json` (`"type": "module"`, `test`/`start` scripts, no new runtime
  dependencies), `bin/e3d-tokenize.js` (env-file autoload via
  `process.loadEnvFile` wrapped in try/catch for ENOENT, then a **dynamic**
  `await import('../src/cli.js')` — not a static import — mirroring
  `e3d-netdoctor/bin/e3d-netdoctor.js` exactly, since static imports are
  hoisted ahead of `loadEnvFile()` in ESM).
- Copy `src/walletMintFlow.js` from `e3d-netdoctor` near-verbatim, with only
  the pass-through extension for `animationContentBase64`,
  `animationFilename`, and `animationContentType` described in Resolved Reuse
  Decision #1. Copy `src/e3dMintClient.js` with the `requestJson` inlined per
  Resolved Reuse Decision #1 above (do **not** copy `e3dPaymentsClient.js` —
  it's not needed and pulls in unrelated payments-specific code), and extend
  `createMintSession(...)` to include optional `animationContentBase64`,
  `animationFilename`, and `animationContentType` fields in the JSON body when
  supplied.
- Create `src/screenshotExport.js` per Resolved Reuse Decision #1 above —
  self-contained browser discovery (`findBrowserExecutable`) + headless
  screenshot capture, generalized to accept HTML content or an existing file
  path.
- `.gitignore` including `.env`, `node_modules`.
- `git init` the new repo if not already a git working tree (this folder
  currently has no `.git`) — do this before or as part of this phase, since
  later phases and `codex-spec-runner` tickets generally expect a repo root.
- Copy the corresponding test files (`test/e3dMintClient.test.js`,
  `test/walletMintFlow.test.js`, `test/screenshotExport.test.js`) from
  `e3d-netdoctor`, adjusted for the new package name and the Phase 1
  binary-animation pass-through fields.

### Requirements

- Zero new npm dependencies — matches the "no dependency" discipline already
  established in `e3d-netdoctor`.
- No import of, or dependency on, anything inside the `e3d-netdoctor`
  package itself — files are copied, not referenced cross-repo.
- `node --test` runs fully offline (injected fakes for `fetch`/`spawn`), no
  real network calls, matching `e3d-netdoctor`'s test discipline.

### Acceptance Criteria

- `npm install && node --test` succeeds from a clean clone with 0 failures.
- `bin/e3d-tokenize.js` runs and prints usage/help with no arguments, without
  crashing on a missing `.env` file.

### Verification

- `cd /Users/mini/e3d-tokenize && npm install && node --test`
- `node bin/e3d-tokenize.js` (no args) prints usage and exits 0 or 1
  cleanly, no stack trace.

### Codex-spec-runner ticket suggestions

- `tokenize-repo-scaffold`
- `tokenize-copied-mint-primitives`
- `tokenize-screenshot-export`

---

## Phase 3 — Document Renderer

### Objective

Given any single input file, produce a uniform representation ready to hand to
the generic mint API — regardless of the file's actual type:
`{ name, image, animationContent?, animationContentBase64?,
animationFilename?, animationContentType?, sha256 }`.

### Scope

New `src/documentRenderer.js`, exporting a function (e.g.
`renderDocument(filePath)`) that:
- Detects type by file extension (case-insensitive).
- **Images** (`.png/.jpg/.jpeg/.gif/.webp`): reads the file directly as
  `image`; `animationContent` is omitted (the image is the content).
- **HTML** (`.html/.htm`): reads the file's text, renders it via
  `screenshotExport.js` for `image`; the original HTML text as
  `animationContent`.
- **Text/Markdown** (`.txt/.md`): wraps the raw text in a minimal styled
  HTML template (monospace font, padding, wrapped text — no external
  stylesheet), renders that via `screenshotExport.js` for `image`; the
  original raw text as `animationContent`.
- **PDF** (`.pdf`): renders a generic placeholder card
  (e.g. `"📄 PDF Document — <filename>"`, plain HTML) via
  `screenshotExport.js` for `image`, per verified fact #2 — **do not**
  attempt to screenshot the PDF's own content; the original PDF file's raw
  bytes encoded as `animationContentBase64`, with `animationFilename` set to
  the original basename and `animationContentType: 'application/pdf'`. Do not
  return a raw Buffer for JSON transport.
- **Any other extension**: throws a clear error listing the supported
  extensions — no silent fallback, no attempt at Office-format conversion.
- Computes `sha256` (Node's built-in `crypto.createHash('sha256')`, no new
  dependency) over the original file's raw bytes, included in the returned
  object for the caller to place into `properties`.

### Requirements

- Must not mutate or write over the original input file at any point.
- All rendering (HTML/text/PDF-placeholder) goes through the one shared
  `screenshotExport.js` code path from Phase 2 — no second rendering
  mechanism.
- Errors for unsupported types must name the actual supported list, not a
  generic "unsupported file" message.

### Acceptance Criteria

- Given a sample PNG, HTML file, text file, Markdown file, and PDF, each
  produces a non-empty `image` buffer and a plausible `sha256` (64 hex
  chars) matching an independently computed hash of the same file.
- An unsupported extension (e.g. `.docx`) throws before any rendering is
  attempted.

### Verification

- `test/documentRenderer.test.js`: one case per supported type (using
  injected `spawnImpl` for the screenshot calls, matching
  `e3d-netdoctor/test/screenshotExport.test.js`'s conventions — no real
  Chrome invocation in unit tests), plus the unsupported-extension rejection
  case. `node --test` passes.
- Manual: render one real sample of each supported type against a real local
  Chrome install, visually confirm the produced PNGs are non-blank and
  reasonable (especially the PDF placeholder card, and the HTML/text
  screenshots).

### Codex-spec-runner ticket suggestions

- `tokenize-document-renderer`
- `tokenize-pdf-placeholder-card`
- `tokenize-integrity-hash`

---

## Phase 4 — Mint CLI Command

### Objective

Wire the document renderer and the copied wallet-mint primitives together
into the actual `mint` command: tokenize one file, or tokenize a list and
also tokenize the group.

### Scope

`src/cli.js`:

```
e3d-tokenize mint <file...> --wallet <address> --confirm-public [--name "..."] [--description "..."]
```

- Parse args: one or more file paths, `--wallet` (required), `--confirm-public`
  (required boolean flag), optional `--name`/`--description` (apply to the
  group NFT when multiple files are given, or to the single item when only
  one is given).
- Validate up front, before minting anything: every file exists and has a
  supported extension (reuse `documentRenderer.js`'s type-detection to fail
  fast without rendering). Missing `--wallet` or `--confirm-public` is
  rejected immediately with a clear message — `--confirm-public`'s message
  must explain *why* (permanent, public IPFS pin), not just that it's
  required.
- Instantiate one `new E3DMintClient({ e3dBaseUrl: process.env.E3D_BASE_URL })`
  for the whole command invocation (defaults to `https://e3d.ai` when unset,
  per the class's own default) and pass `source: 'tokenize'` on every
  `resolveMintViaWallet` call, so mints from this tool are distinguishable
  from netdoctor's in any server-side analytics.
- For each file, **sequentially** (never in parallel — each mint is a real
  browser visit + wallet approval):
  1. Render via `documentRenderer.js`.
  2. Build `properties: { kind: 'tokenized_document', originalFilename,
     fileType, sha256 }`.
  3. Call `resolveMintViaWallet` (from the copied `walletMintFlow.js`) with
     `linkedNFTContracts` omitted/empty per the verified fact above; pass
     through `animationContent` for text/HTML, or
     `animationContentBase64`/`animationFilename`/`animationContentType` for
     PDF/binary originals; and provide an `onMintUrl(url, metadataURI)`
     callback — print that item's mint URL as it's produced, and **capture
     `metadataURI` from this callback**
     (`resolveMintViaWallet`'s resolved value only contains `{tokenId,
     txHash}`; `metadataURI` is not part of it). Poll, then record
     `{filename, tokenId, txHash, metadataURI, sha256}` for this item —
     the `metadataURI` and `sha256` are needed for the group manifest below.
- If more than one file was given: after all individual items are minted,
  build one more item — the **group** — with a simple generated cover card
  image (e.g. `"📁 <name> — N tokenized documents"`, rendered the same way
  via `screenshotExport.js`) and `properties: { kind: 'document_group',
  name, description, members: [{ filename, tokenId, metadataURI, sha256 },
  ...] }`, using exactly the per-item records captured above (one entry per
  individually-minted item, in the same order they were minted); mint it the
  same way.
- If exactly one file was given: skip the group step — no redundant extra
  mint, single-item output shape matches `e3d-netdoctor`'s own `mint`
  command (`{tokenId, txHash, etherscanUrl}`).
- Multi-file final output: `{ items: [{filename, tokenId, txHash,
  etherscanUrl}, ...], group: {tokenId, txHash, etherscanUrl} }`.
- `etherscanUrl` is always `https://etherscan.io/tx/<txHash>` (Ethereum
  mainnet — `E3DNFTManager` lives only on Ethereum mainnet).

### Requirements

- The whole batch fails before any minting starts if any single file is
  missing or unsupported — never mint files 1–3 and then fail on file 4
  partway through.
- Every mint (each item and the group) goes through the same
  session-create → print-URL → poll → collect-result flow already proven in
  `e3d-netdoctor`'s `mint` — no shortcuts, no assumptions about faster
  completion.
- Clearly print, before starting, that N files means N+1 total wallet
  approvals when more than one file is given — this is a stated UX
  tradeoff, not a silent surprise mid-run.

### Acceptance Criteria

- `mint one-file.png --wallet 0x... --confirm-public` mints exactly once, no
  group NFT, prints `{tokenId, txHash, etherscanUrl}`.
- `mint a.png b.html c.md --wallet 0x... --confirm-public` mints exactly 4
  times (3 items + 1 group), and the group's minted metadata's
  `properties.members` array has exactly 3 entries whose `tokenId`s match
  the 3 individually-minted items, in order.
- Missing `--wallet` or `--confirm-public` is rejected before any file is
  read or any network call is made.
- An unsupported file anywhere in the list is rejected before any file in
  the batch is minted.

### Verification

- `test/cli.test.js`: single-file mint (assert the mint-client/wallet-flow
  mock is invoked exactly once, no group); multi-file mint (assert N+1
  invocations, and that the group mint's `properties.members` matches the
  individually-mocked item results); missing-`--wallet` rejection;
  missing-`--confirm-public` rejection; unsupported-extension rejection
  before any mint call happens. All dependencies (wallet flow, mint client)
  injected as fakes — no real network/wallet calls in the test suite.
  `node --test` passes, 0 failures.
- Manual, real end-to-end (requires a funded wallet): tokenize 2–3 real
  sample files of mixed types, confirm each mints individually, confirm the
  group mints with a correct manifest, and independently verify at least one
  resulting transaction on-chain via a public RPC's
  `eth_getTransactionReceipt` (the same technique already used to verify
  `e3d-netdoctor`'s own mint) rather than trusting the CLI's own printed
  output.

### Codex-spec-runner ticket suggestions

- `tokenize-mint-command`
- `tokenize-group-manifest`
- `tokenize-cli-validation`

---

## Phase 5 — Docs & Positioning

### Objective

Document what this tool is, what it proves (and doesn't), and how it relates
to `e3d-netdoctor` and the shared mint infrastructure — accurately, without
overselling.

### Scope

`README.md` covering:
- What the tool does and the exact `mint` command usage (single file, list
  of files).
- Relationship to `e3d-netdoctor`: second caller of the same generic
  `e3d.ai` mint API, proving the product-agnostic server design choice.
- The "mint a list → mint the group" differentiator, explained plainly.
- Explicit framing: minting proves **content existed, unaltered, at a
  wallet, at a time** — not legal title, not truth of content, not identity
  verification. State real-property exclusion explicitly (not just omit it).
- The automatic ERC-2981 creator-royalty fact (verified fact #4) as a
  benefit, with no configuration needed.
- The N+1-wallet-approval tradeoff, stated plainly as a known limitation.
- The full non-goals list from this spec.
- A note that input-content sensitivity/privacy is entirely the caller's
  responsibility — no automatic redaction step exists in this tool (contrast
  explicitly with `e3d-netdoctor`'s `--redact`, which exists because that
  tool's input is auto-generated diagnostic data, not user-supplied files).

### Requirements

- No marketing language implying legal ownership transfer, verified
  identity, or authenticity of document *content* (only unaltered-existence
  and timestamp are proven).
- Command examples must be copy-pasteable and match the actual implemented
  flag names exactly.

### Acceptance Criteria

- A new reader can determine, from the README alone: what the tool proves,
  what it explicitly does not, its cost model (mint fee + gas, separate per
  item and for the group), and the exact commands for both the single-file
  and multi-file+group cases.

### Verification

- Manual read-through checking every command example against the actual
  Phase 4 CLI implementation.

### Codex-spec-runner ticket suggestions

- `tokenize-readme`
- `tokenize-positioning-docs`

---

# Reuse Strategy

Preferred reuse targets (do not reimplement):

- `e3d-netdoctor/src/e3dMintClient.js` — copied with inline `requestJson`
  and the Phase 1 binary-animation JSON fields added (Phase 2).
- `e3d-netdoctor/src/walletMintFlow.js` — copied near-verbatim, with only the
  Phase 1 binary-animation pass-through fields added (Phase 2).
- `e3d-netdoctor/src/pdfExport.js`'s `findBrowserExecutable` +
  `e3d-netdoctor/src/screenshotExport.js`'s screenshot-capture logic —
  copied and merged into one self-contained module (Phase 2); do not bring
  over unrelated PDF-*export* code, this project has no PDF-export need.
- `e3d/server/nftUpload.js` / `mintSessions.js` / `mintRoutes.js` — patched
  once in Phase 1 for backwards-compatible base64 binary animation/original
  transport, then used over the network via the existing `/api/mint/session*`
  endpoints through the copied `e3dMintClient.js`. Not imported as a
  dependency.

New code, scoped to what's genuinely net-new:

- Document type detection + per-type rendering + integrity hashing
  (Phase 3).
- Multi-file sequential mint orchestration + group-manifest construction
  (Phase 4).
- Tokenize-specific positioning/docs (Phase 5).

---

# Future Enhancements (Post-v1)

- Real per-page PDF thumbnails via `pdftoppm`/poppler, detected-and-optional
  the same way the browser executable already is.
- Batch/multicall minting to reduce N+1 manual wallet approvals to one —
  would require new contract support or a relayer.
- Support for additional input types (Office formats) via a conversion step.
- Per-item custom name/description overrides.

Explicitly **not** future enhancements — permanently out of scope for this
tool regardless of version:

- Real-property tokenization (houses, boats, deeds, titles).
- `linkedNFTContracts`-based royalty distribution to arbitrary chosen
  wallets (would require a separate helper/registry contract; the mechanism
  as it exists doesn't support it directly).

---

# Success Metrics

- Real mints performed (individual items and groups), as a proxy for actual
  usage rather than installs.
- Repeat usage — does the "mint a list, mint the group" flow get used more
  than once by the same wallet (a signal the differentiator is actually
  valued, not just novel).
- Any observed external sharing of a `e3d.ai/marketplace` link produced by
  this tool (e.g. on a resume/portfolio) — the "cool factor" signal working
  as intended.

---

# Final Deliverables

- Standalone repository `/Users/mini/e3d-tokenize`, with zero runtime
  dependency on `e3d-netdoctor` (code copied, not imported), plus the small
  Phase 1 backwards-compatible `e3d/server` mint-session binary transport
  patch. No `e3d/client` changes.
- A working `mint` command: single file → one NFT; multiple files → one NFT
  per file plus one group NFT referencing them all via metadata.
- Documentation that honestly states what tokenization does and does not
  prove, and is explicit about what's permanently out of scope.
