/**
 * VProxy 专用静态 YAML 覆写配置转换。
 *
 * VProxy 的 `MihomoCompiler`（Mihomo / VP-Core / Meow 共用）会按 Clash Party 规范深度合并覆写 YAML：
 * 普通数组键直接替换，对象键递归合并，`+key` 前置插入，省略的字段保留 VProxy 内置值。
 *
 * 因此仅输出 `proxy-groups`、`rule-providers`、`rules` 以及 `dns.+fake-ip-filter`，
 * 保留 VProxy 托管的 `proxies`、`tun`、`ipv6`、`find-process-mode`、`sniffer`、Geo 与核心 DNS 设置。
 */

import { PROXY_GROUPS } from "../../src/catalog/group-names";
import type { ClashConfig, RuleProvider } from "../../src/types/clash";
import type { ProxyGroup } from "../../src/types/proxy";

export const VPROXY_FILENAME = "vproxy.yaml";

interface VProxyDnsOverride {
    "+fake-ip-filter": string[];
}

export interface VProxyConfig {
    "proxy-groups"?: ProxyGroup[];
    "rule-providers"?: Record<string, RuleProvider>;
    rules?: string[];
    dns?: VProxyDnsOverride;
}

/** 克隆策略组并适配 VProxy：移除 `GLOBAL`，并去掉 `include-all` 以便 VProxy 展开候选节点。 */
function adaptProxyGroups(groups: readonly ProxyGroup[]): ProxyGroup[] {
    return groups
        .filter((group) => group.name !== PROXY_GROUPS.GLOBAL)
        .map((group) => {
            // VProxy 的 `expand_proxy_group_filters` 只在组既没有 `proxies` 也没有 `include-all: true`
            // 时填入候选节点列表，这样 Mihomo 与 VP-Core 都能拿到显式的节点数组。
            if (group["include-all"] === true) {
                return {
                    name: group.name,
                    ...(group.icon !== undefined && { icon: group.icon }),
                    type: group.type,
                    ...(group.hidden !== undefined && { hidden: group.hidden }),
                };
            }

            return {
                ...group,
                ...(group.proxies && { proxies: [...group.proxies] }),
            };
        });
}

/** 深拷贝规则集定义，保留桌面端 `CustomDirect` 中的 `PROCESS-NAME` 规则。 */
function cloneRuleProviders(
    ruleProviders: Record<string, RuleProvider>
): Record<string, RuleProvider> {
    const cloned: Record<string, RuleProvider> = {};
    for (const [name, provider] of Object.entries(ruleProviders)) {
        cloned[name] =
            provider.type === "inline"
                ? { ...provider, payload: [...provider.payload] }
                : { ...provider };
    }
    return cloned;
}

/**
 * 基于默认配置构建 VProxy 专用 YAML 覆写配置，不修改输入对象。
 * @param config - 通过 `convert.js` 生成的默认配置
 */
export function buildVProxyConfig(config: ClashConfig): VProxyConfig {
    const vproxyConfig: VProxyConfig = {};

    if (config["proxy-groups"]) {
        vproxyConfig["proxy-groups"] = adaptProxyGroups(config["proxy-groups"]);
    }

    if (config["rule-providers"]) {
        vproxyConfig["rule-providers"] = cloneRuleProviders(config["rule-providers"]);
    }

    if (config.rules) {
        vproxyConfig.rules = [...config.rules];
    }

    const fakeIpFilter = config.dns?.["fake-ip-filter"];
    if (fakeIpFilter && fakeIpFilter.length > 0) {
        vproxyConfig.dns = {
            "+fake-ip-filter": [...new Set(fakeIpFilter)],
        };
    }

    return vproxyConfig;
}
