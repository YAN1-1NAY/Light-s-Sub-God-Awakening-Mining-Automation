"ui";
/*
 * 次神：光之觉醒 - 挖矿模块【手机端 / AutoX.js 版】
 * ============================================================================
 * 本文件是 ci-shen-master 项目 config.json + cishen_clicker 挖矿逻辑的移植，
 * 不是新写的挖矿逻辑。函数与项目源码的对应关系：
 *
 *   config.json / config.py ............ CONFIG（逐项搬 modules.mining）
 *   model.py  iter_grid_cells .......... iterGridCells
 *   model.py  scale_grid_to_window ..... gridForFrame
 *   model.py  to_screen_point .......... toScreenPoint
 *   vision.py analyze_grid ............. analyzeGrid
 *   vision.py score_cell ............... scoreCell
 *   vision.py _is_reachable_cell ....... isReachable
 *   vision.py _mineral_color_score ..... mineralColorScore
 *   vision.py _mineral_shape_score ..... mineralShapeScore
 *   vision.py _edge_score .............. edgeScore
 *   vision.py _brightness_saturation ... brightnessSaturation
 *   vision.py detect_login_conflict_dialog .. detectLoginConflictDialog
 *   vision.py detect_treasure_map_dialog .... detectTreasureMapDialog
 *   strategy.py MiningStrategy ......... MiningStrategy（状态机逐行对应）
 *   tool_usage.py ToolUsageState ....... ToolUsageState
 *   tool_usage.py tool_drop_point ...... toolDropPoint
 *   tool_usage.py tool_button_point .... toolButtonPoint
 *   modules/mining.py run_once ......... runOnce
 *   modules/mining.py _click_targets ... clickTargets
 *   modules/mining.py _use_enabled_tools .. useEnabledTools
 *   modules/mining.py _click_mining_target .. clickMiningTarget
 *   modules/mining.py _stop_if_limits_reached .. stopIfLimits
 *   windows.py locate_window ........... uiGuard（手机端没有窗口标题，用前台
 *                                       包名 + 画面亮度做等价的前置校验）
 *   windows.py capture_window .......... captureFrame（captureScreen）
 *   windows.py click_window_point ...... tap（press / click）
 *
 * 项目 templates/ 目录在仓库里不存在，因此 vision.py 的模板匹配分支恒为 0，
 * 本移植同样不做模板匹配（不是省略，是项目当前实际行为）。
 *
 * 手机端与 PC 端唯一的实现差异（都不是挖矿逻辑，是运行环境适配）：
 *   1) 截图/点击从 Windows 窗口消息换成 Android 截图与无障碍点击；
 *   2) HSV 与"像素比例/分位数/边缘密度"用采样点统计等价实现（AutoX.js 没有
 *      numpy / Canny / percentile，见 README 的"识别等价性"一节）；
 *   3) 分辨率适配增加 scale_mode 与 mine_area_override；
 *   4) 新增"道具库存为 0 就不点道具按钮"防护（用户已授权，见 CONFIG）。
 *
 * 语法刻意使用 ES5（var / function），兼容 AutoX.js 的 Rhino 引擎各版本。
 * 运行：AutoX.js 中导入本文件直接运行；也可用其"打包 APK"生成独立 App。
 * ============================================================================
 */

// ============================================================================
// 1. 配置：全部来自 config.json -> modules.mining（除"手机端适配"一栏）
// ============================================================================
var CONFIG = {
    // ---- 项目原值，勿改：改了就不再是项目逻辑 ----
    window_title: "次神：光之觉醒",
    base_window: { width: 671, height: 1248 },
    // ===== 2026-12-04 真机校准 v2.4（修正 v2 的错误：游戏机制搞反了）=====
    // 【用户亲述 + 真机像素验证】网格是【7 行 x 6 列】，从 y≈847 起、每格约 165px，
    // 铺到 y≈2002。黄色横线(y=1844)是【当前深度线】：
    //   - 黄线【上方】= 已经挖过的空坑/剩余高价值目标（多数已空）；
    //   - 黄线【下方】= 下一层待挖的土块（真机 y1844~1972 一整行 soil≈1.0）。
    // 用户明确要求：没有锄头/宝箱/紫矿时，挖【已点亮的最下方土块】= 黄线下方 r6；
    // 且"挖黄线以下的矿"。v2 把网格砍成 5 行、只铺到黄线上方，导致 r6 那行土块
    // 完全不在扫描范围 → 脚本 no target 卡住。这就是之前"不挖矿"的真正根因。
    // 【真机实测 1272x2800】列 x=144/302/469/638/806/967/1132 (6列,164.7)；
    // 行 y=847/1012/1177/1342/1507/1672/1837/2002 (7行,165)。
    mine_area: { x: 144, y: 847, width: 988, height: 1155 },
    rows: 7,
    cols: 6,
    // v2.7.8：r0 是游戏顶部角色/矿车/装饰区（y≈847~929），不是矿格！
    // 之前 r0c5 的红发光 UI/金币被判 tool-shape(锄头) 反复空点。整行排除。
    active_start_row: 0,
    excluded_cells: [],   // 空坑行靠亮度判定自动跳过，无需手工排除
    // v2.8.0【用户实测反馈】"还是改成点的吧，太慢了" —— 长按0.65s太慢，改回短点击。
    //  - 一次只点 1 个目标点 1 下（长按改短点击，adb 实测短点击即可挖掉亮矿石）。
    //  - adb 实测(2026-12-04 17:07)：点青灰暗石块弹"未点亮"=空点；点黄线以下土块
    //    深度+2m/镐-2/画面刷新=有效推进；点黄线以上土块仅露石不推进深度。
    //  - 不选锄头图标（底栏道具按钮，非矿）。
    loop_interval_seconds: 0.04,    // adb 实测点击响应快，短轮询提速
    click_delay_seconds: 0.02,
    click_hold_seconds: 0.05,       // v2.8.0：短点击（长按0.65s太慢，用户要求改回点的）
    batch_settle_seconds: 0.065,      // 等碎裂/领取动画退去，不能把矿工动画当新矿
    max_targets_per_round: 1,       // 一次只点一个目标点一下（避免点多目标/连点崩溃）
    rock_taps_per_round: 1,         // 一次一下，不连点
    max_runtime_minutes: 10,        // 项目 -1（不限）；手机端默认 10 分钟防忘关
    max_pickaxe_clicks: -1,         // -1 => None，不限制
    use_pickaxe: true,              // 锄头（普通点击挖掘）独立开关
    use_drill: false,                // v2.3：按用户规则2启用钻头
    use_bomb: false,                 // v2.3：按用户规则2启用炸弹
    bomb_min_treasure_in_range: 2,  // 炸弹爆炸范围内「奖励格」>= 此数优先投放，否则随机已点亮空白区
    bomb_blast_radius: 1,           // 炸弹爆炸半径（格），覆盖 ±radius 的 3x3 邻域
    drill_min_rewards_in_col: 2,    // 钻头所在纵列「奖励格」>= 此数优先投放，否则随机已点亮空白区
    tool_interval_loops: 2,         // v2.3：加快道具检查，符合"捕获到多个奖励优先投放"
    // 按钮比例用真实截图(872x1920)实测校准：钻头中心约 x261/y1506，炸弹约 x624/y1506
    drill_button_ratio: { x: 0.30, y: 0.78 },
    bomb_button_ratio: { x: 0.72, y: 0.78 },
    thresholds: {
        min_score: 0.65,
        min_brightness: 62,
        min_saturation: 28,
        min_content_score: 0.18,
        template_threshold: 0.72,
        min_reachable_brightness: 75.0,
        min_reachable_bright_pixel_ratio: 0.5,
        min_mineral_color_ratio: 0.035,
        // v2.9.5【反色检测】暗区里的紫矿反相后是"亮绿块"，无矿暗格反相后接近白、低饱和。
        // 真机实测：暗紫矿 反相绿占比 0.100，无矿暗格 0.000，亮土块 0.000 -> 0.03 很安全。
        inv_purple_ratio: 0.03
    },

    // ---- 手机端适配（不是项目逻辑）----
    dry_run: false,                 // 2026-12-04 校准后改为真实点击（原 true 只识别不点击）
    scale_mode: "stretch",          // "stretch"=项目原样拉伸；"uniform"=等比+居中
    // v2：改为动态定位黄色深度线（黄线上方才是可挖矿格）。真机黄线占屏宽 0.774，
    // 远超阈值 0.4，定位稳定；不同机型/深度都能自动跟随。失败才回退 stretchArea。
    mine_area_override: null,
    auto_locate_mine: true,
    mine_ratio: { width: 0.777, aspect: 1.169 },   // 兜底：宽0.777*1272=988, 高=988*1.169=1155(7格)
    mine_top_ratio: 0.3025,         // 兜底：顶 847/2800=0.3025（7 行覆盖黄线上下）
    // v2.8.1【用户反馈"反复点同一格像卡死"】日志里 r6c0 连点 7 次没换地方。
    // 大石块/宝箱需要连点，但普通土块点 2 轮无推进就该换格，避免死戳一处。
    dig_fail_threshold: 2,          // 同一格连续 2 轮未挖动 -> 记入 failedCells 换地方
    rock_retry_interval_seconds: 0.3, // 持续点击大石块/未碎块时的轮询间隔（秒）
    // v2.9.7：提示条(未点亮等)出现时直接睡 1.2s 再重试，期间不截图；
    // 提示实测存留 ~2s，0.1s 轮询只会每轮都截整屏(0.2~0.9s/次)白白烧时间。
    toast_wait_seconds: 0.55,

    // v2.9.3【真机标定"提示黑条"阈值】点暗矿弹提示时实测 maxrun=920 / 白字比=0.0184；
    // 正常矿山画面 maxrun=290 / 0.0013。旧阈值 500/0.004 太松：一排暗格(3×165=495px)
    // 再带一点亮色矿图标就能骗过守卫，白等一整轮（10 轮里 2 轮被误拦）。
    // 抬到 700/0.008：至少要 4 个连续暗格才可能误判，且留 2 倍余量给真提示。
    toast_min_run: 700,
    toast_min_white: 0.008,
    // v2.9.3【深度优先】点亮暗矿只在"借黄线以下那一格"时做（既推进深度又点亮）；
    // 关掉它就会退回到"专程挖黄线以上土块点亮"，实测深度减半。
    light_only_bottom_row: false,   // v2.9.4 高价值优先：允许挖暗矿紧邻格点亮

    // ==== v2.5 识别器阈值（adb 真机连点 + 逐格像素标定）====
    // 实测：紫矿紫色占比 9.6~10.3%；宝箱金条图标只有 1.4%（旧 18% 阈值完全漏检，
    // 因为它嵌在浅灰大石块上，图标很小）；锄头橙色手柄 2.7% / 白色金属 4%。
    // 大石块/浅灰岩石 GRAY>=60%；普通土块 BROWN>=50% 且 V75>=105(已点亮)。
    // 蓝矿按用户要求【不再作为高价值目标】，不参与识别。
    cls_purple_ratio: 0.04,
    cls_chest_gold_ratio: 0.008,
    cls_orange_ratio: 0.015,
    cls_pickaxe_metal_min: 0.02,
    cls_pickaxe_metal_max: 0.25,
    cls_gray_ratio: 0.60,
    cls_soil_brown_ratio: 0.50,
    cls_lit_v75: 105,
    cls_teal_max: 0.35,             // v2.6：空坑(深青 teal)上限，空坑里金色碎屑不算宝箱
    // v2.6【重要】旧 advance_bottom_layer 把黄线下方所有暗格强制当可挖土块，
    // 但 adb 实点证实：暗格点了弹「未点亮」、深度不变、镐不减 = 纯白点。
    // 这正是「挖空、紫矿不挖」的根因。改为【只点已点亮亮格】。
    advance_bottom_layer: false,
    sample_step: 4,                 // 每格采样步长（像素）；手机慢就调到 6~8
    dialog_sample_step: 24,         // 弹窗检测采样步长
    // 手机端没有 cv2.Canny，用"采样网格中心差分梯度 / step"等价近似边缘密度。
    // 下面两个值是用项目源码在真实矿山截图上离线校准出来的：
    //   th=10 时 6,2 判 mineral-shape、6,3/5,2/5,3 均不触发，与项目
    //   analyze_grid 的 clickable 集合完全一致；scale 让 edge_ratio 量级
    //   对齐项目 Canny 的 0.048（详见 README"识别等价性"）。
    shape_edge_threshold: 10,
    shape_edge_scale: 0.45,
    swap_rb: false,                 // 若颜色判定整体红蓝颠倒，改成 true

    // 道具库存防护：默认 0 = 完全不点道具按钮，绝不误开含付费的道具商店页。
    // 想在手机上测道具，把数字改成游戏里显示的【真实余量】，每用一次自动扣 1。
    tool_inventory: { drill: 0, bomb: 0 },   // 未核验库存不自动点道具/空白投放位，可在UI输入真实余量
    stop_when_tools_empty: false,   // false=道具用完只停道具继续挖；true=直接停机

    // 界面守卫：对应 PC 端 locate_window 的前置校验（找不到游戏窗口就抛异常）
    ui_guard: true,
    ui_guard_strict: true,          // true=前台包名不符就等待不动作（最可靠）
    front_packages: [
        "com.tuyoo.ninestudio.csapp.vivo",
        "com.ss.android.ugc.aweme",
        "com.ss.android.ugc.aweme.lite",
        // 游戏空间 / 渠道宿主：真机启动游戏时常显示这些前台包名而非游戏本体
        "com.oplus.games",          // OPPO / 一加 游戏空间
        "com.vivo.game",            // vivo 游戏空间
        "com.xiaomi.gamecenter",    // 小米游戏中心
        "com.huawei.gamebox"        // 华为游戏中心
    ],
    // 只用来拦"全黑/未加载"画面；历史截图实测矿山 0.11~0.37、主界面 0.00
    min_bright_ratio_in_mine: 0.01,   // v2.6：真机实测矿区亮像素仅 0.026，旧 0.05 会永远卡「疑似黑屏」不挖

    print_cell_table: false,        // 打印 42 格分数表（校准时开）
    log_to_file: true,
    // v2.8.0：每次大版本换日志文件名，避免旧进程/旧文件让人误以为新版本没生效
    log_path: "/sdcard/Download/ci_shen_mining_v291.log"
};

// ============================================================================
// 2. 基础数学 / 颜色（对应 vision.py 里 OpenCV + numpy 的逐像素运算）
// ============================================================================
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

// OpenCV cv2.COLOR_BGR2HSV 语义：H in [0,179], S in [0,255], V in [0,255]
// Exact RGB keys. A collision simply recomputes the immutable triple.
var hsvKeys=[],hsvCache=[];
function rgbToHsv(r, g, b) {
    var key=(r<<16)|(g<<8)|b, slot=(key^(key>>>11))&8191;
    if(hsvKeys[slot]===key)return hsvCache[slot];
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    var v = mx;
    var s = mx === 0 ? 0 : Math.round(255 * d / mx);
    var h = 0;
    if (d !== 0) {
        var angle;
        if (mx === r) angle = 60 * (((g - b) / d) % 6);
        else if (mx === g) angle = 60 * (((b - r) / d) + 2);
        else angle = 60 * (((r - g) / d) + 4);
        if (angle < 0) angle += 360;
        h = Math.round(angle / 2) % 180;
    }
    hsvKeys[slot]=key;return hsvCache[slot]=[h,s,v];
}

function percentile(arr, p) {
    if (!arr.length) return 0;
    // 亮度均为 8 位整数，大样本用直方图求相同的插值分位数。
    if (arr.length>=128) {
        var bins=[],i,idx0=(arr.length-1)*p,low=Math.floor(idx0),high=Math.ceil(idx0),sum=0,left=-1;
        for(i=0;i<arr.length;i++){
            var value=arr[i];
            if(value<0||value>255||(value|0)!==value) break;
            bins[value]=(bins[value]||0)+1;
        }
        if(i===arr.length) for(i=0;i<256;i++){
            sum+=bins[i]||0;
            if(left<0 && sum>low) left=i;
            if(sum>high) return left+(i-left)*(idx0-low);
        }
    }
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var idx = (a.length - 1) * p;
    var lo = Math.floor(idx), hi = Math.ceil(idx), f = idx - lo;
    return a[lo] * (1 - f) + a[hi] * f;
}

// ============================================================================
// 3. 帧：把截图抽象成 width/height/pixel(x,y)，AutoX.js 与 Node 离线验证共用
// ============================================================================
var pixelBuffer = null, bulkUnavailable = false;
function makeAutoXFrame(img) {
    // 同一工作线程逐帧处理，缓冲区只在本轮使用，跨帧快照单独保存。
    var w = img.getWidth(), h = img.getHeight(), data = null;
    if (!bulkUnavailable) {
        try {
            var bitmap = img.getBitmap();
            if (!pixelBuffer || pixelBuffer.length !== w*h)
                pixelBuffer = java.lang.reflect.Array.newInstance(java.lang.Integer.TYPE, w*h);
            bitmap.getPixels(pixelBuffer,0,w,0,0,w,h);
            data = pixelBuffer;
        } catch (err) { bulkUnavailable = true; pixelBuffer = null; }
    }
    return {
        width: img.getWidth(),
        height: img.getHeight(),
        pixel: function (x, y) {
            var c = data && x >= 0 && y >= 0 && x < w && y < h ? data[(y|0)*w+(x|0)] : (typeof images !== "undefined" && images.pixel)
                ? images.pixel(img, x, y) : img.pixel(x, y);
            c = c & 0xffffff;                       // 0xAARRGGBB -> 0xRRGGBB
            if (CONFIG.swap_rb) {
                var r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
                c = (b << 16) | (g << 8) | r;
            }
            return c;
        }
    };
}

// Node 离线验证用：rgbBuf 为 RGBRGB... 的 Buffer/Uint8Array
function makeRawFrame(width, height, rgbBuf) {
    return {
        width: width,
        height: height,
        pixel: function (x, y) {
            var i = (y * width + x) * 3;
            return (rgbBuf[i] << 16) | (rgbBuf[i + 1] << 8) | rgbBuf[i + 2];
        }
    };
}

// 按 step 网格采样一个矩形，缓存每个采样点的 H/S/V/灰度，后续统计全在 JS 里做
function sampleGrid(frame, rect, step) {
    var x0 = Math.max(0, Math.round(rect.x));
    var y0 = Math.max(0, Math.round(rect.y));
    var x1 = Math.min(frame.width, Math.round(rect.x + rect.width));
    var y1 = Math.min(frame.height, Math.round(rect.y + rect.height));
    if (x1 <= x0 || y1 <= y0) return null;
    var w = x1 - x0, h = y1 - y0;
    var cols = Math.ceil(w / step), rows = Math.ceil(h / step);
    var xs = new Array(cols), ys = new Array(rows);
    var i, j;
    for (i = 0; i < cols; i++) xs[i] = Math.min(x1 - 1, x0 + i * step);
    for (j = 0; j < rows; j++) ys[j] = Math.min(y1 - 1, y0 + j * step);
    var n = cols * rows;
    var invCount=0;
    var H = new Array(n), S = new Array(n), V = new Array(n), G = new Array(n);
    for (j = 0; j < rows; j++) {
        for (i = 0; i < cols; i++) {
            var k = j * cols + i;
            var c = frame.pixel(xs[i], ys[j]);
            var r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
            var hsv = rgbToHsv(r, g, b);
            if (g<r && g<b && g<=105 && Math.max(r,b)-g>=20) {
                var inv=rgbToHsv(255-r,255-g,255-b);
                if(inv[0]>=45 && inv[0]<=85 && inv[1]>=35 && inv[2]>=150) invCount++;
            }
            H[k] = hsv[0]; S[k] = hsv[1]; V[k] = hsv[2];
            G[k] = Math.round(0.299 * r + 0.587 * g + 0.114 * b); // cv2.BGR2GRAY
        }
    }
    return { x0: x0, y0: y0, w: w, h: h, cols: cols, rows: rows,
             invCount:invCount, xs: xs, ys: ys, H: H, S: S, V: V, G: G, step: step };
}

// 对应 vision.py _center_crop：返回落入中心裁剪区的采样点索引与二维范围
function centerSub(grid, marginRatio) {
    var mx = Math.min(Math.floor(grid.w / 2), Math.max(0, Math.round(grid.w * marginRatio)));
    var my = Math.min(Math.floor(grid.h / 2), Math.max(0, Math.round(grid.h * marginRatio)));
    var xa = grid.x0 + mx, xb = grid.x0 + grid.w - mx;
    var ya = grid.y0 + my, yb = grid.y0 + grid.h - my;
    var i0 = -1, i1 = -1, j0 = -1, j1 = -1, i, j;
    for (i = 0; i < grid.cols; i++) {
        if (grid.xs[i] >= xa && grid.xs[i] < xb) { if (i0 < 0) i0 = i; i1 = i; }
    }
    for (j = 0; j < grid.rows; j++) {
        if (grid.ys[j] >= ya && grid.ys[j] < yb) { if (j0 < 0) j0 = j; j1 = j; }
    }
    var ids = [];
    if (i0 >= 0 && j0 >= 0) {
        for (j = j0; j <= j1; j++) {
            for (i = i0; i <= i1; i++) ids.push(j * grid.cols + i);
        }
    }
    return { ids: ids, i0: i0, i1: i1, j0: j0, j1: j1,
             cols: i1 - i0 + 1, rows: j1 - j0 + 1 };
}

function allSub(grid) {
    var ids = new Array(grid.H.length), k;
    for (k = 0; k < ids.length; k++) ids[k] = k;
    return { ids: ids, i0: 0, i1: grid.cols - 1, j0: 0, j1: grid.rows - 1,
             cols: grid.cols, rows: grid.rows };
}

// 对应 vision.py 里的 Canny 边缘密度：采样网格上的中心差分梯度
// （AutoX.js 无 images.Canny；除以 step 使量级接近单像素梯度）
function edgeStats(grid, sub, lowThreshold) {
    var n = sub.ids.length;
    if (n === 0 || sub.cols < 2 || sub.rows < 2) {
        return { edgeRatio: 0, darkEdgeRatio: 0 };
    }
    var w = sub.cols, h = sub.rows, j, i, k;
    var gray = new Array(w * h), val = new Array(w * h);
    for (j = 0; j < h; j++) {
        for (i = 0; i < w; i++) {
            k = (sub.j0 + j) * grid.cols + (sub.i0 + i);
            gray[j * w + i] = grid.G[k];
            val[j * w + i] = grid.V[k];
        }
    }
    var ec = 0, dec = 0;
    for (j = 0; j < h; j++) {
        for (i = 0; i < w; i++) {
            var l = gray[j * w + Math.max(0, i - 1)];
            var r = gray[j * w + Math.min(w - 1, i + 1)];
            var u = gray[Math.max(0, j - 1) * w + i];
            var d = gray[Math.min(h - 1, j + 1) * w + i];
            var mag = (Math.abs(r - l) + Math.abs(d - u)) / grid.step;
            if (mag >= lowThreshold) {
                ec++;
                if (val[j * w + i] < 150) dec++;
            }
        }
    }
    return { edgeRatio: ec / (w * h), darkEdgeRatio: dec / (w * h) };
}

// ============================================================================
// 4. 视觉打分（严格对应 vision.py，阈值全部取 CONFIG.thresholds）
// ============================================================================
function brightnessSaturation(grid) {
    var n = grid.H.length, sb = 0, ss = 0, k;
    for (k = 0; k < n; k++) { sb += grid.V[k]; ss += grid.S[k]; }
    return [sb / n, ss / n];
}

function isReachable(grid, th) {
    var sub = centerSub(grid, 0.18);
    var vals = [], bright = 0, m;
    for (m = 0; m < sub.ids.length; m++) {
        var v = grid.V[sub.ids[m]];
        vals.push(v);
        if (v >= th.min_reachable_brightness) bright++;
    }
    if (!vals.length) return false;
    var brightRatio = bright / vals.length;
    var upper = percentile(vals, 0.75);
    // 2026-12-04：额外挡掉「中亮空坑」（upper≈97、均值≈85 的已挖空棕坑）。
    // 真矿石 upper≥109。空坑虽过 upper>=75 但上不去 105，直接判不可达。
    if (upper < 105) return false;
    return upper >= th.min_reachable_brightness &&
           brightRatio >= th.min_reachable_bright_pixel_ratio;
}

function mineralColorScore(grid, th) {
    var sub = centerSub(grid, 0.14);
    var n = sub.ids.length;
    if (!n) return [0, "low-mineral-color"];
    var red = 0, orange = 0, yellow = 0, purple = 0, blue = 0, m;
    for (m = 0; m < n; m++) {
        var k = sub.ids[m], h = grid.H[k], s = grid.S[k], v = grid.V[k];
        if ((h <= 12 || h >= 168) && s >= 90 && v >= 150) red++;
        if (h >= 13 && h <= 26 && s >= 85 && v >= 170) orange++;
        if (h >= 27 && h <= 42 && s >= 70 && v >= 160) yellow++;
        if (h >= 135 && h <= 165 && s >= 60 && v >= 150) purple++;
        if (h >= 95 && h <= 130 && s >= 55 && v >= 90) blue++;
    }
    var names = ["red", "orange", "yellow", "purple", "blue"];
    var counts = [red / n, orange / n, yellow / n, purple / n, blue / n];
    var bi = 0;
    for (m = 1; m < counts.length; m++) if (counts[m] > counts[bi]) bi = m;
    var best = counts[bi], name = names[bi];
    if (best < th.min_mineral_color_ratio) {
        // 宝箱常由橙金+亮黄像素共同组成：单色未达阈值时合并判断橙+黄总占比
        var gold = (orange + yellow) / n;
        if (gold >= th.min_mineral_color_ratio) {
            return [Math.min(1.0, 0.62 + gold * 1.8), "valuable-color:orange"];
        }
        return [Math.min(0.6, best / Math.max(th.min_mineral_color_ratio, 0.001) * 0.55),
                "low-mineral-color"];
    }
    var valuable = (name === "red" || name === "orange" ||
                    name === "yellow" || name === "purple");
    return [Math.min(1.0, 0.62 + best * 1.8),
            (valuable ? "valuable-color:" : "mineral-color:") + name];
}

// 锄头（工具）识别：灰白金属镐头 + 深灰褐手柄。与棕色矿石的暖棕（h 8~28、
// s>=45）相反，锄头的金属部分是低饱和、高亮、冷灰白色（s 低、v 高、无明显
// 彩色），手柄是深灰褐。用一个独立判定，避免被 mineral-shape 误当棕色矿石。
// 触发条件：中心区「低饱和高亮」像素比例高 + 整体亮度中等偏上。
function toolShapeScore(grid, th) {
    var sub = centerSub(grid, 0.18);
    var n = sub.ids.length;
    if (!n) return [0, "low-tool-shape"];
    var metal = 0, k;
    for (k = 0; k < n; k++) {
        var idx = sub.ids[k], s = grid.S[idx], v = grid.V[idx];
        // 灰白金属：低饱和（无彩色）+ 中高亮度，典型银灰/浅灰
        if (s <= 40 && v >= 130) metal++;
    }
    var metalRatio = metal / n;
    // 金属占比足够高，且整体不是纯黑/过暗（有可见工具）
    if (metalRatio >= 0.18) {
        return [Math.min(1.0, 0.70 + metalRatio * 0.6), "tool-shape"];
    }
    return [0.0, "low-tool-shape"];
}

function mineralShapeScore(grid, th) {
    var sub = centerSub(grid, 0.18);
    var n = sub.ids.length;
    if (!n) return [0, "low-mineral-shape"];
    var brown = 0, bright = 0, m;
    for (m = 0; m < n; m++) {
        var k = sub.ids[m], h = grid.H[k], s = grid.S[k], v = grid.V[k];
        if (h >= 8 && h <= 28 && s >= 45 && v >= 45) brown++;
        if (v >= 75) bright++;   // 无阴影（亮）像素，与 isReachable 口径一致
    }
    var brownRatio = brown / n;
    var brightRatio = bright / n;
    var bs = brightnessSaturation(grid);
    var meanV = bs[0];
    // 2026-12-04 修复「反复点空坑」根因（真机逐格像素标定）：
    // 这版游戏里真矿石/土块中心亮度 97~120、75分位 109~126；
    // 而挖空的棕色空坑中心亮度只有 81~87、75分位 97，饱和度高(50+)。
    // 两者都过 isReachable(upper>=75)，旧逻辑只看 edge/brown 会把空坑判 1.00。
    // 用「75分位亮度 >= 105 且 均值 >= 90」硬门槛精确区分：
    //   真矿 row5c1=97/109 ✓   row4c4=111/113 ✓
    //   空坑 row6c2=87/97  ✗   row6c3=81/97  ✗
    var vals = [], vi;
    for (vi = 0; vi < n; vi++) vals.push(grid.V[sub.ids[vi]]);
    var upperV = percentile(vals, 0.75);
    if (upperV < 105 || meanV < 90) {
        return [0.0, "dark-pit"];
    }
    var e = edgeStats(grid, sub, CONFIG.shape_edge_threshold);
    var edgeRatio = e.edgeRatio * CONFIG.shape_edge_scale;
    var darkEdgeRatio = e.darkEdgeRatio * CONFIG.shape_edge_scale;
    if (edgeRatio >= 0.04 && darkEdgeRatio >= 0.035 && brownRatio >= 0.035) {
        return [Math.min(1.0, 0.66 + edgeRatio * 1.5 + brownRatio * 0.2),
                "mineral-shape"];
    }
    // 手机版存在「平滑纯色土块」：棕色占比高、无碎石纹理（edgeRatio=0），但亮度高
    // = 无阴影、可挖。原 PC 逻辑靠边缘纹理判土块，会把这类平滑土块漏掉（如真实
    // 截图里最底行的 6,4：brownRatio=1.0、edgeRatio=0、V≈144）。
    // 只要棕色足够多且整体够亮（非阴影），就判为可挖土块；暗棕色阴影块 brightRatio
    // 低，不会被误判。
    if (brownRatio >= 0.5 && brightRatio >= 0.5) {
        return [0.72, "mineral-shape-smooth"];
    }
    return [0.0, "low-mineral-shape"];
}

function edgeScore(grid) {
    return edgeStats(grid, allSub(grid), 50).edgeRatio;  // cv2.Canny(gray,50,140)
}

// 空白区（炸弹/钻头可释放位置）判定：已点亮、无土块、无阴影、无矿石的洞穴背景。
// 特征：中心区亮度在已点亮洞穴背景区间（非未点亮黑洞/阴影）、低饱和（无彩色矿石）、
//       且暖棕色土块占比低。
function isEmptyCell(grid) {
    var sub = centerSub(grid, 0.18);
    var n = sub.ids.length;
    if (!n) return false;
    var sumV = 0, sumS = 0, dark = 0, brown = 0, k;
    for (k = 0; k < n; k++) {
        var idx = sub.ids[k];
        var h = grid.H[idx], s = grid.S[idx], v = grid.V[idx];
        sumV += v;
        sumS += s;
        if (v < 60) dark++;
        if (h >= 8 && h <= 28 && s >= 45 && v >= 45) brown++;
    }
    var meanV = sumV / n, meanS = sumS / n;
    var darkRatio = dark / n;
    var brownRatio = brown / n;
    // 已点亮空白背景：偏暗但不是全黑（区别于未点亮阴影/黑洞），低饱和且无土块
    if (meanV >= 45 && meanV <= 115 && meanS <= 55 && darkRatio < 0.6 && brownRatio < 0.25) {
        return true;
    }
    return false;
}

// ============================================================================
// v2.3 新识别器（真机截图逐格像素标定，离线测试 13/13 通过）
// 返回 type:
//   purple  = 紫色矿石（高价值，规则1优先）
//   chest   = 宝箱（高价值，规则1优先）
//   pickaxe = 锄头（高价值，规则1优先）
//   rock    = 灰色大石块/银矿（可挖，规则3持续点击直到碎裂）
//   soil    = 普通土块，已点亮（默认挖最下方）
//   dark    = 土块但未点亮（不可挖）
//   empty   = 已点亮空白区（炸弹/钻头投放位）
// 彻底废弃旧的 mineralColorScore 把橙棕土块误判为"valuable-color:orange"的逻辑。
// ============================================================================
// v2.9.1：真机锄头头部轮廓，不使用数字/橙色数量误判；碎石负样本不匹配。
var PICKAXE_HEAD_MASK = [
    "00000000000000000000", "00000000000000000000",
    "00000000001111000000", "00000000011101000000",
    "00000000011110000000", "00000000111110000000",
    "00000001111110000000", "00000011110000000000",
    "00000010000000000000", "00000000000000000000"
];
var headTables={};
function pickaxeHeadScore(grid,base) {
    var minimum=base ? Math.round(base*1.24) : 30;
    // 真锄头右下有独立灰块，正下方留有土色空隙。碎石的下半块偏中间。
    var right=0, middle=0, top=0;
    for(var y=0;y<grid.rows;y++){
        var fy=y*grid.step/grid.h;
        if(fy>0.74) break;
        for(var x=0;x<grid.cols;x++){
            var fx=x*grid.step/grid.w, k=y*grid.cols+x;
            if(grid.S[k]>50 || grid.V[k]<minimum) continue;
            if(fy>=(base?0.51:0.57) && fy<=0.72){
                if(fx>=0.62 && fx<=0.81) right++;
                if(fx>=0.36 && fx<=0.55) middle++;
            }
            if(fy>=0.22 && fy<=0.43 && fx>=0.44 && fx<=0.65) top++;
        }
    }
    if(!top || !right || middle>=right) return 0;
    var key=[grid.w,grid.h,grid.step,grid.cols].join(","), table=headTables[key];
    if(!table){
        table=[];
        for(var dy=-2;dy<=1;dy++){
            var ids=[],mask=[];
            for(y=0;y<10;y++) for(x=0;x<20;x++){
                var gx=clamp(Math.round(grid.w*(0.12+x*0.04)/grid.step),0,grid.cols-1);
                var gy=clamp(Math.round(grid.h*(0.12+(y+dy)*0.04)/grid.step),0,grid.rows-1);
                ids.push(gy*grid.cols+gx);
                mask.push(PICKAXE_HEAD_MASK[y].charAt(x)==="1");
            }
            table.push({ids:ids,mask:mask});
        }
        headTables[key]=table;
    }
    var best=0;
    for(var d=0;d<table.length;d++){
        var row=table[d],both=0,union=0;
        for(var i=0;i<row.ids.length;i++){
            k=row.ids[i];
            var hit=grid.S[k]<=50 && grid.V[k]>=minimum;
            if(hit && row.mask[i]) both++;
            if(hit || row.mask[i]) union++;
        }
        best=Math.max(best,both/union);
    }
    return best;
}
function cellMaterialStats(grid) {
    var n = 0, material = 0, gray = 0, x, y, k;
    for (y = 0; y < grid.rows; y++) for (x = 0; x < grid.cols; x++) {
        var fx = (grid.xs[x] - grid.x0) / grid.w, fy = (grid.ys[y] - grid.y0) / grid.h;
        if (fx < 0.08 || fx > 0.92 || fy < 0.10 || fy > 0.78) continue;
        if (fx > 0.28 && fx < 0.72 && fy > 0.28 && fy < 0.64) continue;
        k = y * grid.cols + x;
        var h = grid.H[k], s = grid.S[k], v = grid.V[k];
        var isGray = s <= 50 && v >= 30 && v <= 225;
        var isBrown = h >= 5 && h <= 35 && s >= 45 && v >= 35;
        if (isGray) gray++;
        if (isGray || isBrown) material++;
        n++;
    }
    return { solid: material / Math.max(1, n), gray: gray / Math.max(1, n) };
}

var LIT_THR = null;   // 本帧自适应"点亮"阈值，由 analyzeGrid 每帧重算
function classifyCellGrid(grid) {
    var sub = centerSub(grid, 0.06);
    var n = sub.ids.length;
    var brown = 0, gray = 0, metal = 0, white = 0;
    var purpleAll = 0, purpleBright = 0, gold = 0, orange = 0, teal = 0;
    var blue = 0, yellowLo = 0, redLo = 0, grayWide = 0, k, i;
    var vals = [];
    for (i = 0; i < n; i++) {
        k = sub.ids[i];
        var h = grid.H[k], s = grid.S[k], v = grid.V[k];
        vals.push(v);
        if (h >= 8 && h <= 28 && s >= 45 && v >= 45) brown++;
        if (s <= 35 && v >= 80) gray++;
        // 宽灰层：暗灰大石块 V≈80，窄灰抓不到会误判小碎石 -> 石头点不掉卡死
        if (s <= 50 && v >= 60 && v <= 220) grayWide++;
        if (s <= 45 && v >= 110) metal++;
        if (s <= 40 && v >= 190) white++;
        // 加宽紫色色层：H140~172 / S>=140 / V>=40，覆盖偏洋红或偏暗的紫矿
        if (h >= 140 && h <= 172 && s >= 140 && v >= 40) purpleAll++;
        if (h >= 140 && h <= 172 && s >= 140 && v >= 140) purpleBright++;
        if (h >= 25 && h <= 45 && s >= 100 && v >= 150) gold++;
        if (h >= 3 && h <= 20 && s >= 150 && v >= 180) orange++;
        if (h >= 70 && h <= 115 && s >= 25 && v < 115) teal++;
        // v2.7：蓝矿 / 灰宝箱（未点亮时图标整体变暗，但仍有黄+红部件）
        if (h >= 85 && h <= 130 && s >= 70 && v >= 110) blue++;
        if (h >= 20 && h <= 50 && s >= 50 && v >= 40) yellowLo++;
        if ((h < 12 || h > 172) && s >= 50 && v >= 35) redLo++;
    }
    if (!n) return { type: "empty", score: 0, reason: "empty-crop", br: 0, lit: false };
    var br = brown / n, gr = gray / n, me = metal / n, wh = white / n;
    var pu = purpleAll / n, pB = purpleBright / n;
    var go = gold / n, or = orange / n, te = teal / n;
    var bl = blue / n, yLo = yellowLo / n, rLo = redLo / n, gw = grayWide / n;
    var p75 = percentile(vals, 0.75);
    // v2.9.4【自适应亮度阈值】真机实测：整屏变暗时(挖矿聚光/深层)亮格 p75 只有 85~91，
    // 固定 105 会把唯一能挖的灰石块/底部格全判成"暗" → reachable=0 → 每轮 no target 卡死。
    // 用本帧参考亮度按比例降阈值，同时保留 60 的下限，避免全黑画面把黑洞判成可挖。
    var litThr = (typeof LIT_THR === "number") ? LIT_THR : CONFIG.cls_lit_v75;
    var lit = p75 >= litThr;
    var rockBase = gr >= 0.5;      // 浅灰大石块底
    var ret = function (t, s, r, l) {
        return { type: t, score: s, reason: r, br: br,
                 lit: (l === undefined ? lit : l), gray: gr,
                 yellowLo: yLo, redLo: rLo, p75: p75 };
    };
    // v2.6 严判据（与 adb_miner.py 一致，全部经 adb 实点验证）：
    //  - teal 高的空坑一律 empty：旧版把空坑里的金色碎屑(gold=0.093)误判成宝箱，
    //    脚本每轮都去点它 = 用户说的「挖空」。
    //  - 宝箱/锄头图标只嵌在浅灰岩底(gr>=0.5)；普通亮棕土块的 gold=0.015/
    //    metal=0.044 只是纹理，不能算高价值（旧版反复点它 = 白点）。
    //  - 紫矿分亮紫(V>=170 可挖) 与暗紫(V≈95 未点亮矿脉)；暗紫单独标 vein，
    //    点它会弹「未点亮」，必须不点，先挖亮层让矿刷新。
    // v2.7 与 adb_miner.py 完全对齐：
    //  蓝矿不要；小碎石(pebble)不点；灰宝箱/黄宝箱都判 chest；大石块强制。
    // 【关键修复】紫矿必须先于 teal/blue 判定：亮紫矿常长在深青色暗背景上，
    // 旧版 teal>=0.35 先触发 empty，把一眼可见的大紫矿漏掉（check_chest r0c3）。
    // 紫矿自身亮度决定可点性，不被周围暗背景的 p75 拖累。
    if (pB >= CONFIG.cls_purple_ratio)
        return ret("purple", 1.0, "valuable-color:purple", true);
    if (pu >= CONFIG.cls_purple_ratio)
        return ret("vein", 0.0, "unlit-purple-vein", false);
    if (rLo >= 0.35 && yLo < 0.02 && gw < 0.15)
        return ret("empty", 0.0, "red-ui-button");
    if (te >= CONFIG.cls_teal_max)
        return ret("empty", 0.0, "empty-hole");
    if (bl >= 0.03)
        return ret("blue", 0.0, "blue-ore");
    // 宝箱：亮黄宝箱 yLo≈0.086/rLo≈0.073；灰宝箱 0.076/0.018；普通暗格 0/0
    if ((yLo >= 0.03 && rLo >= 0.008) ||
        (rockBase && lit && go >= CONFIG.cls_chest_gold_ratio))
        return ret("chest", 1.0, "valuable-color:chest");
    // v2.8.0【adb 实测纠正】旧版 `gw>=0.45 && p75>=60` 且强制 lit=true，
    // 把未点亮的青灰石块当成可点大石块 → 点了弹"未点亮"=空点（用户抱怨的青石头）。
    // adb 逐格标定：青灰石块 p75≈42~67；真·可挖大石块/土块 p75>105(亮)。
    // 因此 rock 必须 p75>=cls_lit_v75(105)，且不再强制 lit —— 暗石块判 dark 不点。
    if (gw>=0.55 && p75>=38 && p75<=155) {
        var steel=pickaxeHeadScore(grid,p75);
        if(steel>=0.35) return ret("pickaxe",1,"steel-head:"+steel.toFixed(2),lit && p75>=80);
    }
    if (gw >= 0.45 && p75 >= Math.max(80,litThr))
        return ret("rock", 0.9, "gray-rock", true);
    // 锄头奖励可在棕土底上，不能用 gr>=0.15（真图仅0.06，旧版误判成碎石）。
    // 数量、角色橙色手柄和零散碎石均不作为锄头依据。
    var toolMatch = (gw < 0.45 && (br >= 0.40 || (!lit && p75 >= 35))) ? pickaxeHeadScore(grid) : 0;
    if (toolMatch >= 0.43)
        return ret("pickaxe", 1.0, "pickaxe-head:" + toolMatch.toFixed(2));
    if (gr >= 0.02 && gr < 0.15 && wh >= 0.003 && gw < 0.45)
        return ret("pebble", 0.0, "small-pebbles");
    if (br >= CONFIG.cls_soil_brown_ratio && lit)
        return ret("soil", 0.8, "mineral-shape");
    if (br >= CONFIG.cls_soil_brown_ratio)
        return ret("dark", 0.0, "dark-pit");
    return ret("empty", 0.0, "dark-empty");
}

// 对应 vision.py score_cell：返回 [score, reason, reachable, type, brownRatio]
function scoreCell(frame, rect, th) {
    var grid = sampleGrid(frame, rect, CONFIG.sample_step);
    if (!grid || grid.H.length === 0) return [0.0, "empty-crop", false, "empty", 0];
    var cls = classifyCellGrid(grid);
    // vein/蓝矿/小碎石/dark/empty 一律不可点；灰宝箱虽然 type=chest，
    // 但未点亮(lit=false)时 reachable=false，供 BFS 当作"待点亮目标"使用。
    var reachable = (cls.lit !== false || cls.type === "rock") &&
        cls.type !== "empty" && cls.type !== "dark" && cls.type !== "vein" &&
        cls.type !== "blue" && cls.type !== "pebble";
    return [cls.score, cls.reason, reachable, cls.type, cls.br || 0, !!cls.lit];
}

// ============================================================================
// 5. 网格模型（对应 model.py）
// ============================================================================
function isExcluded(row, col) {
    var e = CONFIG.excluded_cells, i;
    for (i = 0; i < e.length; i++) if (e[i][0] === row && e[i][1] === col) return true;
    return false;
}

function iterGridCells(g) {
    var cw = g.mine_area.width / g.cols;
    var ch = g.mine_area.height / g.rows;
    var cells = [], row, col;
    var start = clamp(CONFIG.active_start_row, 0, g.rows);
    for (row = start; row < g.rows; row++) {
        for (col = 0; col < g.cols; col++) {
            if (isExcluded(row, col)) continue;
            cells.push({
                row: row, col: col,
                rect: { x: g.mine_area.x + col * cw, y: g.mine_area.y + row * ch,
                        width: cw, height: ch },
                center: [g.mine_area.x + (col + 0.5) * cw,
                         g.mine_area.y + (row + 0.5) * ch]
            });
        }
    }
    return cells;
}

// 对应 model.scale_grid_to_window（"stretch" 与项目完全一致），但新增：
//   mine_area_override 优先（手动校准）；
//   其次若开启 auto_locate（默认 true），用画面特征动态定位矿区（多机型适配）；
//   最后才回退到 stretch / uniform 比例换算。
function gridForFrame(cfg, frame) {
    var area;
    if (cfg.mine_area_override) {
        area = cfg.mine_area_override;
    } else if (cfg.auto_locate_mine !== false) {
        // 自动定位：用黄色深度横线 + 暖棕土块定位矿区，失败再走比例换算
        var located = locateMineArea(frame);
        if (located) {
            area = located;
            CONFIG._locatedMine = located;   // 供日志 / 调试查看本次定位结果
        } else if (cfg.scale_mode === "uniform") {
            area = uniformArea(cfg, frame);
        } else {
            area = stretchArea(cfg, frame);
        }
    } else if (cfg.scale_mode === "uniform") {
        area = uniformArea(cfg, frame);
    } else {
        area = stretchArea(cfg, frame);
    }
    return { mine_area: area, rows: cfg.rows, cols: cfg.cols };
}
function stretchArea(cfg, frame) {
    // 2026-12-04 真机校准（1272x2800，7 行 x 6 列，格子 165x165）：
    //   宽 = 屏宽 * 0.780 ≈ 992，高 = 宽 * 7/6 ≈ 1158，顶 = 屏高 * 0.3025 ≈ 847。
    // 格子取正方形是关键：旧 bug 是「底部=0.658*屏高、顶部=底部-高」+ 行数错，
    // 网格整体偏离真实位置约 600px。现在顶部直接用比例锚定，不再依赖底部。
    var mw = frame.width * cfg.mine_ratio.width;
    var mh = mw * cfg.mine_ratio.aspect;
    var top = cfg.mine_top_ratio ? cfg.mine_top_ratio : 0.3025;
    var y0 = frame.height * top;
    return { x: (frame.width - mw) / 2, y: y0, width: mw, height: mh };
}
function uniformArea(cfg, frame) {
    return stretchArea(cfg, frame);  // 竖屏下与 stretch 等价（几何相对屏幕固定）
}

function toScreenPoint(p) {
    return [Math.round(p[0]), Math.round(p[1])];  // 窗口原点 (0,0)
}

// v2.7.6：检测「未点亮 / 需要点击非空地」黑提示条。
// 不能用暗像素占比：深色矿格本身就很暗（占比 0.38 也会误判卡死）。
// 真提示 = 长连续黑条 + 白色文字；v2.9.3 用真机标定值收紧阈值，并把实测值写进日志，
// 以后再误判能直接从日志看出 run/white 到底多少。
function hasToast(frame) {
    var x, y, c, r, g, b, best = 0, white = 0, total = 0;
    var minRun = (typeof CONFIG !== "undefined" && CONFIG.toast_min_run) || 700;
    var minWhite = (typeof CONFIG !== "undefined" && CONFIG.toast_min_white) || 0.008;
    for (y = 1000; y < 1200; y += 8) {
        if (y >= frame.height) continue;
        var run = 0;
        for (x = 180; x < 1100; x += 8) {
            if (x >= frame.width) break;
            c = frame.pixel(x, y);
            r = (c >> 16) & 255; g = (c >> 8) & 255; b = c & 255;
            if (r < 40 && g < 40 && b < 40) run += 8;
            else run = 0;
            if (run > best) best = run;
            if (r > 180 && g > 180 && b > 180) white++;
            total++;
        }
    }
    var ratio = white / Math.max(1, total);
    hasToast.last = { run: best, white: +ratio.toFixed(4) };
    return best >= minRun && ratio >= minWhite;
}

function rewardOverlay(frame) {
    // 结算遮罩下方白色关闭提示和黑色横条。
    var dark=0,white=0,total=0;
    for(var y=0.849;y<0.872;y+=0.002)
        for(var x=0.33;x<0.67;x+=0.004) {
            var c=frame.pixel(Math.round(x*frame.width),Math.round(y*frame.height));
            var r=c>>16&255,g=c>>8&255,b=c&255;
            if(Math.max(r,g,b)<55) dark++;
            if(Math.min(r,g,b)>180) white++;
            total++;
        }
    return dark>total*0.48 && white>total*0.08;
}
var recentCells=[];
function analyzeGrid(frame, g, cfg) {
    if (!frame._overlayChecked && rewardOverlay(frame)) return [];
    var cells = iterGridCells(g), out = [], i;
    // v2.9.4 本帧参考亮度：矿区粗采样 V 的 p90，按 0.75 折算成"点亮"阈值。
    // 亮屏帧 p90≈143 -> 阈值 105(维持原标定)；变暗帧 p90≈91 -> 阈值 68(灰石块/底部格恢复可挖)；
    // 全黑帧 p90≈25 -> 下限 60，仍然一个都不点。
    (function () {
        var vs = [], yy, xx, st = 24, c2;
        for (yy = g.mine_area.y; yy < g.mine_area.y + g.mine_area.height; yy += st) {
            for (xx = g.mine_area.x; xx < g.mine_area.x + g.mine_area.width; xx += st) {
                c2 = frame.pixel(xx, yy);
                var r2 = (c2 >> 16) & 255, g2 = (c2 >> 8) & 255, b2 = c2 & 255;
                vs.push(Math.max(r2, g2, b2));
            }
        }
        var ref = vs.length ? percentile(vs, 0.90) : 0;
        LIT_THR = Math.max(60, Math.min(CONFIG.cls_lit_v75, Math.round(ref * 0.75)));
    })();
    var bottomRow = g.rows - 1;
    for (i = 0; i < cells.length; i++) {
        // 只缓存分类结果，位置、相邻格和可达性每轮重新计算。
        var rect=cells[i].rect, prev=recentCells[i], sig=[cfg.sample_step,LIT_THR,rect.x,rect.y,rect.width,rect.height];
        for(var sy=1;sy<=7;sy++) for(var sx=1;sx<=7;sx++)
            sig.push(frame.pixel(Math.round(rect.x+rect.width*sx/8),Math.round(rect.y+rect.height*sy/8)));
        // 无图标的纯色格只用已采集的中心 49 点，混色格保留精细识别。
        var refC=sig[6],rr=refC>>16&255,gg=refC>>8&255,bb=refC&255,uniform=true;
        for(var si=7;si<sig.length;si++){
            var pixel=sig[si];
            if(Math.abs((pixel>>16&255)-rr)>13 || Math.abs((pixel>>8&255)-gg)>13 || Math.abs((pixel&255)-bb)>13){uniform=false;break;}
        }
        if(uniform){
            var teal=bb>rr+11 && gg>rr+8 && bb<=82;
            var dirt=rr>gg*1.32 && gg>bb*1.25 && rr>=39 && rr<=165;
            var gray=Math.abs(rr-bb)<9 && Math.abs(gg-rr)<9 && rr>=36 && rr<=129;
            if(teal||dirt||gray){
                var can=!teal && rr>=Math.max(80,LIT_THR);
                out.push({cell:cells[i],score:can?(gray ? 0.9 : 0.8):0,reason:"uniform",reachable:can,clickable:can,
                    type:teal?"empty":gray?"rock":can?"soil":"dark",lit:can,isEmpty:teal,litEmpty:teal,
                    solid:teal?0:1,grayBase:gray?1:0,p75:Math.max(rr,gg,bb)});
                continue;
            }
        }
        var token=sig.join(",");
        if(prev && prev.token===token && Date.now()-prev.time<4000){
            var copy={};
            for(var attr in prev.data) copy[attr]=prev.data[attr];
            copy.cell=cells[i];
            out.push(copy);
            continue;
        }
        var sampled = sampleGrid(frame, cells[i].rect, cfg.sample_step);
        if (!sampled) continue;
        var cls = classifyCellGrid(sampled), material = cellMaterialStats(sampled);
        if(cls.type==="pickaxe" && cls.reason.indexOf("steel-head:")===0 && cfg.sample_step>4){
            var detail=sampleGrid(frame,cells[i].rect,4);
            if(pickaxeHeadScore(detail,cls.p75)<0.40){
                cls.type="rock";cls.score=0.9;cls.reason="gray-rock";
            }
        }
        if (!cls.lit && cfg.sample_step > 6 && (cls.yellowLo>0.01 || pickaxeHeadScore(sampled)>0.15) && (material.solid >= 0.60 || (cls.p75 >= 32 && cls.p75 <= 58)) && cls.type !== "vein") {
            var finer = sampleGrid(frame,cells[i].rect,6), fine = classifyCellGrid(finer);
            if (fine.type === "pickaxe" || fine.type === "chest") {
                fine.lit = false;
                cls = fine; material = cellMaterialStats(finer);
            }
        }
        // ---- v2.9 步骤3：暗区反色/色层增强，找被压住的高价值矿 ----
        // 真机统计：暗紫矿紫色占比≈0.10，普通暗格=0.000。只需一个比例特征，
        // 无需整格模板匹配，耗时可忽略。反色仅用于视觉理解，实现用H/S色层更稳。
        // ---- v2.9.5 步骤3b：反色检测暗区高价值（用户口径的"反色"）----
        // 原图暗紫矿 V 只有 50~90，直接按紫色阈值容易漏；反相后它变成高饱和亮绿，
        // 而无矿暗格反相是接近白的低饱和，判别非常干净。
        if (!cls.lit && cls.type !== "vein" && cls.type !== "purple") {
            var ratio=sampled.invCount/sampled.H.length;
            if(ratio>=cfg.thresholds.inv_purple_ratio){
                cls.type="vein"; cls.score=0; cls.lit=false;
                cls.reason="invert-dark-purple:"+ratio.toFixed(3);
            }
        }
        if (!cls.lit && cls.type !== "vein" && cls.type !== "purple") {
            var purpleRatio = 0, cnt = 0, q;
            for (q = 0; q < sampled.H.length; q++) {
                var hh = sampled.H[q], ss = sampled.S[q], vv = sampled.V[q];
                cnt++;
                if (hh >= 140 && hh <= 172 && ss >= 140 && vv >= 40) purpleRatio++;
            }
            if (cnt && purpleRatio / cnt >= cfg.thresholds.min_mineral_color_ratio) {
                cls.type = "vein"; cls.score = 0; cls.lit = false;
                cls.reason = "dark-layer-purple";
            }
        }
        // 灰底方块在黄线阴影下 p75 可能只有103，仍有实体；与纯洞穴背景分开。
        if (cls.type === "empty" && material.gray >= 0.65 && material.solid >= 0.65) {
            cls.type = "rock"; cls.score = 0.9; cls.reason = "gray-block-base";
        }
        // 右上角灯光会把土块边缘染黄。仅靠边缘色块不能判宝箱。
        if (cells[i].row===0 && cells[i].col===g.cols-1 && cls.type==="chest") {
            var core=centerSub(sampled,0.28),goldCore=0;
            for(var ci=0;ci<core.ids.length;ci++){
                var ck=core.ids[ci];
                if(sampled.H[ck]>=20 && sampled.H[ck]<=50 && sampled.S[ck]>=70 && sampled.V[ck]>=40) goldCore++;
            }
            if(goldCore<core.ids.length*0.05) {cls.type="empty";cls.score=0;cls.lit=false;}
        }
        var score = cls.score, reason = cls.reason, type = cls.type, lit = cls.lit;
        var reachable = !!lit && type !== "empty" && type !== "dark" &&
            type !== "vein" && type !== "blue" && type !== "pebble";
        // v2.6【已废弃强制提亮】旧版在这里把 r6 的 dark/empty 全部强制转成 soil，
        // 但 adb 实点证实暗格点了弹「未点亮」、深度不变、镐不减，是纯白点；
        // 每轮唯一一次点击全浪费在它上面，导致「挖空、紫矿不挖」（用户实测反馈）。
        // 现在只信任分类器的「已点亮」判定；bottomTarget 仍优先 r6 的亮格，
        // 点它即可让整屏矿刷新（实测深度 37599m→37600m）。
        var clickable = reachable && score >= cfg.thresholds.min_score && material.solid >= 0.55;
        // v2.3：空白区直接由分类器给出，不再走旧 isEmptyCell（旧逻辑把青色洞穴背景
        // meanS=84 判成"非空白"，导致道具永远找不到投放位）。
        var isEmpty = (type === "empty");
        out.push({
            cell: cells[i], score: score, reason: reason, reachable: reachable,
            clickable: clickable, type: type, lit: lit,
            isEmpty: isEmpty,
            litEmpty: isEmpty && material.solid < 0.25,
            solid: material.solid, grayBase: material.gray, p75: cls.p75 || percentile(sampled.V, 0.75)
        });
        var saved={},item=out[out.length-1];
        for(var prop in item) if(prop!=="cell") saved[prop]=item[prop];
        recentCells[i]={token:token,data:saved,time:Date.now()};
    }
    var byRC = {}, j;
    for (j = 0; j < out.length; j++) byRC[out[j].cell.row + "," + out[j].cell.col] = out[j];
    for (j = 0; j < out.length; j++) {
        var target = out[j], up = byRC[(target.cell.row - 1) + "," + target.cell.col];
        // 仅真正空坑能证明暴露；dark是未点亮土块，pebble也是实体，绝不能当成空坑。
        target.exposed = !!up && up.type === "empty" && up.solid < 0.25;
        // 暴露面不能代替亮度证据。带碎石的亮土可用于开路。
        if (target.type === "pebble" && target.lit && target.solid >= 0.72 && target.p75 >= 90)
            target.clickable = target.reachable = true;
        if (target.p75 < 80) target.clickable = target.reachable = false;
    }
    return out;
}

// ============================================================================
// 5.5 矿区自动定位（手机端多机型适配，参考项目 vision.py 无此能力，为新增）
//     定位策略（用真实截图 872x1920 逐像素校准，不是靠视觉模型估算）：
//       唯一可靠锚点 = 黄色深度横线（矿区底部，标注深度数，横跨整屏，黄色占比
//       约 0.77，极稳定）。实测深度线 HSV h≈18~38、s>=60、v>=150。
//       矿区几何固定：宽 = 屏宽 * mine_ratio.width(0.768)，
//                     高 = 宽   * mine_ratio.aspect(1.116)，
//       左右居中，底部锚定深度线，顶部 = 底部 - 高。
//     旧实现用「最上方棕色土块」定顶部，会被上方「矿山入口场景」的棕色装饰
//     （矿工小人/木牌/矿车，同样是 h8~28 暖棕）污染，导致顶部定位到入口场景。
//     改用「深度线 + 固定几何」后，顶部不再依赖画面内容，任何机型都能对准。
//     返回 null 表示没找到深度线（可能不在矿山画面），此时沿用比例换算兜底。
// ============================================================================
var lastDepthLine=null;
function locateMineArea(frame) {
    if (!frame || frame.width < 200 || frame.height < 200) return null;
    var W = frame.width, H = frame.height;
    var step = Math.max(4, Math.round(Math.min(6, CONFIG.sample_step) * 2));   // 比格子采样更粗，够快
    var x, y, c, hsv;

    // 唯一锚点：黄色深度横线。在屏幕中下部(0.30H~0.85H)扫描，取黄色占比最高的行。
    var yellowRow = -1, bestYellowRatio = 0;
    var isYellow = function (h, s, v) {
        return h >= 18 && h <= 38 && s >= 60 && v >= 150;
    };
    if(lastDepthLine && lastDepthLine.w===W && lastDepthLine.h===H && lastDepthLine.step===step){
        var hits=0;
        for(var i=0;i<24;i++){
            c=frame.pixel(Math.round(W*(.16+.029*i)),lastDepthLine.y);
            if((c>>16&255)>=160 && (c>>8&255)>=135 && (c&255)<85)hits++;
        }
        if(hits>=19){yellowRow=lastDepthLine.y;bestYellowRatio=.7;}
    }
    if(yellowRow<0)for (y = Math.round(H * 0.50); y < Math.round(H * 0.78); y += step) {
        var yc = 0, yt = 0;
        for (x = 0; x < W; x += step*2) {
            c = frame.pixel(x, y);
            if((c>>16&255)<125 || (c>>8&255)<80){yt++;continue;}
            hsv = rgbToHsv((c >> 16) & 255, (c >> 8) & 255, c & 255);
            if (isYellow(hsv[0], hsv[1], hsv[2])) yc++;
            yt++;
        }
        var r = yt ? yc / yt : 0;
        if (r > bestYellowRatio) { bestYellowRatio = r; yellowRow = y; }
    }
    if (yellowRow < 0 || bestYellowRatio < 0.4) return null;   // 没找到深度线

    // v2.4 修正：黄线 = 当前深度线。7 行网格中，黄线落在【最后一行 r6 的顶部】，
    // 即黄线上方有 6 行、黄线下方有 1 行（这行正是下一层待挖的土块）。
    // 列宽 = 屏宽 * mine_ratio.width / cols；行高 = 列宽（正方形格子）。
    // 锚点：gridTop = yellowRow - 6*cw，gridBottom = gridTop + 7*cw = yellowRow + cw。
    // 真机 1272x2800：宽988、cw≈164.7、黄线1844 → 顶≈856、底≈2009；
    // r6 覆盖 1844~2009，正好是黄线下方那整行土块（用户要挖的"黄线以下的矿"）。
    lastDepthLine={w:W,h:H,y:yellowRow,step:step};
    var mw = Math.round(W * CONFIG.mine_ratio.width);
    var cw = mw / CONFIG.cols;
    var mh = Math.round(cw * CONFIG.rows);
    var x0 = Math.round((W - mw) / 2);
    var y0 = Math.round(yellowRow - cw * (CONFIG.rows - 1));
    if (y0 < 0 || x0 < 0 || mw < W * 0.3) return null;
    return { x: x0, y: y0, width: mw, height: mh };
}

// ============================================================================
// 6. 弹窗检测（对应 vision.py 的 HSV 比例与绿色轮廓判定）
// ============================================================================
function sampleRegion(frame, x1, y1, x2, y2, step, match) {
    var pts = [], total = 0, hit = 0, x, y;
    for (y = y1; y < y2; y += step) {
        for (x = x1; x < x2; x += step) {
            var c = frame.pixel(x, y);
            var hsv = rgbToHsv((c >> 16) & 255, (c >> 8) & 255, c & 255);
            total++;
            if (match(hsv[0], hsv[1], hsv[2])) { hit++; pts.push([x, y]); }
        }
    }
    return { ratio: total ? hit / total : 0, count: hit, total: total, points: pts };
}

function detectLoginConflictDialog(frame) {
    var W = frame.width, H = frame.height;
    if (H < 200 || W < 200) return false;
    var step = CONFIG.dialog_sample_step;
    var center = sampleRegion(frame, Math.round(W * 0.08), Math.round(H * 0.30),
        Math.round(W * 0.92), Math.round(H * 0.72), step,
        function (h, s, v) { return s <= 35 && v >= 215; });
    if(center.ratio<0.42)return false;
    var lower = sampleRegion(frame, Math.round(W * 0.16), Math.round(H * 0.48),
        Math.round(W * 0.84), Math.round(H * 0.68), step,
        function (h, s, v) { return h >= 45 && h <= 85 && s >= 80 && v >= 120; });
    return center.ratio >= 0.42 && lower.ratio >= 0.035;
}

function detectTreasureMapDialog(frame) {
    var W = frame.width, H = frame.height;
    if (H < 300 || W < 200) return null;
    // v2.3：旧版采样 y=0.72~0.86 正好压在底部工具栏的黄色锄头按钮上，
    // 黄色(h42~90,s>=70,v>=110)被当成藏宝图弹窗 → 每几轮就误点一次工具栏。
    // 收窄到画面中部 0.40~0.62，并要求命中区占比>=8%（真弹窗才够大）。
    var x1 = Math.round(W * 0.25), x2 = Math.round(W * 0.75);
    var y1 = Math.round(H * 0.40), y2 = Math.round(H * 0.62);
    var step = Math.max(4, Math.round(CONFIG.dialog_sample_step / 2));
    var r = sampleRegion(frame, x1, y1, x2, y2, step,
        function (h, s, v) { return h >= 42 && h <= 90 && s >= 70 && v >= 110; });
    if (r.count === 0 || r.ratio < 0.08) return null;
    var minx = W, maxx = 0, miny = H, maxy = 0, i;
    for (i = 0; i < r.points.length; i++) {
        var p = r.points[i];
        if (p[0] < minx) minx = p[0];
        if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1];
        if (p[1] > maxy) maxy = p[1];
    }
    var bw = maxx - minx + step, bh = maxy - miny + step;
    var area = r.count * step * step;   // 近似 cv2.contourArea
    if (bw < W * 0.16 || bh < H * 0.035 || area < W * H * 0.010) return null;
    return [Math.round(minx + bw / 2), Math.round(miny + bh / 2)];
}

// ============================================================================
// 7. 选点策略（对应 strategy.py MiningStrategy，状态机逐行对应）
// ============================================================================
function MiningStrategy() {
    this.bottomClickCount = 1;      // 每轮只点 1 次最下方目标，点完下一轮重新识别再判断
    this.valueCheckRoundsAfterBottom = 2;
    this.lockedBottomCell = null;
    this.valueChecksRemaining = 0;
    this.pendingValueCells = null;
}
MiningStrategy.prototype.cellKey = function (c) {
    return c.cell.row + "," + c.cell.col;
};
// v2.9.1：高价值 = 锄头奖励矿石 / 宝箱 / 紫矿。
// “不要选锄头”指底栏按钮，不是矿区锄头奖励；矿区扫描不包含底栏。
function isHighValueTarget(c) {
    if (!c) return false;
    return c.type === "purple" || c.type === "chest" || c.type === "pickaxe";
}

// 规则 2 的「奖励」判定：与规则1一致，只算宝箱/紫矿，普通土块/锄头按钮不算奖励。
// 灰块(rock)是待挖的大石块，不是已获得的奖励，也不计入炸弹/钻头收益评估。
function isRewardCell(c) {
    if (!c || !c.reachable || !c.clickable) return false;
    return isHighValueTarget(c);
}

// 规则 2 的「已点亮且没有土块的空白区域」判定：
// - 有土块/矿石(clickable) 不可作为释放位；
// - 来自真实帧 analyzeGrid 时，litEmpty 已通过 isEmptyCell 验证为已点亮洞穴背景；
// - 来自离线单测构造的模拟格时，若显式标记 reachable===false（未点亮）则排除。
function isLitEmptyCell(c) {
    if (!c || !c.isEmpty || c.clickable) return false;
    if (c.type && c.type !== "empty") return false;
    return c.litEmpty !== false;
}

// 每轮 selectTargets 的核心原则（对应参考项目 strategy.py，但按用户规则改写）：
//   1) 先全量识别当前页面（调用方 runOnce 每轮都重新 captureFrame + analyzeGrid）；
//   2) 若存在高价值目标（紫矿 / 银色锄头），优先挖它们；
//   3) 否则「往下挖」：选当前最下方、可挖(无阴影)且非高价值的土块/矿石，每轮只点 1 次；
//   4) 点完后本轮结束，下一轮重新截图识别；若上一格没挖掉(仍是 clickable)，
//      会被 runOnce 记入 failedCells 并在这里排除，从而「换地方」挖，不会卡死在同一格。
// excludeSet：要跳过的格子集合（键 "row,col"），由 runOnce 传入（失败格子 / 已用炸弹位）。
// v2.7【42格图算法】把 42 格当带权图，BFS 求最小点亮代价，一次选多个可并行目标。
// 与 adb_miner.py 的 plan_batch 完全同构。
function bfsNearestLit(candidates, row, col, excludeSet, maxDist, rowFilter) {
    var map = {}, i, c;
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        map[c.cell.row + "," + c.cell.col] = c;
    }
    var q = [[row, col, 0]], head = 0, seen = {};
    seen[row + "," + col] = true;
    var dirs = [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
    while (head < q.length) {
        var cur = q[head++], r = cur[0], cc = cur[1], d = cur[2];
        if (d > 0) {
            var target = map[r + "," + cc];
            if (target && target.clickable && !inExclude(excludeSet, target) &&
                (!rowFilter || rowFilter(target)))
                return { cell: target, dist: d };
        }
        if (d >= maxDist) continue;
        for (i = 0; i < dirs.length; i++) {
            var nr = r + dirs[i][0], nc = cc + dirs[i][1], k = nr + "," + nc;
            if (nr < 0 || nr >= 7 || nc < 0 || nc >= 6 || seen[k]) continue;
            seen[k] = true;
            q.push([nr, nc, d + 1]);
        }
    }
    return null;
}

// v2.7.7【挖完后大宝箱奖励场景兜底】
// 场景：挖开大宝箱后画面停在一个「打开的大宝箱」奖励界面（adb 实测 after_dig.png）：
//   - 宝箱木框被判 chest 但 lit=false（灰框不可点）→ 进 goals，但 BFS 邻格全是
//     blue/vein/empty，找不到可点格 → 选不出目标；
//   - 箱内蓝矿判 blue（用户规则不点）、箱底紫矿太暗判 vein（不可点）；
//   - r6 兜底也全是 vein/blue/dark → chosen 为空 → 每轮 "no target" 死循环。
// adb 实测：点宝箱主体中心 (553,1761)=r5c2 能让奖励结算、画面继续刷新。
// 判定特征（不依赖紫色阈值，误伤风险低）：≥2 个「未点亮宝箱框 chest」+ ≥2 个蓝矿，
// 且常规算法完全无目标。命中则点「宝箱框中间列、宝箱主体行(框行+1)」的中心。
function findRewardSceneTarget(candidates, bottomRow) {
    var chestBox = [], blueOre = [], i, c;
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        if (c.type === "chest" && c.lit === false) chestBox.push(c);
        else if (c.type === "blue") blueOre.push(c);
    }
    if (chestBox.length < 2 || blueOre.length < 2) return null;
    // 宝箱框所在的最小行（木框通常比蓝矿/紫矿高一行）
    var boxRow = 7, cols = [];
    for (i = 0; i < chestBox.length; i++) {
        if (chestBox[i].cell.row < boxRow) boxRow = chestBox[i].cell.row;
        cols.push(chestBox[i].cell.col);
    }
    cols.sort(function (a, b) { return a - b; });
    var midCol = cols[Math.floor(cols.length / 2)];
    // 宝箱主体行 = 框行 + 1，clamp 到扫描范围内
    var tapRow = Math.min(boxRow + 1, bottomRow);
    // 优先取「主体行 + 中间列」那格；不是候选格则退回宝箱框中列格
    var anchor = null;
    for (i = 0; i < candidates.length; i++) {
        if (candidates[i].cell.row === tapRow && candidates[i].cell.col === midCol) {
            anchor = candidates[i]; break;
        }
    }
    // 不再用空坑/暗层伪造可点宝箱；旧启发式必须服从真实实体和可达性。
    if (!anchor || !anchor.clickable || anchor.isEmpty ||
        anchor.solid === undefined || anchor.solid < 0.65) return null;
    var reward = {}, key;
    for (key in anchor) reward[key] = anchor[key];
    reward.reason = "reward-chest-center";
    return reward;
}

MiningStrategy.prototype.planBatchTargets = function (candidates, bottomRow, excludeSet, maxTargets) {
    var values = {purple:3, vein:3, pickaxe:4, chest:5};
    var cells = {}, goals = [], options = [], i;
    function key(c) { return c.cell.row + "," + c.cell.col; }
    function valid(c) {
        return c && !inExclude(excludeSet,c) && c.solid >= 0.60 && c.type !== "empty" && c.type !== "blue";
    }
    function lit(c) { return valid(c) && c.clickable && c.p75 >= 80 && c.type !== "vein"; }
    function offer(c,score,plan) { options.push({c:c,score:score,plan:plan}); }
    for (i=0;i<candidates.length;i++) {
        var c=candidates[i];
        if (!valid(c)) continue;
        cells[key(c)]=c;
        if (values[c.type]) {
            if (lit(c)) offer(c,(c.cell.row < bottomRow ? 500 : 200)+values[c.type],"采集"+c.type);
            else if (!c.lit || c.type==="vein") goals.push(c);
        }
    }
    // 从暗矿反向搜索，灰岩按两次点击计费。只执行第一步，下一帧重新验证。
    var dirs=[[1,0],[0,-1],[0,1],[-1,0]];
    for (i=0;i<goals.length;i++) {
        var goal=goals[i], q=[{c:goal,cost:0}], dist={};
        dist[key(goal)]=0;
        while (q.length) {
            q.sort(function(a,b){return b.cost-a.cost;});
            var node=q.pop(), pos=node.c.cell;
            if (node.cost!==dist[key(node.c)]) continue;
            for (var j=0;j<4;j++) {
                var n=cells[(pos.row+dirs[j][0])+","+(pos.col+dirs[j][1])];
                if (!n || n.cell.row===bottomRow && goal.cell.row<bottomRow) continue;
                var cost=node.cost+((n.type==="rock" || n.grayBase>0.60)?3:1);
                var k=key(n);
                if (dist[k]!==undefined && dist[k]<=cost) continue;
                dist[k]=cost;
                if (lit(n)) {
                    if (!/^(soil|pebble|rock)$/.test(n.type)) continue;
                    var hits=0;
                    for (var m=0;m<goals.length;m++)
                        if (Math.abs(goals[m].cell.row-n.cell.row)+Math.abs(goals[m].cell.col-n.cell.col)===1) hits++;
                    offer(n,350-cost*8+values[goal.type]+hits*3+n.cell.row*2,"点亮"+goal.type+" "+key(goal)+" 成本"+cost);
                } else if (!n.lit && n.p75>=30 && n.solid>=0.72) q.push({c:n,cost:cost});
            }
        }
    }
    // 无可达奖励时仅为刷新找一条通往黄线的路，优先直接推进。
    if (!options.length) {
        for (i=0;i<candidates.length;i++) {
            var t=candidates[i];
            if (!lit(t) || !/^(soil|pebble|rock)$/.test(t.type)) continue;
            if (t.type==="rock" && t.cell.row<bottomRow) continue;
            if (t.cell.row<bottomRow && !cells[(t.cell.row+1)+","+t.cell.col]) continue;
            offer(t,10*t.cell.row-(t.type==="rock"?14:t.type==="pebble"?1:0)+t.solid,"寻找新矿");
        }
    }
    if(!options.length){
        // 没有其他可用路线才挖挡住下一层的亮岩，优先最深的一格。
        for(i=0;i<candidates.length;i++){
            var block=candidates[i];
            if(block.type!=="rock" || !lit(block) || block.cell.row<bottomRow-2)continue;
            var below=cells[(block.cell.row+1)+","+block.cell.col];
            if(below && !lit(below))offer(block,block.cell.row*10+block.solid,"向下开路");
        }
    }
    if (!options.length) return [];
    options.sort(function(a,b){return b.score-a.score || b.c.cell.row-a.c.cell.row || a.c.cell.col-b.c.cell.col;});
    var result={}, first=options[0];
    for (var name in first.c) result[name]=first.c[name];
    result.plan=first.plan;
    return [result];
};
MiningStrategy.prototype.selectTargets = function (candidates, minScore, bottomRow, maxValueTargets, excludeSet) {
    return this.planBatchTargets(candidates, bottomRow, excludeSet, maxValueTargets);
};
MiningStrategy.prototype.valueTargetsAboveBottom = function (candidates, minScore, bottomRow, excludeSet) {
    var out = [], i;
    for (i = 0; i < candidates.length; i++) {
        var c = candidates[i];
        // 高价值目标=紫矿/锄头，且必须可挖(reachable+clickable)，可在任意行（含最后一行）
        if (c.reachable && c.clickable && c.score >= minScore &&
            isHighValueTarget(c) && !inExclude(excludeSet, c)) out.push(c);
    }
    out.sort(function (a, b) {
        if (a.cell.row === b.cell.row) return a.cell.col - b.cell.col;   // 同层按列
        return b.cell.row - a.cell.row;                                  // 越靠下越先挖
    });
    return out;
};
// 往下挖的目标：当前「可挖到(无阴影) + 非高价值 + 未失败」的格子中，位置最靠下(row 最大)者。
// 有阴影的土块 isReachable=false 会被自然排除；挖过但没挖掉的格子（failedCells）也会被排除，
// 从而「换地方」挖。同层多个时优先中间列（列 2/3 优先）。
MiningStrategy.prototype.bottomTarget = function (candidates, bottomRow, excludeSet) {
    var i, c, pool = [], layer = [];
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        if (!c.reachable || !c.clickable) continue;   // 阴影/空白/低分不可挖
        if (c.isEmpty) continue;                      // 空白区点了只弹「需要点击非空地」
        if (isHighValueTarget(c)) continue;           // 锄头/宝箱/紫矿已在上一步处理
        if (inExclude(excludeSet, c)) continue;       // 失败过的格子换掉
        pool.push(c);
        if (c.cell.row === bottomRow) layer.push(c);  // 黄线【下方】那一行
    }
    // v2.5：没有高价值矿时，优先挖黄线下方那行让整屏矿刷新；
    // 只有那一行确实挖无可挖，才回退到上方最下方土块，避免彻底卡死。
    var use = (CONFIG.advance_bottom_layer && layer.length) ? layer : pool;
    if (!use.length) return null;
    var best = null, bestKey = null;
    for (i = 0; i < use.length; i++) {
        c = use[i];
        var pref = (c.cell.col === 2) ? 0 : ((c.cell.col === 3) ? 1 : 2);
        // 排序键：行越大越靠下优先；同层再比列偏好、再比列号
        var rk = [-c.cell.row, pref, c.cell.col];
        if (!bestKey || rk[0] < bestKey[0] ||
            (rk[0] === bestKey[0] && rk[1] < bestKey[1]) ||
            (rk[0] === bestKey[0] && rk[1] === bestKey[1] && rk[2] < bestKey[2])) {
            best = c; bestKey = rk;
        }
    }
    return best;
};
// 判断格子是否在排除集合里（键 "row,col"）
function inExclude(excludeSet, c) {
    if (!excludeSet) return false;
    return excludeSet[c.cell.row + "," + c.cell.col] === true;
}
function limit(arr, n) { return (n === null || n === undefined) ? arr : arr.slice(0, Math.max(0, n)); }

// ============================================================================
// 8. 道具（对应 tool_usage.py）
// ============================================================================
function ToolUsageState(interval) {
    this.intervalLoops = Math.max(1, interval);
    this.bottomLoopsSeen = 0;
    this.nextToolIndex = 0;
}
ToolUsageState.prototype.shouldUseTools = function () {
    this.bottomLoopsSeen += 1;
    if (this.bottomLoopsSeen < this.intervalLoops) return false;
    this.bottomLoopsSeen = 0;
    return true;
};
ToolUsageState.prototype.nextTool = function (tools) {
    if (!tools.length) return null;
    var t = tools[this.nextToolIndex % tools.length];
    this.nextToolIndex += 1;
    return t;
};
function toolDropPoint(g, cell) {
    // 炸弹和钻头均直接释放在选定的已点亮空白格中心
    return [Math.round(cell.center[0]), Math.round(cell.center[1])];
}
function toolButtonPoint(frame, ratio) {
    return [Math.round(frame.width * ratio.x), Math.round(frame.height * ratio.y)];
}

// ============================================================================
// 9. 手机端 I/O（对应 windows.py 的三个 I/O 函数）
// ============================================================================
var STATE = {
    running: false,
    startedAt: 0,
    pickaxeClicks: 0,
    stopReason: null,
    strategy: null,
    toolState: null,
    treasureConfirmed: 0,
    treasureDate: "",
    // —— 失败换位记忆（用户需求：挖方块/释放道具未成功后换地方）——
    // failedCells：连续多轮都挖不动的格子（键 "row,col"），选点时排除。
    // lastDig：上轮点击挖掘的格子 {row,col}，用于下一轮判断是否挖动。
    // digStreak：lastDig 这个格子「连续未挖动」的轮数；达到阈值(3)才判失败换地方，
    //   避免因点击后土块碎裂动画还没结束（约 0.5~1s）而被误判为「挖不动」。
    failedCells: null,
    failedSnapshots: null,
    pendingTarget: null,
    noTargetStreak: 0,
    lastDig: null,
    digStreak: 0,
    // bombUsedCells / drillUsedCells：最近投放过的道具空白区（键 "row,col"），优先换位避免反复投同一格。
    bombUsedCells: null,
    drillUsedCells: null
};

function logLine(msg) {
    if (typeof APP_ON_LOG === "function") { try { APP_ON_LOG(msg); } catch (e) {} }
    if (typeof log === "function") log(msg);
    else if (typeof console !== "undefined" && console.log) console.log(msg);
    if ((!CONFIG._logRetry || Date.now()>CONFIG._logRetry) && CONFIG.log_to_file && typeof files !== "undefined" && files.append) {
        try {
            files.append(CONFIG.log_path,
                new Date().toLocaleString() + "  " + msg + "\n");
        } catch (e) { CONFIG._logRetry=Date.now()+60000; }
    }
}
function sleepSec(s) {
    if (typeof sleep === "function") sleep(Math.max(0, Math.round(s * 1000)));
}
function toastMsg(msg) {
    try { if (typeof toast === "function") toast(msg); } catch (e) {}
}
function tap(x, y, holdSeconds) {
    if (CONFIG.dry_run) return true;
    var ms = Math.max(20, Math.round(holdSeconds * 1000));
    try {
        if (typeof press === "function") return press(x, y, ms) !== false;
    } catch (e) {}
    try {
        if (typeof click === "function") return click(x, y) !== false;
    } catch (e) {}
    try {
        if (typeof gesture === "function") return gesture(ms, [x, y], [x, y]) !== false;
    } catch (e) {}
    logLine("点击失败：无可用点击 API，请检查无障碍服务");
    return false;
}
function captureFrame() {
    var img = captureScreen();
    if (!img) return null;
    return makeAutoXFrame(img);
}

// 对应 windows.locate_window：PC 端靠窗口标题确认"游戏在前台"，找不到就抛异常。
// 手机端没有窗口标题，用【前台包名】为主 + 横屏/黑屏为辅做等价前置校验，
// 避免对着桌面或其他 App 乱点。等待期间同类提示只打一次，避免刷屏。
var LAST_GUARD_MSG = "", guardTime=0;
// 双开抖音中，无障碍事件包名可能滞留在悬浮窗。仅在活动窗口和矿盘特征同时确认时恢复。
function activeMineHost(frame) {
    try {
        var root=auto.service.getRootInActiveWindow();
        if (!root) return "";
        var host=String(root.getPackageName());
        if (!/^com\.ss\.android\.ugc\.aweme(\.lite)?$/.test(host) ||
            CONFIG.front_packages.indexOf(host)<0) return "";
        var yellow=0,tool=0;
        for(var y=0.651;y<0.669;y+=0.001)
            for(var x=0.18;x<0.86;x+=0.04){
                var c=frame.pixel(Math.round(frame.width*x),Math.round(frame.height*y));
                if ((c>>16&255)>190 && (c>>8&255)>150 && (c&255)<90) yellow++;
            }
        for(var j=0.764;j<0.81;j+=0.006)
            for(var i=0.40;i<0.60;i+=0.012){
                var a=frame.pixel(Math.round(frame.width*i),Math.round(frame.height*j));
                if ((a>>16&255)>140 && (a>>8&255)>110 && (a&255)<95) tool++;
            }
        if(yellow>=12 && (tool>=24 || !!selected318(frame) || freeIcon(frame,"pick")))return host;
        // 结算和邀请会遮暗黄线，仅在活动窗口仍为游戏时复核已知弹窗。
        return prompt318(frame) ? host : "";
    } catch(e) { return ""; }
}
function guardLog(msg) {
    if (msg !== LAST_GUARD_MSG || Date.now()-guardTime>5000) { guardTime=Date.now(); logLine(msg); LAST_GUARD_MSG = msg; }
}
function uiGuard(frame) {
    if (!CONFIG.ui_guard) return true;
    var W = frame.width, H = frame.height;
    if (H < W) {
        guardLog("界面守卫：当前是横屏(" + W + "x" + H + ")，游戏应为竖屏，等待");
        return false;
    }
    var pkg = null;
    try { if (typeof currentPackage === "function") pkg = currentPackage(); } catch (e) {}
    if (!pkg || String(pkg)==="com.cishen.mining.app" || CONFIG.front_packages.indexOf(String(pkg))<0) {
        var verified=activeMineHost(frame);
        if (verified) pkg=verified;
    }
    if (pkg === null || pkg === "") {
        // 拿不到前台包名（无障碍服务未就绪 / 被系统回收）。严格模式下宁可不动作，
        // 也不能跳过包名校验去点别的地方；宽松模式才退回亮度守卫兜底。
        if (CONFIG.ui_guard_strict) {
            guardLog("界面守卫：获取不到前台包名（无障碍服务可能未就绪），等待。" +
                     "请确认 系统设置→无障碍→CiShenMiner 已开启，再切到游戏矿山界面");
            return false;
        }
    } else {
        // ColorOS 等系统的瞬态辅助窗口（侧边栏/安全中心悬浮层/无障碍引导）会短暂
        // 抢走焦点，但游戏画面仍在下面（captureScreen 抓到的还是矿山）。这类窗口
        // 不能当成"离开游戏"而暂停，否则脚本一整轮都不点击 → 看起来像"死磕/挖不动"。
        // 命中这些包时不因包名暂停，交给下面的画面亮度守卫确认是否真是矿山。
        if (/smartsidebar|safecenter|setting|accessibilityguide|permissioncontroller|systemui|gesture|floatwindow|overlay/i.test(pkg)) {
            guardLog("界面守卫：系统覆盖层在前台，等待返回矿山");
            return false;
        } else {
        // 统一放行口径：优先走 UI 层注入的 pkgAllowed()（宽松模式会放行非系统包），
        // 没有则回退到 CONFIG.front_packages 精确匹配 + 游戏空间/渠道宿主包兜底。
        var allowed = false;
        if (typeof pkgAllowed === "function") {
            allowed = pkgAllowed(pkg);
        } else {
            var i;
            for (i = 0; i < CONFIG.front_packages.length; i++) {
                if (pkg === CONFIG.front_packages[i]) { allowed = true; break; }
            }
            // 游戏空间 / 渠道宿主：真机上游戏常跑在这些宿主进程里（如 OPPO/一加
            // 的 com.oplus.games、vivo i管家、小米游戏加速等），前台包名与游戏本体
            // 不同，但画面仍是矿山，故在严格模式也放行。
            if (!allowed && /games?|gamecenter|gametools|gamebox|gamehub|gameaccel|gamebooster/i.test(pkg)) {
                allowed = true;
            }
        }
        if (!allowed) {
            // 把「还在桌面 / 本 App」与「未知第三方包」分开提示，避免误导用户去加白名单
            var isHome = /launcher|launcher3|trebuchet|nexuslauncher|com\.android\.launcher/i.test(pkg);
            var isSelf = (pkg === "com.cishen.mining.app");
            var note;
            if (isHome) {
                note = "当前在桌面（" + pkg + "），还没进入游戏";
            } else if (isSelf) {
                note = "当前在本 App 界面（" + pkg + "），还没切到游戏";
            } else {
                note = "当前前台包名=" + pkg + "，不在 front_packages 里";
            }
            if (CONFIG.ui_guard_strict) {
                var fix = (isHome || isSelf)
                    ? "请先打开游戏进入矿山界面，脚本会自动继续"
                    : "若这确实是游戏，请点「＋ 用检测到的游戏包名」加入白名单，或勾选「宽松前台校验」";
                guardLog("界面守卫：" + note + "，等待。" + fix);
                return false;
            }
            guardLog("界面守卫警告：" + note);
        }
        } // end else (非系统瞬态窗口)
    }
    var g = frame.mineGrid || (frame.mineGrid = gridForFrame(CONFIG, frame));
    var step = Math.max(8, Math.round(CONFIG.sample_step * 4));
    var r = sampleRegion(frame,
        Math.round(g.mine_area.x), Math.round(g.mine_area.y),
        Math.round(g.mine_area.x + g.mine_area.width),
        Math.round(g.mine_area.y + g.mine_area.height),
        step, function (h, s, v) { return v >= 75; });
    if (r.ratio < CONFIG.min_bright_ratio_in_mine) {
        guardLog("界面守卫：矿区亮像素比例 " + r.ratio.toFixed(3) + " < " +
                 CONFIG.min_bright_ratio_in_mine + "，疑似未加载/黑屏，等待");
        return false;
    }
    LAST_GUARD_MSG = "";
    return true;
}

// ============================================================================
// 10. 调度（对应 modules/mining.py，顺序完全一致）
// ============================================================================
function nowSeconds() {
    return (typeof Date !== "undefined") ? (Date.now() / 1000.0) : 0;
}
function stopIfLimits(state) {
    if (state.stopReason !== null) { state.running = false; return true; }
    var maxMin = CONFIG.max_runtime_minutes;
    if (maxMin !== null && maxMin > 0) {
        var elapsed = nowSeconds() - state.startedAt;
        if (elapsed >= maxMin * 60.0) {
            logLine("达到最大运行时间：" + (elapsed / 60.0).toFixed(1) +
                    "/" + maxMin.toFixed(1) + " 分钟");
            state.stopReason = "max_runtime";
            state.running = false;
            return true;
        }
    }
    var maxPick = CONFIG.max_pickaxe_clicks;
    if (maxPick !== null && maxPick > 0 && state.pickaxeClicks >= maxPick) {
        logLine("达到镐头消耗限制：" + state.pickaxeClicks + "/" + maxPick);
        state.stopReason = "max_pickaxe";
        state.running = false;
        return true;
    }
    return false;
}
function targetLabel(targets, bottomRow) {
    // 对应 mining.py _target_label：targets 为空时返回 "target"（Python 的
    // `if targets and all(...)` 短路结果），保持边界行为一致
    if (!targets || targets.length === 0) return "target";
    for (var i = 0; i < targets.length; i++) {
        if (targets[i].cell.row !== bottomRow) return "target";
    }
    return "bottom";
}
function clickMiningTarget(state, point) {
    if (stopIfLimits(state)) return false;
    if (!tap(point[0], point[1], CONFIG.click_hold_seconds)) return false;
    if (!CONFIG.dry_run) {
        state.pickaxeClicks += 1;
        stopIfLimits(state);
    }
    return true;
}
function clickTargetMultipleTimes(state, point, repeatCount) {
    if (repeatCount <= 0) return 0;
    var clicked = 0, i;
    for (i = 0; i < repeatCount; i++) {
        if (!state.running) return clicked;
        if (!clickMiningTarget(state, point)) return clicked;
        clicked++;
        if (stopIfLimits(state)) return clicked;
        sleepSec(CONFIG.click_delay_seconds);
    }
    return clicked;
}

// 用户已授权的完善：道具余量为 0 的道具不进入候选，绝不点开道具商店页
// 规则 2（炸弹 & 钻头）：
//   - 只能在「已经点亮且没有土块的空白区域」使用；若找不到此类区域则跳过不点按钮；
//   - 炸弹：页面有多个奖励时，优先放到可覆盖 >=2 个奖励的位置；否则随机投放到已点亮空白区；
//   - 钻头：某一纵列有多个奖励(>=2)时，优先放到该列的已点亮空白区；否则随机投放到已点亮空白区。
function useEnabledTools(state, frame, g, target, candidates) {
    var tools = [], drops = {}, name, ratio;
    if (CONFIG.use_drill && CONFIG.tool_inventory.drill > 0) {
        var drillPick = findDrillReleaseCell(candidates, state.drillUsedCells);
        if (drillPick) {
            tools.push(["drill", CONFIG.drill_button_ratio]);
            drops.drill = drillPick;
        } else {
            logLine("钻头跳过：未找到已点亮且无土块的空白区，不投放");
        }
    }
    if (CONFIG.use_bomb && CONFIG.tool_inventory.bomb > 0) {
        var bombPick = findBombReleaseCell(candidates, state.bombUsedCells);
        if (bombPick) {
            tools.push(["bomb", CONFIG.bomb_button_ratio]);
            drops.bomb = bombPick;
        } else {
            logLine("炸弹跳过：未找到已点亮且无土块的空白区，不投放");
        }
    }
    if (!tools.length) {
        var wanted = (CONFIG.use_drill ? "drill " : "") + (CONFIG.use_bomb ? "bomb" : "");
        logLine("道具未使用（余量不足或无已点亮空白区：" + (wanted.trim() || "无") + "），不点按钮");
        if (CONFIG.stop_when_tools_empty &&
            CONFIG.tool_inventory.drill <= 0 && CONFIG.tool_inventory.bomb <= 0) {
            state.stopReason = "tools_empty";
            state.running = false;
        }
        return false;
    }
    var selected = state.toolState.nextTool(tools);
    if (!selected) return false;
    name = selected[0]; ratio = selected[1];

    var dropCellObj = drops[name];
    var dropCell = dropCellObj ? dropCellObj.cell : null;
    if (!dropCell) return false;
    var drop = toScreenPoint(toolDropPoint(g, dropCell));
    var button = toScreenPoint(toolButtonPoint(frame, ratio));
    logLine("use " + name + " drop=(" + drop[0] + "," + drop[1] + ")" +
            " [" + (dropCellObj.mode || "空白区") +
            " row=" + dropCell.row + " col=" + dropCell.col +
            (dropCellObj.rewards ? " 奖励=" + dropCellObj.rewards : "") + "]");
    tap(button[0], button[1], CONFIG.click_hold_seconds);
    sleepSec(CONFIG.click_delay_seconds);
    tap(drop[0], drop[1], CONFIG.click_hold_seconds);
    sleepSec(CONFIG.click_delay_seconds);

    CONFIG.tool_inventory[name] -= 1;
    logLine("道具 " + name + " 剩余 " + CONFIG.tool_inventory[name]);
    var key = dropCell.row + "," + dropCell.col;
    if (name === "bomb") {
        if (!state.bombUsedCells) state.bombUsedCells = {};
        if (dropCellObj.resetUsed) state.bombUsedCells = {};
        state.bombUsedCells[key] = true;
    } else if (name === "drill") {
        if (!state.drillUsedCells) state.drillUsedCells = {};
        if (dropCellObj.resetUsed) state.drillUsedCells = {};
        state.drillUsedCells[key] = true;
    }
    return true;
}

// 统计炸弹爆炸范围内「奖励格」数量（锄头、宝箱、各色矿石，不含普通土块）。
// 爆炸半径由 CONFIG.bomb_blast_radius 决定。
function countTreasureCellsInBlast(g, cell, candidates) {
    var r = CONFIG.bomb_blast_radius;
    var row0 = cell.row - r, row1 = cell.row + r;
    var col0 = cell.col - r, col1 = cell.col + r;
    var n = 0, i;
    for (i = 0; i < candidates.length; i++) {
        var c = candidates[i];
        if (c.cell.row < row0 || c.cell.row > row1) continue;
        if (c.cell.col < col0 || c.cell.col > col1) continue;
        if (c.cell.row === cell.row && c.cell.col === cell.col) continue;
        if (isRewardCell(c)) n++;
    }
    return n;
}

function collectLitEmptyPool(candidates, excludeSet) {
    var all = [], unused = [], i, c;
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        if (!isLitEmptyCell(c)) continue;
        all.push(c);
        if (!inExclude(excludeSet, c)) unused.push(c);
    }
    if (unused.length) return { pool: unused, resetUsed: false };
    if (all.length) return { pool: all, resetUsed: true };
    return { pool: [], resetUsed: false };
}

function pickRandomFromPool(pool, rng) {
    if (!pool.length) return null;
    var r = (typeof rng === "function") ? rng() : Math.random();
    var idx = Math.floor(clamp(r, 0, 0.9999999) * pool.length);
    return pool[idx];
}

function countTotalRewards(candidates) {
    var total = 0, i;
    for (i = 0; i < candidates.length; i++) {
        if (isRewardCell(candidates[i])) total++;
    }
    return total;
}

// 规则 2（炸弹）：仅从已点亮且无土块的空白区中选位。
// 页面有多个奖励且存在可覆盖多个(>=bomb_min_treasure_in_range)奖励的位置时，优先选奖励最多处；
// 否则随机释放到已点亮空白区域。返回值在兼容旧调用直接读取 .cell 的同时携带模式元信息。
function findBombReleaseCell(candidates, excludeSet, rng) {
    var res = collectLitEmptyPool(candidates, excludeSet);
    var pool = res.pool;
    if (!pool.length) return null;

    var totalRewards = countTotalRewards(candidates);
    var minNeed = Math.max(2, CONFIG.bomb_min_treasure_in_range || 2);
    var best = null, bestCnt = 0, i, c;
    if (totalRewards >= minNeed) {
        for (i = 0; i < pool.length; i++) {
            c = pool[i];
            var cnt = countTreasureCellsInBlast(null, c.cell, candidates);
            if (cnt < minNeed) continue;
            if (!best || cnt > bestCnt ||
                (cnt === bestCnt && (c.cell.row > best.cell.row ||
                    (c.cell.row === best.cell.row && colPreference(c.cell.col) < colPreference(best.cell.col))))) {
                best = c;
                bestCnt = cnt;
            }
        }
    }
    if (best) {
        return { cell: best.cell, candidate: best, mode: "炸弹多奖励", rewards: bestCnt, resetUsed: res.resetUsed };
    }
    var rnd = pickRandomFromPool(pool, rng);
    return { cell: rnd.cell, candidate: rnd, mode: "炸弹随机空白", rewards: 0, resetUsed: res.resetUsed };
}

// 规则 2（钻头）：仅从已点亮且无土块的空白区中选位。
// 当某一纵列有多个奖励(>=drill_min_rewards_in_col)时，优先放到该列的可释放空白位；
// 否则随机释放到已点亮空白区域。
function findDrillReleaseCell(candidates, excludeSet, rng) {
    var res = collectLitEmptyPool(candidates, excludeSet);
    var pool = res.pool;
    if (!pool.length) return null;

    var colRewards = {}, i, c;
    for (i = 0; i < candidates.length; i++) {
        c = candidates[i];
        if (!isRewardCell(c)) continue;
        var col = c.cell.col;
        colRewards[col] = (colRewards[col] || 0) + 1;
    }

    var minNeed = Math.max(2, CONFIG.drill_min_rewards_in_col || 2);
    var best = null, bestCnt = 0;
    for (i = 0; i < pool.length; i++) {
        c = pool[i];
        var cnt = colRewards[c.cell.col] || 0;
        if (cnt < minNeed) continue;
        if (!best || cnt > bestCnt ||
            (cnt === bestCnt && (c.cell.row > best.cell.row ||
                (c.cell.row === best.cell.row && colPreference(c.cell.col) < colPreference(best.cell.col))))) {
            best = c;
            bestCnt = cnt;
        }
    }
    if (best) {
        return { cell: best.cell, candidate: best, mode: "钻头多奖励列", rewards: bestCnt, resetUsed: res.resetUsed };
    }
    var rnd = pickRandomFromPool(pool, rng);
    return { cell: rnd.cell, candidate: rnd, mode: "钻头随机空白", rewards: 0, resetUsed: res.resetUsed };
}
// 列偏好：中间列(2/3)优先，其次靠左
function colPreference(col) {
    return (col === 2) ? 0 : ((col === 3) ? 1 : 2);
}

function cellSnapshot(frame, rect) {
    var out = [], x, y;
    for (y = 0; y < 7; y++) for (x = 0; x < 7; x++) {
        var px = Math.round(rect.x + rect.width * (0.12 + x * 0.12));
        // 避开格子下沿深度数字，避免数字/飘字变化单独造成“挖动”假象。
        var py = Math.round(rect.y + rect.height * (0.10 + y * 0.105));
        out.push(frame.pixel(clamp(px, 0, frame.width - 1), clamp(py, 0, frame.height - 1)));
    }
    return out;
}
function cellPixelsChanged(a, b) {
    if (!a || !b || a.length !== b.length) return true;
    var sum = 0, changed = 0, i;
    for (i = 0; i < a.length; i++) {
        var d = (Math.abs((a[i] >> 16 & 255) - (b[i] >> 16 & 255)) +
            Math.abs((a[i] >> 8 & 255) - (b[i] >> 8 & 255)) +
            Math.abs((a[i] & 255) - (b[i] & 255))) / 3;
        sum += d;
        if (d >= 15) changed++;
    }
    return sum / Math.max(1, a.length) >= 10 ||
        (sum / Math.max(1, a.length) >= 5 && changed / a.length >= 0.22);
}
function rememberFailedCell(state, target, frame) {
    var key = target.cell.row + "," + target.cell.col;
    if (!state.failedCells) state.failedCells = {};
    if (!state.failedSnapshots) state.failedSnapshots = {};
    state.failedCells[key] = true;
    state.failedSnapshots[key] = { at: Date.now(), rect: target.cell.rect, pixels: cellSnapshot(frame, target.cell.rect) };
}
function refreshFailedCells(state, frame) {
    if (!state.failedSnapshots) return;
    for (var key in state.failedSnapshots) {
        var old = state.failedSnapshots[key];
        var current = cellSnapshot(frame, old.rect);
        if (cellPixelsChanged(old.pixels, current)) {
            // 两帧变化且新图稳定才解禁；一帧矿工/闪光不能清空失败记忆。
            if (old.pending && !cellPixelsChanged(old.pending, current)) {
                delete state.failedSnapshots[key];
                if (state.failedCells) delete state.failedCells[key];
            } else old.pending = current;
        } else old.pending = null;
    }
}
function stableTargetReady(state, frame, target) {
    var key = target.cell.row + "," + target.cell.col;
    var pixels = cellSnapshot(frame, target.cell.rect);
    var old = state.pendingTarget;
    var ready = old && old.key === key && old.type === target.type &&
        Math.abs(old.rect.x - target.cell.rect.x) < 3 && Math.abs(old.rect.y - target.cell.rect.y) < 3 &&
        !cellPixelsChanged(old.pixels, pixels);
    state.pendingTarget = { key: key, type: target.type, rect: target.cell.rect, pixels: pixels };
    return !!ready;
}
function findSolidClickPoint(frame, target) {
    var rect = target.cell.rect;
    var offsets = [[0, 0], [0.22, -0.08], [-0.22, -0.08], [0, -0.22], [0.22, 0.14]];
    for (var i = 0; i < offsets.length; i++) {
        var x = rect.x + rect.width * (0.5 + offsets[i][0]);
        var y = rect.y + rect.height * (0.5 + offsets[i][1]);
        var solid = 0, n = 0;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
            var c = frame.pixel(clamp(Math.round(x + dx * rect.width * 0.018), 0, frame.width - 1),
                clamp(Math.round(y + dy * rect.height * 0.018), 0, frame.height - 1));
            var hsv = rgbToHsv(c >> 16 & 255, c >> 8 & 255, c & 255);
            var h = hsv[0], s = hsv[1], v = hsv[2];
            if ((s <= 50 && v >= 40 && v <= 225) ||
                (h >= 5 && h <= 35 && s >= 45 && v >= 65)) solid++;
            n++;
        }
        if (solid / n >= 0.72) return [Math.round(x), Math.round(y)];
    }
    return null;
}

function clickTargets(state, frame, g, targets, label, candidates) {
    if (stopIfLimits(state)) return [];
    var clicked = [], i;
    for (i = 0; i < Math.min(1, targets.length); i++) {
        var t = targets[i];
        // 分类命中不等于点位可挖：点前检验实体底材，避开图标、黑坑和矿工动画。
        var p = findSolidClickPoint(frame, t);
        if (!p || (t.solid !== undefined && t.solid < 0.55)) {
            rememberFailedCell(state, t, frame);
            logLine("跳过无实体点位 row=" + t.cell.row + " col=" + t.cell.col + " type=" + t.type);
            continue;
        }
        logLine(label + " " + (i + 1) + "/" + targets.length +
                " row=" + t.cell.row + " col=" + t.cell.col +
                " score=" + t.score.toFixed(2) + " reason=" + t.reason +
                " plan=" + (t.plan || "-") +
                " screen=(" + p[0] + "," + p[1] + ")");
        if (CONFIG.dry_run) { clicked.push(t); continue; }
        if (!state.running) return clicked;
        // 锄头（普通挖掘）开关：关闭时只识别/用道具，不做普通点击挖掘
        if (!CONFIG.use_pickaxe) {
            logLine("锄头开关已关闭，跳过普通点击（仅识别 / 用道具）");
            continue;
        }
        // 无论石块/奖励都只短点一下，禁止对刷新后的旧坐标补连点。
        if (!clickMiningTarget(state, p)) return clicked;
        state.pendingTarget = null;
        clicked.push(t);
        // 记录本轮挖掘的格子，下一轮判断是否挖动（未挖动则换地方）
        if (label === "bottom" || label === "target") {
            if (state.lastDig && (state.lastDig.row !== t.cell.row || state.lastDig.col !== t.cell.col)) {
                state.digStreak = 0;   // 换了格子，重置连续未挖动计数
            }
            state.lastDig = { row: t.cell.row, col: t.cell.col, rect: t.cell.rect,
                pixels: cellSnapshot(frame, t.cell.rect), board: boardStamp(frame,g), type: t.type, point: p };
        }
        if (stopIfLimits(state)) return clicked;
        sleepSec(CONFIG.click_delay_seconds);
    }
    // v2.7.6：整批点击只在这里等一次画面稳定，替代旧版每步碎等；
    // 这样下一轮截图拿到的是刷新后的画面，紫矿/宝箱不会被动画中间帧漏掉。
    // 高价值/点亮目标取消整屏动画等待，立刻进入下一轮截图；刷新格才短等。
    if (clicked.length && !CONFIG.dry_run && clicked[0].score < 0.85)
        sleepSec(CONFIG.batch_settle_seconds);
    return clicked;
}

function handleTreasureMapDialog(state, point) {
    var next = state.treasureConfirmed + 1;
    logLine("检测到藏宝图弹窗：准备第 " + next + " 次点击确定");
    if (CONFIG.dry_run) return;
    if (!state.running) return;
    tap(point[0], point[1], CONFIG.click_hold_seconds);
    var today = new Date().toDateString();
    if (state.treasureDate !== today) {
        state.treasureDate = today;
        state.treasureConfirmed = 0;
    }
    state.treasureConfirmed += 1;
    logLine("已点击藏宝图确定：第 " + state.treasureConfirmed + " 次");
    sleepSec(CONFIG.click_delay_seconds);
}

function printCellTable(candidates) {
    var i, lines = [];
    for (i = 0; i < candidates.length; i++) {
        var c = candidates[i];
        lines.push(c.cell.row + "," + c.cell.col + " " + c.score.toFixed(2) +
                   " [" + (c.type || "?") + "] " + (c.clickable ? "CLICK" : "-") + " " + c.reason);
    }
    logLine("--- 格子表 ---\n" + lines.join("\n"));
}

// 对应 modules/mining.py run_once
// 只复用紧邻的确认帧。每格比对图标和底色，目标再做 49 点复核。
function boardStamp(frame,g) {
    if(frame._stamp)return frame._stamp;
    var area=g.mine_area, sig=[area.x,area.y,area.width,area.height];
    for (var y=0;y<g.rows*5;y++) for (var x=0;x<g.cols*5;x++)
        sig.push(frame.pixel(Math.round(area.x+(x+0.5)*area.width/(5*g.cols)),
                             Math.round(area.y+(y+0.5)*area.height/(5*g.rows))));
    frame._stamp=sig;return sig;
}
function sameBoard(a,b) {
    if (!a || a.length!==b.length) return false;
    for (var j=0;j<4;j++) if (a[j]!==b[j]) return false;
    var changed=0;
    for (var k=4;k<a.length;k++) {
        if (a[k]===b[k]) continue;
        var d=Math.abs((a[k]>>16)-(b[k]>>16))+Math.abs((a[k]>>8&255)-(b[k]>>8&255))+Math.abs((a[k]&255)-(b[k]&255));
        if (d>=36 && ++changed>13) return false;
    }
    return true;
}
// 独立检测跨格巨石，要求两侧金框、灰色岩面和连续红色耐久条同时存在。
function giantRock(f,g) {
    var a=g.mine_area,u=a.width/g.cols;
    function px(x,y){return f.pixel(Math.round(x),Math.round(y));}
    function edge(x,y) {
        for(var k=-3;k<=3;k++){
            var c=px(x+k*u/50,y);
            if((c>>16&255)>155 && (c>>8&255)>95 && (c&255)<60) return true;
        }
        return false;
    }
    for(var size=4;size>=3;size--) for(var row=g.rows-size;row>=0;row--) for(var col=0;col<=g.cols-size;col++){
        var x=a.x+col*u,y=a.y+row*u, sides=0,gray=0;
        if(!edge(x+u*.055,y+u*1.5)) continue;
        for(var i=0;i<9;i++){
            var h=y+u*(.35+i*(size-.85)/8);
            if(edge(x+u*.055,h)&&edge(x+u*(size-.02),h)) sides++;
            for(var j=1;j<=5;j++){
                var v=px(x+j*u*size/6,h),r=v>>16&255,b=v&255;
                if(r>=25&&r<=125&&Math.abs(r-b)<20&&Math.abs(r-(v>>8&255))<18) gray++;
            }
        }
        if(sides<6||gray<29) continue;
        var best=0;
        for(var k=0;k<8;k++){
            var len=0;
            for(var t=0;t<100;t++){
                var p=px(x+u*(.27+t*(size-.5)/100),y+u*(size-.39+k*.02));
                if((p>>16&255)<108 || (p>>8&255)>83 || (p&255)>65) break;
                len++;
            }
            best=Math.max(best,len);
        }
        if(best>0) return {key:size+":"+row+","+col,hp:best,point:[Math.round(x+size*u/2),Math.round(y+(size/2-.2)*u)]};
    }
    return null;
}
function hitGiant(state,rock) {
    var old=state.giant, now=Date.now();
    state.pendingTarget=null; state.lastDig=null; state.noTargetStreak=0;
    if(!old||old.key!==rock.key){
        state.giant={key:rock.key,hp:rock.hp,at:now,hit:false};
        return [];
    }
    if(old.hit && rock.hp>=old.hp) {
        if(now-old.at>1400) state.mineWait="巨石耐久未下降";
        return [];
    }
    if(now-old.at<(old.hit?260:60)) return [];
    if(CONFIG.dry_run||!CONFIG.use_pickaxe||!state.running) return [];
    if(clickMiningTarget(state,rock.point)){
        state.giant={key:rock.key,hp:rock.hp,at:now,hit:true};
        logLine("开路巨石 耐久约"+rock.hp+"%");
        sleepSec(0.15);
    }
    return [];
}
// 以真机矿区和工具栏为基准，所有操作都在截图授权与前台守卫之后。
function at318(f,x,y){return f.pixel(Math.round(x*f.width/1272),Math.round(y*f.height/2800));}
function claimBadge(f,name){
    var x=name==="bomb"?908:353, mint=0,orange=0;
    for(var i=-60;i<=60;i+=10){
        var c=at318(f,x+i,2180),b=at318(f,x+i,2065);
        if((c>>16&255)<110 && (c>>8&255)>150 && (c&255)>130)mint++;
        if((b>>16&255)>190 && (b>>8&255)>95 && (b>>8&255)<185 && (b&255)<105)orange++;
    }
    return mint>=3 && orange>=3;
}
// 只匹配矿山工具栏的橙色数量气泡、薄荷色底和白色“领取”字形。
var claimLetters=[[-38, 2144], [-34, 2144], [-22, 2144], [-18, 2144], [-14, 2144], [-10, 2144], [-6, 2144], [6, 2144], [10, 2144], [14, 2144], [18, 2144], [22, 2144], [26, 2144], [30, 2144], [34, 2144], [38, 2144], [-38, 2148], [-30, 2148], [-14, 2148], [38, 2148], [-38, 2152], [-22, 2152], [-18, 2152], [-14, 2152], [-10, 2152], [-6, 2152], [10, 2152], [14, 2152], [18, 2152], [38, 2152], [-42, 2156], [-22, 2156], [-6, 2156], [18, 2156], [38, 2156], [-22, 2160], [-14, 2160], [-6, 2160], [18, 2160], [30, 2160], [38, 2160], [-38, 2164], [-34, 2164], [-30, 2164], [-22, 2164], [-14, 2164], [-6, 2164], [10, 2164], [14, 2164], [18, 2164], [30, 2164], [34, 2164], [-30, 2168], [-22, 2168], [-14, 2168], [-6, 2168], [18, 2168], [22, 2168], [34, 2168], [-38, 2172], [-34, 2172], [-18, 2172], [6, 2172], [10, 2172], [14, 2172], [18, 2172], [22, 2172], [30, 2172], [34, 2172], [-34, 2176], [-22, 2176], [-10, 2176], [6, 2176], [18, 2176], [26, 2176], [38, 2176], [-26, 2180], [-6, 2180], [42, 2180]];
function claimX(name){return name==="bomb"?910:name==="drill"?361:636;}
function freeIcon(f,name){
    var cx=claimX(name),mint=0,orange=0;
    for(var j=-60;j<=60;j+=12){
        var c=at318(f,cx+j,2182),b=at318(f,cx+j,2065);
        if((c>>16&255)<110 && (c>>8&255)>155 && (c&255)>135)mint++;
        if((b>>16&255)>185 && (b>>8&255)>90 && (b>>8&255)<190 && (b&255)<110)orange++;
    }
    if(mint<3||orange<3)return false;
    for(var dx=-6;dx<=6;dx+=2){
        var hits=0;
        for(var i=0;i<claimLetters.length;i++){
            var p=claimLetters[i],v=at318(f,cx+dx+p[0],p[1]);
            if(Math.min(v>>16&255,v>>8&255,v&255)>185)hits++;
        }
        if(hits>=claimLetters.length*.67)return true;
    }
    return false;
}
function collectRefills(state,f){
    if(!state.running || CONFIG.dry_run)return false;
    var info=state.refills||(state.refills={}), now=Date.now(),names=["drill","bomb","pick"];
    for(var i=0;i<names.length;i++){
        var name=names[i],rec=info[name]||(info[name]={seen:0,until:0});
        if(now<rec.until)continue;
        if(!freeIcon(f,name)){rec.seen=0;continue;}
        if(!rec.seen || now-rec.seen>1500){rec.seen=now;state.pendingTarget=null;return true;}
        rec.seen=0;rec.until=now+30000;
        state.pendingTarget=null;state.lastDig=null;
        state.mineWait="领取补给";
        logLine("领取补给 "+name);
        if(tap(Math.round(f.width*claimX(name)/1272),Math.round(f.height*2160/2800),.045)){
            if(state.spend){
                state.spend.pending=null;
                if(name!=="pick"){state.spend.blocked[name]=0;state.spend.next=name;state.spend.cool=0;}
            }
            sleepSec(.32);
        }
        return true;
    }
    return false;
}
function selected318(f){
    var xs=[353,636,908],names=["drill","pick","bomb"];
    for(var i=0;i<3;i++){
        var n=0;
        for(var x=-24;x<=24;x+=8){
            var c=at318(f,xs[i]+x,2125);
            if((c>>16&255)>210 && (c>>8&255)>170 && (c&255)<70)n++;
        }
        if(n>=5)return names[i];
    }
    // 已用尽的道具仍带暗黄色选框。仅在中央锄头边框明亮、未选中时恢复。
    var center=at318(f,636,2125);
    if(Math.min(center>>16&255,center>>8&255,center&255)>165){
        if(claimBadge(f,"bomb") || claimBadge(f,"drill"))return "restore";
        for(var j=0;j<3;j+=2){
            var edge=at318(f,xs[j],2125);
            if((edge>>16&255)>85 && (edge>>16&255)<135 && (edge>>8&255)>67 && (edge&255)<22)
                return names[j];
        }
    }
    return "";
}
function prompt318(f){
    var blue=0,green=0,red=0;
    for(var i=0;i<12;i++){
        var a=at318(f,260+i*30,1900),b=at318(f,690+i*30,1900),c=at318(f,410+i*40,1000);
        if((a&255)>190 && (a>>8&255)>120 && (a>>16&255)<130)blue++;
        if((b>>8&255)>170 && (b&255)<130)green++;
        if((c>>16&255)>145 && (c>>8&255)<130)red++;
    }
    if(blue>=9 && green>=9 && red>=5)return [420,1930,"稍后前往"];
    if(rewardOverlay(f))return [636,2405,"关闭奖励"];
    return null;
}
var prizeMask=[[5, 3], [7, 3], [4, 4], [5, 4], [6, 4], [7, 4], [8, 4], [4, 5], [6, 5], [8, 5], [9, 5], [10, 5], [4, 6], [5, 6], [6, 6], [7, 6], [8, 6], [3, 7], [4, 7], [10, 7], [3, 8], [4, 8], [10, 8], [3, 9]];
function prize318(f,g){
    var a=g.mine_area,u=a.width/g.cols;
    for(var r=0;r<g.rows-1;r++)for(var col=0;col<g.cols-1;col++){
        var x=a.x+col*u,y=a.y+r*u,n=0;
        for(var k=0;k<prizeMask.length;k++){
            var pt=prizeMask[k],c=f.pixel(Math.round(x+(pt[0]+.5)*u/7),Math.round(y+(pt[1]+.5)*u/7));
            var b=c&255;
            var green=c>>8&255,red=c>>16&255;
            var purple=b>100 && b>green+10 && b>red+8;
            var cyan=b>115 && green>115 && red<65 && Math.abs(green-b)<32;
            if(purple || cyan)n++;
            if(k>=9 && n<3)break;
        }
        if(n>=prizeMask.length*.55)return [Math.round(x+u),Math.round(y+u),"巨石奖励"];
    }
    return null;
}
function action318(state,f,p,physical){
    state.pendingTarget=null;state.confirmBoard=null;state.giant=null;state.mineWait=p[2];
    var key=p.join(","),now=Date.now();
    if(!state.notice || state.notice.key!==key){state.notice={key:key,tries:0,at:0};return [];}
    if(!state.running || CONFIG.dry_run || state.notice.tries>=2 || now-state.notice.at<1400)return [];
    state.notice.tries++;state.notice.at=now;
    var x=physical?p[0]:Math.round(p[0]*f.width/1272),y=physical?p[1]:Math.round(p[1]*f.height/2800);
    logLine("领取/关闭 "+p[2]);tap(x,y,.045);sleepSec(.35);return [];
}
// 检查库存数字，只有出现明确数量才选道具；用数字变化确认本次消耗。
function stock318(f,name){
    if((at318(f,name==="bomb"?908:353,2125)>>16&255)<160 || claimBadge(f,name))return "";
    var off=name==="bomb"?548:0,lo=430,hi=0,bits=[];
    for(var x=372;x<=424;x+=2){
        var col=0;
        for(var y=2212;y<=2232;y+=2){
            var c=at318(f,x+off,y);
            if(Math.min(c>>16&255,c>>8&255,c&255)>201){col|=1<<((y-2212)/2);lo=Math.min(lo,x);hi=x;}
        }
        bits.push(col);
    }
    // 数量为零时按钮整体变暗，明亮的个位数也可继续使用。
    var rim=at318(f,name==="bomb"?908:353,2125);
    if((rim>>16&255)<160)return "";
    return hi>=lo && hi>=404 ? bits.join(",") : "";
}
function drop318(f,g,name){
    var a=g.mine_area,u=a.width/g.cols,best=null,score=-1;
    for(var r=5;r>=0;r--)for(var c=0;c<6;c++){
        var x=Math.round(a.x+(c+.5)*u),y=Math.round(a.y+(r+.5)*u),free=true;
        for(var i=-1;i<=1&&free;i++)for(var j=-1;j<=1;j++){
            var p=f.pixel(x+Math.round(i*u*.24),y+Math.round(j*u*.24)),red=p>>16&255,blue=p&255,green=p>>8&255;
            if(red<29||red>63||green<47||green>84||blue<52||blue>90||blue-red<12){free=false;break;}
        }
        if(!free)continue;
        var n=0;
        for(var h=r+1;h<=6;h++){
            var v=f.pixel(x,Math.round(a.y+(h+.5)*u));
            if((v>>16&255)>=(v&255)-6)n++;
            if(name==="bomb")break;
        }
        var weight=n*10+r;
        if(n && weight>score){best=[x,y];score=weight;}
    }
    return best;
}
function spend318(state,f,g,mode){
    if(!state.running||CONFIG.dry_run||!mode)return false;
    if(mode==="pick" && !CONFIG.stop_when_tools_empty && !(state.spend && state.spend.pending) &&
        (!CONFIG.use_drill || !CONFIG.tool_inventory.drill || (at318(f,353,2125)>>16&255)<160 || claimBadge(f,"drill")) &&
        (!CONFIG.use_bomb || !CONFIG.tool_inventory.bomb || (at318(f,908,2125)>>16&255)<160 || claimBadge(f,"bomb")))return false;
    var t=state.spend||(state.spend={next:"drill",count:0,blocked:{},cool:0,delay:{drill:1400,bomb:1250},ok:{drill:0,bomb:0},miss:0});
    if(t.pending){
        var old=t.pending,cur=stock318(f,old.name);
        if(!cur && Date.now()-old.at<1900 && (at318(f,old.name==="bomb"?908:353,2125)>>16&255)>=160)return true;
        if(!cur && (at318(f,old.name==="bomb"?908:353,2125)>>16&255)<160){
            CONFIG.tool_inventory[old.name]=Math.max(0,CONFIG.tool_inventory[old.name]-1);
            if(old.name==="bomb")state.bombsUsed=(state.bombsUsed||0)+1;
            else state.drillsUsed=(state.drillsUsed||0)+1;
            t.next=old.name==="bomb"?"drill":"bomb";t.count=0;
        }else if(!cur || cur===old.stock){
            t.ok[old.name]=0; t.delay[old.name]=Math.min(2200,t.delay[old.name]+180);
            if(++t.miss>=2 || !cur){
                t.blocked[old.name]=Date.now()+4000;t.next=old.name==="bomb"?"drill":"bomb";t.miss=0;
            }
            logLine("库存未确认 "+old.name+" 间隔"+t.delay[old.name]);
        }else{
            t.miss=0;
            if(++t.ok[old.name]>=3){
                t.delay[old.name]=Math.max(old.name==="drill"?1150:1050,t.delay[old.name]-65);
                t.ok[old.name]=0;
            }
            CONFIG.tool_inventory[old.name]=Math.max(0,CONFIG.tool_inventory[old.name]-1);
            if(old.name==="bomb")state.bombsUsed=(state.bombsUsed||0)+1;
            else state.drillsUsed=(state.drillsUsed||0)+1;
            logLine("库存变化 "+old.name);
            if(++t.count>=4){t.next=old.name==="bomb"?"drill":"bomb";t.count=0;}
        }
        t.pending=null;
    }
    var names=[t.next,t.next==="drill"?"bomb":"drill"];
    for(var i=0;i<2 && Date.now()>=t.cool;i++){
        var name=names[i];
        if(!CONFIG["use_"+name] || CONFIG.tool_inventory[name]<=0 || t.blocked[name]>Date.now())continue;
        var stock=stock318(f,name);
        if(!stock)continue;
        var drop=drop318(f,g,name);
        if(!drop)continue;
        state.lastDig=null;state.pendingTarget=null;state.noTargetStreak=0;
        if(mode!==name){
            if(t.switchName===name && Date.now()-t.switchAt<1500){t.blocked[name]=Date.now()+6000;return true;}
            t.switchName=name;t.switchAt=Date.now();
            tap(Math.round(f.width*(name==="bomb"?0.715:0.28)),Math.round(f.height*.783),.04);
            sleepSec(.09);return true;
        }
        t.switchName=null;
        if(state.running && tap(drop[0],drop[1],.04)){
            t.pending={name:name,stock:stock,at:Date.now()};
            logLine("投放 "+name+" "+drop);
            // 只等待游戏落地动画；分段等待以便悬浮窗停止。
            var rest=t.delay[name]-245;
            while(rest>0 && state.running && typeof sleep==="function"){
                var ms=Math.min(rest,100);sleep(ms);rest-=ms;
            }
        }
        return true;
    }
    if(CONFIG.stop_when_tools_empty && CONFIG.tool_inventory.drill<=0 && CONFIG.tool_inventory.bomb<=0){state.running=false;state.stopReason="tools_empty";return true;}
    if(mode!=="pick"){
        tap(Math.round(f.width*.5),Math.round(f.height*.783),.04);
        t.cool=Date.now()+1800;sleepSec(.16);return true;
    }
    return false;
}
function runOnce(state) {
    var prior=state.confirmBoard;
    state.confirmBoard=null;
    if (stopIfLimits(state)) return [];
    var __tCap = Date.now();
    var frame = captureFrame();
    state._tCapMs = Date.now() - __tCap;
    if (!frame) { logLine("截图失败"); return []; }
    if (!uiGuard(frame)) {
        state.pendingTarget=null;
        state.confirmBoard=null;
        return [];
    }

    if (detectLoginConflictDialog(frame)) {
        logLine("检测到账户在他处登录提示，已强制结束程序。");
        state.running = false;
        return [];
    }
    if(!state.running)return [];
    var mode=selected318(frame);
    if((mode || freeIcon(frame,"pick")) && collectRefills(state,frame))return [];
    if(!mode && freeIcon(frame,"pick")){
        if(spend318(state,frame,frame.mineGrid,"pick"))return [];
        state.mineWait="等待锄头恢复";return [];
    }
    if(!mode){
        var popup=prompt318(frame);
        if(popup)return action318(state,frame,popup,false);
        state.mineWait="等待矿山界面";state.pendingTarget=null;return [];
    }
    if(mode==="restore"){
        state.pendingTarget=null;if(state.spend)state.spend.pending=null;state.lastDig=null;
        state.mineWait="切回锄头";
        if(!CONFIG.dry_run && state.running && (!state.pickAt || Date.now()-state.pickAt>1000)){
            state.pickAt=Date.now();logLine("道具已用尽，跳过领取入口，切回锄头");
            tap(Math.round(frame.width*.5),Math.round(frame.height*.783),.04);
            sleepSec(.18);
        }
        return [];
    }
    state.mineWait="";
    var loot=prize318(frame,frame.mineGrid);
    if(loot)return action318(state,frame,loot,true);
    state.notice=null;
    var treasure = mode==="pick" ? detectTreasureMapDialog(frame) : null;
    if (treasure) {
        logLine("藏宝图弹窗，暂停点击");
        return [];
    }

    var toastOn = hasToast(frame);
    if (!toastOn) refreshFailedCells(state, frame);
    // 真实前后像素比较：同坐标仍有矿石可能是新刷出的矿，不能直接判“没挖动”。
    if (state.lastDig) {
        var ld = state.lastDig;
        var changed = cellPixelsChanged(ld.pixels, cellSnapshot(frame, ld.rect));
        if (!changed && !toastOn && ld.board && ld.row === CONFIG.rows-1) {
            var fresh = boardStamp(frame,frame.mineGrid);
            var count=0;
            for (var z=4;z<fresh.length;z++) if (Math.abs((fresh[z]>>16)-(ld.board[z]>>16))>30) count++;
            if (count>fresh.length*0.20) changed=true;
        }
        if (changed) {
            logLine("点击后画面已变化 row=" + ld.row + " col=" + ld.col + " type=" + ld.type);
            state.digStreak = 0; state.lastDig = null;
        } else {
            state.digStreak += 1;
            if (toastOn || state.digStreak >= CONFIG.dig_fail_threshold) {
                rememberFailedCell(state, { cell: { row: ld.row, col: ld.col, rect: ld.rect } }, frame);
                logLine("点击无变化，屏蔽原格直到画面变化 row=" + ld.row + " col=" + ld.col +
                    " type=" + ld.type + " toast=" + toastOn);
                state.digStreak = 0; state.lastDig = null;
            }
        }
    }
    if (toastOn) {
        state.pendingTarget = null;
        var tm = hasToast.last || {};
        // v2.9.7【提速】提示条存留约 2 秒：标记状态让主循环直接睡 1.2 秒再回来，
        // 而不是每 0.1~0.6 秒截一整屏干等(实测一次提示白烧 4~20 次 captureScreen)。
        state.toastWait = true;
        logLine("检测到提示黑条(run=" + tm.run + ",white=" + tm.white + ")，等待消失后再点");
        return [];
    }
    state.toastWait = false;

    var g = frame.mineGrid || (frame.mineGrid = gridForFrame(CONFIG, frame));
    if (rewardOverlay(frame)) { state.pendingTarget=null; return []; }
    state.mineWait="";
    frame._overlayChecked=true;
    var giant=giantRock(frame,g);
    if(giant && mode!=="pick"){
        if(state.running && !CONFIG.dry_run)tap(Math.round(frame.width*.5),Math.round(frame.height*.783),.04);
        return [];
    }
    if(!giant) state.giant=null;
    if(!giant && spend318(state,frame,g,mode)){
        state.mineWait=state.spend && state.spend.pending ? "道具投放中" : "切换道具";
        return [];
    }
    if(giant && state.giant) return hitGiant(state,giant);
    // 确认帧单独检查目标和坐标；边缘动画不必触发全盘重算。
    if(prior && prior.target && Date.now()-prior.at<900 && state.pendingTarget &&
        prior.stamp[0]===g.mine_area.x && prior.stamp[1]===g.mine_area.y && prior.stamp[2]===g.mine_area.width && prior.stamp[3]===g.mine_area.height && !state.lastDig &&
        !inExclude(state.failedCells,prior.target) && stableTargetReady(state,frame,prior.target)){
        var local=sampleGrid(frame,prior.target.cell.rect,CONFIG.sample_step);
        if(local && classifyCellGrid(local).type===prior.target.type && cellMaterialStats(local).solid>=0.65 &&
            mode==="pick"){
            var confirmed=[prior.target];
            return clickTargets(state,frame,g,confirmed,targetLabel(confirmed,g.rows-1),prior.cells);
        }
    }
    var stamp=boardStamp(frame,g);
    var reuse=prior && Date.now()-prior.at<1200 && sameBoard(prior.stamp,stamp);
    var candidates = reuse ? prior.cells : analyzeGrid(frame, g, CONFIG);
    var bottomRow = g.rows - 1;
    // v2.7.6 色层自检日志：直接告诉用户本轮看到了几块紫矿/灰宝箱/小碎石，
    // 不用再猜「是不是没识别到紫矿」。
    var nP = 0, nV = 0, nC = 0, nS = 0, nX = 0, ci;
    for (ci = 0; ci < candidates.length; ci++) {
        var ct = candidates[ci].type;
        if (ct === "purple") nP++;
        else if (ct === "vein") nV++;
        else if (ct === "chest") nC++;
        else if (ct === "pebble") nS++;
        else if (ct === "pickaxe") nX++;
    }
    logLine("色层 purple=" + nP + " vein=" + nV + " chest=" + nC + " pickaxe=" + nX + " pebble=" + nS);
    // 校准用：矿山画面一般应有若干 reachable 格子；若长期为 0，多半是矿区位置没对准
    {
        var nr = 0, nc = 0, q;
        for (q = 0; q < candidates.length; q++) {
            if (candidates[q].reachable) nr++;
            if (candidates[q].clickable) nc++;
        }
        var locTag = CONFIG._locatedMine ? " [自动定位]" : "";
        logLine("识别摘要 reachable=" + nr + "/" + candidates.length +
                " clickable=" + nc +
                " | 矿区(" + Math.round(g.mine_area.x) + "," + Math.round(g.mine_area.y) +
                "," + Math.round(g.mine_area.width) + "," + Math.round(g.mine_area.height) + ")" + locTag);
        if (CONFIG.dry_run && nr <= 2) {
            logLine("提示：当前 reachable 格过少，请确认画面是否已停在游戏矿山界面");
        }
    }
    // 选点：若当前锁定在大石块上则继续点击该格；否则按「锄头/宝箱/紫矿 -> 最下方已点亮土块」选点
    // 高价值奖励 & 点亮目标：点完立刻重新截图，不再额外等待整屏动画。
    var targets = state.strategy.selectTargets(candidates,
        CONFIG.thresholds.min_score, bottomRow, 1, state.failedCells);
    if(giant && (!targets.length || !isHighValueTarget(targets[0]))) return hitGiant(state,giant);
    if (CONFIG.print_cell_table) printCellTable(candidates);
    if (!targets.length) {
        // v2.9 防死锁：失败格有超时，连续 no target 达到阈值就强制解禁重扫。
        // 之前“永不清空”会让奖励结算/画面变化后永久空转（真机实测26轮 no target）。
        state.noTargetStreak = (state.noTargetStreak || 0) + 1;
        state.lastDig = null;
        state.digStreak = 0;
        // 只放行最早失败的一格，避免每次清空后反复选中同一格。
        if (state.noTargetStreak >= 5 && state.failedSnapshots) {
            var oldest = null;
            for (var key in state.failedSnapshots)
                if (!oldest || state.failedSnapshots[key].at < state.failedSnapshots[oldest].at) oldest = key;
            if (oldest && Date.now() - state.failedSnapshots[oldest].at >= 12000) {
                delete state.failedSnapshots[oldest];
                if (state.failedCells) delete state.failedCells[oldest];
                state.noTargetStreak = 0;
            }
        }
        logLine("no target " + state.noTargetStreak);
        return [];
    }
    state.noTargetStreak = 0;

    if (!CONFIG.dry_run && !stableTargetReady(state, frame, targets[0])) {
        state.confirmBoard={stamp:stamp,cells:candidates,target:targets[0],at:Date.now()};
        return [];
    }
    var label = targetLabel(targets, bottomRow);
    logLine(label + "s=" + targets.length);
    return clickTargets(state, frame, g, targets, label, candidates);
}

// ============================================================================
// 11. 主入口
// ============================================================================
function bindStopKey() {
    try {
        if (typeof events === "undefined" || !events.observeKey) return;
        events.observeKey();
        if (events.onKeyDown) {
            events.onKeyDown("volume_up", function () {
                STATE.running = false;
                toastMsg("已按音量上键停止");
                logLine("已按音量上键停止");
            });
        }
    } catch (e) { logLine("停止键绑定失败（可直接在 AutoX.js 里强制停止）：" + e); }
}

function main() {
    // Android 9+ 会弹一次系统截图授权，点"立即开始"；仅需一次
    if (!requestScreenCapture(false)) {
        toastMsg("截图权限申请失败，脚本退出");
        logLine("截图权限申请失败，脚本退出");
        return;
    }
    sleepSec(1);
    STATE.running = true;
    STATE.startedAt = nowSeconds();
    STATE.pickaxeClicks = 0;
    STATE.stopReason = null;
    STATE.strategy = new MiningStrategy();
    STATE.toolState = new ToolUsageState(CONFIG.tool_interval_loops);
    STATE.failedCells = null;
    STATE.failedSnapshots = null;
    STATE.refills=null; STATE.drillsUsed=STATE.bombsUsed=0; STATE.spend=null; STATE.notice=null; recentCells=[]; STATE.giant=null; STATE.mineWait=""; STATE.confirmBoard = null; STATE.pendingTarget = null;
    STATE.noTargetStreak = 0;
    STATE.lastDig = null;
    STATE.digStreak = 0;
    STATE.bombUsedCells = null;
    STATE.drillUsedCells = null;
    bindStopKey();

    logLine("=== 次神挖矿 手机端启动 [v2.9.7：提示期间长睡眠不截图(提速)；石块黄线以上不挖；紫矿/宝箱/锄头优先；反色暗紫矿；亮度自适应] ===");
    logLine("画面 " + (typeof device !== "undefined" ? device.width + "x" + device.height : "?") +
            " | 基准 " + CONFIG.base_window.width + "x" + CONFIG.base_window.height +
            " | scale_mode=" + CONFIG.scale_mode +
            " | dry_run=" + CONFIG.dry_run +
            " | 开关 锄头=" + CONFIG.use_pickaxe +
            " 钻头=" + CONFIG.use_drill +
            " 炸弹=" + CONFIG.use_bomb +
            " | 道具库存 drill=" + CONFIG.tool_inventory.drill +
            " bomb=" + CONFIG.tool_inventory.bomb +
            " | 炸弹宝物阈值=" + CONFIG.bomb_min_treasure_in_range);
    if (CONFIG.dry_run) {
        logLine("【dry_run=true】当前只识别不点击。确认格子表/目标坐标准确后，");
        logLine("把脚本顶部 CONFIG.dry_run 改成 false 再运行，即开始真实挖矿。");
    }
    logLine("按【音量上键】停止；或在 AutoX.js 里强制停止脚本。");

    while (STATE.running) {
        var __t0 = Date.now();
        try {
            var mined = runOnce(STATE);
            // 普通点击已经在 clickTargets 等待，保留失败重试和提示等待。
            CONFIG._rapidNext = !!STATE.confirmBoard || !!(mined && mined.length && !CONFIG.dry_run && !STATE.toastWait && !STATE.digStreak);
        } catch (e) {
            logLine("本轮异常（已跳过）：" + e);
        }
        var __dt = Date.now() - __t0;
        if (__dt > 0) logLine("耗时 " + __dt + "ms (截图" + (STATE._tCapMs || 0) + "ms)");
        STATE._tCapMs = 0;
        if (!STATE.running) break;
        var iv = STATE.toastWait ? CONFIG.toast_wait_seconds :
                 (STATE.digStreak > 0 ? CONFIG.rock_retry_interval_seconds : CONFIG.loop_interval_seconds);
        sleepSec(iv);
    }
    logLine("=== 已停止 ===");
    try {
        if (typeof events !== "undefined" && events.removeAllKeyDownListeners) {
            events.removeAllKeyDownListeners();
        }
    } catch (e) {}
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        CONFIG: CONFIG,
        rgbToHsv: rgbToHsv,
        hasToast: hasToast,
        percentile: percentile,
        makeRawFrame: makeRawFrame,
        sampleGrid: sampleGrid,
        centerSub: centerSub,
        allSub: allSub,
        edgeStats: edgeStats,
        brightnessSaturation: brightnessSaturation,
        isReachable: isReachable,
        mineralColorScore: mineralColorScore,
        toolShapeScore: toolShapeScore,
        mineralShapeScore: mineralShapeScore,
        edgeScore: edgeScore,
        isEmptyCell: isEmptyCell,
        classifyCellGrid: classifyCellGrid,
        pickaxeHeadScore: pickaxeHeadScore,
        cellMaterialStats: cellMaterialStats,
        cellSnapshot: cellSnapshot,
        cellPixelsChanged: cellPixelsChanged,
        findSolidClickPoint: findSolidClickPoint,
        refreshFailedCells: refreshFailedCells,
        stableTargetReady: stableTargetReady,
        findRewardSceneTarget: findRewardSceneTarget,
        scoreCell: scoreCell,
        locateMineArea: locateMineArea,
        gridForFrame: gridForFrame,
        iterGridCells: iterGridCells,
        analyzeGrid: analyzeGrid,
        detectLoginConflictDialog: detectLoginConflictDialog,
        detectTreasureMapDialog: detectTreasureMapDialog,
        MiningStrategy: MiningStrategy,
        ToolUsageState: ToolUsageState,
        toolDropPoint: toolDropPoint,
        toolButtonPoint: toolButtonPoint,
        countTreasureCellsInBlast: countTreasureCellsInBlast,
        countTotalRewards: countTotalRewards,
        findBombReleaseCell: findBombReleaseCell,
        findDrillReleaseCell: findDrillReleaseCell,
        isHighValueTarget: isHighValueTarget,
        isRewardCell: isRewardCell,
        isLitEmptyCell: isLitEmptyCell,
        useEnabledTools: useEnabledTools,
        clickTargets: clickTargets,
        inExclude: inExclude,
        targetLabel: targetLabel,
        runOnce: runOnce,
        STATE: STATE
    };
}

// ============================================================================
// 12. 可视化 App 界面层（"ui" 模式）
//     本层只负责：界面、配置读写、启停控制、日志展示、悬浮控制条。
//     挖矿的识别 / 策略 / 调度全部调用上面的内核函数，未做任何改动。
//     与内核 main() 的唯一差别：截图授权放到界面线程做、音量键换成界面按钮。
// ============================================================================

var APP = {
    thread: null,
    floatyWin: null,
    logBuf: [],
    rounds: 0,
    lastReach: "-",
    lastClick: "-",
    lastLabel: "-",
    startedAt: 0,
    alive: true,
    startPending: false,
    gamePkg: "com.ss.android.ugc.aweme",
    screen: null,        // 启用前识别到的屏幕档案
    bufSize: null,       // 授权后探测到的截图缓冲尺寸 [w,h]
    curPkg: "-",         // 最近一次读到的前台包名
    lastExternalPkg: "", // 最近一次「非本 App」的前台包名（多半就是游戏）
    seenPkgs: []         // 一次启动流程中见到过的所有前台包名，用于排查
};

// ---------------------------------------------------------------------------
// 前台包名：采集 / 白名单持久化 / 放行判定
//   真机上游戏常跑在渠道包、游戏空间或小游戏宿主里，前台包名与默认抖音包名不同，
//   旧版等待循环 + uiGuard 都要求精确匹配，于是「启动了但一轮不跑」。
//   这里把检测到的包名显示出来、允许一键加入白名单并保存，避免让用户去 adb 查包名。
// ---------------------------------------------------------------------------
var APP_PKG = "com.cishen.mining.app";
var PKG_STORE = "/sdcard/Download/ci_shen_front_pkgs.txt";

function currentPkg() {
    try {
        if (typeof currentPackage === "function") return String(currentPackage() || "");
    } catch (e) {}
    return "";
}
function notePkg(pkg) {
    if (!pkg) return;
    APP.curPkg = pkg;
    if (pkg !== APP_PKG && APP.seenPkgs.indexOf(pkg) < 0) {
        APP.seenPkgs.push(pkg);
        if (APP.seenPkgs.length > 12) APP.seenPkgs.shift();
        APP.lastExternalPkg = pkg;
    }
}
function savePkgs() {
    try {
        if (typeof files === "undefined" || !files.write) return;
        files.write(PKG_STORE, CONFIG.front_packages.join("\n"));
    } catch (e) {}
}
function loadSavedPkgs() {
    try {
        if (typeof files === "undefined" || !files.exists || !files.exists(PKG_STORE)) return;
        var t = String(files.read(PKG_STORE) || "");
        var arr = t.split(/[\r\n,]+/), i, n = 0;
        for (i = 0; i < arr.length; i++) {
            var p = arr[i].replace(/^\s+|\s+$/g, "");
            if (p && CONFIG.front_packages.indexOf(p) < 0) { CONFIG.front_packages.push(p); n++; }
        }
        if (n) logLine("【白名单】已载入保存的 " + n + " 个前台包名：" + CONFIG.front_packages.join(", "));
    } catch (e) {}
}
// 等待循环与 uiGuard 共用的判定口径。宽松模式下排除明显系统界面即可放行，
// 仍保留内核的矿区亮度守卫，不会对着纯黑 / 未加载画面乱点。
function pkgAllowed(pkg) {
    if (!pkg) return false;
    if (CONFIG.front_packages.indexOf(pkg) >= 0) return true;
    if (!CONFIG.ui_guard_strict) {
        if (pkg === APP_PKG) return false;
        if (/launcher|systemui|settings|com\.android\./i.test(pkg)) return false;
        return true;
    }
    return false;
}

// 内核 logLine() 的唯一接入点：把日志实时送进界面缓冲区。
// 这里只做字符串收集 / 统计解析，不碰任何识别与点击逻辑。
function APP_ON_LOG(msg) {
    var s = String(msg);
    APP.logBuf.push(s);
    if (APP.logBuf.length > 70) APP.logBuf.splice(0, APP.logBuf.length - 70);
    var m = s.match(/识别摘要 reachable=(\d+)\/(\d+) clickable=(\d+)/);
    if (m) {
        APP.lastReach = m[1] + "/" + m[2];
        APP.lastClick = m[3];
        APP.rounds++;
        return;
    }
    if (/^(bottoms|targets)=\d+/.test(s) || s === "no target") APP.lastLabel = s;
}

// ---------------------------------------------------------------------------
// 界面布局（字符串 XML，兼容 Rhino / Node 语法检查）
// ---------------------------------------------------------------------------
// 设计：深色工程控制台外壳 + 浅色数据卡 + 琥珀金（矿石）主色。
// 卡片之间露出深色底形成层次，避免依赖 radius 等各 Rhino 版本支持不一的圆角属性；
// 输入 / 勾选 / 下拉控件一律留在浅色卡内，保证深色主题下仍可读。
// 所有 id 与逻辑层硬绑定，排版可改、id 不可改。
var LAYOUT_XML = "<vertical bg=\"#F0F4F8\" w=\"*\" h=\"*\" padding=\"16 0\">\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"◆\" textSize=\"25sp\" textColor=\"#12756F\" margin=\"0 10 9 10\"/>\n<text text=\"次神矿山\" textSize=\"22sp\" textColor=\"#203752\" textStyle=\"bold\" w=\"0\" layout_weight=\"1\"/>\n<text text=\"v2.10.4\" textSize=\"12sp\" textColor=\"#64768A\" />\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<button id=\"tab0\" text=\"挖矿\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n<text w=\"10\" h=\"1\"/>\n<button id=\"tab1\" text=\"设置\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n<text w=\"10\" h=\"1\"/>\n<button id=\"tab2\" text=\"日志\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n</horizontal>\n<scroll id=\"pageScroll\" w=\"*\" h=\"0\" layout_weight=\"1\" margin=\"0 12 0 0\"><vertical w=\"*\" padding=\"0 0 0 20\">\n<vertical id=\"page0\" w=\"*\">\n<vertical id=\"hero\" bg=\"#142B42\" padding=\"18 14\" margin=\"0 0 0 12\" w=\"*\">\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"●\" textSize=\"13sp\" textColor=\"#67D6C5\" id=\"dot\" margin=\"0 0 8 0\"/>\n<text text=\"待机\" textSize=\"16sp\" textColor=\"#FFFFFF\" id=\"statusText\" textStyle=\"bold\" w=\"0\" layout_weight=\"1\"/>\n<text text=\"00:00\" textSize=\"22sp\" textColor=\"#FFFFFF\" id=\"runTime\" textStyle=\"bold\"/>\n</horizontal>\n<text h=\"1\" w=\"*\" bg=\"#33495F\" margin=\"0 11\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<vertical w=\"0\" layout_weight=\"1\" gravity=\"center\">\n<text text=\"0\" textSize=\"25sp\" textColor=\"#FFFFFF\" id=\"digNum\" textStyle=\"bold\"/>\n<text text=\"锄头点击\" textSize=\"12sp\" textColor=\"#B3CADF\" />\n</vertical>\n<vertical w=\"0\" layout_weight=\"1\" gravity=\"center\">\n<text text=\"0\" textSize=\"25sp\" textColor=\"#FFFFFF\" id=\"drillNum\" textStyle=\"bold\"/>\n<text text=\"已用钻头\" textSize=\"12sp\" textColor=\"#B3CADF\" />\n</vertical>\n<vertical w=\"0\" layout_weight=\"1\" gravity=\"center\">\n<text text=\"0\" textSize=\"25sp\" textColor=\"#FFFFFF\" id=\"bombNum\" textStyle=\"bold\"/>\n<text text=\"已用炸弹\" textSize=\"12sp\" textColor=\"#B3CADF\" />\n</vertical>\n</horizontal>\n<text text=\"准备就绪\" textSize=\"13sp\" textColor=\"#86E3CE\" id=\"statLine2\" margin=\"0 10 0 0\"/>\n</vertical>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<button id=\"btnStart\" text=\"开始挖矿\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#126D68\" textColor=\"#FFFFFF\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n<text w=\"10\" h=\"1\"/>\n<button id=\"btnStop\" text=\"停止\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#FCEAEA\" textColor=\"#AD3232\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n</horizontal>\n<text h=\"12\"/>\n<vertical id=\"toolsCard\" bg=\"#FFFFFF\" w=\"*\" padding=\"16 11\" margin=\"0 0 0 12\">\n<text text=\"挖掘方式\" textSize=\"16sp\" textColor=\"#203752\" textStyle=\"bold\" margin=\"0 0 0 8\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"锄头挖掘\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbPickaxe\" checked=\"true\" w=\"46\" h=\"40\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"使用钻头\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbDrill\" checked=\"true\" w=\"46\" h=\"40\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"使用炸弹\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbBomb\" checked=\"true\" w=\"46\" h=\"40\"/>\n</horizontal>\n<text text=\"正在检查无障碍服务\" textSize=\"12sp\" textColor=\"#52667C\" id=\"statLine3\" w=\"*\" margin=\"0 4 0 4\"/>\n</vertical>\n<vertical id=\"quick\" bg=\"#FFFFFF\" w=\"*\" padding=\"16 11\" margin=\"0 0 0 12\">\n<text text=\"本次运行\" textSize=\"16sp\" textColor=\"#203752\" textStyle=\"bold\" margin=\"0 0 0 8\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"运行时间（分钟）\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<input id=\"inMinutes\" text=\"10\" inputType=\"number\" w=\"60\" h=\"42\" gravity=\"center\" margin=\"8 0 0 0\"/>\n</horizontal>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"dryRunHint\" w=\"*\" margin=\"0 4 0 4\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<button id=\"btnGame\" text=\"打开游戏\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n<text w=\"10\" h=\"1\"/>\n<button id=\"btnRescan\" text=\"识别矿盘\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n</horizontal>\n</vertical>\n</vertical>\n<vertical id=\"page1\" visibility=\"gone\" w=\"*\">\n<vertical id=\"limit\" bg=\"#FFFFFF\" w=\"*\" padding=\"16 11\" margin=\"0 0 0 12\">\n<text text=\"道具使用上限\" textSize=\"16sp\" textColor=\"#203752\" textStyle=\"bold\" margin=\"0 0 0 8\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"钻头\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<input id=\"inDrill\" text=\"117\" inputType=\"number\" w=\"70\" h=\"42\" gravity=\"center\" margin=\"8 0 0 0\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"炸弹\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<input id=\"inBomb\" text=\"130\" inputType=\"number\" w=\"70\" h=\"42\" gravity=\"center\" margin=\"8 0 0 0\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"道具用尽时停止\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbStopEmpty\" checked=\"false\" w=\"46\" h=\"40\"/>\n</horizontal>\n<text text=\"填 0 禁用对应道具。数量无法确认时自动切回锄头。\" textSize=\"12sp\" textColor=\"#52667C\" />\n</vertical>\n<vertical id=\"fit\" bg=\"#FFFFFF\" w=\"*\" padding=\"16 11\" margin=\"0 0 0 12\">\n<text text=\"识别设置\" textSize=\"16sp\" textColor=\"#203752\" textStyle=\"bold\" margin=\"0 0 0 8\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"仅识别，不点击\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbDryRun\" checked=\"false\" w=\"46\" h=\"40\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"自动适配屏幕\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbAutoFit\" checked=\"true\" w=\"46\" h=\"40\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"采样步长（像素）\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<input id=\"inStep\" text=\"8\" inputType=\"number\" w=\"60\" h=\"42\" gravity=\"center\" margin=\"8 0 0 0\"/>\n</horizontal>\n<spinner id=\"spScale\" entries=\"拉伸|等比\" w=\"*\" h=\"46\"/>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"fitLine1\" w=\"*\" margin=\"0 4 0 4\"/>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"fitLine2\" w=\"*\" margin=\"0 4 0 4\"/>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"fitLine3\" w=\"*\" margin=\"0 4 0 4\"/>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"fitLine4\" w=\"*\" margin=\"0 4 0 4\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<button id=\"btnFitReset\" text=\"恢复推荐值\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n</horizontal>\n</vertical>\n<vertical id=\"pkg\" bg=\"#FFFFFF\" w=\"*\" padding=\"16 11\" margin=\"0 0 0 12\">\n<text text=\"游戏与前台校验\" textSize=\"16sp\" textColor=\"#203752\" textStyle=\"bold\" margin=\"0 0 0 8\"/>\n<input id=\"inPkg\" text=\"com.ss.android.ugc.aweme\" w=\"*\" h=\"45\" textSize=\"14sp\"/>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"curPkgLine\" w=\"*\" margin=\"0 4 0 4\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<button id=\"btnAddPkg\" text=\"使用检测到的游戏包名\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n</horizontal>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<text text=\"放宽前台包名校验\" textSize=\"14sp\" textColor=\"#203752\" w=\"0\" layout_weight=\"1\"/>\n<checkbox id=\"cbSkipPkg\" checked=\"false\" w=\"46\" h=\"40\"/>\n</horizontal>\n</vertical>\n</vertical>\n<vertical id=\"page2\" visibility=\"gone\" w=\"*\">\n<vertical id=\"logCard\" bg=\"#FFFFFF\" w=\"*\" padding=\"16 11\" margin=\"0 0 0 12\">\n<text text=\"运行记录\" textSize=\"16sp\" textColor=\"#203752\" textStyle=\"bold\" margin=\"0 0 0 8\"/>\n<text text=\"\" textSize=\"12sp\" textColor=\"#52667C\" id=\"statLine1\" w=\"*\" margin=\"0 4 0 4\"/>\n<horizontal w=\"*\" gravity=\"center_vertical\">\n<button id=\"btnClear\" text=\"清空日志\" textStyle=\"bold\" textSize=\"14sp\" bg=\"#E8EFF7\" textColor=\"#20405A\" w=\"0\" layout_weight=\"1\" h=\"45\"/>\n</horizontal>\n<scroll id=\"logScroll\" h=\"430\" w=\"*\" margin=\"0 10 0 0\"><text id=\"logView\" w=\"*\" text=\"等待启动\" textSize=\"12sp\" textColor=\"#304B61\"/></scroll>\n</vertical>\n</vertical>\n</vertical>\n</scroll>\n</vertical>";
ui.layout(LAYOUT_XML);

// 独立 APK 的 ScriptExecuteActivity 默认跟随系统方向。MuMu 等模拟器上若停在
// 横屏，MediaProjection 的截图缓冲会在【授权那一刻】被锁成 1920x1080，界面守卫
// 便永久拦「当前是横屏…等待」，循环空转到超时 —— 表现就是「启动了但完全不挖」。
// 这里把 App 自身固定为竖屏，从源头保证缓冲是 1080x1920。
try {
    if (typeof activity !== "undefined" && activity.setRequestedOrientation) {
        activity.setRequestedOrientation(1); // SCREEN_ORIENTATION_PORTRAIT
    }
} catch (e) { /* 个别 Rhino 版本不支持，忽略；后面还有缓冲方向校验兜底 */ }

// ---------------------------------------------------------------------------
// 控件读写小工具（全部带兜底，避免某个 Rhino 版本 API 名不同导致崩溃）
// ---------------------------------------------------------------------------
function uiView(id) {
    try { return ui[id]; } catch (e) { return null; }
}
function uiText(id, s) {
    try { var v = uiView(id); if (v && v.setText && String(v.getText())!==s) v.setText(s); } catch (e) {}
}
function uiValue(id) {
    try { var v = uiView(id); return v && v.getText ? String(v.getText()) : ""; } catch (e) { return ""; }
}
function uiChecked(id) {
    try {
        var v = uiView(id);
        if (v && typeof v.isChecked === "function") return v.isChecked();
        if (v && typeof v.checked === "boolean") return v.checked;
    } catch (e) {}
    return false;
}
function uiNum(id, dft) {
    var n = parseInt(uiValue(id), 10);
    return isNaN(n) ? dft : n;
}

// 无障碍服务是否可用。独立 APK 的 press()/click() 依赖它，没开时点击会静默失败，
// 表现同样是「识别正常但不挖」。这里只做检测与提示，不阻断启动。
function a11yReady() {
    try {
        if (typeof auto === "undefined") return false;
        var s = auto.service;
        return s !== null && s !== undefined;
    } catch (e) { return false; }
}

// 探测 MediaProjection 实际缓冲尺寸。device.width/height 反映的是 App 进程
// 的 configuration，未必等于截图缓冲；必须以 captureScreen() 的结果为准。
function probeFrameSize() {
    try {
        var im = captureScreen();
        if (!im) return null;
        var w = im.getWidth(), h = im.getHeight();
        try { im.recycle(); } catch (e2) {}
        return [w, h];
    } catch (e) { return null; }
}

// ---------------------------------------------------------------------------
// 启用前自动识别手机分辨率（不需要截图权限，不依赖 MediaProjection）
//   优先读 Android DisplayMetrics 的物理像素，规范化成「短边×长边」的竖屏尺寸，
//   这样即使当前 Activity 是横屏、或 device.width/height 被 configuration 带偏，
//   得到的仍是稳定的竖屏分辨率。device 只作兜底。
// ---------------------------------------------------------------------------
function readScreenPixels() {
    var w = 0, h = 0, density = 0, dpi = 0, src = "";
    try {
        var ctx = null;
        if (typeof context !== "undefined" && context) ctx = context;
        else if (typeof activity !== "undefined" && activity) ctx = activity;
        if (ctx && ctx.getResources) {
            var dm = ctx.getResources().getDisplayMetrics();
            w = dm.widthPixels; h = dm.heightPixels;
            density = dm.density; dpi = dm.densityDpi;
            src = "DisplayMetrics";
        }
    } catch (e) {}
    if (!w || !h) {
        try {
            if (typeof device !== "undefined") {
                w = device.width; h = device.height; src = "device";
            }
        } catch (e2) {}
    }
    if (!w || !h) return null;
    return {
        rawW: w, rawH: h,
        w: Math.min(w, h), h: Math.max(w, h),   // 规范化为竖屏
        rotated: w > h,
        density: density, dpi: dpi, source: src
    };
}

// 由屏幕档案推导适配参数。
// 阈值 0.08（保守）：1080x1920 偏差 2.5%、1080x2160 偏差 3.8%，都保持项目原样
// stretch（16:9 / 18:9 是全屏自适应渲染，实测 1080x1920 矿区 (140,572,806,906)
// 与 gridForFrame 完全一致）；1080x2400 偏差 8.8%、平板 21.2% 这类明显长屏 / 异形屏，
// stretch 会把矿区纵向过度拉长，才改用 uniform（等比 + 居中）。
// 无论如何都只是「推荐 + 自动填入」，用户随时可在界面手动改缩放。
function detectScreenProfile() {
    var d = readScreenPixels();
    if (!d) return null;
    var base = CONFIG.base_window, a = CONFIG.mine_area;
    var ratio = d.w / d.h, baseRatio = base.width / base.height;
    var kx = d.w / base.width, ky = d.h / base.height;
    return {
        w: d.w, h: d.h, rawW: d.rawW, rawH: d.rawH,
        rotated: d.rotated, density: d.density, dpi: d.dpi, source: d.source,
        ratio: ratio, baseRatio: baseRatio,
        deviation: Math.abs(ratio - baseRatio),
        kx: kx, ky: ky,
        area: { x: a.x * kx, y: a.y * ky, width: a.width * kx, height: a.height * ky },
        recommend: Math.abs(ratio - baseRatio) <= 0.08 ? "stretch" : "uniform",
        // 分辨率越高，固定步长采样点越多；适当放大 step 保持速度，不改变打分口径
        step: d.h >= 2400 ? 8 : (d.h >= 2200 ? 6 : 5)
    };
}

function fmt2(n) { return (Math.round(n * 100) / 100).toFixed(2); }

// 自动值写入 CONFIG 并同步到控件；用户之后手动改控件，applyConfig() 会覆盖自动值。
function applyAutoFit(p) {
    if (!p) return;
    CONFIG.scale_mode = p.recommend;
    CONFIG.sample_step = p.step;
    ui.run(function () {
        try {
            var sp = uiView("spScale");
            if (sp && sp.setSelection) sp.setSelection(p.recommend === "uniform" ? 1 : 0);
        } catch (e) {}
        try {
            var st = uiView("inStep");
            if (st && st.setText) st.setText(String(p.step));
        } catch (e2) {}
    });
}

function renderFitInfo(p, buf) {
    if (!p) {
        ui.run(function () { uiText("fitLine1", "无法读取屏幕分辨率，已沿用默认值"); });
        return;
    }
    var l1 = "屏幕 " + p.w + "x" + p.h +
             (p.rotated ? "（当前横屏，已按竖屏规范化）" : "（竖屏）") +
             " · " + (p.density ? "密度 " + fmt2(p.density) : p.source);
    var l2 = "基准 " + CONFIG.base_window.width + "x" + CONFIG.base_window.height +
             " · 缩放 x" + fmt2(p.kx) + "/x" + fmt2(p.ky) +
             " · 比例偏差 " + (p.deviation * 100).toFixed(1) + "%";
    var a = p.area;
    var l3 = "矿区 (" + Math.round(a.x) + "," + Math.round(a.y) + ") " +
             Math.round(a.width) + "x" + Math.round(a.height) +
             " · 推荐 " + p.recommend + " / 步长 " + p.step;
    var l4 = !buf ? "截图缓冲 待授权" :
             (buf[0] === p.w && buf[1] === p.h)
                 ? "截图缓冲 " + buf[0] + "x" + buf[1] + " ✓ 与屏幕一致"
                 : "截图缓冲 " + buf[0] + "x" + buf[1] +
                   (SCREEN_FIX.active
                       ? " ⚠ 已补偿 x" + fmt2(SCREEN_FIX.sx) + "/y" + fmt2(SCREEN_FIX.sy)
                       : " ⚠ 与屏幕不一致（未补偿，请点「重新识别」）");
    ui.run(function () {
        uiText("fitLine1", l1);
        uiText("fitLine2", l2);
        uiText("fitLine3", "进入矿山后按深度线自动定位");
        uiText("fitLine4", l4);
    });
}

// 少数机型 MediaProjection 会给出与屏幕不等的缓冲：等比缩放（1080x2400 -> 720x1600），
// 或只在高度上多出状态栏 / 导航栏区域（1272x2603 -> 1272x2800）。
// 内核 gridForFrame() 按缓冲像素算坐标，而 press() 用的是屏幕物理像素，两者不一致时
// 点击会整体偏移。这里只替换 tap() 这一个 I/O 出口，x / y 各自独立补偿，
// 识别 / 策略 / 调度不变；缓冲与屏幕一致时系数为 1，行为与之前完全一致。
var SCREEN_FIX = { active: false, sx: 1, sy: 1 };
function setScreenScaleFix(screen, buf) {
    // 【最终定论，务必别再反复横跳】press() 与 adb input tap 的坐标空间不同：
    //   - adb input tap 用【物理屏幕坐标 1272x2800】
    //   - 无障碍 press()/dispatchGesture 用【窗口坐标 1272x2603】（去掉状态栏）
    //   - captureScreen() 缓冲是物理 1272x2800，网格坐标基于缓冲算的物理点
    // 因此脚本 press 前必须把物理点乘 sy=2603/2800=0.9296 转成窗口坐标，
    // 否则点击整体下偏约 145px（接近一格），识别对了却点在下一行 → "死磕挖不动"。
    // 硬证据（脚本 press 的 A/B 测试，非 adb）：无补偿目标格 6 秒变化 0px；
    // 加 0.9296 补偿后同一格变化 25900px（真的挖动）。adb 实验不能用来否定它——
    // adb 走物理坐标，本来就不需要补偿，两者不可混为一谈。
    // 【v2.2 实验版：强制不补偿】press() 与 adb input tap 同为物理坐标，1:1。
    // 之前所有"补偿有效"的结论都被证明是歪打正着（旧网格目标在黄线下，补偿
    // 恰好挪到黄线上方）。本版关闭补偿，验证 press 直接点缓冲坐标能否挖动。
    SCREEN_FIX.active = false; SCREEN_FIX.sx = 1; SCREEN_FIX.sy = 1;
    return;
}
var KERNEL_TAP = (typeof tap === "function") ? tap : null;
if (KERNEL_TAP) {
    tap = function (x, y, holdSeconds) {
        if (SCREEN_FIX.active) { x *= SCREEN_FIX.sx; y *= SCREEN_FIX.sy; }
        return KERNEL_TAP(x, y, holdSeconds);
    };
}

// 启用前 / 点「重新识别」时跑一次：探测 -> 自动设置 -> 刷新界面
function autoFitOnStart() {
    var p = detectScreenProfile();
    APP.screen = p;
    if (p && uiChecked("cbAutoFit")) applyAutoFit(p);
    setScreenScaleFix(p, APP.bufSize);   // 先算补偿，界面文案才能反映真实状态
    renderFitInfo(p, APP.bufSize);
    return p;
}

function setStatus(kind) {
    var mark = kind === "run" ? "●" : (kind === "wait" ? "◐" : (kind === "stop" ? "■" : "○"));
    var label = kind === "run" ? "运行中" :
                (kind === "wait" ? "等待切回游戏" : (kind === "stop" ? "已停止" : "待机"));
    var color = kind === "run" ? "#16A34A" :
                (kind === "wait" ? "#D97706" : (kind === "stop" ? "#DC2626" : "#94A3B8"));
    ui.run(function () {
        uiText("dot", mark);
        uiText("statusText", label);
        try {
            var c = colors.parseColor(kind==="run"?"#80E7C8":kind==="wait"?"#FFD085":kind==="stop"?"#FFADB1":"#C4D9EF");
            var d = uiView("dot"), t = uiView("statusText");
            if (d && d.setTextColor) d.setTextColor(c);
            if (t && t.setTextColor) t.setTextColor(c);
        } catch (e) {}
    });
}
function setButtons(running) {
    ui.run(function () {
        try {
            var a = uiView("btnStart"), b = uiView("btnStop");
            if (a && a.setEnabled) {a.setEnabled(!running);a.setAlpha(running?0.5:1);b.setAlpha(running?1:0.54);}
            if (b && b.setEnabled) b.setEnabled(running);
        } catch (e) {}
    });
}
function refreshUI() {
    var pkg = currentPkg();
    notePkg(pkg);
    var secs = APP.startedAt ? Math.max(0, Math.floor(nowSeconds() - APP.startedAt)) : 0;
    var mm = ("0" + Math.floor(secs / 60)).slice(-2);
    var ss = ("0" + (secs % 60)).slice(-2);
    var l1 = "轮次 " + APP.rounds + "   ·   可达 " + APP.lastReach + "   ·   可点 " + APP.lastClick;
    var l2 = STATE.running ? (STATE.mineWait || (STATE.giant ? "巨石开路" : "自动挖掘")) : "紫矿  ·  锄头矿  ·  宝箱矿";
    var l3 = a11yReady() ? "无障碍已开启" : "请先在系统设置中开启无障碍服务";
    var cur = "当前前台 " + (pkg || "?") +
              (pkgAllowed(pkg) ? "  ✓ 可放行" : "  ✗ 未放行") +
              (APP.lastExternalPkg ? "  ·  最近游戏 " + APP.lastExternalPkg : "");
    var hint = uiChecked("cbDryRun") ? "仅识别模式，不会点击" : "开始后切回抖音矿山，可用悬浮条停止";
    var txt = homeTab===2 ? APP.logBuf.slice(-32).join("\n\n") || "等待启动…" : "";
    ui.run(function () {
        uiText("runTime", mm + ":" + ss);
        uiText("statLine1", l1);
        uiText("statLine2", l2);
        uiText("statLine3", l3);
        uiText("curPkgLine", cur);
        uiText("dryRunHint", hint);
        uiText("digNum",String(STATE.pickaxeClicks||0));
        uiText("drillNum",String(STATE.drillsUsed||0));
        uiText("bombNum",String(STATE.bombsUsed||0));
        if(homeTab!==2)return;
        uiText("logView", txt);
        try { var sc = uiView("logScroll"); if (sc && sc.scrollTo) sc.scrollTo(0, 1000000); } catch (e) {}
    });
}

// ---------------------------------------------------------------------------
// 配置：把界面上的值写回内核 CONFIG（只改这些开关，识别阈值一律不动）
// ---------------------------------------------------------------------------
var prefs210=null;
var toggles210=["cbDryRun","cbPickaxe","cbDrill","cbBomb","cbStopEmpty","cbAutoFit"];
var fields210=["inMinutes","inDrill","inBomb","inStep"];
function restore210(){
    try{
        prefs210=storages.create("mining.preferences");
        var data=JSON.parse(String(prefs210.get("controls","{}")));
        toggles210.forEach(function(key){if(typeof data[key]==="boolean")uiView(key).setChecked(data[key]);});
        fields210.forEach(function(key){if(data[key]!==undefined)uiText(key,String(data[key]));});
        if(data.scale===0||data.scale===1)ui.spScale.setSelection(data.scale);
        CONFIG.dry_run=uiChecked("cbDryRun");
    }catch(e){logLine("使用默认设置");}
}
function save210(){
    try{
        var data={scale:Number(ui.spScale.getSelectedItemPosition())};
        toggles210.forEach(function(key){data[key]=!!uiChecked(key);});
        fields210.forEach(function(key){data[key]=uiValue(key);});
        if(prefs210)prefs210.put("controls",JSON.stringify(data));
    }catch(e){logLine("本次设置未保存");}
}
function applyConfig() {
    // 必须尊重用户的仅识别开关，不得以“修复不挖”为由强制真实点击。
    CONFIG.dry_run = uiChecked("cbDryRun");
    CONFIG.use_pickaxe = uiChecked("cbPickaxe");
    CONFIG.use_drill = uiChecked("cbDrill");
    CONFIG.use_bomb = uiChecked("cbBomb");
    CONFIG.stop_when_tools_empty = uiChecked("cbStopEmpty");
    CONFIG.ui_guard_strict = !uiChecked("cbSkipPkg");   // 宽松前台校验
    CONFIG.tool_inventory.drill = uiNum("inDrill", 0);
    CONFIG.tool_inventory.bomb = uiNum("inBomb", 0);
    var m = uiNum("inMinutes", 10);
    if (m > 0) CONFIG.max_runtime_minutes = m;
    var st = uiNum("inStep", 4);
    if (st >= 2 && st <= 20) CONFIG.sample_step = st;
    try {
        CONFIG.scale_mode = (ui.spScale.getSelectedItemPosition() === 1) ? "uniform" : "stretch";
    } catch (e) {}
    var pkg = uiValue("inPkg");
    if (pkg) {
        APP.gamePkg = pkg;
        if (CONFIG.front_packages.indexOf(pkg) < 0) CONFIG.front_packages.push(pkg);
    }
    savePkgs();   // 手填 / 一键加入的包名持久化，重装 App 后仍在
}

// ---------------------------------------------------------------------------
// 挖矿线程：对应内核 main() 的调度循环，逐句照搬，
// 只把「截图授权」「音量键停止」换成界面已完成 / 界面按钮。
// ---------------------------------------------------------------------------
function miningLoop() {
    STATE.running = true;
    STATE.startedAt = nowSeconds();
    STATE.pickaxeClicks = 0;
    STATE.stopReason = null;
    STATE.strategy = new MiningStrategy();
    STATE.toolState = new ToolUsageState(CONFIG.tool_interval_loops);
    STATE.failedCells = null;
    STATE.failedSnapshots = null;
    STATE.refills=null; STATE.drillsUsed=STATE.bombsUsed=0; STATE.spend=null; STATE.notice=null; recentCells=[]; STATE.giant=null; STATE.mineWait=""; STATE.confirmBoard = null; STATE.pendingTarget = null;
    STATE.noTargetStreak = 0;
    STATE.lastDig = null;
    STATE.digStreak = 0;
    STATE.bombUsedCells = null;
    STATE.drillUsedCells = null;

    logLine("=== 次神挖矿 App 启动 [v2.9.7：提示期长睡眠提速；石块黄线以上不挖；紫矿/宝箱/锄头优先；短点击一次一个] ===");
    logLine("画面 " + (typeof device !== "undefined" ? device.width + "x" + device.height : "?") +
            " | 基准 " + CONFIG.base_window.width + "x" + CONFIG.base_window.height +
            " | scale_mode=" + CONFIG.scale_mode +
            " | dry_run=" + CONFIG.dry_run +
            " | 开关 锄头=" + CONFIG.use_pickaxe +
            " 钻头=" + CONFIG.use_drill +
            " 炸弹=" + CONFIG.use_bomb +
            " | 道具库存 drill=" + CONFIG.tool_inventory.drill +
            " bomb=" + CONFIG.tool_inventory.bomb +
            " | 策略v2.10.4=提示期不烧截图；石块黄线以上不挖；紫矿/宝箱/锄头优先；反相暗紫矿；前后像素验证");
    if (CONFIG.dry_run) {
        logLine("【dry_run=true】当前只识别不点击。确认识别摘要 / 目标坐标准确后，");
        logLine("取消勾选「仅识别不点击」再点开始，即进行真实挖矿。");
    }

    while (STATE.running) {
        var __t0 = Date.now();
        try {
            var mined = runOnce(STATE);
            // 普通点击已经在 clickTargets 等待，保留失败重试和提示等待。
            CONFIG._rapidNext = !!STATE.confirmBoard || !!(mined && mined.length && !CONFIG.dry_run && !STATE.toastWait && !STATE.digStreak);
        } catch (e) {
            logLine("本轮异常（已跳过）：" + e);
        }
        var __dt = Date.now() - __t0;
        if (__dt > 0) logLine("耗时 " + __dt + "ms (截图" + (STATE._tCapMs || 0) + "ms)");
        STATE._tCapMs = 0;
        if (!STATE.running) break;
        try {
            sleepSec(CONFIG._rapidNext ? 0.02 :
                (STATE.toastWait ? CONFIG.toast_wait_seconds :
                 (STATE.digStreak > 0 ? CONFIG.rock_retry_interval_seconds : CONFIG.loop_interval_seconds)));
            CONFIG._rapidNext = false;
        } catch (e2) {
            break;
        }
    }
    logLine("=== 已停止 ===");
    ui.run(function () {
        if (APP.thread !== null) {
            APP.thread = null;
            setStatus("stop");
            setButtons(false);
            closeFloaty();
        }
    });
}

// ---------------------------------------------------------------------------
// 悬浮控制条：放在屏幕最顶端，避开矿区矩形，不会被识别逻辑采到
// ---------------------------------------------------------------------------
var FLOATY_XML = [
    '<horizontal id="root" bg="#EF0C1424" padding="7 12 7 12" gravity="center_vertical">',
    '  <text id="info" text="● 运行中" textColor="#E5A12B" textSize="12sp" textStyle="bold" w="220"/>',
    '  <button id="stop" text="停止" textSize="12sp" textColor="#FFFFFF" bg="#DC2626" h="34"/>',
    '</horizontal>'
].join("\n");

// floaty 的 View 必须在 ui 线程创建 / 更新，否则 Android 会报
// CalledFromWrongThreadException（"Only the original thread ... can touch its views"）。
function showFloaty() {
    ui.run(function () {
        var w = null;
        try { w = floaty.window(FLOATY_XML); } catch (e) {
            try { w = floaty.window(ui.inflate(FLOATY_XML)); } catch (e2) {}
        }
        if (!w) { logLine("悬浮控制条不可用（不影响挖矿，可用界面「停止」）"); return; }
        try {
            w.setPosition(0, 0);
            if (w.stop && w.stop.click) {
                w.stop.click(function () { stopMining("悬浮条停止"); });
            }
            APP.floatyWin = w;
            logLine("悬浮控制条已显示（屏幕顶部，不遮挡矿区）");
        } catch (e) { logLine("悬浮控制条初始化失败（不影响挖矿）：" + e); }
    });
}
function closeFloaty() {
    try { if (APP.floatyWin && APP.floatyWin.close) APP.floatyWin.close(); } catch (e) {}
    APP.floatyWin = null;
}
function updateFloaty() {
    var s = !STATE.giant && STATE.spend && STATE.spend.pending ? "v2.10.4 "+(STATE.spend.pending.name==="bomb"?"炸弹":"钻头")+"投放中" : STATE.mineWait || (STATE.giant ? "巨石开路 "+STATE.giant.hp+"%" : "");
    if (!s || LAST_GUARD_MSG) s = LAST_GUARD_MSG ? "等待 "+LAST_GUARD_MSG.slice(5,21) :
        (STATE.toastWait ? "等待游戏提示消失" : (STATE.noTargetStreak>=2 ? "等待可挖格 "+APP.rounds :
        "v2.10.4 轮次 " + APP.rounds + "  可达 " + APP.lastReach));
    ui.run(function () {
        try {
            if (APP.floatyWin && APP.floatyWin.info && APP.floatyWin.info.setText) {
                APP.floatyWin.info.setText(s);
            }
        } catch (e) {}
    });
}

// ---------------------------------------------------------------------------
// 启停
// ---------------------------------------------------------------------------
function stopMining(reason) {
    APP.startPending = false;        // 也能取消「等待切回游戏」阶段
    STATE.running = false;           // 内核 while 条件，最多 0.3s 后自然退出
    logLine("收到停止请求：" + (reason || "手动"));
    setStatus("stop");
    setButtons(false);
    closeFloaty();
}

// AutoX.js 的 "ui" 模式禁止在 ui 线程执行阻塞操作：直接调 requestScreenCapture
// 会抛 "不能在ui线程执行阻塞操作，请使用setTimeout代替" 并让脚本退出。
// 因此把「截图授权 + 起线程」整段挪到 setTimeout 回调里（官方推荐做法）。
function startMiningNow() {
    if (APP.thread !== null) { toastMsg("已经在运行了"); return; }
    // MuMu 等模拟器上，MediaProjection 的截图缓冲方向在【授权那一刻】就固定了。
    // 若此时停留在 App 的横屏界面，缓冲会是 1920x1080，界面守卫会一直拦「横屏等待」。
    // 因此先等用户切回游戏（竖屏），再申请截图权限，保证缓冲是 1080x1920。
    logLine("启动流程：请切回游戏矿山界面，脚本将自动开始（最多等待 90 秒）");
    APP.seenPkgs = [];
    var waited = 0, ready = false;
    while (waited < 180 && APP.alive && APP.startPending) {
        var pkg = currentPkg();
        notePkg(pkg);
        if (pkgAllowed(pkg)) { ready = true; break; }
        try { sleep(500); } catch (e) { break; }
        waited++;
    }
    if (!ready) {
        var cancelled = !APP.startPending || !APP.alive;
        APP.startPending = false;
        logLine(cancelled ? "启动流程：已取消等待" : "启动流程：等待超时，未检测到游戏前台，未启动");
        if (APP.seenPkgs.length) {
            logLine("【排查】期间检测到的前台包名：" + APP.seenPkgs.join(", "));
            logLine("【排查】若其中有你的游戏，请点「＋ 用检测到的游戏包名」加入白名单，或勾选「宽松前台校验」后重试。");
        }
        setStatus("idle");
        setButtons(false);
        return;
    }
    logLine("启动流程：已检测到游戏前台，准备申请截图权限");
    // 若同一进程里之前已授权过，尽量释放，让缓冲按当前竖屏方向重建
    try {
        if (typeof images !== "undefined" && images.stopScreenCapture) images.stopScreenCapture();
    } catch (e) {}
    var ok = false;
    try { ok = requestScreenCapture(false); } catch (e) { logLine("截图授权异常：" + e); }
    logLine("启动流程：截图授权结果 " + ok);
    if (!ok) {
        APP.startPending = false;
        toastMsg("截图授权失败：请在弹窗里选「共享整个屏幕」后重试");
        logLine("截图授权失败，未启动");
        setStatus("idle");
        setButtons(false);
        return;
    }
    sleepSec(0.8);

    // 关键自检：授权那一刻的屏幕方向决定缓冲尺寸。若拿到横屏缓冲，
    // uiGuard 会一直 return false（「当前是横屏…等待」），循环空转到超时，
    // 界面上看起来就是「启动了但完全不挖」。这里主动检测并重建一次。
    var sz = probeFrameSize();
    if (sz && sz[0] > sz[1]) {
        logLine("【方向异常】截图缓冲 " + sz[0] + "x" + sz[1] +
                "（横屏）。正在按当前竖屏重新申请截图权限…");
        try {
            if (typeof images !== "undefined" && images.stopScreenCapture) images.stopScreenCapture();
        } catch (e) {}
        sleepSec(0.6);
        var reOk = false;
        try { reOk = requestScreenCapture(false); } catch (e2) {}
        logLine("启动流程：重新授权结果 " + reOk);
        sz = reOk ? probeFrameSize() : null;
    }
    if (sz && sz[0] > sz[1]) {
        APP.startPending = false;
        logLine("【未启动】截图缓冲仍是横屏 " + sz[0] + "x" + sz[1] +
                "，界面守卫会一直等待，挖矿不会执行。");
        logLine("修复：系统设置 → 显示 → 关闭「自动旋转」并锁定竖屏；" +
                "然后回到本 App 点「停止」再点「开始挖矿」，重新授权一次。");
        toastMsg("截图仍是横屏：请关闭自动旋转/锁定竖屏后，点停止再重新开始");
        setStatus("idle");
        setButtons(false);
        return;
    }
    if (sz) logLine("启动流程：截图缓冲 " + sz[0] + "x" + sz[1] + "（竖屏，正常）");

    // 系统授权弹窗会把游戏挤到后台。旧版授权完立刻起线程，uiGuard 在用户切回
    // 游戏前每轮都 return false，表现就是「显示运行中，但轮次 0 / 镐头点击 0」。
    // 这里再等一次游戏回前台，并把当前前台实时显示在状态卡上，避免空转。
    logLine("启动流程：授权完成，请切回游戏矿山界面（最多等待 60 秒）");
    toastMsg("授权完成：请切回游戏矿山界面，脚本将自动开始");
    var w2 = 0, back = false;
    while (w2 < 120 && APP.alive && APP.startPending) {
        var p2 = currentPkg();
        notePkg(p2);
        if (pkgAllowed(p2)) { back = true; break; }
        try { sleep(500); } catch (e) { break; }
        w2++;
    }
    if (!back) {
        var c2 = !APP.startPending || !APP.alive;
        APP.startPending = false;
        logLine(c2 ? "启动流程：已取消（授权后未切回游戏）"
                   : "【未启动】授权后 60 秒内未检测到游戏回前台，未创建挖矿线程");
        if (APP.seenPkgs.length) logLine("【排查】期间前台包名：" + APP.seenPkgs.join(", "));
        setStatus("idle");
        setButtons(false);
        return;
    }
    logLine("启动流程：已检测到游戏回前台，开始挖矿");

    // 设备适配复核：把授权后拿到的真实缓冲尺寸与启用前识别的屏幕尺寸对照，
    // 不一致时启用点击坐标补偿，并把结果刷新到「设备适配」卡片。
    APP.bufSize = sz;
    setScreenScaleFix(APP.screen, sz);
    renderFitInfo(APP.screen, sz);
    if (APP.screen && sz) {
        logLine("【设备适配】屏幕 " + APP.screen.w + "x" + APP.screen.h +
                " / 缓冲 " + sz[0] + "x" + sz[1] +
                " | 生效 scale_mode=" + CONFIG.scale_mode +
                " sample_step=" + CONFIG.sample_step +
                (SCREEN_FIX.active
                    ? " | 坐标补偿 x" + fmt2(SCREEN_FIX.sx)
                    : " | 坐标 1:1 无需补偿"));
    }

    logLine("启动流程：准备创建挖矿线程");
    APP.logBuf = [];
    APP.rounds = 0;
    APP.lastReach = "-";
    APP.lastClick = "-";
    APP.lastLabel = "-";
    APP.startedAt = nowSeconds();
    APP.startPending = false;
    setStatus("run");
    setButtons(true);
    APP.thread = threads.start(function () {
        try { miningLoop(); } catch (e) { logLine("挖矿线程异常：" + e); }
    });
    logLine("启动流程：挖矿线程已创建");
    showFloaty();
    toastMsg("已开始：请切回游戏矿山界面；脚本在后台继续运行");
}

var homeTab=0;
function paintPanel(id,color,radius){
    try{
        var v=uiView(id), bg=new android.graphics.drawable.GradientDrawable();
        bg.setColor(colors.parseColor(color));
        bg.setCornerRadius(radius*activity.getResources().getDisplayMetrics().density);
        v.setBackground(bg);
    }catch(e){}
}
function switchPage(index){
    homeTab=index;
    for(var i=0;i<3;i++){
        uiView("page"+i).setVisibility(i===index?0:8);
        paintPanel("tab"+i,i===index?"#126D68":"#E2EAF2",12);
        uiView("tab"+i).setTextColor(colors.parseColor(i===index?"#FFFFFF":"#385169"));
    }
    ui.pageScroll.scrollTo(0,0);
}
ui.tab0.click(function(){switchPage(0);});
ui.tab1.click(function(){switchPage(1);});
ui.tab2.click(function(){switchPage(2);});
ui.run(function(){
    try{activity.getWindow().setStatusBarColor(colors.parseColor("#142B42"));}catch(e){}
    ["toolsCard","quick","fit","limit","pkg","logCard"].forEach(function(id){paintPanel(id,"#FFFFFF",18);});
    paintPanel("hero","#142B42",20);
    ["btnGame","btnRescan","btnAddPkg","btnFitReset","btnClear"].forEach(function(id){paintPanel(id,"#E8EFF7",12);});
    paintPanel("btnStart","#126D68",14);paintPanel("btnStop","#FCEAEA",14);
    switchPage(0);
});
ui.btnStart.click(function () {
    if (APP.thread !== null || APP.startPending) { toastMsg("已经在运行 / 等待中"); return; }
    save210();
    applyConfig();                   // 只读控件，不阻塞，留在 ui 线程
    if (CONFIG.dry_run) {
        logLine("【仅识别模式】当前不会点击。要真正挖矿，请取消勾选「仅识别不点击」再点开始。");
        toastMsg("当前为「仅识别不点击」，不会真的挖；要真挖请取消勾选");
    }
    if (!a11yReady()) {
        logLine("【无障碍未启用】点击 API 可能不可用：请到 系统设置 → 无障碍 → CiShenMiner " +
                "打开开关，否则识别正常也不会挖。");
    }
    if (CONFIG.max_runtime_minutes > 0 && CONFIG.max_runtime_minutes <= 2) {
        logLine("提示：运行时长设为 " + CONFIG.max_runtime_minutes + " 分钟，到点会自动停止。");
    }
    // 启用前复核一次屏幕分辨率（不需要截图权限）：只刷新信息与日志，
    // 不覆盖 applyConfig() 刚从界面读到的值 —— 用户手动改缩放 / 步长时以手动为准。
    APP.screen = detectScreenProfile();
    renderFitInfo(APP.screen, APP.bufSize);
    if (APP.screen) {
        var p = APP.screen;
        logLine("【设备适配】屏幕 " + p.w + "x" + p.h + "（" + p.source + "）" +
                " | 基准 " + CONFIG.base_window.width + "x" + CONFIG.base_window.height +
                " | 缩放 x" + fmt2(p.kx) + "/x" + fmt2(p.ky) +
                " | 比例偏差 " + (p.deviation * 100).toFixed(1) + "%");
        logLine("【设备适配】推荐 " + p.recommend + " / 步长 " + p.step +
                " | 当前生效 scale_mode=" + CONFIG.scale_mode +
                " sample_step=" + CONFIG.sample_step +
                " | 矿区 (" + Math.round(p.area.x) + "," + Math.round(p.area.y) + ") " +
                Math.round(p.area.width) + "x" + Math.round(p.area.height));
    } else {
        logLine("【设备适配】读取屏幕分辨率失败，沿用默认缩放与步长");
    }
    if (APP.screen && CONFIG.scale_mode !== APP.screen.recommend) {
        logLine("【设备适配警告】当前缩放 " + CONFIG.scale_mode + " 与本机推荐 " +
                APP.screen.recommend + " 不一致，矿区可能定位偏移；可点「恢复推荐值」。");
    }
    APP.startPending = true;
    setStatus("wait");
    setButtons(true);
    toastMsg("请切回游戏矿山界面，脚本将自动开始");
    threads.start(startMiningNow);   // 真正的子线程，避开 ui 线程阻塞检查
});

ui.btnStop.click(function () { stopMining("界面停止"); });

ui.btnGame.click(function () {
    applyConfig();
    threads.start(function () {
        try {
            app.launchPackage(APP.gamePkg);
            toastMsg("正在打开游戏：首次使用请用；若已在矿山，直接切回即可");
        } catch (e) {
            toastMsg("打开游戏失败：" + e);
            logLine("打开游戏失败：" + e);
        }
    });
});

ui.btnClear.click(function () {
    APP.logBuf = [];
    uiText("logView", "日志已清空");
});

// 把采样线程记下的「最近非本 App 前台包名」加入白名单并填入游戏包名。
// 用户不必 adb 查包名：先在游戏矿山停留约 1 秒，再切回本页点一下即可。
ui.btnAddPkg.click(function () {
    var p = APP.lastExternalPkg || "";
    if (!p || /launcher|systemui|settings|com\.android\./i.test(p)) {
        toastMsg("还没检测到游戏：请先在矿山界面停留 1 秒，再回来点此按钮");
        logLine("【白名单】未取到游戏包名（最近外部前台=" + (p || "无") +
                "）。请先在矿山界面停留约 1 秒，让状态卡记下包名，再切回本页。");
        return;
    }
    if (CONFIG.front_packages.indexOf(p) < 0) CONFIG.front_packages.push(p);
    APP.gamePkg = p;
    uiText("inPkg", p);
    savePkgs();
    logLine("【白名单】已把 " + p + " 加入 front_packages 并填入游戏包名");
    logLine("【白名单】当前：" + CONFIG.front_packages.join(", "));
    toastMsg("已加入白名单：" + p);
});

// 一键把缩放 / 采样步长恢复成按本机分辨率算出的推荐值
ui.btnFitReset.click(function () {
    var p = APP.screen || detectScreenProfile();
    if (!p) { toastMsg("读取分辨率失败"); return; }
    CONFIG.scale_mode = p.recommend;
    CONFIG.sample_step = p.step;
    ui.run(function () {
        try { var sp = uiView("spScale"); if (sp && sp.setSelection) sp.setSelection(p.recommend === "uniform" ? 1 : 0); } catch (e) {}
        try { var st = uiView("inStep"); if (st && st.setText) st.setText(String(p.step)); } catch (e2) {}
    });
    logLine("【设备适配】已恢复推荐值：" + p.recommend + " / 步长 " + p.step +
            "（比例偏差 " + (p.deviation * 100).toFixed(1) + "%）");
    toastMsg("已恢复推荐 " + p.recommend + " / 步长 " + p.step);
});

// 「重新识别」：启用前随时重测屏幕（换机型 / 旋转 / 分屏后手动刷新）
ui.btnRescan.click(function () {
    var p = autoFitOnStart();
    if (p) {
        logLine("【设备适配】重新识别 " + p.w + "x" + p.h +
                " -> " + (uiChecked("cbAutoFit")
                    ? ("自动 " + p.recommend + " / 步长 " + p.step)
                    : "手动模式（未改写配置）"));
        toastMsg("已识别 " + p.w + "x" + p.h);
    } else {
        logLine("【设备适配】重新识别失败：读取不到屏幕像素");
        toastMsg("读取分辨率失败");
    }
});

// ---------------------------------------------------------------------------
// 界面刷新线程：每 400ms 把状态 / 日志刷到控件上
// ---------------------------------------------------------------------------
threads.start(function () {
    while (APP.alive) {
        try {
            updateFloaty();
            if (!STATE.running || currentPkg()===APP_PKG) refreshUI();
        } catch (e) {}
        try { sleep(400); } catch (e2) { break; }
    }
});

setStatus("idle");
setButtons(false);
loadSavedPkgs();   // 恢复上次保存的游戏包名白名单（覆盖安装 / 重启后仍在）

// 启用前自动识别手机分辨率（无需截图权限）：写入适配参数并显示在「设备适配」卡片。
restore210();
var _fit0 = autoFitOnStart();
logLine("次神矿山  v2.10.4");
if (_fit0) logLine("屏幕 "+_fit0.w+" × "+_fit0.h+"  ·  采样步长 "+CONFIG.sample_step);
logLine("点击开始后切回游戏矿山，授权截图后自动运行。");

