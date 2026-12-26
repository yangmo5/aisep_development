# Practice Log — Business Understanding

## What you're getting done
You want one personal list of practice pieces. Each piece carries a name and a target length in minutes. When you've practised a piece, you tick it off. Nobody else uses the log, and nothing is shared.

## First run: from blank to first tick
1. Open the log — it starts empty.
2. Add a piece: enter a **name** and a **target in minutes**. The piece appears in the list, unticked.
3. Repeat for as many pieces as you want. Pieces are distinct by name; adding is always available.
4. Practise a piece, then **tick it off**. Its state flips from unticked to ticked; the name and target stay visible on the row.
5. The log is then in its normal working state — you can keep adding pieces or tick more.

## Objects and states
| Object | Fields | States |
|---|---|---|
| Piece | Name, target (minutes, positive whole number) | Unticked → ticked |

- **Quantity:** one target per piece; one tick state per piece. No target means no piece — both fields are required to add one.
- **Who gets what:** only you. You create pieces, you tick them, you see the result.

## Interaction highlight
Ticking is a single tap on the row itself — no confirmation step, no separate save — so marking a piece done the moment you finish practising costs nothing.

? Ticking a piece off: is it a one-off item that stays completed for good (so the list becomes a record of finished pieces), or a recurring piece whose tick means "practised today" and clears each day so the list stays a to-do?

@ piece | name | target minutes | tick off | ticked / unticked state | personal practice log | single user | daily reset vs. permanent completion