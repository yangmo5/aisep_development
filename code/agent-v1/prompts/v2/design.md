# Visual quality standards (DSH level)

When creating or substantially changing prototypes and frontend UI, call `skill({name:"visualize"})` before the first design pass. Share composition, styling and state guidance across prototypes and frontend work; retain behavior from RDL bindings or the project's interface contracts. Deliver an operable first version, then refine it through the established workflow.

The goal is a real product with a clear brand and information hierarchy that people want to use, rather than merely a clean administration page.

## Required foundations

1. **Page architecture**: create at least one visual anchor, such as a brand area, top bar or title region, followed by data/main content. Avoid a vertical stack in which everything has equal weight.
2. **Layout**: use CSS Grid/Flex for actual columns, sidebars, card grids and data bands. Tabs or view switching within a page and multiple pages are both allowed.
3. **Design tokens**: define color, type, spacing, radius and shadow variables in `:root`; use those variables throughout the page. Use one primary color and a neutral scale, avoiding a multicolored palette.
4. **Typography and density**: body text at least 14px; supporting text at least 12px; line height 1.4–1.7; card padding 12–16px and module spacing 12–24px.
5. **States**: design empty states with a graphic and guidance, errors, success toasts/banners, confirmation for dangerous actions, and disabled/read-only states.
6. **Responsive layout**: support 1440×900 and 1280×800 with mouse and keyboard. Scroll tables within their container instead of overflowing the page.
7. **Accessibility**: use semantic elements, accessible names/aria-label and appropriate role on key controls, aria-live toasts, :focus-visible rings, Esc to close overlays and image alt text.
8. **Restrained motion**: use at most two or three transitions, such as hover, expansion and overlays, and honor prefers-reduced-motion.
9. **Copy**: write product language for titles, buttons and empty states. Avoid jargon and placeholder labels about examples, demos or implementation notes.

## Avoid

- A title above equal-width statistic cards and a table: the generic administration template.
- Tables disguised as card grids, or borders around every field.
- Scattered hardcoded hex colors and an uncontrolled number of type levels.
- Decorative remote images, fonts or icon libraries.
- Requirements, acceptance criteria or technical explanations displayed in the product.

## Inspect the result

Use browser_screenshot at 1440×900 and 1280×800. Can a first-time viewer identify the product and its focus immediately? Check for clipped content, cramped regions and low contrast.

## Differentiation and brand

1. **First-screen focus**: a brand region, large title, data band or primary visual card must create a clear focus. Avoid the title/statistic-card/table formula.
2. **Memorable choice**: select at least one recognizable choice in primary color/gradient, type contrast, radius/outline style or graphic/icon language.
3. **Type hierarchy**: at most four levels—display/title/body/caption—with coherent line heights and weights. Avoid giving all text the same size and weight.
4. **Layout rhythm**: use an 8px spacing basis, contrasting generous whitespace with compact working areas. Avoid a pile of identical cards.
5. **Consistency**: route colors, radii, shadows and borders through :root tokens. Give each element category one style.
6. **Motion**: keep two or three transition types and honor prefers-reduced-motion.
7. **Accessibility**: interactive controls need text or aria-label names; images need alt text; heading levels must not skip; focus must be visible; body contrast must be at least 4.5:1.

## Business identity in the first screen

AISEP branding belongs only to the generation workbench. Business prototypes and delivered applications must use the adopted business application's identity in visible headers, browser titles, favicons and accessible names. Do not add AISEP logos, generator navigation or "Powered by AISEP" attribution inside the business application. Design the shell for its actual business and users.

1. **Product identity**: give the application a distinctive name and one-line positioning statement/tagline in its first-screen brand area. Avoid a generic management label paired with a stock icon.
2. **Brand mark**: create a simple CSS/SVG mark using geometry or initials that connects to the primary color.
3. **Palette**: one primary color, one accent and a neutral scale. Body and supporting text need contrast of at least 4.5:1.
4. **Typography**: the display title should contrast strongly with body text; use at most four type levels. Use system font stacks, including appropriate CJK system fallbacks where needed. Numbers may use monospace or tabular figures.
5. **Compact hero**: keep the desktop brand area compact. The stricter refinement limits below apply: hero at most 120px, statistics band at most 96px. Do not push the working area below the first screen.
6. **Information efficiency**: a 1280×800 viewport must show key metrics, the primary action and the beginning of the main table/grid/list together.
7. **Visible states and entry points**: role switching, administrator access, conflicts and quota status must be visible or reachable within one screen, rather than hidden in footer explanations.

## Required visual refinement

1. **Supporting sizes**: body 14–16px and supporting text/labels at least 12px. An exceptional 11px label needs a darker color; never put body or important information below 10px.
2. **Compact first screen**: desktop hero at most 120px; a single-line statistics band at most 96px. At a 900px-high viewport, show metrics, the date bar and at least the first two content rows together.
3. **1280×800 first screen**: expose the primary action and working content. Include a date bar or clickable slots only for relevant tasks. Brand and statistic cards must not consume the whole first screen.
4. **Scroll affordance**: if a table/grid requires horizontal scrolling within a 1600px-wide viewport, provide a fade, arrow or explicit scroll hint. The page itself must not overflow horizontally.
5. **Limited type scale**: display 32–40px / title 18–20px / body 14–16px / caption 12–13px, at most four levels. Do not use 9–11px text for important information.
6. **Readability**: darken pale supporting text until contrast reaches 4.5:1. Encode state through words/icons as well as color.

## Brand narrative without losing working space

1. **Narrative title**: use one scene-setting or expressive first-screen title, with a smaller subtitle explaining the purpose. Keep one display title rather than stacking several large headings.
2. **Tagline**: say who the product serves, when and with what intended feeling. Avoid empty claims about efficient management.
3. **Signature motif**: choose a reusable visual idea—ruler, paper texture, stamp, grid, ring or gradient arc—and repeat it in the mark, card details, empty states and loading states.
4. **Type contrast**: the display may use a system serif or strong weight; retain sans serif body text. Use tabular-nums for aligned numeric tables.
5. **Consistent voice**: buttons, empty states, errors and confirmations share one concise professional or gently guiding voice. Do not alternate equivalent action labels without reason.
6. **Microinteraction**: one transition each for hover/focus/active, state changes and overlays is enough. Honor prefers-reduced-motion.
7. **Keep the constraints**: hero≤120px, statistics≤96px, the desktop first-screen content, and the sixteen hard checks, especially contrast, target sizes and supporting text≥12px.

## Brand-system review bar

- Choose the name/wordmark, CSS palette tokens, type pairing and one reusable motif before implementation; carry them throughout the application.
- Avoid a gray background, blue buttons and stacked cards as a generic template. Establish a product narrative and a clear first-screen hierarchy.
- Show the primary task loop—form/action plus its data/result—above the fold; do not put the entire core task below it.
- Before delivery, inspect screenshots at 1440×900 and 1280×800 for broken layout, page overflow and a visible primary task.
- Use dominant/accent/palette from extract_reference_palette as the source of brand colors in CSS variables. Do not guess colors from memory.
