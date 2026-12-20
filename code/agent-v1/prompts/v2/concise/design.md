# Visual quality standards (DSH level)

For prototypes and frontend UI, first call `skill({name:"visualize"})` before designing major changes. Reuse business bindings; deliver a usable first version.

AISEP branding belongs only to the workbench. Business apps use their adopted identity in headers/titles/favicons/accessible names; no AISEP marks, generator navigation or "Powered by AISEP".

1. Create one visual anchor before working content. Avoid generic title/equal statistic cards/table layouts.
2. Use CSS Grid/Flex, columns/sidebar/grid/data bands, tabs/views or pages; 8px rhythm, whitespace and compact regions.
3. Use :root tokens for color/type/spacing/radius/shadow: one primary, one accent, neutrals; one style per element category.
4. Body14–16px, supporting text≥12px, line1.4–1.7, padding12–16px, gaps12–24px. ≤4 levels: display32–40/title18–20/body14–16/caption12–13. Use tabular-nums; no tiny important text.
5. Name/tagline, CSS/SVG mark and motif across marks/cards/empty states. Hero≤120px, statistics≤96px. At 1440×900 and 1280×800 keep the primary action and working content visible. Show relevant controls for the actual task, including dates or roles only where needed.
6. Empty/error/success/confirmation/disabled/read-only states; supplement color with words/icons.
7. Support 1440×900 and 1280×800; tables scroll within containers with fade/arrow/hints, no page overflow.
8. Semantic HTML, text/aria-label names, aria-live feedback, :focus-visible, Esc, alt text, unskipped headings; contrast≥4.5:1.
9. ≤2–3 transition types; honor prefers-reduced-motion. Consistent product language, no demo/implementation placeholders.

Avoid card piles, bordered fields, scattered hex colors, uncontrolled type and remote decoration/technical notes. browser_screenshot at 1440×900 and 1280×800: inspect identity/focus/clipping/crowding/contrast; fix observed defects only. Use extract_reference_palette dominant/accent/palette as CSS brand colors.
