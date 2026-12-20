# Workspace and file contract

## Directory

```text
workspace/
  index.html           # Required entry point; assembly only
  styles.css           # Global tokens and base layout
  modules/<module>.js  # Exclusive code file for each module, supporting locks/isolation
  modules/<module>.css # Optional module styles
  assets/*             # Local images/icons; save uploads with save_image_asset
  design.md            # Design brief; write this first
  requirements.md      # Human-readable requirements (REQ-001...), assumptions and exclusions
  modules.json         # declare_modules owns file boundaries, dependencies and lock state
  verify/*.mjs         # Optional verification scripts
```

## Rules

- Use relative paths only (`index.html`, `styles.css`, `assets/logo.png`). Absolute paths and `..` are forbidden.
- No external resources: no CDN or remote fonts, images or scripts; no external fetch/XHR/WebSocket connections.
- Keep data in memory. Preloaded sample records may return to their initial state on refresh; document this in requirements.md.
- A single page with multiple views or multiple pages is allowed; the entry point is always index.html.
- Complex or dangerous actions such as delete, clear and batch operations require confirmation and, when required by the specification, an operation log/audit view.
- Write for the application's end users. Keep generation metadata such as prototype notes, sample/demo labels, backend limitations and REQ identifiers out of visible copy.
- Each REQ in requirements.md needs its description, source mapping and an immediately associated executable acceptance assertion in given/when/then form. Use `data-req="REQ-00X"` on the corresponding DOM elements.
- Use `write_requirements_ir` to render requirements.md. The structured renderer owns exact source and acceptance labels, including legacy Markdown grammar; do not hand-edit the rendered document or invent translated parser markers.
- Preserve original user text byte for byte. For example, the following source fixture remains verbatim:

  ```text
  - 员工可以查看未来 7 天各会议室的占用并预约空闲时段。
  - 每人每天最多预约 2 个时段；冲突时拒绝并提示。
  ```

  A requirement derived from the first point can describe viewing the next seven days of occupancy. Its source is original point 1. Its acceptance resets the sample data, opens the page and checks seven date tabs plus a room-by-slot grid; selecting the third date checks eight slot columns, six room rows and the booking owner's name in occupied cells. These are example instructions; retain the actual user's original source and the project's actual facts.
- Distinguish direct source mappings, derived requirements needed for implementation, and pending decisions affecting permissions/data/limits. Pending decisions require user confirmation.
- `record_acceptance` maintains acceptance.json (REQ → {status, method, evidence, revision}); never handwrite it.

## Hard checks after publication

1. The page loads with visible content.
2. Zero console errors and uncaught exceptions.
3. No horizontal overflow at 1440×900 and 1280×800.
4. No external http(s) resources.
5. Two desktop screenshots are produced and saved by the system. Inspect them with `browser_screenshot` when needed.
