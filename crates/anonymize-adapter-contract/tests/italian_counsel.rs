use stella_anonymize_adapter_contract::{
  assemble_static_search_config, prepared_search_config_from_binding,
};
use stella_anonymize_core::assemble::PipelineConfig;
use stella_anonymize_core::{OperatorConfig, PreparedEngine};

fn prepared(
  language: &str,
) -> Result<PreparedEngine, Box<dyn std::error::Error>> {
  let config: PipelineConfig = serde_json::from_value(serde_json::json!({
    "threshold": 0.3,
    "languages": [language],
    "enableTriggerPhrases": true,
    "enableRegex": true,
    "enableLegalForms": true,
    "enableNameCorpus": true,
    "enableDenyList": true,
    "enableGazetteer": false,
    "enableCountries": true,
    "enableConfidenceBoost": true,
    "enableCoreference": true,
    "enableHotwordRules": true,
    "enableZoneClassification": true,
    "labels": [],
    "workspaceId": "synthetic-counsel"
  }))?;
  let binding = assemble_static_search_config(&config, None, &[])?;
  Ok(PreparedEngine::new(prepared_search_config_from_binding(
    binding,
  )?)?)
}

#[test]
fn italian_counsel_after_title() -> Result<(), Box<dyn std::error::Error>> {
  let engine = prepared("it")?;
  // The global honorific pattern already includes title-case Avv. in the
  // span. The Italian trigger leaves the cue separate so word expansion
  // cannot swallow the elided preposition together with the name.
  for (cue, expected) in [
    ("avv.", "avv. [PERSON_1]"),
    ("Avv.", "[PERSON_1]"),
    ("AVV.", "AVV. [PERSON_1]"),
    ("all'avv.", "all'avv. [PERSON_1]"),
    ("all’avv.", "all’avv. [PERSON_1]"),
    ("dell’avv.", "dell’avv. [PERSON_1]"),
  ] {
    let source =
      format!("Mandato {cue} Paolo Provetti, ai sensi dell’art. 83 c.p.c.");
    let result =
      engine.redact_static_entities(&source, &OperatorConfig::default())?;
    assert_eq!(
      result.redaction.redacted_text,
      format!("Mandato {expected}, ai sensi dell’art. 83 c.p.c.")
    );
  }
  let result = engine.redact_static_entities(
    "all’avv. Sofia D’Esempio, con mandato.",
    &OperatorConfig::default(),
  )?;
  assert_eq!(
    result.redaction.redacted_text,
    "all’avv. [PERSON_1], con mandato."
  );
  Ok(())
}

#[test]
fn italian_title_requires_a_name_and_a_language_match()
-> Result<(), Box<dyn std::error::Error>> {
  let engine = prepared("it")?;
  for source in [
    "Rif. avv. 123/2026",
    "N. avv. pubblicato il",
    "avv. Generale",
    "preavv. Paolo Provetti",
    "avv. Art. 83 c.p.c.",
  ] {
    let result =
      engine.redact_static_entities(source, &OperatorConfig::default())?;
    assert_eq!(result.redaction.redacted_text, source);
  }
  let source = "all’avv. Paolo Provetti, art. 83 c.p.c.";
  let other = prepared("en")?
    .redact_static_entities(source, &OperatorConfig::default())?;
  assert_eq!(other.redaction.redacted_text, source);
  Ok(())
}
