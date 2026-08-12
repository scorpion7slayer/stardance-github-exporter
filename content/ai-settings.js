/**
 * Stardance GitHub Importer - AI settings interface
 * Loaded after injected.js so it can reuse the provider and messaging layer.
 */

class AISettingsModal extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: "open" });
        this.settings = {
            provider: "hackclub",
            apiKey: "",
            hasApiKey: false,
            model: "",
            ollamaUrl: "http://localhost:11434",
            openaiAuthMode: "codex",
            openCodePlan: "zen",
            autoGenerate: true,
            promptPreset: "normal",
            customPrompt: "",
            freeOnly: false,
        };
        this.models = [];
        this.modelsLoading = false;
        this.modelsError = "";
        this.modelSearch = "";
        this.testStatus = null;
        this.openAIAuth = { connected: false, loading: true };
        this.authFlow = null;
        this._listeners = null;
        this._keyTimer = null;
        this._modelGeneration = 0;
        this._polling = false;
    }

    async connectedCallback() {
        this._previousPageOverflow = document.documentElement.style.overflow;
        document.documentElement.style.overflow = "hidden";
        const saved = await AIDescriptionService.getSettings();
        if (saved) this.settings = { ...this.settings, ...saved };

        if (this.settings.provider === "chatgpt") {
            this.settings.provider = "openai";
            this.settings.openaiAuthMode = "apiKey";
        } else if (this.settings.provider === "copilot") {
            this.settings.provider = "hackclub";
            this.settings.model = "";
        } else if (this.settings.provider === "opencode-go") {
            this.settings.provider = "opencode";
            this.settings.openCodePlan = "go";
        }
        if (!AI_PROVIDERS[this.settings.provider]) {
            this.settings.provider = "hackclub";
        }

        this.render();
        this.bindEvents();
        await this.refreshOpenAIStatus(false);
        this.loadModels();
        queueMicrotask(() => this.shadowRoot.querySelector(".close")?.focus());
    }

    disconnectedCallback() {
        this._polling = false;
        clearTimeout(this._keyTimer);
        this._listeners?.abort();
        document.documentElement.style.overflow = this._previousPageOverflow || "";
    }

    get provider() {
        return AI_PROVIDERS[this.settings.provider];
    }

    get isOpenCodeGo() {
        return (
            this.settings.provider === "opencode" &&
            this.settings.openCodePlan === "go"
        );
    }

    get providerDescription() {
        if (this.settings.provider !== "opencode") return this.provider.description;
        return this.isOpenCodeGo
            ? "Go subscription models through the official OpenCode gateway."
            : "Zen pay-as-you-go models through the official OpenCode gateway.";
    }

    get providerDocsUrl() {
        if (this.settings.provider !== "opencode") return this.provider.docsUrl;
        return this.isOpenCodeGo
            ? "https://opencode.ai/docs/go"
            : "https://opencode.ai/docs/zen";
    }

    get hasFreeOnlyToggle() {
        return this.provider.hasFreeOnlyToggle && !this.isOpenCodeGo;
    }

    canLoadModels() {
        if (this.settings.provider === "openai") {
            return this.settings.openaiAuthMode === "apiKey"
                ? Boolean(this.settings.apiKey || this.settings.hasApiKey)
                : this.openAIAuth.connected;
        }
        if (this.settings.provider === "anthropic") {
            return Boolean(this.settings.apiKey || this.settings.hasApiKey);
        }
        return true;
    }

    async refreshOpenAIStatus(render = true) {
        const status = await AIDescriptionService.getOpenAIAuthStatus();
        this.openAIAuth = {
            connected: Boolean(status.connected),
            loading: false,
            error: status.error || "",
        };
        if (render && this.isConnected) this.rerender();
    }

    async loadModels(silent = false) {
        const generation = ++this._modelGeneration;
        if (!this.canLoadModels()) {
            this.models = [];
            this.modelsLoading = false;
            this.modelsError = "";
            if (!silent) this.rerender();
            return;
        }

        this.modelsLoading = true;
        this.modelsError = "";
        if (!silent) this.rerender();
        const result = await AIDescriptionService.fetchModels(this.settings);
        if (generation !== this._modelGeneration || !this.isConnected) return;

        this.modelsLoading = false;
        if (result.error) {
            this.models = [];
            this.modelsError = result.error;
        } else {
            this.models = result.models || [];
            if (
                this.settings.provider === "ollama" &&
                result.normalizedUrl
            ) {
                this.settings.ollamaUrl = result.normalizedUrl;
            }
            const available = this.getFilteredModels(false);
            if (!available.some((model) => model.id === this.settings.model)) {
                const preferred =
                    available.find((model) => model.recommended) ||
                    available.find((model) => model.free) ||
                    available[0];
                this.settings.model = preferred?.id || "";
            }
        }
        this.rerender();
    }

    getFilteredModels(includeSearch = true) {
        let models = this.models;
        if (this.settings.freeOnly && this.hasFreeOnlyToggle) {
            models = models.filter((model) => model.free);
        }
        if (includeSearch && this.modelSearch) {
            const query = this.modelSearch.toLowerCase();
            models = models.filter(
                (model) =>
                    model.id.toLowerCase().includes(query) ||
                    model.name.toLowerCase().includes(query),
            );
        }
        return models;
    }

    getVisibleModels(limit = 60) {
        const filtered = this.getFilteredModels();
        if (filtered.length <= limit) return filtered;

        const visible = [];
        const add = (model) => {
            if (model && !visible.some((item) => item.id === model.id)) {
                visible.push(model);
            }
        };

        if (!this.modelSearch) {
            add(filtered.find((model) => model.id === this.settings.model));
            filtered.filter((model) => model.recommended).forEach(add);
        }
        filtered.forEach(add);
        return visible.slice(0, limit);
    }

    rerender() {
        this.render();
        this.bindEvents();
    }

    async startOpenAIAuth() {
        this.openAIAuth = { connected: false, loading: true };
        this.rerender();
        const result = await AIDescriptionService.startOpenAIAuth();
        if (result.error) {
            this.openAIAuth = {
                connected: false,
                loading: false,
                error: result.error,
            };
            this.rerender();
            return;
        }
        this.authFlow = result;
        this.openAIAuth = { connected: false, loading: false };
        this.rerender();
        this.pollOpenAIAuth();
    }

    async pollOpenAIAuth() {
        if (this._polling) return;
        this._polling = true;
        while (this._polling && this.authFlow && this.isConnected) {
            await new Promise((resolve) =>
                setTimeout(resolve, Math.max(this.authFlow.interval || 5, 3) * 1000),
            );
            if (!this._polling || !this.isConnected) break;
            const result = await AIDescriptionService.pollOpenAIAuth();
            if (result.connected) {
                this._polling = false;
                this.authFlow = null;
                this.openAIAuth = { connected: true, loading: false };
                this.rerender();
                this.loadModels();
                showGlobalNotification("ChatGPT connected to OpenAI.", "success");
                return;
            }
            if (result.error) {
                this._polling = false;
                this.authFlow = null;
                this.openAIAuth = {
                    connected: false,
                    loading: false,
                    error: result.error,
                };
                this.rerender();
                return;
            }
        }
        this._polling = false;
    }

    async disconnectOpenAI() {
        this._polling = false;
        await AIDescriptionService.logoutOpenAI();
        this.authFlow = null;
        this.openAIAuth = { connected: false, loading: false };
        this.models = [];
        this.settings.model = "";
        this.rerender();
    }

    bindEvents() {
        this._listeners?.abort();
        this._listeners = new AbortController();
        const { signal } = this._listeners;

        this.shadowRoot.addEventListener(
            "click",
            async (event) => {
                if (
                    event.target.classList.contains("overlay") ||
                    event.target.closest("[data-close]")
                ) {
                    this.remove();
                    return;
                }

                const providerButton = event.target.closest("[data-provider]");
                if (providerButton) {
                    const provider = providerButton.dataset.provider;
                    if (provider === this.settings.provider) return;
                    this.settings.provider = provider;
                    this.settings.apiKey = "";
                    this.settings.hasApiKey = false;
                    this.settings.model = "";
                    this.settings.freeOnly = false;
                    this.modelSearch = "";
                    this.models = [];
                    this.modelsError = "";
                    this.testStatus = null;
                    this.rerender();
                    this.loadModels();
                    return;
                }

                const modelButton = event.target.closest("[data-model]");
                if (modelButton) {
                    this.settings.model = modelButton.dataset.model;
                    this.updateModelOptions();
                    return;
                }

                const openCodePlan = event.target.closest("[data-opencode-plan]");
                if (openCodePlan) {
                    const plan = openCodePlan.dataset.opencodePlan;
                    if (plan === this.settings.openCodePlan) return;
                    this.settings.openCodePlan = plan;
                    this.settings.model = "";
                    this.settings.freeOnly = false;
                    this.modelSearch = "";
                    this.models = [];
                    this.modelsError = "";
                    this.testStatus = null;
                    this.rerender();
                    this.loadModels();
                    return;
                }

                const authMode = event.target.closest("[data-auth-mode]");
                if (authMode) {
                    this.settings.openaiAuthMode = authMode.dataset.authMode;
                    this.settings.model = "";
                    this.models = [];
                    this.modelsError = "";
                    this.testStatus = null;
                    this.rerender();
                    this.loadModels();
                    return;
                }

                if (event.target.closest("[data-refresh]")) {
                    this.loadModels();
                    return;
                }
                if (event.target.closest("[data-free-only]")) {
                    this.settings.freeOnly = !this.settings.freeOnly;
                    const available = this.getFilteredModels(false);
                    if (!available.some((model) => model.id === this.settings.model)) {
                        this.settings.model = available[0]?.id || "";
                    }
                    this.rerender();
                    return;
                }
                if (event.target.closest("[data-openai-connect]")) {
                    this.startOpenAIAuth();
                    return;
                }
                if (event.target.closest("[data-openai-disconnect]")) {
                    this.disconnectOpenAI();
                    return;
                }
                if (event.target.closest("[data-copy-code]") && this.authFlow) {
                    await navigator.clipboard.writeText(this.authFlow.userCode);
                    const copyButton = this.shadowRoot.querySelector("[data-copy-code]");
                    if (copyButton) copyButton.textContent = "Copied";
                    return;
                }
                if (event.target.closest("[data-prompt-settings]")) {
                    showPromptSettingsModal(this.settings, (updated) => {
                        Object.assign(this.settings, updated);
                        this.rerender();
                    });
                    return;
                }
                if (event.target.closest("[data-test]")) {
                    this.testStatus = { pending: true };
                    this.rerender();
                    const result = await AIDescriptionService.testConnection(
                        this.settings,
                    );
                    if (!this.isConnected) return;
                    this.testStatus = result;
                    this.rerender();
                    return;
                }
                if (event.target.closest("[data-save]")) {
                    await AIDescriptionService.saveSettings(this.settings);
                    this.remove();
                    showGlobalNotification("AI settings saved.", "success");
                }
            },
            { signal },
        );

        this.shadowRoot.addEventListener(
            "input",
            (event) => {
                if (event.target.id === "ai-api-key") {
                    this.settings.apiKey = event.target.value.trim();
                    this.settings.hasApiKey = Boolean(this.settings.apiKey);
                    clearTimeout(this._keyTimer);
                    this._keyTimer = setTimeout(() => this.loadModels(true), 550);
                } else if (event.target.id === "ai-ollama-url") {
                    this.settings.ollamaUrl = event.target.value.trim();
                    clearTimeout(this._keyTimer);
                    this._keyTimer = setTimeout(() => this.loadModels(true), 550);
                } else if (event.target.id === "model-search") {
                    this.modelSearch = event.target.value;
                    this.updateModelOptions();
                } else if (event.target.id === "custom-model") {
                    this.settings.model = event.target.value.trim();
                }
            },
            { signal },
        );

        this.shadowRoot.addEventListener(
            "change",
            (event) => {
                if (event.target.id === "model-select") {
                    this.settings.model = event.target.value;
                } else if (event.target.id === "auto-generate") {
                    this.settings.autoGenerate = event.target.checked;
                }
            },
            { signal },
        );

        this.shadowRoot.addEventListener(
            "keydown",
            (event) => {
                if (event.key === "Escape") this.remove();
            },
            { signal },
        );
    }

    updateModelOptions() {
        const list = this.shadowRoot.querySelector("#model-list");
        const count = this.shadowRoot.querySelector("[data-model-count]");
        const hint = this.shadowRoot.querySelector("[data-model-hint]");
        if (!list) return;
        const matching = this.getFilteredModels();
        const visible = this.getVisibleModels();
        list.innerHTML = this.renderModelOptions(visible);
        if (count) {
            count.textContent =
                visible.length === matching.length
                    ? `${matching.length} shown`
                    : `${visible.length} of ${matching.length} shown`;
        }
        if (hint) {
            hint.textContent =
                matching.length > visible.length
                    ? "Keep typing to narrow the catalog."
                    : matching.length
                      ? `${matching.length} matching model${matching.length === 1 ? "" : "s"}.`
                      : "No model matches this search.";
        }
    }

    renderModelOptions(models) {
        if (!models.length) {
            return `<div class="model-empty">No matching models. Try another name or clear the filter.</div>`;
        }
        return models
            .map(
                (model) => `
                    <button
                        type="button"
                        class="model-option ${model.id === this.settings.model ? "selected" : ""}"
                        data-model="${escapeHtml(model.id)}"
                        role="option"
                        aria-selected="${model.id === this.settings.model}"
                    >
                        <span>${escapeHtml(model.name)}</span>
                        <small>${model.free ? "Free" : escapeHtml(model.id)}</small>
                    </button>`,
            )
            .join("");
    }

    renderProviderRail() {
        return Object.entries(AI_PROVIDERS)
            .map(
                ([key, provider]) => `
                    <button
                        type="button"
                        class="provider ${key === this.settings.provider ? "active" : ""}"
                        data-provider="${key}"
                        aria-pressed="${key === this.settings.provider}"
                    >
                        <span>${escapeHtml(provider.shortName || provider.name)}</span>
                        <small>${escapeHtml(provider.credential || "API key")}</small>
                    </button>
                `,
            )
            .join("");
    }

    renderOpenAIAuth() {
        if (this.settings.provider !== "openai") return "";
        const apiMode = this.settings.openaiAuthMode === "apiKey";
        let authCard = "";

        if (!apiMode) {
            if (this.openAIAuth.loading) {
                authCard = `<div class="status-card neutral" role="status">Checking your ChatGPT connection...</div>`;
            } else if (this.openAIAuth.connected) {
                authCard = `
                    <div class="status-card success">
                        <div><strong>ChatGPT connected</strong><span>Codex access is ready. No API key is required.</span></div>
                        <button type="button" class="text-button" data-openai-disconnect>Disconnect</button>
                    </div>`;
            } else if (this.authFlow) {
                authCard = `
                    <div class="auth-code" role="status">
                        <div>
                            <span class="eyebrow">One-time code</span>
                            <strong>${escapeHtml(this.authFlow.userCode)}</strong>
                        </div>
                        <button type="button" class="secondary compact" data-copy-code>Copy code</button>
                        <a class="primary compact" href="${escapeHtml(this.authFlow.verificationUri)}" target="_blank" rel="noopener noreferrer">Open sign-in</a>
                    </div>
                    <p class="field-note">Enter the code in the OpenAI page. This window will update automatically.</p>`;
            } else {
                authCard = `
                    <div class="status-card ${this.openAIAuth.error ? "error" : "neutral"}">
                        <div>
                            <strong>${this.openAIAuth.error ? "Could not connect" : "Use your ChatGPT plan"}</strong>
                            <span>${escapeHtml(this.openAIAuth.error || "Sign in through OpenAI's device flow for Codex access.")}</span>
                        </div>
                        <button type="button" class="primary compact" data-openai-connect>Connect ChatGPT</button>
                    </div>`;
            }
        }

        return `
            <div class="field-group">
                <span class="field-label">Authentication</span>
                <div class="segmented" role="group" aria-label="OpenAI authentication method">
                    <button type="button" data-auth-mode="codex" aria-pressed="${!apiMode}" class="${!apiMode ? "selected" : ""}">ChatGPT / Codex</button>
                    <button type="button" data-auth-mode="apiKey" aria-pressed="${apiMode}" class="${apiMode ? "selected" : ""}">API key</button>
                </div>
            </div>
            ${apiMode ? this.renderApiKeyField() : authCard}
        `;
    }

    renderOpenCodePlan() {
        if (this.settings.provider !== "opencode") return "";
        return `
            <div class="field-group plan-field">
                <span class="field-label">OpenCode plan</span>
                <div class="segmented" role="group" aria-label="OpenCode plan">
                    <button type="button" data-opencode-plan="zen" aria-pressed="${!this.isOpenCodeGo}" class="${!this.isOpenCodeGo ? "selected" : ""}">Zen<small>Pay as you go</small></button>
                    <button type="button" data-opencode-plan="go" aria-pressed="${this.isOpenCodeGo}" class="${this.isOpenCodeGo ? "selected" : ""}">Go<small>Subscription</small></button>
                </div>
                <p class="field-note">The same OpenCode account key is kept when you switch plans.</p>
            </div>`;
    }

    renderApiKeyField() {
        const placeholder = this.settings.hasApiKey
            ? "Saved key. Type to replace it."
            : this.provider.apiKeyPlaceholder || "Enter API key";
        return `
            <div class="field-group">
                <label class="field-label" for="ai-api-key">API key</label>
                <input id="ai-api-key" type="password" value="${escapeHtml(this.settings.apiKey)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" spellcheck="false">
                <p class="field-note">Stored only in extension storage and sent from the background worker.</p>
            </div>`;
    }

    renderProviderFields() {
        let fields = this.renderOpenAIAuth() + this.renderOpenCodePlan();
        if (
            this.provider.requiresApiKey &&
            this.settings.provider !== "openai"
        ) {
            fields += this.renderApiKeyField();
        }
        if (this.provider.hasUrlField) {
            fields += `
                <div class="field-group">
                    <label class="field-label" for="ai-ollama-url">Ollama server</label>
                    <input id="ai-ollama-url" type="url" value="${escapeHtml(this.settings.ollamaUrl)}" placeholder="http://localhost:11434" spellcheck="false">
                    <p class="field-note">Enter the server root only. Paths such as /api, /api/chat, and /v1 are normalized automatically.</p>
                </div>`;
        }
        fields += this.renderModelPicker();
        return fields;
    }

    renderModelPicker() {
        if (!this.canLoadModels()) {
            const message =
                this.settings.provider === "openai" &&
                this.settings.openaiAuthMode !== "apiKey"
                    ? "Connect ChatGPT to discover the Codex models available to your account."
                    : `Enter your ${this.provider.name} API key to discover available models.`;
            return `<div class="catalog-empty"><strong>Model catalog waiting</strong><span>${escapeHtml(message)}</span></div>`;
        }
        if (this.modelsLoading) {
            return `
                <div class="field-group">
                    <span class="field-label">Model</span>
                    <div class="catalog-loading" role="status"><span></span><span></span><span></span></div>
                </div>`;
        }
        if (this.modelsError) {
            return `
                <div class="catalog-empty error">
                    <strong>Model discovery failed</strong>
                    <span>${escapeHtml(this.modelsError)}</span>
                    <button type="button" class="secondary compact" data-refresh>Try again</button>
                </div>`;
        }

        const matchingModels = this.getFilteredModels();
        const models = this.getVisibleModels();
        const allModels = this.getFilteredModels(false);
        return `
            <div class="field-group catalog">
                <div class="field-row">
                    <label class="field-label" for="model-search">Model</label>
                    <span class="catalog-count" data-model-count>${models.length === matchingModels.length ? `${matchingModels.length} shown` : `${models.length} of ${matchingModels.length} shown`}</span>
                </div>
                <div class="catalog-search">
                    <input id="model-search" type="search" value="${escapeHtml(this.modelSearch)}" placeholder="Search ${allModels.length} models" autocomplete="off" aria-controls="model-list">
                    <button type="button" class="secondary compact" data-refresh>Refresh</button>
                </div>
                <div id="model-list" class="model-list" role="listbox" aria-label="Available models">
                    ${this.renderModelOptions(models)}
                </div>
                <div class="catalog-actions">
                    ${this.hasFreeOnlyToggle ? `<button type="button" class="filter-chip ${this.settings.freeOnly ? "selected" : ""}" data-free-only aria-pressed="${this.settings.freeOnly}">Free models only</button>` : ""}
                    <span data-model-hint>${matchingModels.length > models.length ? "Keep typing to narrow the catalog." : matchingModels.length ? `${matchingModels.length} matching model${matchingModels.length === 1 ? "" : "s"}.` : "No model matches this search."}</span>
                </div>
            </div>`;
    }

    renderTestResult() {
        if (!this.testStatus) return "";
        if (this.testStatus.pending) {
            return `<div class="test-result neutral" role="status">Testing the selected model...</div>`;
        }
        if (this.testStatus.success) {
            return `<div class="test-result success" role="status">Connection and generation succeeded.</div>`;
        }
        return `<div class="test-result error" role="alert">${escapeHtml(this.testStatus.error || "Connection failed.")}</div>`;
    }

    getStyles() {
        return `
            :host {
                --ink: #111022;
                --panel: #1b1933;
                --panel-raised: #252241;
                --line: #3d395d;
                --muted: #aaa5c4;
                --paper: #f7f5ff;
                --red: #ec3750;
                --red-dark: #c82740;
                --mint: #65d6ad;
                --danger: #ff8797;
                color: var(--paper);
                font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                -webkit-font-smoothing: antialiased;
                position: fixed;
                inset: 0;
                z-index: 2147483647;
                display: block;
            }
            * { box-sizing: border-box; }
            button, input, select { font: inherit; }
            button, a, input, select { -webkit-tap-highlight-color: transparent; }
            .overlay {
                position: fixed;
                inset: 0;
                z-index: 2147483647;
                display: grid;
                place-items: center;
                padding: 20px;
                background: rgba(9, 8, 20, 0.78);
                backdrop-filter: blur(8px);
                animation: fade-in 160ms ease-out;
            }
            .modal {
                width: min(780px, 100%);
                max-height: min(760px, calc(100vh - 40px));
                display: flex;
                flex-direction: column;
                overflow: hidden;
                border: 1px solid var(--line);
                border-radius: 18px;
                background: var(--ink);
                box-shadow: 0 24px 72px rgba(0, 0, 0, 0.45);
                animation: rise-in 180ms ease-out;
            }
            .header {
                min-height: 76px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 20px;
                padding: 18px 20px;
                border-bottom: 1px solid var(--line);
            }
            .header-copy { min-width: 0; }
            .kicker, .eyebrow {
                display: block;
                margin-bottom: 4px;
                color: var(--red);
                font-size: 10px;
                font-weight: 800;
                letter-spacing: 0.13em;
                text-transform: uppercase;
            }
            h2 {
                margin: 0;
                color: var(--paper);
                font-size: 21px;
                line-height: 1.2;
                letter-spacing: -0.025em;
                text-wrap: balance;
            }
            .close {
                width: 44px;
                height: 44px;
                flex: 0 0 44px;
                border: 1px solid var(--line);
                border-radius: 11px;
                background: transparent;
                color: var(--muted);
                cursor: pointer;
                font-size: 23px;
                line-height: 1;
                transition: background-color 140ms ease, color 140ms ease, transform 100ms ease;
            }
            .close:hover { background: var(--panel); color: var(--paper); }
            .close:active { transform: scale(0.96); }
            .body {
                min-height: 0;
                display: grid;
                grid-template-columns: 184px minmax(0, 1fr);
                overflow: hidden;
            }
            .provider-rail {
                padding: 14px;
                overflow-y: auto;
                border-right: 1px solid var(--line);
                background: #151329;
            }
            .provider {
                width: 100%;
                min-height: 50px;
                display: flex;
                flex-direction: column;
                align-items: flex-start;
                justify-content: center;
                gap: 3px;
                margin: 0 0 6px;
                padding: 9px 11px;
                border: 1px solid transparent;
                border-radius: 11px;
                background: transparent;
                color: var(--muted);
                text-align: left;
                cursor: pointer;
                transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 100ms ease;
            }
            .provider:hover { background: var(--panel); color: var(--paper); }
            .provider:active { transform: scale(0.96); }
            .provider.active {
                border-color: rgba(236, 55, 80, 0.5);
                background: rgba(236, 55, 80, 0.13);
                color: var(--paper);
            }
            .provider span { font-size: 13px; font-weight: 720; }
            .provider small { color: var(--muted); font-size: 10px; }
            .settings-panel {
                min-width: 0;
                padding: 22px;
                overflow-y: auto;
                overscroll-behavior: contain;
            }
            .provider-heading {
                display: flex;
                align-items: flex-start;
                justify-content: space-between;
                gap: 18px;
                margin-bottom: 20px;
            }
            .provider-heading h3 {
                margin: 0 0 5px;
                font-size: 18px;
                line-height: 1.25;
                letter-spacing: -0.02em;
            }
            .provider-heading p, .field-note {
                margin: 0;
                color: var(--muted);
                font-size: 12px;
                line-height: 1.5;
                text-wrap: pretty;
            }
            .docs-link {
                flex: 0 0 auto;
                min-height: 34px;
                display: inline-flex;
                align-items: center;
                padding: 0 10px;
                border: 1px solid var(--line);
                border-radius: 9px;
                color: var(--paper);
                font-size: 11px;
                font-weight: 700;
                text-decoration: none;
                transition: border-color 140ms ease, background-color 140ms ease, transform 100ms ease;
            }
            .docs-link:hover { border-color: var(--red); background: rgba(236, 55, 80, 0.08); }
            .docs-link:active { transform: scale(0.96); }
            .field-group { margin-top: 17px; }
            .field-label, .field-row {
                display: block;
                margin-bottom: 7px;
                color: var(--paper);
                font-size: 12px;
                font-weight: 720;
            }
            .field-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
            .catalog-count { color: var(--muted); font-size: 10px; font-weight: 600; }
            input, select {
                width: 100%;
                min-height: 44px;
                border: 1px solid var(--line);
                border-radius: 10px;
                outline: none;
                background: var(--panel);
                color: var(--paper);
                padding: 10px 12px;
                font-size: 13px;
                transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
            }
            input::placeholder { color: #827d9f; }
            input:hover, select:hover { border-color: #605b7f; }
            input:focus-visible, select:focus-visible {
                border-color: var(--red);
                box-shadow: 0 0 0 3px rgba(236, 55, 80, 0.18);
            }
            select:disabled { opacity: 0.55; }
            .field-note { margin-top: 7px; }
            .segmented {
                display: grid;
                grid-template-columns: 1fr 1fr;
                padding: 3px;
                border: 1px solid var(--line);
                border-radius: 11px;
                background: #151329;
            }
            .segmented button {
                min-height: 38px;
                border: 0;
                border-radius: 8px;
                background: transparent;
                color: var(--muted);
                cursor: pointer;
                font-size: 12px;
                font-weight: 700;
                transition: background-color 140ms ease, color 140ms ease, transform 100ms ease;
            }
            .segmented button:hover { color: var(--paper); }
            .segmented button:active { transform: scale(0.96); }
            .segmented button.selected { background: var(--panel-raised); color: var(--paper); }
            .plan-field { margin-top: 0; }
            .plan-field .segmented button { display: grid; place-items: center; gap: 1px; padding: 7px 10px; }
            .plan-field .segmented small { color: var(--muted); font-size: 9px; font-weight: 550; }
            .plan-field .segmented button.selected small { color: #c9c5dc; }
            .status-card, .auth-code, .catalog-empty, .test-result {
                margin-top: 16px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                padding: 13px 14px;
                border: 1px solid var(--line);
                border-radius: 12px;
                background: var(--panel);
            }
            .status-card div { min-width: 0; }
            .status-card strong, .catalog-empty strong { display: block; font-size: 12px; }
            .status-card span, .catalog-empty span { display: block; margin-top: 3px; color: var(--muted); font-size: 11px; line-height: 1.4; }
            .status-card.success, .test-result.success { border-color: rgba(101, 214, 173, 0.5); }
            .status-card.success strong, .test-result.success { color: var(--mint); }
            .status-card.error, .catalog-empty.error, .test-result.error { border-color: rgba(255, 135, 151, 0.5); }
            .status-card.error strong, .catalog-empty.error strong, .test-result.error { color: var(--danger); }
            .auth-code { flex-wrap: wrap; }
            .auth-code strong {
                display: block;
                font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
                font-size: 20px;
                letter-spacing: 0.08em;
                font-variant-numeric: tabular-nums;
            }
            .catalog-search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
            .model-list {
                max-height: 188px;
                margin-top: 8px;
                overflow-y: auto;
                overscroll-behavior: contain;
                border: 1px solid var(--line);
                border-radius: 11px;
                background: #151329;
                scrollbar-color: var(--line) transparent;
            }
            .model-option {
                width: 100%;
                min-height: 46px;
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                align-items: center;
                gap: 12px;
                padding: 8px 11px;
                border: 0;
                border-bottom: 1px solid rgba(255, 255, 255, 0.07);
                background: transparent;
                color: var(--paper);
                text-align: left;
                cursor: pointer;
            }
            .model-option:last-child { border-bottom: 0; }
            .model-option:hover { background: var(--panel); }
            .model-option.selected { background: rgba(236, 55, 80, 0.13); }
            .model-option.selected::before {
                content: "";
                width: 3px;
                height: 24px;
                position: absolute;
                left: 0;
                border-radius: 0 3px 3px 0;
                background: var(--red);
            }
            .model-option { position: relative; }
            .model-option span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 690; }
            .model-option small { max-width: 220px; overflow: hidden; color: var(--muted); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
            .model-empty { padding: 18px; color: var(--muted); font-size: 12px; text-align: center; }
            .catalog-actions { min-height: 36px; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 7px; }
            .catalog-actions > span { color: var(--muted); font-size: 10px; }
            .catalog-empty { flex-direction: column; align-items: flex-start; }
            .catalog-loading {
                min-height: 80px;
                display: grid;
                gap: 8px;
            }
            .catalog-loading span {
                display: block;
                height: 16px;
                border-radius: 6px;
                background: var(--panel);
                animation: pulse 1.1s ease-in-out infinite alternate;
            }
            .catalog-loading span:nth-child(2) { width: 82%; }
            .catalog-loading span:nth-child(3) { width: 61%; }
            .primary, .secondary, .filter-chip, .text-button {
                min-height: 44px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                border-radius: 10px;
                padding: 0 15px;
                cursor: pointer;
                font-size: 12px;
                font-weight: 760;
                text-decoration: none;
                white-space: nowrap;
                transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 100ms ease;
            }
            .primary { border: 1px solid var(--red); background: var(--red); color: white; }
            .primary:hover { border-color: var(--red-dark); background: var(--red-dark); }
            .secondary, .filter-chip { border: 1px solid var(--line); background: var(--panel); color: var(--paper); }
            .secondary:hover, .filter-chip:hover { border-color: #625d83; background: var(--panel-raised); }
            .filter-chip.selected { border-color: rgba(101, 214, 173, 0.65); color: var(--mint); }
            .text-button { border: 0; background: transparent; color: var(--muted); }
            .text-button:hover { color: var(--paper); background: var(--panel-raised); }
            .primary:active, .secondary:active, .filter-chip:active, .text-button:active { transform: scale(0.96); }
            .compact { min-height: 36px; padding: 0 11px; }
            .test-result { justify-content: flex-start; font-size: 12px; line-height: 1.4; }
            .settings-shortcut {
                width: 100%;
                min-height: 46px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                margin-top: 20px;
                padding: 0 13px;
                border: 1px solid var(--line);
                border-radius: 11px;
                background: transparent;
                color: var(--paper);
                cursor: pointer;
                text-align: left;
                transition: border-color 140ms ease, background-color 140ms ease, transform 100ms ease;
            }
            .settings-shortcut:hover { border-color: #625d83; background: var(--panel); }
            .settings-shortcut:active { transform: scale(0.96); }
            .settings-shortcut span { display: block; font-size: 12px; font-weight: 720; }
            .settings-shortcut small { display: block; margin-top: 2px; color: var(--muted); font-size: 10px; }
            .settings-shortcut b { color: var(--red); font-size: 17px; }
            .footer {
                min-height: 72px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                padding: 13px 20px;
                border-top: 1px solid var(--line);
                background: #151329;
            }
            .footer-actions { display: flex; gap: 8px; }
            button:focus-visible, a:focus-visible {
                outline: 3px solid rgba(236, 55, 80, 0.35);
                outline-offset: 2px;
            }
            button:disabled { cursor: not-allowed; opacity: 0.55; }
            @keyframes fade-in { from { opacity: 0; } }
            @keyframes rise-in { from { opacity: 0; transform: translateY(8px) scale(0.99); } }
            @keyframes pulse { from { opacity: 0.48; } to { opacity: 1; } }
            @media (max-width: 660px) {
                .overlay { padding: 0; place-items: stretch; }
                .modal { width: 100%; max-height: 100vh; height: 100vh; border: 0; border-radius: 0; }
                .body { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
                .provider-rail { display: flex; gap: 6px; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--line); }
                .provider { min-width: 106px; margin: 0; }
                .settings-panel { padding: 18px; }
                .provider-heading { align-items: center; }
                .footer { align-items: stretch; flex-direction: column; }
                .footer-actions { display: grid; grid-template-columns: 1fr 1fr; }
                .footer > button { width: 100%; }
            }
            @media (prefers-reduced-motion: reduce) {
                .overlay, .modal, .catalog-loading span { animation: none; }
                *, *::before, *::after { scroll-behavior: auto !important; }
            }
        `;
    }

    render() {
        const provider = this.provider;
        this.shadowRoot.innerHTML = `
            <style>${this.getStyles()}</style>
            <div class="overlay">
                <section class="modal" role="dialog" aria-modal="true" aria-labelledby="ai-settings-title">
                    <header class="header">
                        <div class="header-copy">
                            <span class="kicker">Stardance toolkit</span>
                            <h2 id="ai-settings-title">Choose how AI helps</h2>
                        </div>
                        <button type="button" class="close" data-close aria-label="Close AI settings">×</button>
                    </header>
                    <div class="body">
                        <nav class="provider-rail" aria-label="AI providers">
                            ${this.renderProviderRail()}
                        </nav>
                        <main class="settings-panel">
                            <div class="provider-heading">
                                <div>
                                    <h3>${escapeHtml(provider.name)}</h3>
                                    <p>${escapeHtml(this.providerDescription)}</p>
                                </div>
                                <a class="docs-link" href="${escapeHtml(this.providerDocsUrl)}" target="_blank" rel="noopener noreferrer">Docs</a>
                            </div>
                            ${this.renderProviderFields()}
                            <button type="button" class="settings-shortcut" data-prompt-settings>
                                <span>Prompt and automation<small>Control writing style and automatic generation</small></span>
                                <b aria-hidden="true">›</b>
                            </button>
                            ${this.renderTestResult()}
                        </main>
                    </div>
                    <footer class="footer">
                        <button type="button" class="secondary" data-test ${this.testStatus?.pending ? "disabled" : ""}>${this.testStatus?.pending ? "Testing..." : "Test generation"}</button>
                        <div class="footer-actions">
                            <button type="button" class="secondary" data-close>Cancel</button>
                            <button type="button" class="primary" data-save>Save settings</button>
                        </div>
                    </footer>
                </section>
            </div>`;
    }
}

if (!customElements.get("ai-settings-modal")) {
    customElements.define("ai-settings-modal", AISettingsModal);
}
