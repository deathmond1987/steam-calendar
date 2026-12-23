import "./register-test-resolver.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const {
  composeProxyUrl,
  normalizeProxyUrl,
  proxiedFetch,
  proxySettingsToUrl,
  runWithProxyContext,
  currentProxySettings,
  setProxyDispatcherBuilderForTests,
} = await import("../lib/proxy.ts");

test("normalizeProxyUrl parses socks5 with credentials", () => {
  const settings = normalizeProxyUrl("socks5://user:pass@proxy.example:1080");
  assert.ok(settings);
  assert.equal(settings.scheme, "socks5");
  assert.equal(settings.hostname, "proxy.example");
  assert.equal(settings.port, 1080);
  assert.equal(settings.username, "user");
  assert.equal(settings.password, "pass");
});

test("normalizeProxyUrl decodes percent-encoded credentials", () => {
  const settings = normalizeProxyUrl("socks5h://us%40er:p%40ss@host:1080");
  assert.ok(settings);
  assert.equal(settings.username, "us@er");
  assert.equal(settings.password, "p@ss");
});

test("normalizeProxyUrl applies default ports", () => {
  assert.equal(normalizeProxyUrl("http://proxy.local")?.port, 80);
  assert.equal(normalizeProxyUrl("https://proxy.local")?.port, 443);
  assert.equal(normalizeProxyUrl("socks5://proxy.local")?.port, 1080);
  assert.equal(normalizeProxyUrl("socks5h://proxy.local")?.port, 1080);
});

test("normalizeProxyUrl keeps explicit valid ports", () => {
  assert.equal(normalizeProxyUrl("https://proxy.local:8443")?.port, 8443);
});

test("normalizeProxyUrl falls back to default port for port 0", () => {
  assert.equal(normalizeProxyUrl("http://proxy.local:0")?.port, 80);
});

test("normalizeProxyUrl rejects out-of-range ports", () => {
  assert.equal(normalizeProxyUrl("http://proxy.local:99999"), undefined);
});

test("normalizeProxyUrl trims whitespace", () => {
  const settings = normalizeProxyUrl("  socks5://host:1080  ");
  assert.ok(settings);
  assert.equal(settings.hostname, "host");
});

test("normalizeProxyUrl rejects unsupported schemes and garbage", () => {
  assert.equal(normalizeProxyUrl("ftp://proxy.local:21"), undefined);
  assert.equal(normalizeProxyUrl("proxy.local:1080"), undefined);
  assert.equal(normalizeProxyUrl("not a url"), undefined);
  assert.equal(normalizeProxyUrl(""), undefined);
  assert.equal(normalizeProxyUrl("   "), undefined);
  assert.equal(normalizeProxyUrl(null), undefined);
  assert.equal(normalizeProxyUrl(undefined), undefined);
});

test("normalizeProxyUrl rejects overly long urls", () => {
  const long = `socks5://host:${"a".repeat(2100)}`;
  assert.equal(normalizeProxyUrl(long), undefined);
});

test("proxySettingsToUrl round-trips through normalizeProxyUrl", () => {
  const raw = "socks5://us%40er:p%40ss@proxy.example:1080";
  const settings = normalizeProxyUrl(raw);
  assert.ok(settings);
  assert.equal(proxySettingsToUrl(settings), "socks5://us%40er:p%40ss@proxy.example:1080");
});

test("proxySettingsToUrl omits credentials when username is absent", () => {
  const settings = normalizeProxyUrl("http://proxy.local:3128");
  assert.ok(settings);
  assert.equal(proxySettingsToUrl(settings), "http://proxy.local:3128");
});

test("currentProxySettings is unset outside a proxy context", () => {
  assert.equal(currentProxySettings(), undefined);
});

test("runWithProxyContext exposes settings inside the callback", async () => {
  await runWithProxyContext("socks5://host:1080", async () => {
    const settings = currentProxySettings();
    assert.ok(settings);
    assert.equal(settings.scheme, "socks5");
    assert.equal(settings.hostname, "host");
    await Promise.resolve();
    assert.equal(currentProxySettings()?.hostname, "host");
  });
  assert.equal(currentProxySettings(), undefined);
});

test("runWithProxyContext with invalid url leaves settings unset", async () => {
  await runWithProxyContext("garbage", async () => {
    assert.equal(currentProxySettings(), undefined);
  });
});

test("runWithProxyContext without url leaves settings unset", async () => {
  await runWithProxyContext(undefined, async () => {
    assert.equal(currentProxySettings(), undefined);
  });
});

test("nested proxy contexts let the inner one win", async () => {
  await runWithProxyContext("socks5://outer:1080", async () => {
    assert.equal(currentProxySettings()?.hostname, "outer");
    await runWithProxyContext("http://inner:3128", async () => {
      assert.equal(currentProxySettings()?.hostname, "inner");
    });
    assert.equal(currentProxySettings()?.hostname, "outer");
  });
});

test("N-10: proxiedFetch fails closed when the dispatcher build fails", async () => {
  const originalFetch = globalThis.fetch;
  let directCalls = 0;
  globalThis.fetch = (async () => {
    directCalls += 1;
    return new Response("ok");
  }) as typeof fetch;
  setProxyDispatcherBuilderForTests(() => {
    throw new Error("boom");
  });
  try {
    await assert.rejects(
      runWithProxyContext("socks5://failclosed-test-host:1080", () =>
        proxiedFetch("https://example.com/x")
      ),
      /proxy_dispatcher_unavailable/
    );
    assert.equal(directCalls, 0);
  } finally {
    setProxyDispatcherBuilderForTests(null);
    globalThis.fetch = originalFetch;
  }
});

test("N-10: proxiedFetch fetches directly when no proxy is configured", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("ok");
  }) as typeof fetch;
  try {
    const response = await proxiedFetch("https://example.com/x");
    assert.equal(calls, 1);
    assert.equal(response.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
const { isAllowedImageUrl, proxyImageUrl } = await import("../lib/image-url.ts");

test("isAllowedImageUrl accepts https steamstatic hosts", () => {
  assert.ok(isAllowedImageUrl("https://steamstatic.com/x.png"));
  assert.ok(isAllowedImageUrl("https://avatars.steamstatic.com/abc.jpg"));
  assert.ok(isAllowedImageUrl("https://cdn.cloudflare.steamstatic.com/steam/apps/10/header.jpg"));
  assert.ok(isAllowedImageUrl("https://shared.fastly.steamstatic.com/y.png"));
});

test("isAllowedImageUrl rejects foreign hosts and protocols", () => {
  assert.equal(isAllowedImageUrl("http://avatars.steamstatic.com/abc.jpg"), false);
  assert.equal(isAllowedImageUrl("https://evil.com/"), false);
  assert.equal(isAllowedImageUrl("https://steamstatic.com.evil.com/x"), false);
  assert.equal(isAllowedImageUrl("https://evil.com/steamstatic.com"), false);
  assert.equal(isAllowedImageUrl("not a url"), false);
  assert.equal(isAllowedImageUrl(""), false);
});

test("proxyImageUrl rewrites allowed urls and passes others through", () => {
  const src = "https://shared.fastly.steamstatic.com/x.jpg";
  const proxied = proxyImageUrl(src);
  assert.equal(proxied, `/api/proxy-image?url=${encodeURIComponent(src)}`);
  const parsed = new URL(proxied, "http://localhost");
  assert.equal(parsed.pathname, "/api/proxy-image");
  assert.equal(parsed.searchParams.get("url"), src);
  assert.equal(proxyImageUrl("https://example.com/x.jpg"), "https://example.com/x.jpg");
  assert.equal(proxyImageUrl(""), "");
});

test("composeProxyUrl keeps base url when no credentials given", () => {
  assert.equal(composeProxyUrl("socks5://host:1080", "", ""), "socks5://host:1080");
});

test("composeProxyUrl embeds percent-encoded credentials", () => {
  assert.equal(
    composeProxyUrl("http://proxy.local:3128", "us er", "p@ss:w/rd"),
    "http://us%20er:p%40ss%3Aw%2Frd@proxy.local:3128"
  );
});

test("composeProxyUrl fills the default port when missing", () => {
  assert.equal(
    composeProxyUrl("socks5h://proxy.local", "u", "p"),
    "socks5h://u:p@proxy.local:1080"
  );
});

test("composeProxyUrl overrides embedded credentials", () => {
  assert.equal(
    composeProxyUrl("socks5://old:old@host:1080", "new", "pass"),
    "socks5://new:pass@host:1080"
  );
});

test("composeProxyUrl keeps an invalid base url unchanged", () => {
  assert.equal(composeProxyUrl("not a proxy", "u", "p"), "not a proxy");
});

function collectTsxFiles(base: URL): URL[] {
  const out: URL[] = [];
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const child = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, base);
    if (entry.isDirectory()) out.push(...collectTsxFiles(child));
    else if (entry.name.endsWith(".tsx")) out.push(child);
  }
  return out;
}

test("image optimizer is fully retired: every <Image> is unoptimized and proxy-routed", () => {
  const files = [
    ...collectTsxFiles(new URL("../app/", import.meta.url)),
    ...collectTsxFiles(new URL("../components/", import.meta.url)),
  ];
  let imageCount = 0;
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.ok(!source.includes("/_next/image"), `${file}: direct optimizer route reference`);
    if (!source.includes("next/image")) continue;
    const chunks = source.split("<Image").slice(1);
    assert.ok(chunks.length > 0, `${file} imports next/image but renders no <Image>`);
    for (const chunk of chunks) {
      imageCount += 1;
      const head = chunk.slice(0, 700);
      assert.ok(head.includes("unoptimized"), `${file}: <Image> without unoptimized`);
      assert.ok(head.includes("proxyImageUrl("), `${file}: <Image> without proxyImageUrl`);
    }
  }
  assert.equal(imageCount, 7);
  const configSource = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.ok(!configSource.includes("images:"), "next.config.ts must not re-enable the image optimizer");
});
