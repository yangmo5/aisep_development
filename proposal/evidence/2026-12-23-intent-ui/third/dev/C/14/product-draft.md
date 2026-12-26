## Business understanding

**What the user wants to accomplish:** Calculate the total ribbon length needed across all line items, in metres, with no waste allowance added.

**Flow from blank to first result**
1. Enter a line item with its ribbon length in centimetres and the number of identical pieces required.
2. Add further line items as needed. Each line contributes `length_cm × pieces`.
3. The system sums all line items and converts the total to metres: `total_m = Σ(length_cm × pieces) / 100`.
4. The user receives the total ribbon length in metres. No extra length is added for waste.

**Rules**
- Length is entered in cm; piece count is the number of identical pieces on that line.
- 1 m = 100 cm, so the total is exact to 0.01 m.
- “No waste allowance” means the result is the calculated requirement only.

**Interaction highlight:** Add or remove line items while the total in metres updates immediately, with each line showing its own metre contribution.

@ ribbon cutting|line items|length in cm|piece count|total metres|no waste allowance