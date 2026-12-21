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

#[test]
fn birth_dates_preserve_the_following_clause()
-> Result<(), Box<dyn std::error::Error>> {
  let Fixture { mut config } = serde_json::from_str(include_str!(
    "../../anonymize-core/tests/fixtures/assemble/baseline-all-on.input.json"
  ))?;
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
    config.languages = Some(vec![language.to_string()]);
    let binding = assemble_static_search_config(&config, None, &[])?;
    let engine =
      PreparedEngine::new(prepared_search_config_from_binding(binding)?)?;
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
