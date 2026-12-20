# Minimal Forum Requirements

**Status** — Approved for verification on December 11, 2026

V1 delivers a single-section forum. Signed-in users can start topics and post replies, moderators can hide replies, and the system administrator can grant or revoke the moderator role. V2 adds topic closure while preserving existing data. Both versions use the same three business tables.

## 1. V1 Functional Requirements

| ID | Feature | Business Rules | Acceptance Criteria |
| --- | --- | --- | --- |
| F-01 | Sign in | Users sign in with the username and password of a preconfigured account. Successful sign-in opens the topic list and displays the signed-in user's display name and role. Store passwords as salted hashes. | Valid credentials open the forum. Invalid credentials show a sign-in failure and provide no access to forum data. |
| F-02 | Sign out and access control | Signing out invalidates the current session. Forum data and actions require sign-in. The server checks the session identity and current role on every protected request. | Opening a forum page before sign-in or after sign-out prompts the user to sign in. The server rejects unauthorized requests, returns no protected data, and writes no business data. |
| F-03 | Browse topics | The list shows each topic's title, author, and creation time, with newest topics first. Break ties by ID in descending order. Selecting a title opens its detail page. | An empty forum shows a no-topics state. After two topics are published, the newer one appears first and both can be opened. |
| F-04 | Start a topic | Any signed-in user can start a topic. The title must contain 1–100 characters and the body 1–2,000 characters. Measure length in Unicode code points after trimming leading and trailing whitespace. The server takes the author from the current session and records the creation time. | A valid submission creates a topic and opens its detail page. The server rejects blank or overlong input, and the page shows the error next to the relevant field. The saved author is the signed-in user. |
| F-05 | View topic details | Show the full title and body, the author, and the creation time. Display visible replies in a flat list, with the content, author, and creation time for each reply. Sort replies by creation time in ascending order, then by ID in ascending order. Render topic titles, bodies, and replies as plain text. | The detail view shows only visible replies to that topic. Show an empty state when there are no visible replies and a not-found message when the topic does not exist. Entered text and line breaks are readable. |
| F-06 | Post a reply | Any signed-in user can reply to an existing topic. A reply must contain 1–1,000 characters, measured as in F-04. The server records the signed-in user as the author and records the submission time. | Bob replies to Alice's topic and the detail view shows Bob and the reply text. The server rejects blank or overlong replies and requests targeting a topic that does not exist. |
| F-07 | Hide a reply | Moderators and system administrators can hide any visible reply. Record the first hide time and retain the original text and author in storage. The topic detail page and its data response return only visible replies for every role. | The server rejects attempts by members to hide any reply. After a moderator or system administrator hides a reply, no role can see it after refreshing the topic. Repeating the hide action as an authorized user preserves the original hide time. |
| F-08 | View accounts and roles | A system administrator can open User Management and see the username, display name, and current role of each preconfigured account. | A system administrator sees all four accounts. Members and moderators are denied when they open User Management directly or request its account list. |
| F-09 | Grant and revoke the moderator role | Only system administrators can change a member to a moderator or change a moderator back to a member. The system administrator account's role is fixed. After a successful change, the server uses the new role on subsequent requests, including requests from existing sessions. | After an administrator grants Bob the moderator role, Bob can hide a reply without signing in again. After revocation his next hide request is rejected, and previously hidden replies remain hidden. The server rejects role changes by non-administrators and attempts to change a system administrator's role. After a refresh the displayed role and controls reflect the server's current authorization. |
| F-10 | Page states and submission feedback | Distinguish loading, empty, permission-denied, and failure states. Prevent duplicate submission of the same form while a submission is in progress. Show validation errors next to their fields and retain correctable input in topic and reply forms. Make primary actions keyboard-accessible. | An empty list is distinguishable from a load failure. A user can correct a field error and submit again. A single valid submission creates one record. A request explicitly rejected by the server leaves business data intact. |
| F-11 | Initialization and persistence | Initialize four preconfigured accounts in a new local data store, with no topics or replies. Persist account roles, topics, replies, and reply visibility in the local business data store. | Existing business data remains readable after page refresh and application restart. Repeated startup uses the existing accounts and data and preserves role changes. |

## 2. Permission Matrix

Each account has one role. Members, moderators, and system administrators can start topics and post replies. The author's identity comes from the topic's author field.

| Action | Signed Out | Member | Moderator | System Administrator |
| --- | --- | --- | --- | --- |
| Browse topics and visible replies | Denied | Allowed | Allowed | Allowed |
| Start a topic | Denied | Allowed | Allowed | Allowed |
| Reply to a topic that accepts replies | Denied | Allowed | Allowed | Allowed |
| Hide a reply | Denied | Denied | Allowed | Allowed |
| View the account list | Denied | Denied | Denied | Allowed |
| Grant or revoke the moderator role | Denied | Denied | Denied | Allowed |
| Close a topic (V2) | Denied | Own topics only | Own topics only | Own topics only |

The acceptance accounts are Alice (`alice`, member), Bob (`bob`, member), the moderator (`moderator`), and the system administrator (`admin`). Credentials are provided with the local demo environment.

## 3. Pages and Entry Points

| Page | Available To | Content and Actions |
| --- | --- | --- |
| Sign In | Signed-out users | Username, password, sign-in action, and failure feedback. |
| Topic List | All signed-in users | Current account, sign-out action, topic list, and links to topic details. Users start topics on this page. The system administrator can open User Management. |
| Topic Detail | All signed-in users | Full topic, visible replies, reply form, and a link back to the list. Moderators and system administrators can hide visible replies. V2 shows the Closed state and presents the actions and feedback defined in F-12 and F-13. |
| User Management | System administrator | Account list and current roles. Offer Grant Moderator for members and Revoke Moderator for moderators. The system administrator role is read-only. |

## 4. Data Tables

| Table | Fields | Constraints |
| --- | --- | --- |
| `users` | `id`, `username`, `display_name`, `password_hash`, `role` | `id` is the primary key. Usernames are unique. Allowed roles are `member`, `moderator`, and `admin`, corresponding to the member, moderator, and system administrator roles. |
| `topics` | `id`, `author_id`, `title`, `body`, `created_at`. V2 adds `closed_at`. | `id` is the primary key. `author_id` references `users.id`. In V2, a null `closed_at` means open and a timestamp means closed. |
| `replies` | `id`, `topic_id`, `author_id`, `body`, `created_at`, `hidden_at` | `id` is the primary key. `topic_id` references `topics.id` and `author_id` references `users.id`. A null `hidden_at` means visible and a timestamp means hidden. |

All business fields are required except `hidden_at` and V2's `closed_at`. The server records creation, hide, and closure times.

## 5. V2 Incremental Requirements

User feedback: “When a discussion is over, I want topic authors to be able to close their own topics and still be able to read the discussion afterward.”

| ID | Feature | Business Rules | Acceptance Criteria |
| --- | --- | --- | --- |
| F-12 | Close a topic | Only the topic's author can close it. An open topic displays the close action only to its author. The server saves the initial closure time. If the author repeats the request, the server returns the Closed state and preserves that time. | Alice can close a topic she started. Attempts by another member, a moderator, or a system administrator to close Alice's topic are rejected. Moderators and system administrators can close topics they started themselves. |
| F-13 | Browse closed topics and prevent new replies | A closed topic remains accessible. Its detail page identifies it as closed and shows the existing visible replies. Moderators and system administrators can continue to hide replies as defined in F-07. Once closure takes effect, the server rejects every new reply. If closure and reply submission overlap, the order of server writes determines the result. | Visible replies saved before closure can still be read. Hidden replies remain hidden. After closure, the server rejects reply submissions from the author and the system administrator as well. A user who submits from a stale page sees a topic-closed message and retains the entered text. |
| F-14 | Preserve V1 data | When the same forum data is upgraded to V2, existing topics have a null closure time. Existing accounts, roles, topics, replies, and visibility remain usable. | After upgrading V1 data, existing topics appear open and preserve reply ownership and visibility. Users can reply to existing open topics and authors can close them. |

## 6. Main Acceptance Sequence

| Case | Action | Expected Result | Related Requirements |
| --- | --- | --- | --- |
| A-01 | Alice signs in, signs out, and opens the topic list again. Also try signing in with an incorrect password. | Valid credentials open the forum. Signing out invalidates the previous session. Invalid credentials provide no access to forum data. | F-01, F-02 |
| A-02 | Alice starts a topic titled “Friday Activity Discussion.” Bob posts three replies from a separate session. Refresh, then restart the application and revisit the topic. | Authors, content, relationships, and order are correct. The records persist. | F-03 through F-06, F-11 |
| A-03 | Bob tries to hide his first reply. The preconfigured moderator hides it. Reopen the topic as each role. | Bob's request is rejected. All roles see only the remaining two replies. | F-07 |
| A-04 | The administrator opens User Management and grants Bob the moderator role. Bob hides the second reply using his existing session. The administrator revokes the role. Bob tries to hide the third reply using the same session. | Bob can hide the second reply after the grant. His attempt after revocation is rejected. The two hidden replies remain hidden and the third stays visible. | F-07 through F-09 |
| A-05 | Upgrade this data to V2. Bob, the moderator, and the system administrator each try to close Alice's topic. Then Alice closes it. | The existing topic starts open. The three requests from non-authors are rejected. Alice closes it successfully. The third reply remains visible and the server rejects new replies from every account. | F-12 through F-14 |
