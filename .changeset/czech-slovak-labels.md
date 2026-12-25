---
"@stll/anonymize": patch
---

Improve detection in Czech and Slovak: labels in more spellings and case forms, identifiers recognized by their check digits, street and house number layouts, amounts and dates.

In every language, labels match in every spacing, dates may continue on the next line, a currency may follow the number directly (`50EUR`), an amount may end at a slash or a closing quote, vehicle identification numbers are recognized, and personal numbers with valid check digits stay detected behind `No.` or `Nr.`.

Prepared packages built by earlier versions must be rebuilt.
