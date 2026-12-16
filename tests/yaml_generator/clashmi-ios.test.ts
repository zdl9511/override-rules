import assert from "node:assert/strict";
import { describe, it } from "node:test";
import YAML from "yaml";

import {
    buildClashMiIosConfig,
    CLASHMI_IOS_FILENAME,
} from "../../scripts/yaml_generator/clashmi-ios";
import { analyzeNodes } from "../../src/analysis/classify";
import { buildFeatureFlags } from "../../src/args/parse";
import { assembleConfig } from "../../src/builders/config";
import { buildProxyGroups } from "../../src/builders/proxy-groups";
import { buildBaseLists } from "../../src/builders/selectors";
import { CUSTOM_DIRECT_RULES } from "../../src/catalog/custom-direct";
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

describe("buildClashMiIosConfig", () => {
    it("输出文件名固定为 clashmi-ios.yaml", () => {
        assert.equal(CLASHMI_IOS_FILENAME, "clashmi-ios.yaml");
    });

    it("移除 proxies 与 tun，开启 ipv6 与 tcp-concurrent，关闭进程识别并启用低内存 geodata 加载器", () => {
        const desktop = buildDesktopDefaultConfig();
        const ios = buildClashMiIosConfig(desktop);

        assert.equal("proxies" in ios, false);
        assert.equal("tun" in ios, false);
        assert.equal(ios.ipv6, true);
        assert.equal(ios["tcp-concurrent"], true);
        assert.equal(ios["find-process-mode"], "off");
        assert.equal(ios["geodata-loader"], "memconservative");
    });

    it("保留与桌面端一致的策略组、嗅探、Geo 数据源及非内联规则集", () => {
        const desktop = buildDesktopDefaultConfig();
        const ios = buildClashMiIosConfig(desktop);

        assert.deepEqual(ios["proxy-groups"], desktop["proxy-groups"]);
        assert.deepEqual(ios.sniffer, desktop.sniffer);
        assert.equal(ios["geodata-mode"], desktop["geodata-mode"]);
        assert.deepEqual(ios["geox-url"], desktop["geox-url"]);
        assert.deepEqual(ios["rule-providers"]?.ADBlock, desktop["rule-providers"]?.ADBlock);
        assert.deepEqual(
            ios["rule-providers"]?.AdditionalFilter,
            desktop["rule-providers"]?.AdditionalFilter
        );
    });

    it("保留顶部 QUIC 拦截、不拦截 IPv6 流量并在 ADBlock 前放行字节 TNC 域名", () => {
        const desktop = buildDesktopDefaultConfig();
        const ios = buildClashMiIosConfig(desktop);
        const rules = ios.rules ?? [];

        const customDirectIdx = rules.indexOf("RULE-SET,CustomDirect,自定义直连,no-resolve");
        const quicIdx = rules.indexOf("AND,((DST-PORT,443),(NETWORK,UDP)),REJECT");
        const privateIdx = rules.indexOf("GEOIP,private,直连,no-resolve");
        const adblockIdx = rules.indexOf("RULE-SET,ADBlock,REJECT");
        const cnSiteIdx = rules.indexOf("GEOSITE,cn,直连");

        assert.equal(rules.includes("IP-CIDR6,::/0,REJECT,no-resolve"), false);
        assert.ok(customDirectIdx >= 0);
        assert.equal(quicIdx, customDirectIdx + 1);
        assert.equal(privateIdx, quicIdx + 1);
        assert.ok(adblockIdx > privateIdx);
        assert.ok(cnSiteIdx > adblockIdx);

        for (const domain of [
            "tnc0-bjlgy.zijieapi.com",
            "tnc3-bjlgy.snssdk.com",
            "tnc3-alisc1.bytedance.com",
            "tnc3-bjlgy.toutiaoapi.com",
            "open.snssdk.com",
        ]) {
            const idx = rules.indexOf(`DOMAIN,${domain},直连`);
            assert.ok(idx > privateIdx && idx < adblockIdx, `缺少或顺序错误: ${domain}`);
        }
    });

    it("调整 iOS DNS：开启 ipv6、移除 system、关闭 prefer-h3、过滤国内与抖音 Fake-IP 并固定国内解析", () => {
        const desktop = buildDesktopDefaultConfig();
        const ios = buildClashMiIosConfig(desktop);
        const dns = ios.dns;

        assert.ok(dns);
        assert.equal(dns.ipv6, true);
        assert.equal(dns["prefer-h3"], false);
        assert.ok(!dns.nameserver.includes("system"));
        assert.deepEqual(dns.nameserver, ["223.5.5.5", "119.29.29.29", "180.184.1.1"]);
        assert.deepEqual(dns["nameserver-policy"]?.["geosite:cn"], [
            "223.5.5.5",
            "119.29.29.29",
            "180.184.1.1",
        ]);

        const fakeIpFilter = dns["fake-ip-filter"] ?? [];
        for (const item of [
            "geosite:private",
            "geosite:cn",
            "+.douyin.com",
            "+.amemv.com",
            "+.snssdk.com",
            "+.zijieapi.com",
        ]) {
            assert.ok(fakeIpFilter.includes(item), `fake-ip-filter 缺少 ${item}`);
        }
    });

    it("从 CustomDirect 中剔除 PROCESS-NAME 规则并保留域名与 IP 规则，且不修改原对象", () => {
        const desktop = buildDesktopDefaultConfig();
        const desktopRulesBefore = [...(desktop.rules ?? [])];
        const desktopNameserverBefore = [...(desktop.dns?.nameserver ?? [])];
        const desktopFakeIpFilterBefore = [...(desktop.dns?.["fake-ip-filter"] ?? [])];

        const ios = buildClashMiIosConfig(desktop);

        const expectedPayload = CUSTOM_DIRECT_RULES.filter(
            (rule) => !rule.startsWith("PROCESS-NAME,")
        );
        const iosCustomDirect = ios["rule-providers"]?.CustomDirect;
        assert.equal(iosCustomDirect?.type, "inline");
        if (iosCustomDirect?.type !== "inline") {
            throw new Error("缺少 CustomDirect inline 规则集");
        }
        assert.deepEqual(iosCustomDirect.payload, expectedPayload);
        assert.ok(iosCustomDirect.payload.every((rule) => !rule.startsWith("PROCESS-NAME,")));

        // 确认未修改输入对象
        assert.ok(Array.isArray(desktop.proxies));
        assert.ok(desktop.tun);
        assert.equal(desktop["find-process-mode"], "strict");
        assert.equal("ipv6" in desktop, false);
        assert.equal("tcp-concurrent" in desktop, false);
        assert.equal(desktop.dns?.ipv6, false);
        assert.deepEqual(desktop.rules, desktopRulesBefore);
        assert.deepEqual(desktop.dns?.nameserver, desktopNameserverBefore);
        assert.deepEqual(desktop.dns?.["fake-ip-filter"], desktopFakeIpFilterBefore);
        const desktopCustomDirect = desktop["rule-providers"]?.CustomDirect;
        assert.equal(desktopCustomDirect?.type, "inline");
        if (desktopCustomDirect?.type === "inline") {
            assert.deepEqual(desktopCustomDirect.payload, CUSTOM_DIRECT_RULES);
        }
    });

    it("可正常序列化为合法 YAML 并反向解析", () => {
        const ios = buildClashMiIosConfig(buildDesktopDefaultConfig());
        const yamlText = YAML.stringify(ios, { indent: 2, simpleKeys: false });
        const parsed = YAML.parse(yamlText) as ClashConfig;

        assert.equal(parsed.ipv6, true);
        assert.equal(parsed["tcp-concurrent"], true);
        assert.equal(parsed["find-process-mode"], "off");
        assert.equal(parsed["geodata-loader"], "memconservative");
        assert.deepEqual(parsed.rules, ios.rules);
        assert.deepEqual(parsed["proxy-groups"], ios["proxy-groups"]);
        assert.deepEqual(parsed.dns, ios.dns);
    });
});
