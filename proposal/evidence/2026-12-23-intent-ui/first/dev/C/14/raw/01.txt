# Ribbon cut total

**What it is.** A one-screen cut-list calculator for a ribbon cutter. Each line is one cut: a length in centimetres and a count of identical pieces. The result is a single total in metres, with no waste allowance.

**Flow**
- Open to one blank row. The cutter enters the length in cm and the number of pieces; that is the only required input.
- As soon as both values are present, the total updates live. Enter adds the next row and returns focus to the length field. Delete removes a row; the last change can be undone.
- Done means the metre total is visible and copyable. Only the cutter operates it; no accounts, approvals, or handoff. The list stays editable until cleared.

**Rules**
- `total_m = Σ(length_cm × pieces) / 100`. For example, 12.5 cm × 4 = 50 cm = 0.50 m.
- Piece counts are whole numbers. A length may be a decimal in cm. Blank or zero rows contribute 0.
- No waste allowance means no percentage, trim, or roll-end allowance is added. It is not a deduction either.
- Repeated lengths stay as separate rows and are not merged; the total is the same either way.

**Interaction highlight**
The total is the largest element on screen and recalculates on every keystroke, so the cutter sees the metre result before leaving the row. Adding a row or deleting one never moves focus away from the number fields.

**Open questions**
? Should the metre total be shown to 1, 2, or 3 decimal places, or at exact precision? This changes the value the cutter orders or checks against.
? If lengths have decimals, should rounding happen once on the final total or on each line? Per-line rounding can change the final metre figure.
? Should the last list reopen after the app is closed, or is a blank start each time acceptable? This decides whether an interrupted cut list can be continued without retyping.

@ ribbon cutting | cut list | length in cm × piece count | total length in metres | no waste allowance | live total