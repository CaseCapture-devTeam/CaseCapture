# The Developer role: what to test (branch feat/staff-developer-role)

A new team role, **Developer**, for the person who fixes problems. It sees what is needed to find and fix a fault and nothing about money or accounts.

## What a Developer can do

| Page | What the Developer can do |
|---|---|
| Support inbox | Read the conversations and reply. Sees the dentist's name only: no phone, no e-mail (the e-mail shows as `d***@gmail.com`), no plan. |
| Usage & hosting | Look at every figure and the price list. Cannot change the prices (the "Edit prices" button is not there). |
| Issues | Look at everything, change a problem's status, "fixed in build" and note, download the CSV. |
| Audit log | Read it. E-mail addresses inside it are masked, phone numbers and connection addresses are left out. |
| Settings | Only the "Features" switches, read only (the switches cannot be touched). No payment numbers, no other group. |
| Users (dentists) | The list and each dentist's page, in a technical form: name, devices, a new "Technical" tab (app build per device, latest problem reports, sync figures of the last 7 days), cases, activity. No phone, no e-mail, no plan, payments, credits or notes, no buttons to change anything. Search finds names only. |

Everything else is closed: payments, plans, subscriptions, grants, deleting, the team, Finance, Marketing, messaging and WhatsApp lists, Content, Insights, Portfolios, Overview. Typing one of those addresses sends the Developer back to the Users page, and the server refuses the data as well.

Two-step login is still required before a Developer can open the console.

## How to test it (about 10 minutes, on the test site after the migration)

1. Console, Team, Add someone: pick a dentist account (or invite an e-mail), choose the role **Developer** (the line under the list says what it can do). Give the role.
2. Sign in as that person in a private window. Set up two-step login when asked.
3. The menu shows only: Users, Support inbox, Settings, Usage & hosting, Issues, Audit log.
4. Users: open a dentist. No phone or e-mail anywhere, no Plan, Payments, Credits or Notes tabs, no Actions button. Open "Technical": devices, builds, problem reports, sync numbers. Search for a dentist by e-mail: nothing is found; by name: found.
5. Support inbox: open a conversation, answer it. The dentist's header shows the name only.
6. Usage & hosting: no "Edit prices" button. Issues: open a problem, change its status, save. Audit log: e-mails look like `a***@gmail.com`.
7. Settings: only "Features", every switch greyed out.
8. In the same window, type `/admin/team`, `/admin/finance`, `/admin/requests` in the address bar: you land on Users each time.
9. Arabic: switch the language and repeat steps 3 and 4 once; the menu and the role line read in Arabic and the screens turn right to left.
10. As the owner, Team, Roles: the Developer column is there; untick "See the audit log" for the Developer and the Developer loses it on the next click; tick it again.

## Things to know

- **Database change (migration 0054).** Written assuming migration 0053 (another branch) exists. A Developer is stored as a "Viewer" account plus a small mark in a new table, because widening the role list of the `users` table would mean rebuilding it, and every other table points at it (dropping it would delete their rows). Nothing in `users` changes. The mark only counts on a Viewer account, so it can never lift a plain dentist into the console.
- Roles that already had saved permissions get what they effectively had before: the new permissions "see phone and e-mail" and "see plans and payments" go to every role that could already see dentists, the manager gets Issues, the viewer gets the two new look-only pages (Usage & hosting, Issues).
- The **viewer** role now also sees Usage & hosting and Issues (look only), as decided.
- The **manager** still does not see Usage & hosting (it stays with the owner and the Developer).
