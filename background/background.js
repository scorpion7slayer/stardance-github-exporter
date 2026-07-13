/**
 * Stardance GitHub Importer - Background Service Worker
 * Handles AI API calls, dynamic model fetching, and OAuth Device Flow
 */

// OAuth Device Flow state — stored in chrome.storage.session so it survives
// MV3 service worker suspensions (Chrome can kill the SW after ~30s of inactivity).
// chrome.storage.session is cleared on browser close, never written to disk.
async function getDeviceFlowState() {
    const { deviceFlowState = null } =
        await chrome.storage.session.get("deviceFlowState");
    return deviceFlowState;
}

async function setDeviceFlowState(state) {
    if (state === null) {
        return chrome.storage.session.remove("deviceFlowState");
    }
    return chrome.storage.session.set({ deviceFlowState: state });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "AI_GENERATE_DESCRIPTION") {
        handleAIGeneration(message)
            .then(sendResponse)
            .catch((e) =>
                sendResponse({ description: null, error: e.message }),
            );
        return true;
    }

    if (message.type === "AI_TEST_CONNECTION") {
        testConnection(message.settings, message.githubToken)
            .then(sendResponse)
            .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;
    }

    if (message.type === "AI_FETCH_MODELS") {
        fetchModels(message.settings, message.githubToken)
            .then(sendResponse)
            .catch((e) => sendResponse({ models: [], error: e.message }));
        return true;
    }

    if (message.type === "AI_GENERATE_DECLARATION") {
        handleAIDeclarationGeneration(message)
            .then(sendResponse)
            .catch((e) =>
                sendResponse({ declaration: null, error: e.message }),
            );
        return true;
    }

    if (message.type === "CREATE_GITHUB_ISSUE") {
        createGitHubIssue(message.githubToken, message.issue)
            .then(sendResponse)
            .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;
    }

    // OAuth Device Flow handlers
    if (message.type === "OAUTH_START_DEVICE_FLOW") {
        startDeviceFlow(message.clientId, message.scopes)
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e.message }));
        return true;
    }

    if (message.type === "OAUTH_POLL_TOKEN") {
        pollForToken(message.clientId)
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e.message }));
        return true;
    }

    if (message.type === "OAUTH_CANCEL") {
        setDeviceFlowState(null); // fire-and-forget, no need to await
        sendResponse({ cancelled: true });
        return true;
    }
});

// ─── OAuth Device Flow ──────────────────────────────────────────────────────

async function startDeviceFlow(clientId, scopes = "public_repo read:user") {
    const resp = await fetch("https://github.com/login/device/code", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
        },
        body: JSON.stringify({
            client_id: clientId,
            scope: scopes,
        }),
    });

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(
            err.error_description || `GitHub error: ${resp.status}`,
        );
    }

    const data = await resp.json();
    await setDeviceFlowState({
        deviceCode: data.device_code,
        userCode: data.user_code,
        verificationUri: data.verification_uri,
        expiresIn: data.expires_in,
        interval: data.interval || 5,
        expiresAt: Date.now() + data.expires_in * 1000,
    });

    return {
        userCode: data.user_code,
        verificationUri: data.verification_uri,
        expiresIn: data.expires_in,
        interval: data.interval || 5,
    };
}

async function pollForToken(clientId) {
    const state = await getDeviceFlowState();

    if (!state) {
        throw new Error("No active device flow. Please start again.");
    }

    if (Date.now() > state.expiresAt) {
        await setDeviceFlowState(null);
        throw new Error("Device code expired. Please start again.");
    }

    const resp = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
        },
        body: JSON.stringify({
            client_id: clientId,
            device_code: state.deviceCode,
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        }),
    });

    if (!resp.ok) {
        throw new Error(`GitHub token request failed (${resp.status}).`);
    }

    const data = await resp.json();

    if (data.error) {
        if (data.error === "authorization_pending") {
            return { pending: true, interval: state.interval };
        }
        if (data.error === "slow_down") {
            const newInterval = (state.interval || 5) + 5;
            await setDeviceFlowState({ ...state, interval: newInterval });
            return { pending: true, interval: newInterval };
        }
        if (data.error === "expired_token") {
            await setDeviceFlowState(null);
            throw new Error("Device code expired. Please start again.");
        }
        if (data.error === "access_denied") {
            await setDeviceFlowState(null);
            throw new Error("Authorization was denied by the user.");
        }
        throw new Error(data.error_description || data.error);
    }

    // Success! We got the token
    await setDeviceFlowState(null);
    return {
        accessToken: data.access_token,
        tokenType: data.token_type,
        scope: data.scope,
    };
}

// ─── AI Declaration Generation ──────────────────────────────────────────────

async function handleAIDeclarationGeneration({
    projectTitle,
    projectDescription,
    settings,
    githubToken,
}) {
    const prompt = buildDeclarationPrompt(projectTitle, projectDescription);
    const declaration = await callProvider(settings, prompt, githubToken);
    return { declaration, error: null };
}

function buildDeclarationPrompt(title, description) {
    const context = [
        title ? `Project: ${title}` : "",
        description ? `Description: ${description}` : "",
    ]
        .filter(Boolean)
        .join("\n");

    return `Help a developer draft an honest AI usage declaration for their Stardance project (a Hack Club program).

${context || "No project info provided."}

Write a concise AI declaration (2-4 sentences, max 300 chars) describing plausible ways AI tools were used during development of this project. Examples: code generation, debugging help, writing documentation, generating UI ideas, writing tests. Use first person ("I used..."). Be specific about the type of AI assistance. Do not invent usage that is clearly unrelated to the project type. English only. No markdown. Only output the declaration text.`;
}

// ─── Description Generation ─────────────────────────────────────────────────

async function handleAIGeneration({ repo, settings, githubToken }) {
    let readmeContent = "";
    try {
        const readmeUrl = `https://raw.githubusercontent.com/${repo.full_name}/refs/heads/${repo.default_branch}/README.md`;
        const readmeResp = await fetch(readmeUrl);
        if (readmeResp.ok) {
            readmeContent = await readmeResp.text();
            readmeContent = readmeContent.substring(0, 3000);
        }
    } catch (_) {}

    const prompt = buildPrompt(
        repo,
        readmeContent,
        settings.promptPreset,
        settings.customPrompt,
    );
    const description = await callProvider(settings, prompt, githubToken);
    return { description, error: null };
}

function buildPrompt(repo, readmeContent, preset, customPrompt) {
    const context = `${repo.full_name} | ${repo.language || "Unknown language"} | ${repo.stars || 0} stars
${repo.description || "No description"}
${readmeContent ? `\nREADME excerpt:\n${readmeContent}` : ""}`;

    const rules = {
        detailed: `Write a thorough description of this GitHub project for a developer portfolio.\n\n${context}\n\nRules: 4-6 sentences, ~400-600 chars. Cover what the project does, the problem it solves, key technologies used, and notable features. Stay strictly factual based on the info above — do not invent features. English only. No project name, no markdown. Only output the description.`,

        normal: `Describe this GitHub project for a developer portfolio.\n\n${context}\n\nRules: 2-4 sentences, ~250-450 chars. Explain what THIS project does, the problem it solves, and mention its key technologies. Keep it factual based on the info above. English only. No project name, no markdown. Only output the description.`,

        minimal: `Briefly describe this GitHub project.\n\n${context}\n\nRules: 1-2 sentences, max 150 chars. What does it do in the simplest terms. English only. No project name, no markdown. Only output the description.`,

        custom: `${customPrompt || "Describe this project."}\n\n${context}\n\nEnglish only. No markdown. Only output the description.`,
    };

    return rules[preset] || rules.normal;
}

async function callProvider(settings, prompt, githubToken) {
    const { provider, apiKey, model, ollamaUrl } = settings;

    switch (provider) {
        case "copilot": {
            return callGitHubModels(model, prompt, githubToken);
        }

        case "ollama": {
            // Native Ollama /api/chat endpoint (see docs.ollama.com/api/chat)
            const baseUrl = (ollamaUrl || "http://localhost:11434").replace(
                /\/+$/,
                "",
            );
            let resp;
            try {
                resp = await fetch(`${baseUrl}/api/chat`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        model: model || "llama3",
                        messages: [{ role: "user", content: prompt }],
                        stream: false,
                    }),
                });
            } catch (e) {
                throw new Error(
                    `Cannot reach Ollama at ${baseUrl}. Make sure Ollama is running.`,
                );
            }
            if (resp.status === 403 || resp.status === 405) {
                throw new Error(
                    `Ollama CORS error (${resp.status}). Run: OLLAMA_ORIGINS=chrome-extension://* ollama serve`,
                );
            }
            if (!resp.ok) {
                throw new Error(
                    `Ollama: ${resp.status}. Is Ollama running on ${baseUrl}?`,
                );
            }
            const data = await resp.json();
            return (data.message?.content || "").trim();
        }

        case "chatgpt": {
            const resp = await fetch(
                "https://api.openai.com/v1/chat/completions",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${apiKey}`,
                    },
                    body: JSON.stringify({
                        model: model || "gpt-5-mini",
                        messages: [{ role: "user", content: prompt }],
                        max_completion_tokens: 500,
                        temperature: 0.7,
                    }),
                },
            );
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(
                    err.error?.message || `OpenAI error: ${resp.status}`,
                );
            }
            const data = await resp.json();
            return data.choices[0].message.content.trim();
        }

        case "anthropic": {
            const resp = await fetch("https://api.anthropic.com/v1/messages", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-api-key": apiKey,
                    "anthropic-version": "2023-06-01",
                    "anthropic-dangerous-direct-browser-access": "true",
                },
                body: JSON.stringify({
                    model: model || "claude-sonnet-4-5-20250929",
                    max_tokens: 500,
                    messages: [{ role: "user", content: prompt }],
                }),
            });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(
                    err.error?.message || `Anthropic error: ${resp.status}`,
                );
            }
            const data = await resp.json();
            return data.content[0].text.trim();
        }

        case "openrouter": {
            const resp = await fetch(
                "https://openrouter.ai/api/v1/chat/completions",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${apiKey}`,
                        "HTTP-Referer": "https://stardance.hackclub.com",
                        "X-Title": "Stardance GitHub Importer",
                    },
                    body: JSON.stringify({
                        model: model || "meta-llama/llama-3-8b-instruct:free",
                        messages: [{ role: "user", content: prompt }],
                        max_completion_tokens: 500,
                        temperature: 0.7,
                    }),
                },
            );
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(
                    err.error?.message || `OpenRouter error: ${resp.status}`,
                );
            }
            const data = await resp.json();
            return data.choices[0].message.content.trim();
        }

        default:
            throw new Error(`Unknown AI provider: ${provider}`);
    }
}

// ─── Dynamic Model Fetching ─────────────────────────────────────────────────

const GITHUB_MODELS_API_BASE = "https://models.github.ai";
const GITHUB_MODELS_API_VERSION = "2026-03-10";
const GITHUB_AUTO_MODEL = {
    id: "auto",
    name: "Auto (Student / Free compatible)",
    automatic: true,
    recommended: true,
};
const GITHUB_MODELS_FALLBACK = [
    GITHUB_AUTO_MODEL,
    { id: "openai/gpt-4.1", name: "OpenAI GPT-4.1" },
];
const GITHUB_AUTO_MODEL_PREFERENCES = [
    "openai/gpt-4.1-mini",
    "openai/gpt-5-mini",
    "openai/gpt-4.1",
    "openai/gpt-4o-mini",
];

function getGitHubModelsHeaders(githubToken, includeContentType = false) {
    return {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${githubToken}`,
        "X-GitHub-Api-Version": GITHUB_MODELS_API_VERSION,
        ...(includeContentType ? { "Content-Type": "application/json" } : {}),
    };
}

function readGitHubError(data) {
    return data?.error?.message || data?.message || data?.error_description || "";
}

function normalizeGitHubCatalog(data) {
    const models = Array.isArray(data)
        ? data
        : Array.isArray(data?.data)
          ? data.data
          : [];

    return models.filter((model) => {
        if (!model || typeof model.id !== "string") return false;
        if (/embed/i.test(model.id) || model.tags?.includes("embeddings")) {
            return false;
        }
        const outputs = model.supported_output_modalities;
        return !Array.isArray(outputs) || outputs.includes("text");
    });
}

function rankGitHubModels(models) {
    const preference = new Map(
        GITHUB_AUTO_MODEL_PREFERENCES.map((id, index) => [id, index]),
    );
    const tierRank = { high: 0, low: 1 };

    return [...models].sort((a, b) => {
        const preferredA = preference.get(a.id) ?? 100;
        const preferredB = preference.get(b.id) ?? 100;
        if (preferredA !== preferredB) return preferredA - preferredB;

        const tierA = tierRank[a.rate_limit_tier] ?? 2;
        const tierB = tierRank[b.rate_limit_tier] ?? 2;
        if (tierA !== tierB) return tierA - tierB;

        return String(a.name || a.id).localeCompare(String(b.name || b.id));
    });
}

async function fetchGitHubModelsCatalog(githubToken) {
    if (!githubToken) {
        throw new Error("Connect to GitHub before using GitHub Models.");
    }

    const resp = await fetch(`${GITHUB_MODELS_API_BASE}/catalog/models`, {
        headers: getGitHubModelsHeaders(githubToken),
    });
    if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const detail = readGitHubError(data);
        if (resp.status === 401) {
            throw new Error("Your GitHub connection expired. Connect again.");
        }
        if (resp.status === 403) {
            throw new Error(
                detail ||
                    "GitHub Models is not available for this connection. GitHub Models access is separate from Copilot.",
            );
        }
        throw new Error(detail || `GitHub Models catalog: ${resp.status}.`);
    }

    const models = normalizeGitHubCatalog(await resp.json());
    if (models.length === 0) {
        throw new Error("GitHub returned no compatible text models.");
    }
    return rankGitHubModels(models);
}

async function callGitHubModels(requestedModel, prompt, githubToken) {
    if (!githubToken) {
        throw new Error("Connect to GitHub before using GitHub Models.");
    }

    const legacyModel =
        !requestedModel || !String(requestedModel).includes("/");
    const auto = requestedModel === "auto" || legacyModel;
    const candidates = auto
        ? (await fetchGitHubModelsCatalog(githubToken)).slice(0, 4)
        : [{ id: requestedModel }];

    let lastError = null;
    let lastStatus = null;
    for (const candidate of candidates) {
        const resp = await fetch(
            `${GITHUB_MODELS_API_BASE}/inference/chat/completions`,
            {
                method: "POST",
                headers: getGitHubModelsHeaders(githubToken, true),
                body: JSON.stringify({
                    model: candidate.id,
                    messages: [{ role: "user", content: prompt }],
                    max_completion_tokens: 500,
                }),
            },
        );
        if (resp.ok) {
            const data = await resp.json();
            const content = data?.choices?.[0]?.message?.content;
            if (typeof content !== "string" || !content.trim()) {
                throw new Error("GitHub Models returned an empty response.");
            }
            return content.trim();
        }

        const data = await resp.json().catch(() => ({}));
        const detail = readGitHubError(data);
        lastError = detail || `GitHub Models: ${resp.status}.`;
        lastStatus = resp.status;

        if (resp.status === 401) {
            throw new Error("Your GitHub connection expired. Connect again.");
        }
        if (auto && [403, 404, 422, 429].includes(resp.status)) {
            continue;
        }
        if (resp.status === 403) {
            throw new Error(
                detail ||
                    "GitHub Models denied this request. Its access and billing are separate from Copilot Student.",
            );
        }
        if (resp.status === 429) {
            throw new Error(
                "GitHub Models rate limit reached. Wait a moment or choose another AI provider.",
            );
        }
        throw new Error(lastError);
    }

    if (lastStatus === 403) {
        throw new Error(
            lastError ||
                "GitHub Models denied every compatible model. Its access and billing are separate from Copilot Student.",
        );
    }
    if (lastStatus === 429) {
        throw new Error(
            "All compatible GitHub models are currently rate limited. Wait a moment or choose another AI provider.",
        );
    }
    throw new Error(
        lastError || "No compatible GitHub model accepted the request.",
    );
}

async function fetchGitHubModels(githubToken) {
    const catalog = await fetchGitHubModelsCatalog(githubToken);
    return [
        GITHUB_AUTO_MODEL,
        ...catalog.slice(0, 60).map((model) => ({
            id: model.id,
            name: model.name || model.id,
            rateLimitTier: model.rate_limit_tier || null,
        })),
    ];
}

async function fetchModels(settings, githubToken) {
    const { provider, apiKey, ollamaUrl } = settings;

    switch (provider) {
        case "copilot": {
            if (!githubToken) {
                return {
                    models: GITHUB_MODELS_FALLBACK,
                    error: "Connect to GitHub to load the available models.",
                };
            }

            try {
                return {
                    models: await fetchGitHubModels(githubToken),
                    error: null,
                };
            } catch (e) {
                return {
                    models: GITHUB_MODELS_FALLBACK,
                    error: e.message,
                };
            }
        }

        case "ollama": {
            const baseUrl = (ollamaUrl || "http://localhost:11434").replace(
                /\/+$/,
                "",
            );
            let resp;
            try {
                resp = await fetch(`${baseUrl}/api/tags`);
            } catch (e) {
                throw new Error(
                    `Cannot reach Ollama at ${baseUrl}. Make sure Ollama is running.`,
                );
            }
            if (resp.status === 403 || resp.status === 405) {
                throw new Error(
                    `Ollama CORS error (${resp.status}). Run: OLLAMA_ORIGINS=chrome-extension://* ollama serve`,
                );
            }
            if (!resp.ok)
                throw new Error(
                    `Ollama: ${resp.status}. Is Ollama running on ${baseUrl}?`,
                );
            const data = await resp.json();
            const models = (data.models || [])
                .filter((m) => !m.name.toLowerCase().includes("embed"))
                .map((m) => ({
                    id: m.name,
                    name: m.name,
                    free: true,
                    size: m.size,
                }));
            if (models.length === 0) {
                throw new Error(
                    "No models found. Install one with: ollama pull llama3",
                );
            }
            return { models, error: null };
        }

        case "chatgpt": {
            if (!apiKey) throw new Error("API key required to list models");
            const resp = await fetch("https://api.openai.com/v1/models", {
                headers: { Authorization: `Bearer ${apiKey}` },
            });
            if (!resp.ok) throw new Error(`OpenAI error: ${resp.status}`);
            const data = await resp.json();
            const excluded =
                /embed|dall|tts|whisper|realtime|audio|image|babbage|davinci|canary|search/i;
            const models = data.data
                .filter((m) => m.id.startsWith("gpt-"))
                .filter((m) => !excluded.test(m.id))
                .sort((a, b) => b.id.localeCompare(a.id))
                .map((m) => ({ id: m.id, name: m.id, free: false }));
            return { models, error: null };
        }

        case "openrouter": {
            const headers = { "Content-Type": "application/json" };
            if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
            const resp = await fetch("https://openrouter.ai/api/v1/models", {
                headers,
            });
            if (!resp.ok) throw new Error(`OpenRouter error: ${resp.status}`);
            const data = await resp.json();
            const models = data.data
                .filter((m) => m.id && m.name)
                .filter(
                    (m) =>
                        m.pricing?.prompt === "0" &&
                        m.pricing?.completion === "0",
                )
                .map((m) => ({
                    id: m.id,
                    name: m.name || m.id,
                    free: true,
                    context: m.context_length,
                }))
                .sort((a, b) => a.name.localeCompare(b.name));
            return { models, error: null };
        }

        default:
            return { models: [], error: "No model listing for this provider" };
    }
}

// ─── Test Connection ────────────────────────────────────────────────────────

async function testConnection(settings, githubToken) {
    const testPrompt = "Reply with only the word: OK";
    try {
        const result = await callProvider(settings, testPrompt, githubToken);
        return { success: true, message: result.substring(0, 50) };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

// ─── GitHub Issue Creation ──────────────────────────────────────────────────

async function createGitHubIssue(githubToken, issue) {
    if (!githubToken) {
        throw new Error(
            "GitHub token required to create issues. Configure it in the extension settings.",
        );
    }

    const resp = await fetch(
        `https://api.github.com/repos/${issue.repo}/issues`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${githubToken}`,
                Accept: "application/vnd.github+json",
            },
            body: JSON.stringify({
                title: issue.title,
                body: issue.body,
                labels: issue.labels || [],
            }),
        },
    );

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.message || `GitHub API error: ${resp.status}`);
    }

    const data = await resp.json();
    return { success: true, url: data.html_url, number: data.number };
}
