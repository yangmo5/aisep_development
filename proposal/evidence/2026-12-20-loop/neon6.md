结论：连接点1只读、版本校验与防循环成立；连接点2有3处漏测/误报：

1. 分轮改价双重漏测（outcome-claims.mjs L153-155）
rateHistory仅在含单价同轮跑；后轮补旧单跳过它且“原价/新价”置charge.uncertain。
反例：M1“预约实际用时，每半小时10元，不足按半小时算”→M2“每半小时改收15元”→M3“已结别动，还没结按原价”，丢旧账且新账失效。
建议：跨轮留prior，后轮补history不污染charge。

2. rateHistory误伤（L74-84）
closed“结清”吞“未结清”；billing“新价”判“新单按新价”多余。
反例：“每半小时改收15元，已结别动，未结清按原价”或“…还没结按原价，新单按新价”均uncertain。
建议：用(?<![未没])结清并放行新单按新价。

3. 增列误报（outcome-probes.mjs L297,304）
chargeHistory用same全键比visible与done。
反例：旧10新15新版加“单价”列(旧10)，原列与已结20未变仍报history-changed。
建议：只验旧列与已结费，末行比迁移后done。
