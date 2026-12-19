import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, docsEqual, useSingleton } from "./singleton";

function ModeSwitchHarness() {
  const state = useSingleton("boot_network");
  const [cachedDhcp, setCachedDhcp] = useState<{ key: string; value: Record<string, unknown> } | null>(null);
  const doc = state.doc;
  const switchToProxy = () => {
    if (doc === null) return;
    if (typeof doc.dhcp === "object" && doc.dhcp !== null) {
      setCachedDhcp({ key: state.versionKey, value: doc.dhcp as Record<string, unknown> });
    }
    state.setDoc({ mode: "proxy_dhcp", iface: doc.iface });
  };
  const switchBackDhcp = () => {
    if (doc === null) return;
    const restored = cachedDhcp?.key === state.versionKey ? cachedDhcp.value : undefined;
    // 故意调换键顺序，验证规范化深比较能恢复干净态
    state.setDoc({ dhcp: restored, iface: doc.iface, mode: "dhcp_server" });
  };
  return (
    <div>
      <span data-testid="mode">{typeof doc?.mode === "string" ? doc.mode : "none"}</span>
      <span data-testid="dirty">{String(state.dirty)}</span>
      <span data-testid="range">{typeof (doc?.dhcp as Record<string, unknown> | undefined)?.range_start === "string" ? String((doc?.dhcp as Record<string, unknown>).range_start) : ""}</span>
      <button type="button" onClick={switchToProxy}>
        to-proxy
      </button>
      <button type="button" onClick={switchBackDhcp}>
        to-dhcp
      </button>
    </div>
  );
}

describe("useSingleton 规范化 dirty 与切模式保留", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("canonicalJson 与 docsEqual 忽略对象键顺序与 undefined 字段", () => {
    const a = { mode: "dhcp_server", dhcp: { server_ip: "192.168.26.9", router: undefined, range_start: "192.168.26.100" } };
    const b = { dhcp: { range_start: "192.168.26.100", server_ip: "192.168.26.9" }, mode: "dhcp_server" };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(docsEqual(a, b)).toBe(true);
    expect(docsEqual(a, { ...b, mode: "proxy_dhcp" })).toBe(false);
  });

  it("切走模式再切回原配置后保留缓存字段并复位 dirty 为 false", async () => {
    const user = userEvent.setup();
    const stored = {
      mode: "dhcp_server",
      iface: "eth0",
      dhcp: {
        server_ip: "192.168.26.9",
        netmask: "255.255.255.0",
        range_start: "192.168.26.100",
        range_end: "192.168.26.200",
      },
    };
    const fetchMock = vi.fn((input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/api/v1/configs/boot_network")) {
        return Promise.resolve(new Response(JSON.stringify([{ id: 3, kind: "boot_network", name: "default", head_version: 2 }]), { status: 200 }));
      }
      if (url.endsWith("/api/v1/configs/boot_network/3")) {
        return Promise.resolve(
          new Response(JSON.stringify({ document: stored, version: { object_id: 3, version: 2, content_sha256: "abc" } }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response("null", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ModeSwitchHarness />
      </QueryClientProvider>,
    );

    await screen.findByText("dhcp_server");
    expect(screen.getByTestId("dirty").textContent).toBe("false");
    expect(screen.getByTestId("range").textContent).toBe("192.168.26.100");

    await user.click(screen.getByRole("button", { name: "to-proxy" }));
    expect(screen.getByTestId("mode").textContent).toBe("proxy_dhcp");
    expect(screen.getByTestId("dirty").textContent).toBe("true");

    await user.click(screen.getByRole("button", { name: "to-dhcp" }));
    expect(screen.getByTestId("mode").textContent).toBe("dhcp_server");
    expect(screen.getByTestId("range").textContent).toBe("192.168.26.100");
    expect(screen.getByTestId("dirty").textContent).toBe("false");
  });

  it("服务端头版本递增时丢弃旧版本草稿并恢复干净态", async () => {
    const user = userEvent.setup();
    let version = 2;
    let mode = "dhcp_server";
    const fetchMock = vi.fn((input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/api/v1/configs/boot_network")) {
        return Promise.resolve(new Response(JSON.stringify([{ id: 3, kind: "boot_network", name: "default", head_version: version }]), { status: 200 }));
      }
      if (url.endsWith("/api/v1/configs/boot_network/3")) {
        return Promise.resolve(
          new Response(JSON.stringify({ document: { mode, iface: "eth0" }, version: { object_id: 3, version, content_sha256: `sha-${String(version)}` } }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(new Response("null", { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ModeSwitchHarness />
      </QueryClientProvider>,
    );

    await screen.findByText("dhcp_server");
    await user.click(screen.getByRole("button", { name: "to-proxy" }));
    expect(screen.getByTestId("dirty").textContent).toBe("true");

    version = 3;
    mode = "external_dhcp";
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["configs", "boot_network"] });
    });

    await screen.findByText("external_dhcp");
    expect(screen.getByTestId("dirty").textContent).toBe("false");
  });
});
