use stella_anonymize_adapter_contract::{
  assemble_static_search_config, prepared_search_config_from_binding,
};
use stella_anonymize_core::assemble::PipelineConfig;
use stella_anonymize_core::{OperatorConfig, PreparedEngine};

#[test]
fn italian_personal_identifiers_redact_only_complete_valid_codes()
-> Result<(), Box<dyn std::error::Error>> {
  let config: PipelineConfig = serde_json::from_str(
    r#"{
    "threshold": 0.5,
    "languages": ["it"],
    "enableTriggerPhrases": false,
    "enableRegex": true,
    "enableLegalForms": false,
    "enableNameCorpus": false,
    "enableDenyList": false,
    "enableGazetteer": false,
    "enableCountries": false,
    "enableConfidenceBoost": false,
    "enableCoreference": false,
    "enableZoneClassification": false,
    "labels": ["national identification number"],
    "workspaceId": "synthetic-it"
  }"#,
  )?;
  let binding = assemble_static_search_config(&config, None, &[])?;
  let engine =
    PreparedEngine::new(prepared_search_config_from_binding(binding)?)?;

  // Synthetic birthplace Z999. The final digit becomes V under omocodia,
  // changing the checksum letter even though the decoded digits are unchanged.
  for code in [
    "ZZZXQY92M14Z999R",
    "ZZZXQY92M14Z99VG",
    "qwerty84a52z999u",
    "ZZZXQY 92M14 Z999R",
    "ZZZXQY-92M14-Z999R",
  ] {
    let source = format!("In qualità di parte ({code}), art. 12.");
    let result =
      engine.redact_static_entities(&source, &OperatorConfig::default())?;
    assert_eq!(result.resolved_entities.len(), 1, "{code}");
    assert_eq!(
      result.redaction.redacted_text,
      "In qualità di parte ([NATIONAL_IDENTIFICATION_NUMBER_1]), art. 12."
    );
  }

  for check in 'A'..='Z' {
    let candidate = format!("ZZZXQY92M14Z999{check}");
    let result =
      engine.redact_static_entities(&candidate, &OperatorConfig::default())?;
    assert_eq!(
      result.redaction.redacted_text != candidate,
      check == 'R',
      "{candidate}"
    );
  }

  for reference in [
    "ZZZXQY92X14Z999Y", // checksum matches an invalid month
    "ZZZXQY92M14Z99AX", // checksum matches an invalid omocodia letter
    "REF_ZZZXQY92M14Z999R",
    "ZZZXQY92M14Z999R0",
  ] {
    let source = format!("Allegato ({reference}), art. 12.");
    let result =
      engine.redact_static_entities(&source, &OperatorConfig::default())?;
    assert_eq!(result.redaction.redacted_text, source);
  }
  Ok(())
}
