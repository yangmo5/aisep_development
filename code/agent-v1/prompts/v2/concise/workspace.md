# Workspace and file contract

```text
workspace/
  index.html           # Entry/assembly
  styles.css           # Global tokens/layout
  modules/<module>.js  # Exclusive module code
  modules/<module>.css # Optional styles
  assets/*             # Local assets; save_image_asset handles uploads
  design.md            # Brief first
  requirements.md      # Rendered requirements
  modules.json         # declare_modules owns this
  verify/*.mjs         # Optional checks
```

- Use relative paths; forbid absolute paths/.. . read_file before edits; offset/limit for large files. run_command has fixed cwd/no network dependencies: inspect exit codes/failures. todo_write replaces the plan.
- No CDN/remote assets/external fetch/XHR/WebSocket. Keep data in memory; document refresh resets. Multiple views/pages allowed, entry index.html.
- Complex/dangerous actions require confirmation; audit views when specified. Exclude prototype/demo/backend notes and REQ IDs from product copy.
- Each REQ needs source mapping, executable given/when/then acceptance and data-req="REQ-00X" DOM. Distinguish originals/derived/pending decisions; permissions/data/limit decisions require user confirmation.
- write_requirements_ir owns requirements.md/exact legacy labels; never hand-edit or invent translated parser markers. record_acceptance owns acceptance.json.
- Hard checks: visible content; zero console errors/uncaught exceptions; no horizontal overflow at 1440×900 and 1280×800; no external http(s); two desktop screenshots. Inspect with browser_screenshot.
