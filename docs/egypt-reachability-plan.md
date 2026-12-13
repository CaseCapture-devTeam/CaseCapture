# Reaching casecapture.pro from Egypt: what is wrong, what was measured, what to choose

Written 12 October 2026 for the owner. Plain words; the decision is his.

## What is wrong

A name such as casecapture.pro points to several Cloudflare addresses. Which one a device gets depends on the "phone book" (DNS) its
network uses. Two of the addresses Cloudflare gives our domain, **188.114.96.6** and **188.114.97.6**, do not connect from most
Egyptian networks. A device that is handed one of them hangs: blank page, "Sync now" that never ends, slow loading. The server, the
code and the devices are fine; it is the road.

## Measured today from four public test points in Egypt (Telecom Egypt, Light Node, two Huawei Cloud Cairo)

| What | Result |
|---|---|
| casecapture.pro, as those points resolve it today | all 4 answered, about 0.5 s (they got the good addresses 172.67.137.188 / 104.21.54.96) |
| casecapture.pro forced onto 188.114.96.6 | **3 of 4 timed out** (Telecom Egypt and both Huawei); only Light Node connected |
| casecapture.pro forced onto 188.114.97.6 | **3 of 4 timed out**, the same three |
| casecapture.pages.dev | all 4 answered, about 0.3 s |
| Amazon CloudFront, Fastly, Bunny, Vercel, Netlify, Google, Azure, Akamai, GitHub Pages | all answered from all 4 |

Telecom Egypt is the biggest provider in the country, so this is not one bad router: a dentist on the wrong address will see a broken
product. The same was measured on 11 October from the owner's own PC and tablet.

## The choices

| Option | What it is | Cost (my estimate, to confirm on the provider's page) | Reaches Egypt? | Effort |
|---|---|---|---|---|
| **A. Amazon CloudFront in front** (recommended) | Amazon's delivery network sits in front of our site. Dentists reach Amazon (works from every Egyptian point measured); Amazon fetches our pages from Cloudflare from its own data centres, where the road is fine. Everything else stays as it is. | First 10 million requests and 1 TB a month free, then about 1.20 USD per million requests. At 1,000 dentists: about 0 to 10 USD a month. | Yes, measured | One AWS account (the owner's, with a card for the free tier), about an hour of clicks that I guide step by step, then one DNS change. |
| B. Cloudflare Pro domain plan | A paid plan for the domain; paying domains seem to get other address pools. | About 20 to 25 USD a month. | **Unproven**: only forum posts say so; verified in minutes after buying, refundable within Cloudflare's terms. | 10 minutes. |
| C. A small rented server as the front door | One rented machine (Contabo or Hetzner, Germany) forwards every request to our site. | 5 to 11 EUR a month. | Yes (their addresses are reachable), but one machine: when it is down, everything is down; someone must keep it updated. | Half a day, plus upkeep. |
| D. Leave Cloudflare entirely | Move the server, database and files to another provider. | Weeks of work; same monthly range as C. | Yes | Not now: it rebuilds what works. |

## Recommendation

**A.** It removes the Egyptian road problem for every dentist without asking any of them to change settings, keeps everything we built,
costs nothing at today's size, and can be undone in one DNS change. B is the quick gamble to try first only if the owner prefers to
spend 25 USD over an hour of clicks; if it does not change the addresses, A is still needed.

## What A changes, exactly

1. Owner: creates an AWS account (free tier) and gives nothing to me: every click is his, I write the steps.
2. Amazon issues a certificate for casecapture.pro (a DNS record I prepare; he adds it in Cloudflare DNS).
3. A CloudFront "distribution" is made with origin `casecapture.pages.dev`, all headers and cookies forwarded, no caching for `/v1/*`
   and `/health`, caching for `/assets/*` (hashed files), WebSockets allowed (needed for the live line), HTTP/3 on.
4. In Cloudflare DNS, `casecapture.pro` and `www` become plain (grey-cloud) records pointing at the distribution. From that moment
   Cloudflare's addresses are out of the road; Amazon's are in.
5. I verify from the four Egyptian test points and from his devices, then the owner tests Drive sign-in (unchanged: Google still sees
   casecapture.pro) and a share link.

Until the decision: on an Android device that hangs, Settings → Network & internet → Private DNS → `dns.google` cures it; on a PC, use
Google's DNS (8.8.8.8) in the network settings. Dentists must not be asked to do this; it is a stop-gap for the owner's own devices.
