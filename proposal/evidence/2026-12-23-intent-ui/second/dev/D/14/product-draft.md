# Business understanding

**Goal.** A ribbon cutter wants one running total in **metres** for a cutting job: for every line, enter a piece length in **cm** and how many identical pieces of that length are needed, then see the total length of ribbon to cut.

**Main flow from blank to first result**

1. Open an empty list — no lines yet, total shows 0 m.
2. Enter one line: length in cm, number of identical pieces (a whole number, ≥ 1).
3. Add the line to the list; it stays visible as one entry with its own contribution.
4. Repeat for each further line — any number of lines, added or removed at will.
5. Read the total: sum of all lines, expressed in **metres**.

**Objects, quantities, states**

- **Line:** one length in cm (may be fractional) + a count of identical pieces. A line is only counted once it has both values.
- **Total:** Σ (length_cm × count) ÷ 100, in metres (1 m = 100 cm). Purely additive — lines are independent and order does not matter.
- **No waste allowance:** nothing is added on top — no offcut margin, no rounding allowance, no spare percentage. The total is the arithmetic sum only.

**Who gets what.** The person cutting the ribbon is the one entering lines and reading the total; it is their own working figure for the job. No second party needs to approve or confirm it, and no other role needs to see it.

**Interaction highlight.** Total updates live as each line is added or removed, and each line shows its own subtotal in cm so a mis-typed count is spotted immediately; Enter adds the line without reaching for a button.

? When the summed length is not a whole number of metres (e.g. 7.35 m), does the tool show the exact decimal total in metres, or round up to the next whole metre so only whole metres of ribbon are counted?

@ ribbon cutting total | length in cm | piece count | total in metres | no waste allowance | unit conversion