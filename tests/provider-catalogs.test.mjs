import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const storage = new Map();
const storageArea = {
    async get(keys) {
        const names = Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(names.map((name) => [name, storage.get(name)]));
    },
    async set(values) {
        for (const [key, value] of Object.entries(values)) storage.set(key, value);
    },
    async remove(keys) {
        for (const key of Array.isArray(keys) ? keys : [keys]) storage.delete(key);
    },
};

const context = vm.createContext({
    atob,
    console,
    fetch,
    URL,
    URLSearchParams,
    chrome: {
        runtime: { onMessage: { addListener() {} } },
        storage: { local: storageArea, session: storageArea },
    },
});
const backgroundUrl = new URL("../background/background.js", import.meta.url);
const source = `${await readFile(backgroundUrl, "utf8")}\nglobalThis.__providerTest = { callOpenCode, callProvider, fetchModels, getOpenCodeRoute, normalizeOllamaBaseUrl };`;
vm.runInContext(source, context, { filename: "background/background.js" });

const liveCatalogCases = [
    ["hackclub", { provider: "hackclub" }, 100],
    ["openrouter", { provider: "openrouter" }, 100],
    ["opencode-zen", { provider: "opencode", openCodePlan: "zen" }, 20],
    ["opencode-go", { provider: "opencode", openCodePlan: "go" }, 10],
];

for (const [label, settings, minimum] of liveCatalogCases) {
    const result = await context.__providerTest.fetchModels(settings);
    assert.equal(result.error, null, `${label} returned an error`);
    assert.ok(
        result.models.length >= minimum,
        `${label} returned only ${result.models.length} models`,
    );
    assert.ok(
        result.models.every(
            (model) =>
                typeof model.id === "string" && typeof model.name === "string",
        ),
        `${label} returned an invalid model entry`,
    );
    assert.equal(
        new Set(result.models.map((model) => model.id)).size,
        result.models.length,
        `${label} returned duplicate model IDs`,
    );
    console.log(`${label}: ${result.models.length} compatible models`);
}

const requestedUrls = [];
context.fetch = async (url) => {
    requestedUrls.push(String(url));
    if (String(url).includes(":generateContent")) {
        return new Response(
            JSON.stringify({
                candidates: [{ content: { parts: [{ text: "OK" }] } }],
            }),
            { headers: { "content-type": "application/json" } },
        );
    }
    if (String(url).endsWith("/messages")) {
        return new Response(
            JSON.stringify({ content: [{ type: "text", text: "OK" }] }),
            { headers: { "content-type": "application/json" } },
        );
    }
    if (String(url).endsWith("/responses")) {
        return new Response(JSON.stringify({ output_text: "OK" }), {
            headers: { "content-type": "application/json" },
        });
    }
    return new Response(
        JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
        { headers: { "content-type": "application/json" } },
    );
};

const routeCases = [
    ["zen", "gpt-5.6-terra", "/zen/v1/responses"],
    ["zen", "grok-4.6", "/zen/v1/responses"],
    ["zen", "claude-sonnet-5", "/zen/v1/messages"],
    ["zen", "qwen3.6-plus", "/zen/v1/messages"],
    ["zen", "gemini-3.5-flash", "/zen/v1/models/gemini-3.5-flash:generateContent"],
    ["zen", "deepseek-v4-flash", "/zen/v1/chat/completions"],
    ["zen", "minimax-m3", "/zen/v1/chat/completions"],
    ["go", "gpt-5.6-luna", "/zen/go/v1/responses"],
    ["go", "qwen3.7-max", "/zen/go/v1/messages"],
    ["go", "minimax-m3", "/zen/go/v1/messages"],
    ["go", "deepseek-v4-pro", "/zen/go/v1/chat/completions"],
    ["go", "grok-4.5", "/zen/go/v1/chat/completions"],
];

for (const [openCodePlan, model, suffix] of routeCases) {
    const before = requestedUrls.length;
    const result = await context.__providerTest.callOpenCode(
        { provider: "opencode", openCodePlan, model, apiKey: "test-key" },
        "Reply with OK",
    );
    assert.equal(result, "OK");
    assert.ok(requestedUrls[before].includes(suffix), `${model} used the wrong API route`);
}
console.log(`OpenCode routing: ${routeCases.length} contracts passed`);

assert.equal(
    context.__providerTest.getOpenCodeRoute(
        { provider: "opencode", openCodePlan: "go" },
        "minimax-m3",
    ),
    "messages",
);
assert.equal(
    context.__providerTest.getOpenCodeRoute(
        { provider: "opencode", openCodePlan: "zen" },
        "minimax-m3",
    ),
    "chat",
);

await context.__providerTest.callProvider(
    { provider: "hackclub", model: "openrouter/free", apiKey: "test-key" },
    "Reply with OK",
);
assert.ok(
    requestedUrls.at(-1).endsWith("ai.hackclub.com/proxy/v1/chat/completions"),
    "Hack Club AI used the wrong generation endpoint",
);
console.log("Hack Club generation route: passed");

await storageArea.set({
    openaiCodexAuth: {
        accessToken: "account-token",
        refreshToken: "refresh-token",
        accountId: "account-id",
        expiresAt: Date.now() + 60 * 60 * 1000,
    },
});
let codexRequest = null;
context.fetch = async (url, options = {}) => {
    codexRequest = { url: String(url), options };
    return new Response(JSON.stringify({ output_text: "OK" }), {
        headers: { "content-type": "application/json" },
    });
};
const codexResult = await context.__providerTest.callProvider(
    {
        provider: "openai",
        openaiAuthMode: "codex",
        model: "gpt-5.6-terra",
    },
    "Reply with OK",
);
assert.equal(codexResult, "OK");
assert.equal(
    codexRequest.url,
    "https://chatgpt.com/backend-api/codex/responses",
);
assert.equal(
    codexRequest.options.headers["ChatGPT-Account-ID"],
    "account-id",
);
const codexBody = JSON.parse(codexRequest.options.body);
assert.deepEqual(codexBody.tools, []);
assert.equal(codexBody.input[0].content[0].type, "input_text");
assert.equal(codexBody.stream, true);
console.log("OpenAI Codex account route: passed");

const privateCatalogRequests = [];
context.fetch = async (url) => {
    privateCatalogRequests.push(String(url));
    if (String(url).endsWith("/api/tags")) {
        return new Response(
            JSON.stringify({ models: [{ name: "qwen3:latest", size: 42 }] }),
            { headers: { "content-type": "application/json" } },
        );
    }
    if (String(url).includes("backend-api/codex/models")) {
        return new Response(
            JSON.stringify({
                models: [{ slug: "gpt-5.6-terra", display_name: "GPT-5.6 Terra" }],
            }),
            { headers: { "content-type": "application/json" } },
        );
    }
    if (String(url).includes("api.anthropic.com")) {
        return new Response(
            JSON.stringify({
                data: [{ id: "claude-haiku-4-5", display_name: "Claude Haiku 4.5" }],
            }),
            { headers: { "content-type": "application/json" } },
        );
    }
    return new Response(JSON.stringify({ data: [{ id: "gpt-5-mini" }] }), {
        headers: { "content-type": "application/json" },
    });
};

const privateCatalogCases = [
    [{ provider: "ollama", ollamaUrl: "http://localhost:11434" }, "qwen3:latest"],
    [{ provider: "openai", openaiAuthMode: "apiKey", apiKey: "test-key" }, "gpt-5-mini"],
    [{ provider: "openai", openaiAuthMode: "codex" }, "gpt-5.6-terra"],
    [{ provider: "anthropic", apiKey: "test-key" }, "claude-haiku-4-5"],
];
for (const [settings, expectedModel] of privateCatalogCases) {
    const result = await context.__providerTest.fetchModels(settings);
    assert.equal(result.models[0].id, expectedModel);
    if (settings.provider === "ollama") {
        assert.equal(result.normalizedUrl, "http://localhost:11434");
    }
}
console.log(`Credentialed and local catalogs: ${privateCatalogCases.length} contracts passed`);

assert.equal(
    context.__providerTest.normalizeOllamaBaseUrl("http://localhost:11434/api/chat"),
    "http://localhost:11434",
);
assert.equal(
    context.__providerTest.normalizeOllamaBaseUrl("http://localhost:11434/v1"),
    "http://localhost:11434",
);

const ollamaRequests = [];
context.fetch = async (url, options = {}) => {
    ollamaRequests.push({ url: String(url), options });
    if (String(url).endsWith("/api/tags")) {
        return new Response(
            JSON.stringify({
                models: [
                    {
                        name: "qwen3:latest",
                        size: 42,
                        capabilities: ["completion"],
                    },
                ],
            }),
            { headers: { "content-type": "application/json" } },
        );
    }
    return new Response(
        JSON.stringify({ message: { role: "assistant", content: "OK" } }),
        { headers: { "content-type": "application/json" } },
    );
};
const ollamaResult = await context.__providerTest.callProvider(
    {
        provider: "ollama",
        ollamaUrl: "http://localhost:11434/api/chat",
        model: "",
    },
    "Reply with OK",
);
assert.equal(ollamaResult, "OK");
assert.equal(ollamaRequests[0].url, "http://localhost:11434/api/tags");
assert.equal(ollamaRequests[1].url, "http://localhost:11434/api/chat");
assert.equal(JSON.parse(ollamaRequests[1].options.body).model, "qwen3:latest");
await assert.rejects(
    () =>
        context.__providerTest.callProvider(
            {
                provider: "ollama",
                ollamaUrl: "http://localhost:11434",
                model: "missing-model",
            },
            "Reply with OK",
        ),
    /is not installed/,
);
console.log("Ollama normalization, discovery, and generation contracts passed");
