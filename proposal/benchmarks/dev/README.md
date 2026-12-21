# G 系列泛化与稳定性评测 · 开发集

本目录存放 **G0 开发集 v1**（[2026-12-21-dev-v1.json](2026-12-21-dev-v1.json)），共 12 道题（`D01`–`D12`），按 [泛化评测题库简报](../../plans/2026-12-21-generalization-benchmark-brief.md) 覆盖 A–F 六类，每类 1 道首句明确题、1 道首句模糊需追问题。

## 运行 G2 基线评测

在仓库根目录执行（输出目录必须为空且位于本目录之外）：

```powershell
node code/kernel/ladder/bench.mjs --set proposal/benchmarks/dev --runs 3 --out proposal/evidence/2026-12-21-G2/live
```

## 约束

- 禁止将本目录中的领域名词、字段、阈值或规则硬编码进 `code/kernel/`。
- **留出集**保存在仓库之外，不得放入本目录或交给开发模型审阅，仅在开发集达到 G3 目标后运行一次。
- 本开发集所有改口（`change`）均在同一实体表结构内调整业务规则、权限、可见性或计算公式，避免触发试用表清空（`LAYOUT_RESET`）。
