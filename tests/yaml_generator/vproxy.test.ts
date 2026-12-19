import assert from "node:assert/strict";
import { describe, it } from "node:test";
import YAML from "yaml";

import { buildVProxyConfig, VPROXY_FILENAME } from "../../scripts/yaml_generator/vproxy";
import { analyzeNodes } from "../../src/analysis/classify";
import { buildFeatureFlags } from "../../src/args/parse";
import { assembleConfig } from "../../src/builders/config";
import { buildProxyGroups } from "../../src/builders/proxy-groups";
import { buildBaseLists } from "../../src/builders/selectors";
import { CUSTOM_DIRECT_RULES } from "../../src/catalog/custom-direct";
import { FAKE_IP_FILTER } from "../../src/catalog/dns";
import { PROXY_GROUPS } from "../../src/catalog/group-names";
import type { ClashConfig } from "../../src/types/clash";

function buildDesktopDefaultConfig(): ClashConfig {
    const config: ClashConfig = {
        proxies: [{ name: "香港 01" }, { name: "美国 01" }],
    };
    const flags = buildFeatureFlags({ regex: "true" });
    const nodes = analyzeNodes(config.proxies ?? []);
    const lists = buildBaseLists(nodes, flags.regexFilter);
    const proxyGroups = buildProxyGroups({ nodes, lists });
    return assembleConfig(config, { flags, nodes, proxyGroups });
}

describe("buildVProxyConfig", () => {
    it("输出文件名固定为 vproxy.yaml", () => {
        assert.equal(VPROXY_FILENAME, "vproxy.yaml");
    });

    it("省略由 VProxy 托管的顶层字段", () => {
        const vproxy = buildVProxyConfig(buildDesktopDefaultConfig());

        for (const key of [
            "proxies",
            "tun",
            "find-process-mode",
            "sniffer",
            "geodata-mode",
            "geox-url",
            "ipv6",
        ]) {
            assert.equal(key in vproxy, false, `不应包含 VProxy 托管字段: ${key}`);
        }
    });

    it("仅保留四个可见策略组，移除 GLOBAL 并去掉 include-all 以便 VProxy 展开节点", () => {
        const vproxy = buildVProxyConfig(buildDesktopDefaultConfig());
        const groups = vproxy["proxy-groups"] ?? [];

        assert.deepEqual(
            groups.map((group) => group.name),
            [PROXY_GROUPS.DIRECT, PROXY_GROUPS.CUSTOM_DIRECT, PROXY_GROUPS.FOREIGN, PROXY_GROUPS.AI]
        );
        assert.equal(
            groups.some((group) => group.name === PROXY_GROUPS.GLOBAL),
            false
        );

        const directGroup = groups[0];
        const customDirectGroup = groups[1];
        const foreignGroup = groups[2];
        const aiGroup = groups[3];

        assert.deepEqual(directGroup.proxies, ["DIRECT", PROXY_GROUPS.FOREIGN]);
        assert.deepEqual(customDirectGroup.proxies, [PROXY_GROUPS.DIRECT, PROXY_GROUPS.FOREIGN]);

        for (const group of [foreignGroup, aiGroup]) {
            assert.equal("include-all" in group, false);
            assert.equal("exclude-filter" in group, false);
            assert.equal("proxies" in group, false);
        }
    });

    it("保留与桌面端一致的规则及规则集（含 CustomDirect 的 PROCESS-NAME 规则）", () => {
        const desktop = buildDesktopDefaultConfig();
        const vproxy = buildVProxyConfig(desktop);

        assert.deepEqual(vproxy.rules, desktop.rules);
        assert.deepEqual(vproxy["rule-providers"], desktop["rule-providers"]);

        const customDirect = vproxy["rule-providers"]?.CustomDirect;
        assert.equal(customDirect?.type, "inline");
        if (customDirect?.type !== "inline") {
            throw new Error("缺少 CustomDirect inline 规则集");
        }
        assert.deepEqual(customDirect.payload, CUSTOM_DIRECT_RULES);
        assert.ok(customDirect.payload.includes("PROCESS-NAME,WeChat.exe"));
        assert.ok(customDirect.payload.includes("PROCESS-NAME,Weixin.exe"));
    });

    it("dns 仅包含去重后的 +fake-ip-filter，不覆盖 VProxy 核心 DNS 设置", () => {
        const desktop = buildDesktopDefaultConfig();
        const vproxy = buildVProxyConfig(desktop);
        const dns = vproxy.dns;

        assert.ok(dns);
        assert.deepEqual(Object.keys(dns), ["+fake-ip-filter"]);
        assert.deepEqual(dns["+fake-ip-filter"], [...new Set(FAKE_IP_FILTER)]);

        for (const key of ["enable", "ipv6", "enhanced-mode", "nameserver", "fallback"]) {
            assert.equal(key in dns, false, `dns 不应覆盖 VProxy 字段: ${key}`);
        }
    });

    it("构建过程不修改输入配置对象", () => {
        const desktop = buildDesktopDefaultConfig();
        const snapshot = JSON.stringify(desktop);

        const vproxy = buildVProxyConfig(desktop);
        // 确认修改输出不会反向影响源对象
        vproxy.rules?.push("MATCH,REJECT");
        vproxy.dns?.["+fake-ip-filter"].push("example.test");
        const vproxyCustomDirect = vproxy["rule-providers"]?.CustomDirect;
        if (vproxyCustomDirect?.type === "inline") {
            (vproxyCustomDirect.payload as string[]).push("DOMAIN,example.test");
        }
        vproxy["proxy-groups"]?.[0].proxies?.push("REJECT");

        assert.equal(JSON.stringify(desktop), snapshot);
    });

    it("可正常序列化为合法 YAML 并反向解析", () => {
        const vproxy = buildVProxyConfig(buildDesktopDefaultConfig());
        const yamlText = YAML.stringify(vproxy, { indent: 2, simpleKeys: false });

        assert.ok(yamlText.includes("proxy-groups:"));
        assert.ok(yamlText.includes("+fake-ip-filter:"));

        const parsed = YAML.parse(yamlText) as typeof vproxy;
        assert.deepEqual(parsed["proxy-groups"], vproxy["proxy-groups"]);
        assert.deepEqual(parsed["rule-providers"], vproxy["rule-providers"]);
        assert.deepEqual(parsed.rules, vproxy.rules);
        assert.deepEqual(parsed.dns, vproxy.dns);
    });
});
