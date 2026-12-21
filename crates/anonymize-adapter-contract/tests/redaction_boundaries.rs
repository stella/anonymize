use serde::Deserialize;
use stella_anonymize_adapter_contract::{
  assemble_static_search_config, prepared_search_config_from_binding,
};
use stella_anonymize_core::assemble::PipelineConfig;
use stella_anonymize_core::{OperatorConfig, PreparedEngine};

#[derive(Deserialize)]
struct Fixture {
  config: PipelineConfig,
}

fn all_on_for_language(
  language: &str,
) -> Result<PreparedEngine, Box<dyn std::error::Error>> {
  let Fixture { mut config } = serde_json::from_str(include_str!(
    "../../anonymize-core/tests/fixtures/assemble/baseline-all-on.input.json"
  ))?;
  config.languages = Some(vec![language.to_string()]);
  let binding = assemble_static_search_config(&config, None, &[])?;
  Ok(PreparedEngine::new(prepared_search_config_from_binding(
    binding,
  )?)?)
}

#[test]
fn birth_dates_preserve_the_following_clause()
-> Result<(), Box<dyn std::error::Error>> {
  for (language, cue, written) in [
    ("it", "nata il", "14 agosto 1992"),
    ("en", "born on", "August 14, 1992"),
    ("de", "geboren am", "14. August 1992"),
    ("fr", "né le", "14 août 1992"),
    ("es", "nacida el", "14 de agosto de 1992"),
    ("ro", "născut la", "14 august 1992"),
    ("sv", "född den", "14 augusti 1992"),
    ("sk", "narodený dňa", "14. augusta 1992"),
    ("cs", "narozen dne", "14. srpna 1992"),
  ] {
    let engine = all_on_for_language(language)?;
    for date in [
      written,
      "14/08/1992",
      "1992-08-14",
      "14. 8. 1992",
      "14.08.1992",
    ] {
      let source = format!("• {cue} {date}, § 18.");
      let result =
        engine.redact_static_entities(&source, &OperatorConfig::default())?;
      assert_eq!(
        result.redaction.redacted_text,
        format!("• {cue} [DATE_OF_BIRTH_1], § 18."),
        "{source}"
      );
      assert_eq!(
        result
          .redaction
          .redaction_map
          .first()
          .map(|entry| entry.original.as_str()),
        Some(date),
        "{source}"
      );
    }
  }
  Ok(())
}

#[test]
fn explicit_sections_following_addresses_are_preserved()
-> Result<(), Box<dyn std::error::Error>> {
  for (language, cue, address) in [
    ("en", "residing at", "18 Art Street"),
    ("fr", "domicilié à", "18 rue du 14 Juillet"),
    ("es", "con domicilio en", "Calle del 2 de Mayo 18"),
    ("it", "residente in", "Via XX Settembre 18"),
    ("sk", "bytom", "Ulica 1. mája 18"),
    ("de", "wohnhaft in", "Musterweg 17"),
    ("cs", "bytem", "Ukázková 17, 110 00 Praha"),
  ] {
    let engine = all_on_for_language(language)?;
    for suffix in ["", ". Art. 18.", ". § 18.", ". § 18.2.", ". §1983."] {
      let source = format!("{cue} {address}{suffix}");
      let result =
        engine.redact_static_entities(&source, &OperatorConfig::default())?;
      assert_eq!(
        result.redaction.redacted_text,
        format!("{cue} [ADDRESS_1]{suffix}"),
        "{source}"
      );
      assert_eq!(
        result
          .redaction
          .redaction_map
          .first()
          .map(|entry| entry.original.as_str()),
        Some(address),
        "{source}"
      );
    }
  }
  Ok(())
}
