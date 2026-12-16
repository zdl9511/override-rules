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

    it("移除 proxies 与 tun，关闭进程识别并启用低内存 geodata 加载器", () => {
        const desktop = buildDesktopDefaultConfig();
        const ios = buildClashMiIosConfig(desktop);

        assert.equal("proxies" in ios, false);
        assert.equal("tun" in ios, false);
        assert.equal(ios["find-process-mode"], "off");
        assert.equal(ios["geodata-loader"], "memconservative");
    });

    it("保留与桌面端一致的策略组、规则、嗅探、DNS、Geo 数据源及非内联规则集", () => {
        const desktop = buildDesktopDefaultConfig();
        const ios = buildClashMiIosConfig(desktop);

        assert.deepEqual(ios["proxy-groups"], desktop["proxy-groups"]);
        assert.deepEqual(ios.rules, desktop.rules);
        assert.deepEqual(ios.sniffer, desktop.sniffer);
        assert.deepEqual(ios.dns, desktop.dns);
        assert.equal(ios["geodata-mode"], desktop["geodata-mode"]);
        assert.deepEqual(ios["geox-url"], desktop["geox-url"]);
        assert.deepEqual(ios["rule-providers"]?.ADBlock, desktop["rule-providers"]?.ADBlock);
        assert.deepEqual(
            ios["rule-providers"]?.AdditionalFilter,
            desktop["rule-providers"]?.AdditionalFilter
        );
    });

    it("从 CustomDirect 中剔除 PROCESS-NAME 规则并保留域名与 IP 规则，且不修改原对象", () => {
        const desktop = buildDesktopDefaultConfig();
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

        assert.equal(parsed["find-process-mode"], "off");
        assert.equal(parsed["geodata-loader"], "memconservative");
        assert.deepEqual(parsed.rules, ios.rules);
        assert.deepEqual(parsed["proxy-groups"], ios["proxy-groups"]);
    });
});
