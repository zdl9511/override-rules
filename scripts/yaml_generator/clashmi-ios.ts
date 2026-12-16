/**
 * ClashMi（iOS）专用静态 YAML 覆写配置转换。
 *
 * 与桌面端默认规则保持一致，仅做 iOS 运行环境适配：
 * 移除 `proxies` 与 `tun`、显式关闭 `ipv6`、关闭进程识别、启用低内存 geodata 加载器、
 * 剔除桌面端 `PROCESS-NAME` 自定义直连规则；保留顶部 QUIC（UDP 443）拦截以强制回退 TCP，
 * 在内网规则后拦截公网 IPv6 字面量防止 HTTPDNS IPv6 在 iOS TUN 下卡死，
 * 并在广告规则前放行字节 TNC 域名及优化 iOS Fake-IP 与国内 DNS。
 */

import { PROXY_GROUPS } from "../../src/catalog/group-names";
import type { ClashConfig, DnsConfig } from "../../src/types/clash";

export const CLASHMI_IOS_FILENAME = "clashmi-ios.yaml";

const IPV6_REJECT_RULE = "IP-CIDR6,::/0,REJECT,no-resolve";

const IOS_DIRECT_ALLOWLIST_DOMAINS: readonly string[] = [
    "tnc0-bjlgy.zijieapi.com",
    "tnc3-aliec2.bytedance.com",
    "tnc3-aliec2.snssdk.com",
    "tnc3-alisc1.bytedance.com",
    "tnc3-alisc1.snssdk.com",
    "tnc3-bjlgy.bytedance.com",
    "tnc3-bjlgy.snssdk.com",
    "tnc3-bjlgy.zijieapi.com",
    "tnc3-alisc1.zijieapi.com",
    "tnc3-aliec1.toutiaoapi.com",
    "tnc3-aliec2.toutiaoapi.com",
    "tnc3-alisc1.toutiaoapi.com",
    "tnc3-bjlgy.toutiaoapi.com",
    "mssdk.zijieapi.com",
    "open.snssdk.com",
];

const IOS_EXTRA_FAKE_IP_FILTER: readonly string[] = [
    "geosite:private",
    "geosite:cn",
    "+.douyin.com",
    "+.amemv.com",
    "+.snssdk.com",
    "+.zijieapi.com",
    "+.bytedance.com",
    "+.byteimg.com",
    "+.douyinpic.com",
    "+.douyinvod.com",
    "+.bdurl.net",
];

/**
 * 保留顶部 QUIC（UDP 443）拦截，在内网直连后拦截 IPv6 字面量，
 * 并在 ADBlock 前放行被误杀的字节跳动 TNC 调度域名。
 */
function buildIosRules(rules: readonly string[]): string[] {
    const nextRules = [...rules];

    const privateRule = `GEOIP,private,${PROXY_GROUPS.DIRECT},no-resolve`;
    const privateIndex = nextRules.indexOf(privateRule);
    if (privateIndex !== -1) {
        nextRules.splice(privateIndex + 1, 0, IPV6_REJECT_RULE);
    } else {
        nextRules.unshift(IPV6_REJECT_RULE);
    }

    const adblockIndex = nextRules.indexOf("RULE-SET,ADBlock,REJECT");
    if (adblockIndex !== -1) {
        const allowlistRules = IOS_DIRECT_ALLOWLIST_DOMAINS.map(
            (domain) => `DOMAIN,${domain},${PROXY_GROUPS.DIRECT}`
        );
        nextRules.splice(adblockIndex, 0, ...allowlistRules);
    }

    return nextRules;
}

/** 适配 iOS VPN DNS：去除 `system` 避免回环，过滤国内与抖音域名 Fake-IP 并固定国内解析。 */
function buildIosDns(dns: DnsConfig): DnsConfig {
    const filteredNameservers = dns.nameserver.filter((server) => server !== "system");
    const domesticNameservers =
        filteredNameservers.length > 0 ? filteredNameservers : [...dns.nameserver];

    return {
        ...dns,
        "prefer-h3": false,
        nameserver: domesticNameservers,
        "nameserver-policy": {
            ...dns["nameserver-policy"],
            "geosite:cn": [...domesticNameservers],
        },
        ...(dns["enhanced-mode"] === "fake-ip" && {
            "fake-ip-filter": [
                ...new Set([...(dns["fake-ip-filter"] ?? []), ...IOS_EXTRA_FAKE_IP_FILTER]),
            ],
        }),
    };
}

/**
 * 基于默认配置构建 ClashMi（iOS）专用配置，不修改输入对象。
 * @param config - 通过 `convert.js` 生成的默认配置
 */
export function buildClashMiIosConfig(config: ClashConfig): ClashConfig {
    const iosConfig: ClashConfig = { ...config };

    delete iosConfig.proxies;
    delete iosConfig.tun;

    iosConfig.ipv6 = false;
    iosConfig["find-process-mode"] = "off";
    iosConfig["geodata-loader"] = "memconservative";

    const ruleProviders = iosConfig["rule-providers"];
    if (ruleProviders && Object.hasOwn(ruleProviders, "CustomDirect")) {
        const customDirect = ruleProviders.CustomDirect;
        if (customDirect.type === "inline") {
            iosConfig["rule-providers"] = {
                ...ruleProviders,
                CustomDirect: {
                    ...customDirect,
                    payload: customDirect.payload.filter(
                        (rule) => !rule.startsWith("PROCESS-NAME,")
                    ),
                },
            };
        }
    }

    if (iosConfig.rules) {
        iosConfig.rules = buildIosRules(iosConfig.rules);
    }

    if (iosConfig.dns) {
        iosConfig.dns = buildIosDns(iosConfig.dns);
    }

    return iosConfig;
}
