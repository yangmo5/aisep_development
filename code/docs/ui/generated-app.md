# Desktop application design

Implement the adopted business task for a desktop browser with mouse and keyboard. Use the application’s own name and navigation. Keep generator controls, project chat, specification views and engineering reports outside the application. Respect the language contract and preserve source text, names, business values and units.

- Put the most frequent action next to its data. Use `button.primary` to emphasize the current main action and keep secondary actions near their objects. Show the useful working area at 1440×900 and 1280×800. In an empty list, offer the first allowed action. Only add controls, filters, metrics and roles supported by the adopted input.
- Fit the available content width. Check the embedded panel at 480 and 760 pixels and the independent window at 1440 pixels. Lead with each role's main task. Readers and operators doing the same task can share the same structure, with data and actions scoped to each identity. Keep repeated actions in place as values update. At a terminal state, keep final values and the next available action visible, and move focus to a related control or result if its current target disappears. Put feedback beside its object and omit unused result placeholders.
- Use `design-tokens.json` in this directory for shared colors, typography and spacing. Keep body text legible, controls labelled and focus visible. Give pointer actions a keyboard equivalent. Contain horizontal scrolling within dense tables and graphs.
- Use the real service response to show success, denial, pending review or failure. Preserve input on recoverable errors and explain how to retry. A rejected operation must leave stored state unchanged. Never invent an approval, substitute a default for a missing business fact, or label sample data as a live result.
- Preserve the adopted query scope, column order, displayed precision and rounding decision. Keep source values intact when adding a derived column. Verify the received bytes of a download and the actual destination of a title link. Check numeric storage after reload and after restarting the same database. Local trial records, browser-only media and prototype exports stay separate from the delivered application.
- Treat unimplemented effects and missing independent observations as pending work. The built-in desktop checker currently covers matching single-table templates with CSV, URL navigation, numeric precision, percentage prices, color previews, Markdown previews, card flips, offline coordinates and edited SRT downloads. Keep card backs hidden until activated. Reflect unsaved edits in previews and bind map markers to the selected record. Audio playback is still limited to the trial. A different implementation needs its own independent verification. A browser check cannot record a human approval.
- Check the affected task from its starting state through an observable result. Include rejection and refresh where relevant. Follow the task’s execution limits. The host runs browser verification and reports delivery evidence.

## UI generation input

`uiPrompt` combines desktop visual guidance with AISEP’s runtime rules. `viewBindings(contract)` supplies literal API calls for the adopted contract. A page uses real capabilities and queries for the active identity. The display language follows the user's explicit request, then the original request on the first turn or the existing interface on later turns. Visible labels and `html.lang` follow the same convention. Studio continues to handle translation through its existing project language controls.

Put application CSS in the document head’s `<style>` block so the host can authorize it. Change visual state with classes or data attributes. Inline `style` attributes and dynamically inserted stylesheets do not have the host's authorization.

`uiCompositionGuidance` reaches both a directly authored first page and the separate UI generation stage. Choose the composition per task. For new pages or a region the user asks to rearrange, the following classes provide optional, low-priority styles.

- Use `main.aisep-sheet` for repeated entry or handling records. Use one main heading and distinguish the form from the records with moderate spacing and a light divider. In `.aisep-entry-grid`, wrap the label and input in a direct `.aisep-field` child. Add `.aisep-grow` to that child for the main text field. Let short fields and actions fit their content and keep single-line controls aligned when the row wraps.
- Use semantic columns when people compare the same fields across records or act on individual multi-field records. Put `table.aisep-records` inside a keyboard-accessible `.aisep-scroll` container. Use `thead` and `th scope="col"`. Apply `.aisep-number` to numeric column headers and cells, and use a `.tag` with visible text in `td.aisep-state`. Keep actions in the relevant row and allow long values to wrap. For a single column of text, use a list. For a few frequently updated values, use the available height for the values and their controls.

Revisions start from the last successful HTML. Apply layout changes to the requested region or the part that must adapt to changed bindings. Keep the adopted palette, unaffected layout and behavior, and prefer a uniquely anchored local edit. These classes travel with the generated HTML in Studio and the standalone package.

The optional `design.direction` accepts any subset of `focus`, `action`, `result` and `tone`. Use brief notes for what the user needs to notice, the key action, the observable business outcome and the visual character. Existing `goal`, `tasks`, `flow`, `layout` and `visual` briefs still work. Give the application a human-facing title from the user's words or `labels` where available.

Each `design.flow` item describes an allowed action or a conditional outcome and references one actual interface. Present alternatives together. Include a sequence only when the contract requires that order. Keep values that define a business boundary and leave out incidental people, sides and values from test examples.

`viewDirection({ contract, design, labels })` produces the following JSON-serializable value for `data.direction`.

```ts
type ViewDirection = {
  business?: { focus?: string; action?: string; result?: string; tone?: string };
  visibility?: { currentRoleRead?: true; otherRoleRead?: true };
  checks: string[];
  practices: { id: string; use: string }[];
};
```

`business` comes from the supplied `design.direction`. The four notes guide the composition and may be omitted individually or together. `visibility` reports whether a query for a command’s target or affected entity projects `_id` for an executing role or another role, respectively. These are candidate routes across the contract. Live `caps` and the current identity’s query results still decide whether any specific row and field can be shown. A write receipt may be the only visible result for its author. When a different identity opens the page, that identity gets its own read results. `checks` lists a small set of page observations. Up to three selected practices carry only an identifier and a short instruction.

## Source and applicability

`uiVisualGuidance` adapts the OpenAI advice on work-oriented screens, compact typography, context-appropriate controls, useful copy and visual checks. It uses local styling and a desktop panel. The OpenAI guide is identified by its official page and the article by its publication on March 20, 2026. [Frontend prompt instructions](https://developers.openai.com/api/docs/guides/frontend-prompt) · [Designing delightful frontends with GPT-5.4](https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5-4)

The contract-dependent practices below are maintained by AISEP with the repository revision of this page and `view-design.mjs`.

| Practice | Applies when | Reason | Exception |
| --- | --- | --- | --- |
| `role-handoff` | A write can affect a record that has a read path for a different role and none for the acting role | The author sees a receipt, and the receiving role can verify its own results | Check the runtime readback for the active identity before choosing between a receipt and a record |
| `first-entry` | An insert without a target has a matching query that can identify the new row and return business fields to the writer's role | Preserves orientation when the empty workspace gains its first record | When a query returns no visible row, keep the current role's actual feedback |
| `state-feedback` | An update sets an enum field that an executing role’s query can read for that record | A visible named stage makes an outcome legible without relying on color | A categorization field can simply show its value |
| `record-action` | A target and its identifying display fields can be read by an executing role | Users can identify the record beside its action | If the action needs more input, use a labeled form next to its record |

## Matched prompt comparison

Freeze the contract, old design fields, display labels, identity, data, viewport, common CSS, model parameters, retry budget and browser checks. Build `direction` once from the full design. Pass a common `design` object without its nested `direction` field so business direction can vary independently.

| Arm | UI instruction and direction |
| --- | --- |
| A · Legacy | Use the frozen old UI instruction and omit `data.direction` |
| B · OpenAI adaptation | Use the same baseline bindings and replace its visual prose with `uiVisualGuidance`. Omit `data.direction` |
| C · Current | Use the current `uiPrompt` and pass the result of `viewDirection` as `data.direction` |

To measure the business direction on its own, compare C with and without `data.direction.business`, keeping `visibility`, `checks` and `practices` identical. For a visual comparison across languages, give all three arms the same display-language rule and identify A as the legacy visual baseline. Record the language difference separately when comparing prompts frozen exactly as shipped.
