<div align="center">
  <!-- 🖼️ Banner/Logo Placeholder -->
  <img src="https://placehold.co/800x200/1e1e2e/a6accd.svg?text=StaffPurse+staffpurse-app" alt="" width="100%" />

  <h1>StaffPurse App</h1>
  <p><strong>Mobile app and backend anchoring job for StaffPurse spend management.</strong></p>

  <p>
    <img src="https://img.shields.io/github/actions/workflow/status/StaffPurse/staffpurse-app/edge-ci.yml?branch=main" alt="CI Status" />
    <a href="https://scorecard.dev/viewer/?uri=github.com/StaffPurse/staffpurse-app"><img src="https://api.scorecard.dev/projects/github.com/StaffPurse/staffpurse-app/badge" alt="OpenSSF Scorecard" /></a>
    <img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License" />
  </p>

  <p>
    <a href="https://staffpurse.github.io/staffpurse-web"><strong>Live Dashboard</strong></a> ·
    <a href="https://staffpurse.github.io/staffpurse-web/docs"><strong>Documentation</strong></a> ·
    <a href="https://t.me/+Gflo5jZStw1jMjE0"><strong>Community Telegram</strong></a>
  </p>
</div>

## 📖 Overview

A spend control platform for Nigeria's informal micro-businesses. This repository houses the main Flutter mobile application (powered by Stellar testnet accounts) as well as the backend Edge Functions that aggregate and anchor daily spend proofs to the Stellar blockchain.

## 🏗 Architecture

The **Flutter client** generates and manages Stellar (Ed25519) keypairs for staff members; funding is handled via Friendbot on testnet. The backend uses **Supabase (PostgreSQL)** for off-chain record keeping, while **Deno Edge Functions** (`sync-stellar`) pull payments from Horizon into the database and `anchor-batch` hashes the day's records into a Merkle tree and submits its root to the Soroban RPC.

## 🚀 Quick Start

```bash
# 1. Start the Flutter Mobile App
flutter pub get
flutter run

# 2. Run the Backend Edge Functions locally
supabase start
supabase functions serve
```

## 🧪 Tests

```bash
# Dart unit tests for the error mapper and the app services
flutter test

# Deno tests for the Merkle tree and the anchor pipeline
cd supabase/functions && deno test --allow-all
```

## 🤝 Contributing

Please read our [Contributing Guidelines](CONTRIBUTING.md) and [Security Policy](SECURITY.md) before submitting pull requests. All PRs must pass the CI gates and follow our code quality standards.

## ✨ Contributors

<a href="https://github.com/StaffPurse/staffpurse-app/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=StaffPurse/staffpurse-app&v=1" alt="Contributors" />
</a>
