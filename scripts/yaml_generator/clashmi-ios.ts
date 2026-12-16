/**
 * ClashMi（iOS）专用静态 YAML 覆写配置转换。
 *
 * 与桌面端默认规则保持一致，仅做 iOS 运行环境适配：
 * 移除 `proxies` 与 `tun`、关闭进程识别、启用低内存 geodata 加载器，
 * 并剔除桌面端 `PROCESS-NAME` 自定义直连规则。
 */

import type { ClashConfig } from "../../src/types/clash";

export const CLASHMI_IOS_FILENAME = "clashmi-ios.yaml";

/**
 * 基于默认配置构建 ClashMi（iOS）专用配置，不修改输入对象。
 * @param config - 通过 `convert.js` 生成的默认配置
 */
export function buildClashMiIosConfig(config: ClashConfig): ClashConfig {
    const iosConfig: ClashConfig = { ...config };

    delete iosConfig.proxies;
    delete iosConfig.tun;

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

    return iosConfig;
}
