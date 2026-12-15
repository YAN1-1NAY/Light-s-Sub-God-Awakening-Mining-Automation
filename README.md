# 次神矿山 · Light’s Sub-God Awakening

<img src="launcher.png" width="96" align="right" alt="金色锄头与紫晶">

面向抖音小游戏《次神：光之觉醒》的 Android 挖矿助手。通过屏幕截图识别矿盘，用无障碍服务执行点击，优先采集紫矿、锄头矿和宝箱矿。

当前版本 **2.10.4**。项目包含助手源码，不含游戏本体、账号数据或签名密钥。

## 下载安装

[下载 Android APK · v2.10.4](https://github.com/YAN1-1NAY/Light-s-Sub-God-Awakening-Mining-Automation/raw/refs/heads/main/apk/cishen_v2.10.4.apk)（约 19.7 MB）

SHA-256 `10d8a32a510bc447c39331c6da9da013cb354f1d6f583f9473f8c19bb7cb6528`

## 挖掘策略

- **采集与开路**　优先采集亮矿。遇到暗矿，沿上下左右寻找开路成本较低的路线，每次点击后重新判断。没有可达奖励时向下推进。
- **巨石与奖励**　识别巨石边框和耐久条，处理已适配的奖励堆、结算页和矿山邀请。
- **道具轮换**　支持钻头、炸弹和锄头切换，按本次使用上限投放道具，识别定时补给入口。
- **减少误点**　检查前台应用和矿山界面，复核点击目标，暂时跳过连续无变化的格子。

## 在手机上运行

1. 直接安装上方 APK，或在兼容的 AutoX.js 环境中打开 [app_main.js](app_main.js)，或使用自行构建的 APK。
2. 开启无障碍和悬浮窗权限。在设置页确认游戏包名、采样步长和道具上限。建议首次启用「仅识别，不点击」检查识别结果。
3. 打开游戏矿山，回到助手点击「开始挖矿」，再切回游戏并按系统提示授权截图。使用悬浮条停止。
4. 关闭仅识别模式后会实际消耗游戏资源，包括铁锄头用完后游戏自动使用的金锄头。不想消耗钻头或炸弹时关闭对应选项。

## 开发与验证

使用 Node.js 运行以下命令，无需安装第三方 npm 包。

```sh
node --check app_main.js
node test.js
```

[build.py](build.py) 用于替换兼容 AutoX.js 模板 APK 内的脚本和图标。需要 Python 3、JDK、Android SDK Build Tools，以及自备的兼容模板和签名密钥。模板需包含 `assets/project/app_main.js`、`assets/project/project.json` 和 `res/GX.png`。设置环境变量 `APK_TEMPLATE`、`BUILD_TOOLS`、`KEYSTORE`、`KEY_ALIAS`、`KS_PASS`、`KEY_PASS` 后运行 `python build.py 2.10.4`。更换签名不能直接覆盖旧版。不要把密钥或密码提交到仓库。

## 适配范围

主要在 1272 × 2800 竖屏、7 行 × 6 列矿盘上调试。界面更新、分辨率变化、动画和遮挡可能导致漏识别或误点。补给按钮样式因道具而异，部分场景只做过截图回放。请在有权使用自动化的环境中运行，并遵守游戏和平台规则。
