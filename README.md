# Stardance GitHub Importer

Stardance GitHub Importer is a browser extension that brings public GitHub repositories into [Stardance](https://stardance.hackclub.com/). It works with project creation, first-project setup, and existing project pages.

## Install

- [Chrome Web Store](https://chromewebstore.google.com/detail/stardance-github-importer/ohkkaaibkhikfeemhpfpdhbpopjngaia)
- [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/stardance-github-importer/)

The extension supports Chromium-based browsers and Firefox.

## Import a project

Open a Stardance project page, then select **Import GitHub**. Sign in with GitHub, choose a public repository, and review the information before saving.

Depending on the page, the extension can:

- Create a project with the selected repository's details.
- Fill the available fields in an existing project.
- Carry basic repository information through first-project onboarding.

It imports the repository name, URL, homepage or demo link, README link, description, primary language, and star count when those details are available. It never submits a project on your behalf.

## Optional AI tools

The extension can draft a project description or an AI-use declaration. You may choose:

- Hack Club AI
- OpenCode, with Zen pay-as-you-go and Go subscription plans in one provider
- Ollama, running locally
- OpenAI, using ChatGPT/Codex sign-in or an API key
- Anthropic
- OpenRouter

It can also look for possible AI-use signals in public repository metadata, commits, README content, and configuration files. This is a prompt to review the declaration field, not a reliable determination of how a project was made. You remain responsible for checking generated text and for submitting an accurate declaration.

Model lists are discovered from each provider's live catalog. AI settings, account tokens, and API keys, where required, are stored in the browser's extension storage. Requests are sent directly from your browser to the provider you choose.

## Privacy and permissions

The extension uses GitHub to retrieve public repository information and Stardance to add the import controls. It uses an AI provider or local Ollama only when you enable that provider. It contains no analytics or advertising SDK.

See the [Privacy Policy](PRIVACY_POLICY.md) for the data flows and permissions. For a security vulnerability, follow [SECURITY.md](SECURITY.md) rather than opening a public issue.

## Development

```bash
git clone https://github.com/scorpion7slayer/stardance-github-exporter.git
cd stardance-github-exporter
```

For Chromium browsers, open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and choose the repository directory.

For Firefox, create a temporary copy of the extension, replace its `manifest.json` with `manifest-firefox.json`, then load that copy from `about:debugging#/runtime/this-firefox` using **Load Temporary Add-on**.

## Contributing

Please open a [GitHub issue](https://github.com/scorpion7slayer/stardance-github-exporter/issues) for reproducible bugs or feature requests. Pull requests are welcome.

## License

Released under the [MIT License](LICENSE).
