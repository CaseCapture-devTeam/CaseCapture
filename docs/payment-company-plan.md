# Payment company: the step after the AI reader (research, 13 October 2026)

Why: the AI reader makes recharging easy, but it reads a picture, and a well-forged picture can pass any reader. With a payment company the money is confirmed by the provider itself, so nothing is read and nothing can be forged. This file is research only. Nothing is built, and the fees below must be confirmed in writing by each company before you sign.

## What changes for the dentist

| Today (after round 22) | With a payment company |
|---|---|
| Pays in InstaPay or Vodafone Cash, attaches the screenshot, the AI reads it | Taps "Pay", pays by card or wallet on the company's page, the credit arrives by itself |
| You approve the unsure ones | Nothing to approve: the company tells our server "paid" |
| No fee | A fee on every payment (about 2.75% to 2.85% plus about 3 EGP) |

## The three companies

| | Paymob | Kashier | Fawry |
|---|---|---|---|
| What dentists can pay with | Cards, mobile wallets (Vodafone Cash and others), instalments, kiosks. InstaPay was listed as "launching soon" on one page: must be asked | Cards, mobile wallets, Apple Pay, payment links | Cards, wallets, and cash at Fawry points with a reference number |
| Fee I found | "From 2.75%" (third-party pages; no official table found) | 2.85% + 3 EGP per successful payment, no monthly fee (their own FAQ) | Not found in public; set in the contract |
| When the money reaches you | Next day for cards on one source, 1 to 3 working days on another | 3 working days, to your bank account or mobile wallet | Not found |
| What you must give them | A merchant account with business verification (papers not listed publicly) | Sign up free, give business information, sign a contract. Egyptian businesses only | Not found; companies in Egypt usually ask for commercial register, tax card and owner's ID |
| How sure I am | Medium: big and well known, but I could not find official numbers | Good on fees (their own page), unclear whether an individual without a company can join | Low: I found no official merchant page |

## My recommendation

1. Ask **Paymob** and **Kashier** the same five questions in writing (below). Both are built for small online businesses and both support wallets, which is how your dentists already pay.
2. Choose the one that accepts your legal status with the fewest papers and confirms wallets (and InstaPay if possible).
3. Keep the screenshot way as a second option for dentists who prefer it.

Fawry is worth asking only if you want dentists to pay in cash at a Fawry point.

## The five questions to send them

1. What exactly is the fee for cards, for mobile wallets and for InstaPay, and is there any monthly or set-up fee?
2. Is InstaPay available for my account today?
3. Which papers do you need from me? Can I join as an individual dentist, or do I need a commercial register and a tax card?
4. How many days until the money is in my bank account or wallet?
5. Do you send an automatic confirmation to my website when a payment succeeds (a "webhook"), and is there a test mode?

## What the build would be (my estimate: 3 to 5 working days after you have an account)

- A "Pay now" button in the recharge screen that opens the company's payment page.
- Our server receives the company's confirmation, checks its signature, and adds the credit in the same safe way an approval does today.
- The Owner Console shows these payments with the fee, and the Finance tab counts the fee as an expense by itself.
- The company's keys are typed by you, never by me.

## What I could not confirm

- Paymob's official fees and whether InstaPay is live for new merchants.
- Whether Kashier or Paymob accept an individual without a registered company.
- Anything official about Fawry's merchant fees or papers.

Sources: [Kashier FAQ](https://kashier.io/en/faqs), [Kashier developer docs](https://developers.kashier.io/docs/get-started), [Paymob developer docs](https://developers.paymob.com/paymob-docs/developers), [Paymob for WooCommerce listing](https://woocommerce.com/fr/products/paymob/), [Paymob Shopify press release](https://www.zawya.com/en/press-release/companies-news/paymob-fuels-menas-e-commerce-market-by-offering-embedded-shopify-payments-piwqgo9y), [paymentproviders.io comparison](https://paymentproviders.io/compare/profee-vs-paymob?focus=fees), [EBANX Fawry docs](https://docs.ebanx.com/docs/pay-in/processing/payment-methods/country-specific/egypt/fawry).
