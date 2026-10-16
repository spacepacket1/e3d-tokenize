# e3d-tokenize

[![test](https://github.com/spacepacket1/e3d-tokenize/actions/workflows/test.yml/badge.svg)](https://github.com/spacepacket1/e3d-tokenize/actions/workflows/test.yml)

`e3d-tokenize` is a standalone CLI for minting supported documents as NFTs through the shared `e3d.ai` wallet mint flow.

It is intentionally narrow. It proves that exact file content existed, unaltered, at a wallet address, at a point in time. It does not prove legal ownership, legal title, truth of the document's claims, authorship, authenticity of the document's contents, or verified identity of the wallet holder. Real-property tokenization is explicitly out of scope: this tool must not be used to imply transfer of ownership for houses, deeds, boats, titles, or other physical assets.

## What It Does

- Mints one NFT for a single supported file.
- Mints one NFT per file for a list of supported files.
- When given multiple files, mints one additional group NFT whose metadata lists every individually minted item.
- Includes a SHA-256 hash of each original file in NFT metadata so the original file can be verified later against what was tokenized.

Supported inputs in v1:

- Images: `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`
- HTML: `.html`, `.htm`
- Text: `.txt`, `.md`
- PDF: `.pdf`

Unsupported formats such as `.docx`, `.xlsx`, and `.pptx` are rejected before any minting starts.

## Install

Requires Node 20 or later.

```sh
git clone https://github.com/spacepacket1/e3d-tokenize.git
cd e3d-tokenize
npm install
node bin/e3d-tokenize.js mint <file> --wallet <address> --confirm-public
```

## Commands

The CLI command is:

```sh
e3d-tokenize mint <file...> --wallet <address> --confirm-public [--name "..."] [--description "..."]
```

Single-file mint:

```sh
e3d-tokenize mint ./resume.pdf --wallet 0xYourWalletAddress --confirm-public
```

Single-file mint with explicit name and description:

```sh
e3d-tokenize mint ./resume.pdf --wallet 0xYourWalletAddress --confirm-public --name "Jane Doe Resume" --description "Public resume snapshot"
```

Multi-file mint plus group NFT:

```sh
e3d-tokenize mint ./resume.pdf ./certificate.png ./portfolio.md --wallet 0xYourWalletAddress --confirm-public --name "Application Packet" --description "Resume, certificate, and portfolio"
```

Flag behavior:

- `--wallet` is required.
- `--confirm-public` is required. Every input file is pinned publicly and permanently to IPFS.
- `--name` applies to the single item when minting one file, or to the group NFT when minting multiple files.
- `--description` applies to the single item when minting one file, or to the group NFT when minting multiple files.

## What This Proves, And What It Does Not

Minting through this tool proves:

- A specific file's bytes existed.
- The bytes were unchanged from the version hashed and pinned.
- The mint was associated with a specific wallet.
- The mint happened at a specific on-chain time.

Minting through this tool does not prove:

- Legal ownership or transfer of title.
- That the contents are true.
- That the person controlling the wallet is a verified real-world identity.
- That the document issuer verified anything.
- That a physical or real-world asset is owned by the NFT holder.

## Relationship To `e3d-netdoctor`

`e3d-tokenize` is the second caller of the same generic `e3d.ai` mint API already used by `e3d-netdoctor`.

That matters because it shows the server-side mint flow was built product-agnostic rather than around one CLI. Both tools use the same wallet-session mint infrastructure, but they solve different input problems:

- `e3d-netdoctor` mints auto-generated diagnostic artifacts.
- `e3d-tokenize` mints user-supplied documents and files.

The privacy expectations are different. `e3d-netdoctor` has a `--redact` option because its input is generated diagnostic data. `e3d-tokenize` has no automatic redaction step at all. Input sensitivity is entirely the caller's responsibility.

## Multi-File Differentiator

The main differentiator is plain:

1. Mint each file as its own NFT.
2. Mint one more NFT for the group.

The group NFT is just a manifest. Its metadata references each member's filename, `tokenId`, `metadataURI`, and SHA-256 hash. Grouping is metadata-based only. It is not a contract-level ownership or royalty-routing mechanism.

## Cost Model And Known Tradeoff

Each mint is its own wallet-signed transaction.

- Single file: 1 mint fee plus 1 gas-bearing transaction.
- Multiple files: 1 mint fee and 1 gas-bearing transaction per file, plus 1 more mint fee and 1 more gas-bearing transaction for the group NFT.

If you mint 3 files, you approve 4 transactions total: 3 item mints plus 1 group mint.

That N+1 approval flow is a known limitation in v1. There is no batch or multicall minting in this tool.

## ERC-2981 Creator Royalty

Every NFT minted through the shared `E3DNFTManager` contract automatically exposes a standard ERC-2981 creator royalty. In practice, that means secondary-sale marketplaces that honor ERC-2981 can route the contract's creator royalty to the original creator wallet with no extra configuration in this CLI.

This is an inherent contract behavior, not a feature flag in `e3d-tokenize`.

## Non-Goals

The following are out of scope for this tool:

- Real per-page PDF thumbnails. PDFs use a placeholder preview image in v1.
- Batch or multicall minting to reduce approvals.
- Office document formats such as `.docx`, `.xlsx`, and `.pptx`.
- Real-property tokenization or anything implying transfer of legal ownership of a physical asset.
- `linkedNFTContracts`-based royalty distribution to arbitrary chosen wallets.
- Per-item custom name or description overrides within a multi-file batch.

## Privacy And Content Sensitivity

This tool does not inspect, classify, redact, or sanitize your files. If a file is sensitive, secret, private, regulated, or personally identifying, do not mint it unless you are willing for that content to be pinned publicly and permanently.

That responsibility sits entirely with the caller.

## License

[MIT](LICENSE) © 2026 FutCo LLC. Part of the [FutCo](https://futco.ai/projects) open-source ecosystem.
