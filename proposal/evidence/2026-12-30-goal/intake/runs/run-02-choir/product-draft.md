## Business understanding

**Initial data.** Host provides musician identities and roles. The coordinator provides each rehearsal’s hours and status, plus the attendance list of musicians. Account creation and login are outside this scope.

**Actors and actions.**
- **Coordinator:** records each rehearsal’s hours and attendance, and marks the rehearsal completed or cancelled. Only the coordinator performs these actions.
- **System:** when a rehearsal is marked completed, adds that rehearsal’s hours once to each musician recorded as attending. Scheduled and cancelled rehearsals add nothing.
- **Musician:** can view only their own lifetime practice total and cannot view another musician’s total.

**Rule and formula.** A musician’s lifetime practice total = sum of hours of completed rehearsals in which that musician is recorded as attending. Cancelled rehearsals contribute 0 hours even if attendance was recorded. One rehearsal contributes to the same musician at most once; marking completion again does not add hours again. If attendance is recorded after a rehearsal is already completed, that completed rehearsal’s hours are added when the attendance is recorded. If no attendees are recorded, no musician’s total changes. Hours are measured in hours.

**Cumulative example.** Musician M attends completed Rehearsal A of 2 hours: A alone adds 2 hours, and M’s lifetime total becomes 2 hours. M also attends completed Rehearsal B of 3 hours: B alone adds 3 hours, and M’s lifetime total becomes 5 hours. If M is recorded for cancelled Rehearsal C of 4 hours, C adds 0 hours and M’s total stays 5 hours.

**Interaction highlight.** When the coordinator marks a rehearsal complete, show a confirmation listing each attendee and the hours newly credited.

? If a completed rehearsal that already credited hours is later marked cancelled, one consequence is to remove those hours from each attendee’s lifetime total; the other is to leave the credited hours because they were added at completion. The rule is not specified.
? If a completed rehearsal’s hours or attendance are later changed, one consequence is to recalculate the affected lifetime totals; the other is to keep the totals unchanged. The rule is not specified.

@ rehearsal|completion status|cancelled rehearsal|attendance|duration hours|lifetime practice total|coordinator|musician|own total visibility