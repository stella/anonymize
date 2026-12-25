//! Built-in entity label names the core compares against.
//!
//! Entity labels are open-ended strings at the API boundary (callers can
//! request any label), but detectors and resolution passes special-case
//! the built-in ones below. Compare through these constants; do not
//! inline the strings.

pub(crate) const ADDRESS_LABEL: &str = "address";
const BANK_ACCOUNT_NUMBER_LABEL: &str = "bank account number";
pub(crate) const BIRTH_NUMBER_LABEL: &str = "birth number";
pub(crate) const CASE_NUMBER_LABEL: &str = "case number";
pub(crate) const CREDIT_CARD_NUMBER_LABEL: &str = "credit card number";
pub(crate) const COUNTRY_LABEL: &str = "country";
pub(crate) const DATE_OF_BIRTH_LABEL: &str = "date of birth";
pub(crate) const DATE_LABEL: &str = "date";
pub(crate) const EMAIL_ADDRESS_LABEL: &str = "email address";
pub(crate) const IBAN_LABEL: &str = "iban";
pub(crate) const IP_ADDRESS_LABEL: &str = "ip address";
pub(crate) const IDENTITY_CARD_NUMBER_LABEL: &str = "identity card number";
pub(crate) const LOCATION_LABEL: &str = "location";
pub(crate) const MONETARY_AMOUNT_LABEL: &str = "monetary amount";
const NATIONAL_IDENTIFICATION_NUMBER_LABEL: &str =
  "national identification number";
pub(crate) const ORGANIZATION_LABEL: &str = "organization";
pub(crate) const PERSON_LABEL: &str = "person";
pub(crate) const PHONE_NUMBER_LABEL: &str = "phone number";
pub(crate) const PASSPORT_NUMBER_LABEL: &str = "passport number";
const REFERENCE_NUMBER_LABEL: &str = "reference number";
pub(crate) const REGISTRATION_NUMBER_LABEL: &str = "registration number";
const SOCIAL_SECURITY_NUMBER_LABEL: &str = "social security number";
const TAX_IDENTIFICATION_NUMBER_LABEL: &str = "tax identification number";

/// Numbers and codes that identify a person, company, account, or file. The
/// passes that rank such a value against its neighbors all ask
/// [`is_identifier_label`], so a new identifier is listed here and nowhere
/// else.
pub(crate) const IDENTIFIER_LABELS: [&str; 12] = [
  BANK_ACCOUNT_NUMBER_LABEL,
  BIRTH_NUMBER_LABEL,
  CASE_NUMBER_LABEL,
  CREDIT_CARD_NUMBER_LABEL,
  IBAN_LABEL,
  IDENTITY_CARD_NUMBER_LABEL,
  NATIONAL_IDENTIFICATION_NUMBER_LABEL,
  PASSPORT_NUMBER_LABEL,
  REFERENCE_NUMBER_LABEL,
  REGISTRATION_NUMBER_LABEL,
  SOCIAL_SECURITY_NUMBER_LABEL,
  TAX_IDENTIFICATION_NUMBER_LABEL,
];

pub(crate) fn is_identifier_label(label: &str) -> bool {
  IDENTIFIER_LABELS.contains(&label)
}
