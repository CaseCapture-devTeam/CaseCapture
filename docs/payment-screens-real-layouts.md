# What real payment screens look like

The five kinds of payment-confirmation screenshot Egyptian dentists really send. The layouts were measured on real screenshots; every
name and number in the tests and prompts is invented. The server's AI reader (`apps/api/src/services/receiptReader/`) is built and tested against
these shapes. (They used to be kept as a code fixture for the old on-device reader, which is gone.)

## What is the same on all of them

- The **amount** is the biggest number on the screen and is printed **above its caption** ("Transfer Amount" on InstaPay, "اجمالي المبلغ" on
  Vodafone Cash). The caption is not on the same line as the number, so a reader must look at the line above it.
- The **currency** next to the amount is often garbled by a text reader ("EGP" becomes "ecP", "ce" or disappears). Do not rely on it.
- Some screens print a **fee** row and a **total** row ("Total", "الإجمالي", "المبلغ الكلي المستحق"). The payment is the amount, never the
  total. Amount + fee must equal the total, otherwise the amount is not trusted.
- The **transaction id** is a run of digits, usually **12 digits, and it may start with 0** (so it must stay text, never a number).
- Names are partly hidden by stars (for example "K*** A***"); do not try to match them.
- Dates are day first: "12 Oct 2026 10:42 PM" or "04 أكتوبر 2026 09:41". Times are Cairo time.

## 1. InstaPay, English, sent to a phone number

Top: "Transaction Successful". Then the big amount with "EGP", the caption "Transfer Amount" below it. Then "From" with the sender's InstaPay
address (name@instapay) and a line of Arabic name words, then "To" with the bank name and a masked name, and the receiver's **phone number**
(11 digits). At the bottom, left to right: "Reference" with the 12-digit id on the right, "Date:" with the date and time on the right, "Note"
with the note on the right, and "POWERED BY" InstaPay.

## 2. InstaPay, English, sent to an InstaPay address

The same screen, but under "To" the receiver is an **address** (name@instapay) instead of a phone number. The sender is still printed first.

## 3. InstaPay, Arabic view, photographed while still collapsed

The Arabic version hides the reference behind **"More details"** ("المزيد من التفاصيل"). Until the dentist opens it, the screen shows only the
status ("معاملة ناجحة"), the big amount (with a thousands comma, for example "4,300") and the receiver. The **reference is not on the
picture at all**, so the reader must say so rather than guess. The dentist is told to open "More details" before taking the screenshot.

## 4. Vodafone Cash, Arabic, Western digits

No product name is printed (only a logo). Recognised by its phrases: "تم التحويل بنجاح", "مبلغ التحويل", "المبلغ الكلي المستحق", "رقم العملية".
Rows, top to bottom: success line, "مبلغ التحويل" with the amount, "من" with the sender's phone, "إلى" with the receiver's phone and masked
name, then **"الرسوم"** (fee) and **"المبلغ الكلي المستحق"** (total with the fee) each with a figure and "جنيه", then "تاريخ العملية" with the date and
time (Arabic month name), and last "رقم العملية" with the 12-digit id (it may start with 0). The status bar of the phone (clock, "Maps") is
also on the picture: its numbers are not part of the payment.

## 5. Vodafone Cash, Arabic, Arabic-Indic digits

The same layout as 4, but every number is written in Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩). A text reader cannot read these reliably, so a
figure from such a screen is never trusted on its own. The success line is "لقد تم الدفع بنجاح!" and the caption under the big amount is
"اجمالي المبلغ" (it is a caption, not the total row). Fee ("الرسوم"), total ("الإجمالي") and the transaction id ("رقم العملية") follow.
