# ✦ Stardance GitHub Importer

## Turn a GitHub repository into a Stardance project

[![Chrome — Available](https://img.shields.io/badge/Chrome-Available-brightgreen?style=for-the-badge&logo=googlechrome&logoColor=white)][chrome-store] [![Firefox — Available](https://img.shields.io/badge/Firefox-Available-brightgreen?style=for-the-badge&logo=firefox&logoColor=white)][firefox-store] [![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](LICENSE) [![Version](https://img.shields.io/badge/Version-3.1.1-orange?style=for-the-badge)](CHANGELOG)

---

## ✨ Features

**Stardance GitHub Importer** is a browser extension for creating and updating projects on [Stardance](https://stardance.hackclub.com/). It follows Stardance's current multi-step flow instead of relying on the retired Flavortown form.

### What it does

- 🔗 **Stardance-Native Import** - Adds GitHub import controls to project creation, first-project onboarding, and project editing
- 📦 **Browse Your Repos** - Displays all your public GitHub repositories in an elegant modal interface
- 🎯 **Accurate Project Details** - Fills the Stardance fields that exist today:
  - Project name
  - Repository URL
  - Demo/homepage link
  - README link
- 🏷️ **Language Detection** - Shows programming languages with color badges
- ⭐ **Star Count Display** - See your repo's stars at a glance
- 🔒 **Local Credentials** - Your GitHub token and optional provider keys stay in browser storage and are sent only to the service you explicitly use
- 🎨 **Beautiful UI** - Clean, GitHub-inspired interface with dark mode support
- 🪐 **Turbo-Aware** - Reappears when Stardance updates the project editor without a full page reload
- ⚡ **Fast & Lightweight** - Only active on Stardance project pages

### 🤖 AI Features (v2.0+)

- ✍️ **AI Description Generation** - Auto-generate project descriptions using AI, directly from the import modal
- 📝 **AI Declaration Drafting** - Draft an honest AI usage declaration for review before saving
- 🔍 **AI Contribution Detector** - Automatically detects AI-generated code in a repository (Copilot commits, co-authored-by markers, etc.) and prompts you to fill in the AI Declaration field
- 🧠 **Multiple AI Providers** - Choose the AI that works best for you:
  - **GitHub Models** — uses your GitHub connection, with an Auto mode recommended for Copilot Student and Free accounts
  - **Ollama** — run AI fully locally, no API key required
  - **ChatGPT (OpenAI)** — requires an OpenAI API key
  - **Claude (Anthropic)** — requires an Anthropic API key
  - **OpenRouter** — access many models via a single API key, with free-model filter
- ⚡ **Dynamic Model Loading** — model lists are fetched live for each provider
- 🆓 **Free-Only Filter** — toggle to show only free models (OpenRouter)
- 🔌 **Connection Test** — verify your AI settings before generating

> GitHub Models and GitHub Copilot are separate products with separate usage and billing limits. GitHub does not expose an official endpoint that lets this extension identify an individual's Copilot plan. The Auto mode therefore selects from the models actually returned by GitHub instead of guessing whether the account is Student, Pro, or another plan.

---

## 📦 Installation

### Chrome / Edge / Brave

1. Visit the [Chrome Web Store][chrome-store]
2. Click **"Add to Chrome"** (or "Add to Edge" / "Add to Brave")
3. Confirm the installation

### Firefox

1. Visit the [Firefox Add-ons Store][firefox-store]
2. Click **"Add to Firefox"**
3. Confirm the installation

---

## 🎯 How to Use

### 1. **Navigate to Stardance**

Go to [https://stardance.hackclub.com/projects/new](https://stardance.hackclub.com/projects/new), or open one of your existing Stardance projects.

### 2. **Click the Import Button**

You'll see an **"Import GitHub"** action in the project creation or project details area.

### 3. **Sign in with GitHub**

On first use, you'll be asked to authenticate:

- Click **"Sign in with GitHub"** in the modal
- Authorize the extension via OAuth
- You're ready to go — no token to copy or paste!

### 4. **Browse Your Repositories**

The extension will load all your public repositories with:

- Repository names
- Programming languages (with color indicators)
- Star counts
- Descriptions

### 5. **Select and Import**

- Click on any repository to select it
- On the new-project screen, choose **"Create software project"** to create it with the repository details
- In an existing project, choose **"Fill project details"**, review the fields, link the correct Hackatime project, and click **Save**
- During first-project onboarding, the repository name and description are filled first; repository links are carried forward to the project editor

### 6. **Use AI Features (optional)**

- Click the **AI settings icon** in the modal to configure your preferred AI provider
- Use **"Generate with AI"** to auto-generate a project description
- If AI contributions are detected in the repo, a warning banner will appear — click **"Generate Declaration"** to auto-fill the AI Declaration field

---

## 🔐 Privacy & Security

- **Local Storage** - GitHub credentials, AI settings, and optional provider keys are stored in the browser
- **No Analytics or Advertising** - The extension contains no telemetry, tracking, or advertising SDK
- **Direct Connections** - Repository data and prompts are sent only to GitHub or the AI provider you explicitly select
- **Minimal Permissions** - The extension only requests permissions needed for `stardance.hackclub.com`, GitHub, and the AI provider you configure
- **Open Source** - Full source code is available for review in this repository

---

## 🛠️ Development

Want to contribute or run the extension locally?

### Prerequisites

- A Chromium-based browser or Firefox

### Local Installation

1. **Clone the repository**

    ```bash
    git clone https://github.com/scorpion7slayer/flavortown-github-exporter.git
    cd flavortown-github-exporter
    ```

2. **Load in Chrome**
    - Open `chrome://extensions/`
    - Enable "Developer mode" (toggle in top right)
    - Click "Load unpacked"
    - Select the extension directory

3. **Load in Firefox**
    - Make a temporary copy of the extension and replace its `manifest.json` with `manifest-firefox.json`
    - Open `about:debugging#/runtime/this-firefox`
    - Click "Load Temporary Add-on"
    - Select the Firefox-specific `manifest.json` from that temporary copy

---

## 📋 Changelog

### v3.1.1
- 🌐 Declared English as the extension package's default locale

### v3.1.0
- 🎓 Added Auto mode for Copilot Student and Free compatibility
- 🧠 Uses the real GitHub Models catalog and fully qualified model IDs
- ✅ Detects actual API capabilities instead of guessing a Copilot subscription
- 🧾 Clarifies that GitHub Models limits and billing are separate from Copilot

### v3.0.0
- ✦ Migrated the extension from Flavortown to Stardance
- 🧭 Supports new-project creation, first-project onboarding, and existing-project editing
- 🔄 Reinjects controls after Stardance Turbo frame updates
- 🔗 Stops using the GitHub repository itself as a fake demo URL
- 🎨 Matches Stardance's space palette and interaction vocabulary

### v2.5.0
- 🔍 AI contribution detector — warns when Copilot/AI usage is found in a repo
- ✍️ "Generate with AI" button for AI Declaration field
- 🆓 Free-only model filter for OpenRouter
- 🎨 UI polish and style improvements
- 🔒 Security vulnerability fixes

### v2.0.0
- 🤖 AI description generation (GitHub Models, Ollama, ChatGPT, Claude, OpenRouter)
- ⚡ Dynamic model loading for all AI providers
- 📝 Auto-generate descriptions on import
- 🔌 Connection test for AI providers
- ⚙️ AI prompt customization and settings
- 🐛 Report an issue directly from the extension

### v1.0.0
- 🚀 Original GitHub repository import for Flavortown
- 🎯 Auto-fill project fields (name, URL, README)
- 🏷️ Language detection with color badges
- ⭐ Star count display

---

## 🤝 Contributing

Contributions are welcome! Feel free to:

- 🐛 Report bugs via [GitHub Issues](https://github.com/scorpion7slayer/flavortown-github-exporter/issues)
- 💡 Suggest new features
- 🔧 Submit pull requests
- 📖 Improve documentation

---

## 📝 License

MIT License - feel free to use this extension however you'd like!

Copyright (c) 2026 scorpion7slayer

---

## 🌟 Credits

Built with ❤️ for the [Hack Club](https://hackclub.com/) community

**Links:**

- [Chrome Web Store][chrome-store]
- [Firefox Add-ons][firefox-store]
- [Stardance][stardance]
- [Report an Issue](https://github.com/scorpion7slayer/flavortown-github-exporter/issues)

---

**Enjoying the extension? Give us a ⭐ on GitHub!**

[chrome-store]: https://chromewebstore.google.com/detail/stardance-github-importer/ohkkaaibkhikfeemhpfpdhbpopjngaia
[firefox-store]: https://addons.mozilla.org/en-US/firefox/addon/stardance-github-importer/
[stardance]: https://stardance.hackclub.com/
